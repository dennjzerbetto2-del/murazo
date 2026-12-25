import { boardAccess } from "@/lib/google-access";
import { boardExists, getBoard, getBoardRev, listBoardOps } from "@/lib/db";
import { subscribeBoardCursors } from "@/lib/board-cursor-presence";
import { CURSOR_EVENT_NAME } from "@/lib/board-cursor-protocol";
import { accessEvents, subscribeBoard } from "@/lib/board-events";
import type { BoardDetail } from "@/types/api";
import type { BoardEvent } from "@/types/sync";

type Ctx = { params: Promise<{ id: string }> };

const encoder = new TextEncoder();

/**
 * Oltre questo numero di operazioni il replay viene sostituito da uno
 * snapshot dello stato corrente: il costo della connessione resta limitato
 * dal contenuto attuale della board, non dalla lunghezza dell'op log.
 */
const MAX_REPLAY_EVENTS = 500;

/**
 * Byte in coda oltre i quali il client è considerato troppo lento: la
 * connessione viene chiusa invece di accumulare eventi in memoria. Il client
 * SSE si riconnette da solo e riparte da uno snapshot.
 */
const MAX_QUEUED_BYTES = 4_000_000;
const QUEUE_HIGH_WATER_MARK = 64 * 1024;

const SERVER_CLIENT_ID = "__server__";

function formatEvent(event: BoardEvent): Uint8Array {
  return encoder.encode(`id: ${event.seq}\ndata: ${JSON.stringify(event)}\n\n`);
}

/**
 * Compatta il replay tenendo solo l'ultima operazione per elemento e l'ultima
 * per titolo e ordine.
 *
 * Serve anche a non riesumare contenuti cancellati: se un elemento è stato
 * creato e poi eliminato durante la disconnessione, l'upsert con il suo
 * contenuto viene scartato e resta solo la cancellazione.
 */
function compactReplay(events: BoardEvent[]): BoardEvent[] {
  const latestElement = new Map<string, BoardEvent>();
  const latestComment = new Map<string, BoardEvent>();
  let latestTitle: BoardEvent | null = null;
  let latestOrder: BoardEvent | null = null;
  let latestTimer: BoardEvent | null = null;

  for (const event of events) {
    const { op } = event;
    if (op.kind === "upsert") latestElement.set(op.element.id, event);
    else if (op.kind === "delete") latestElement.set(op.id, event);
    else if (op.kind === "title") latestTitle = event;
    else if (op.kind === "order") latestOrder = event;
    else if (op.kind === "timer") latestTimer = event;
    else if (op.kind === "comment_upsert") latestComment.set(op.comment.id, event);
    else if (op.kind === "comment_delete") latestComment.set(op.id, event);
  }

  const keep = new Set<number>();
  for (const event of latestElement.values()) keep.add(event.seq);
  for (const event of latestComment.values()) keep.add(event.seq);
  if (latestTitle) keep.add(latestTitle.seq);
  if (latestOrder) keep.add(latestOrder.seq);
  if (latestTimer) keep.add(latestTimer.seq);

  return events.filter((event) => keep.has(event.seq));
}

export async function GET(request: Request, { params }: Ctx) {
  const { id } = await params;
  const access = await boardAccess(request, id);
  if (access.rejection) return access.rejection;
  if (!(await boardExists(id))) {
    return Response.json({ error: "Board non trovata" }, { status: 404 });
  }

  const url = new URL(request.url);
  const headerSince = Number(request.headers.get("last-event-id") ?? "");
  const querySince = Number(url.searchParams.get("since") ?? "0");
  const since =
    Number.isFinite(headerSince) && headerSince > 0
      ? headerSince
      : Number.isFinite(querySince) && querySince > 0
        ? querySince
        : 0;

  let cleanup: () => void = () => {};
  let onAbort: (() => void) | null = null;

  const stream = new ReadableStream<Uint8Array>(
    {
      start(controller) {
        let closed = false;
        let ping: ReturnType<typeof setInterval> | null = null;
        let unsubscribe: (() => void) | null = null;
        let unsubscribeCursors: (() => void) | null = null;

        const close = () => {
          if (closed) return;
          closed = true;
          accessEvents.removeEventListener(id, revoke);
          if (expiry) clearTimeout(expiry);
          if (ping) clearInterval(ping);
          unsubscribe?.();
          unsubscribeCursors?.();
          if (onAbort) request.signal.removeEventListener("abort", onAbort);
          try {
            controller.close();
          } catch {
            /* già chiuso */
          }
        };
        cleanup = close;

        /** Accoda un chunk rispettando la backpressure del consumatore. */
        const enqueue = (chunk: Uint8Array) => {
          if (closed) return;
          const desired = controller.desiredSize;
          if (desired !== null && desired <= -MAX_QUEUED_BYTES) {
            // il client non sta leggendo: si chiude, si riconnetterà
            close();
            return;
          }
          try {
            controller.enqueue(chunk);
          } catch {
            close();
          }
        };

        const revoke = () => {
          enqueue(encoder.encode("event: access\ndata: login\n\n"));
          close();
        };
        accessEvents.addEventListener(id, revoke);
        const expiry = Number.isFinite(access.expires)
          ? setTimeout(revoke, Math.max(0, access.expires - Date.now()))
          : null;

        let lastSent = since;
        const send = (event: BoardEvent) => {
          if (closed || event.seq <= lastSent) return;
          lastSent = event.seq;
          enqueue(formatEvent(event));
        };

        const sendReset = (board: BoardDetail) => {
          if (closed) return;
          const event: BoardEvent = {
            seq: board.rev,
            clientId: SERVER_CLIENT_ID,
            op: {
              kind: "reset",
              elements: board.elements,
              order: board.elements.map((el) => el.id),
              title: board.title,
              timer: board.timer,
              comments: board.comments,
            },
          };
          lastSent = Math.max(lastSent, board.rev);
          enqueue(formatEvent(event));
        };

        // Iscrizione prima del replay: nessun evento può cadere nel vuoto.
        let live = false;
        const buffered: BoardEvent[] = [];
        const flushBuffered = () => {
          live = true;
          buffered.splice(0).sort((a, b) => a.seq - b.seq).forEach(send);
        };
        const refreshSnapshot = async () => {
          try {
            const board = await getBoard(id);
            if (!board) return close();
            sendReset(board);
            flushBuffered();
          } catch {
            close();
          }
        };
        unsubscribe = subscribeBoard(id, (event) => {
          if (!live) {
            buffered.push(event);
          } else if (event.op.kind === "reset" && event.seq <= lastSent) {
            // Le pubblicazioni post-commit possono arrivare fuori ordine.
            // Non scartare una sostituzione tardiva: usa uno snapshot corrente.
            live = false;
            void refreshSnapshot();
          } else {
            send(event);
          }
        });

        // Il replay è asincrono (SQLite o PostgreSQL): l'iscrizione è già
        // attiva, quindi gli eventi nel frattempo restano in `buffered`.
        const initialize = async () => {
          try {
            // Copre un cambio di accesso tra il controllo iniziale e l'iscrizione.
            if (access.expires === Infinity && (await boardAccess(request, id)).rejection) return revoke();
            // Si leggono al massimo MAX_REPLAY_EVENTS + 1 righe: la sentinella
            // in più dice se il client è troppo indietro. Se lo è, o se
            // dichiara un `since` più avanti del server, si manda uno snapshot.
            const replay = await listBoardOps(id, since, MAX_REPLAY_EVENTS + 1);
            const rev = await getBoardRev(id);
            // Una sostituzione legacy annulla il replay incrementale precedente.
            // Non trasmettere snapshot storici con contenuto poi rimosso.
            if (
              replay.length > MAX_REPLAY_EVENTS ||
              since > rev ||
              replay.some((event) => event.op.kind === "reset")
            ) {
              const board = await getBoard(id);
              if (board) sendReset(board);
            } else {
              for (const event of compactReplay(replay)) send(event);
            }

            flushBuffered();

            if (closed) return;

            enqueue(encoder.encode(": connected\n\n"));
            unsubscribeCursors = subscribeBoardCursors(id, (event) => {
              // I cursori non hanno seq/id SSE. Se la connessione è lenta, salta
              // questo aggiornamento effimero senza toccare il flusso persistente.
              if (!live || closed || (controller.desiredSize ?? 0) <= 0) return;
              enqueue(encoder.encode(`event: ${CURSOR_EVENT_NAME}\ndata: ${JSON.stringify(event)}\n\n`));
            });

            ping = setInterval(() => {
              if (closed) return;
              enqueue(encoder.encode(": ping\n\n"));
            }, 15_000);

            onAbort = () => close();
            if (request.signal.aborted) close();
            else request.signal.addEventListener("abort", onAbort);
          } catch {
            // database non raggiungibile: il client si riconnetterà da solo
            close();
          }
        };

        void initialize();
      },
      cancel() {
        cleanup();
      },
    },
    { highWaterMark: QUEUE_HIGH_WATER_MARK, size: (chunk) => chunk.byteLength }
  );

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
}
