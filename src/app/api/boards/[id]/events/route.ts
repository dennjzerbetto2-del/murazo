import { boardExists, listBoardOps } from "@/lib/db";
import { subscribeBoard } from "@/lib/board-events";
import type { BoardEvent } from "@/types/sync";

type Ctx = { params: Promise<{ id: string }> };

const encoder = new TextEncoder();

function formatEvent(event: BoardEvent): Uint8Array {
  return encoder.encode(`id: ${event.seq}\ndata: ${JSON.stringify(event)}\n\n`);
}

export async function GET(request: Request, { params }: Ctx) {
  const { id } = await params;
  if (!boardExists(id)) {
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

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;
      let ping: ReturnType<typeof setInterval> | null = null;
      let unsubscribe: (() => void) | null = null;

      const close = () => {
        if (closed) return;
        closed = true;
        if (ping) clearInterval(ping);
        unsubscribe?.();
        if (onAbort) request.signal.removeEventListener("abort", onAbort);
        try {
          controller.close();
        } catch {
          /* già chiuso */
        }
      };
      cleanup = close;

      let lastSent = since;
      const send = (event: BoardEvent) => {
        if (closed || event.seq <= lastSent) return;
        lastSent = event.seq;
        try {
          controller.enqueue(formatEvent(event));
        } catch {
          close();
        }
      };

      // iscrizione prima del replay: nessun evento può cadere nel vuoto
      let live = false;
      const buffered: BoardEvent[] = [];
      unsubscribe = subscribeBoard(id, (event) => {
        if (live) send(event);
        else buffered.push(event);
      });

      for (const event of listBoardOps(id, since)) send(event);
      live = true;
      buffered.sort((a, b) => a.seq - b.seq).forEach(send);

      if (closed) return;

      try {
        controller.enqueue(encoder.encode(": connected\n\n"));
      } catch {
        /* client già disconnesso */
      }

      ping = setInterval(() => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(": ping\n\n"));
        } catch {
          close();
        }
      }, 15_000);

      onAbort = () => close();
      if (request.signal.aborted) close();
      else request.signal.addEventListener("abort", onAbort);
    },
    cancel() {
      cleanup();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
}
