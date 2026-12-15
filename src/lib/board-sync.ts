"use client";

import { nanoid } from "nanoid";
import { isOwnedByViewer } from "@/lib/ownership";
import { useBoardStore } from "@/store/useBoardStore";
import type { BoardEvent, BoardEventOp, BoardOp, BoardOpsRequest, BoardOpsResponse } from "@/types/sync";

const FLUSH_DELAY_MS = 80;
const MAX_BATCH = 200;
const RETRY_DELAY_MS = 1500;

/** Client generato dal server quando un upsert viene rifiutato (id cancellato). */
const SERVER_CLIENT_ID = "__server__";

let tabClientId: string | null = null;

/** Identificativo per pagina: serve a distinguere i propri eventi. */
export function getClientId(): string {
  if (!tabClientId) tabClientId = nanoid();
  return tabClientId;
}

/** Chiave di conflitto: due operazioni sulla stessa chiave si sovrascrivono. */
function keyOf(op: BoardOp): string {
  switch (op.kind) {
    case "upsert":
      return `el:${op.element.id}`;
    case "delete":
      return `el:${op.id}`;
    case "comment_upsert":
      return `cm:${op.comment.id}`;
    case "comment_delete":
      return `cm:${op.id}`;
    default:
      return op.kind;
  }
}

function applyOp(op: BoardEventOp): void {
  const state = useBoardStore.getState();
  switch (op.kind) {
    case "upsert":
      state.applyRemoteElement(op.element);
      break;
    case "delete":
      state.applyRemoteDelete(op.id);
      break;
    case "order":
      state.applyRemoteOrder(op.order);
      break;
    case "title":
      state.applyRemoteTitle(op.title);
      break;
    case "timer":
      state.applyRemoteTimer(op.timer);
      break;
    case "comment_upsert":
      state.applyRemoteComment(op.comment);
      break;
    case "comment_delete":
      state.applyRemoteCommentDelete(op.id);
      break;
    case "reset":
      state.applyRemoteReset({
        elements: op.elements,
        order: op.order,
        title: op.title,
        timer: op.timer,
        comments: op.comments,
      });
      break;
  }
}

/**
 * Sincronizza la board con il server tramite un op log incrementale.
 *
 * Le modifiche locali vengono accorpate e inviate via POST. Gli eventi
 * arrivano in streaming SSE e vengono applicati in ordine di `seq`.
 *
 * Le modifiche locali non ancora confermate dal server sono il "tip" dello
 * stato: dopo ogni evento vengono riapplicate sopra di esso, così un echo
 * più vecchio non fa "saltare" un elemento mentre lo si trascina. Quando il
 * server conferma un batch, le operazioni ancora pendenti vengono rimosse e
 * si riapplica l'ultimo evento ricevuto per quella chiave, se è più recente.
 */
export function startBoardSync(boardId: string, since: number, token: string): () => void {
  const clientId = getClientId();
  const store = useBoardStore;

  let lastSeq = since;
  let queue: BoardOp[] = [];
  let inFlightBatch: BoardOp[] | null = null;
  let flushTimer: ReturnType<typeof setTimeout> | null = null;
  let sending = false;
  let closed = false;
  let applyingRemote = false;
  let source: EventSource | null = null;

  // ultima operazione locale non ancora confermata, per chiave
  const pending = new Map<string, BoardOp>();
  // quante operazioni locali restano da confermare, per chiave
  const pendingCount = new Map<string, number>();
  // ultimo evento ricevuto dal server, per chiave
  const lastEvent = new Map<string, BoardEvent>();

  const markPending = (op: BoardOp) => {
    const key = keyOf(op);
    pending.set(key, op);
    pendingCount.set(key, (pendingCount.get(key) ?? 0) + 1);
  };

  const settlePending = (op: BoardOp) => {
    const key = keyOf(op);
    const count = (pendingCount.get(key) ?? 1) - 1;
    if (count > 0) {
      pendingCount.set(key, count);
      return;
    }
    pendingCount.delete(key);
    pending.delete(key);
  };

  const scheduleFlush = (delay = FLUSH_DELAY_MS) => {
    if (closed || flushTimer) return;
    flushTimer = setTimeout(() => {
      flushTimer = null;
      void flush();
    }, delay);
  };

  const flush = async () => {
    if (closed || sending || queue.length === 0) return;

    sending = true;
    const batch = queue.splice(0, MAX_BATCH);
    inFlightBatch = batch;
    try {
      const payload: BoardOpsRequest = { clientId, ops: batch };
      const res = await fetch(`/api/boards/${boardId}/ops`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(payload),
      });
      if (!res.ok) throw new Error(`Sync fallita (${res.status})`);

      const data = (await res.json()) as BoardOpsResponse;
      inFlightBatch = null;

      // il batch è ora nell'op log: le operazioni locali non sono più "tip"
      for (const op of batch) settlePending(op);

      // se nel frattempo è arrivato un evento più recente, riallinea la chiave
      for (const op of batch) {
        const key = keyOf(op);
        if (pendingCount.has(key)) continue;
        const last = lastEvent.get(key);
        if (last && last.seq > data.lastSeq) {
          applyingRemote = true;
          try {
            applyOp(last.op);
          } finally {
            applyingRemote = false;
          }
        }
      }

      if (queue.length === 0) {
        store.getState().markSaved(Date.now());
      } else {
        store.getState().setSaveStatus("saving");
      }
    } catch {
      // rimette il batch in testa e riprova: nessuna modifica va persa
      inFlightBatch = null;
      queue = [...batch, ...queue];
      store.getState().setSaveStatus("error");
      scheduleFlush(RETRY_DELAY_MS);
    } finally {
      sending = false;
      if (queue.length > 0 && !flushTimer) scheduleFlush();
    }
  };

  const unsubscribe = store.subscribe((state, prev) => {
    if (applyingRemote) return;

    const ops: BoardOp[] = [];

    // prima le cancellazioni, così le linee scollegate vengono poi aggiornate
    for (const id of Object.keys(prev.elements)) {
      const removed = prev.elements[id];
      if (!state.elements[id] && isOwnedByViewer(removed, state.role, state.guestId)) {
        ops.push({ kind: "delete", id });
      }
    }
    for (const id of Object.keys(state.elements)) {
      const el = state.elements[id];
      if (el === prev.elements[id]) continue;
      // le modifiche locali a elementi altrui non vengono nemmeno inviate:
      // il server le rifiuterebbe e farebbero fallire l'intero batch
      if (!isOwnedByViewer(el, state.role, state.guestId)) continue;
      ops.push({ kind: "upsert", element: el });
    }
    if (state.order !== prev.order) ops.push({ kind: "order", order: state.order });
    if (state.boardTitle !== prev.boardTitle && state.role === "admin") {
      ops.push({ kind: "title", title: state.boardTitle });
    }
    for (const id of Object.keys(prev.comments)) {
      if (!state.comments[id]) ops.push({ kind: "comment_delete", id });
    }
    for (const id of Object.keys(state.comments)) {
      const comment = state.comments[id];
      const previous = prev.comments[id];
      if (comment === previous) continue;
      const deletedReplyIds = previous
        ? previous.replies
            .filter((reply) => !comment.replies.some((next) => next.id === reply.id))
            .map((reply) => reply.id)
        : [];
      ops.push(
        deletedReplyIds.length > 0
          ? { kind: "comment_upsert", comment, deletedReplyIds }
          : { kind: "comment_upsert", comment }
      );
    }

    if (ops.length === 0) return;

    for (const op of ops) markPending(op);
    queue.push(...ops);
    store.getState().setSaveStatus("saving");
    scheduleFlush();
  });

  const connect = () => {
    if (closed) return;
    source = new EventSource(`/api/boards/${boardId}/events?since=${lastSeq}`);
    source.onmessage = (message) => {
      let event: BoardEvent;
      try {
        event = JSON.parse(message.data) as BoardEvent;
      } catch {
        return;
      }
      if (!event || typeof event.seq !== "number") return;

      const op = event.op;

      // Snapshot del server: sostituisce lo stato e riapplica sopra le
      // modifiche locali non ancora confermate.
      if (op.kind === "reset") {
        lastSeq = Math.max(lastSeq, event.seq);
        // lo snapshot è autoritativo fino a questo seq: gli eventi precedenti
        // non devono più essere riapplicati dopo la conferma di un batch
        lastEvent.clear();
        applyingRemote = true;
        try {
          applyOp(op);
          for (const local of pending.values()) applyOp(local);
        } finally {
          applyingRemote = false;
        }
        return;
      }

      if (event.seq <= lastSeq) return;

      lastSeq = event.seq;
      const key = keyOf(op);
      lastEvent.set(key, event);

      applyingRemote = true;
      try {
        applyOp(op);
        if (event.clientId === SERVER_CLIENT_ID) {
          // il server ha rifiutato un upsert: la cancellazione è autoritativa
          pending.delete(key);
        } else {
          // rimetti sopra l'evento le modifiche locali non ancora confermate
          const local = pending.get(key);
          if (local) applyOp(local);
        }
      } finally {
        applyingRemote = false;
      }
    };
    // EventSource si riconnette da solo inviando Last-Event-ID: il server
    // riprende dal `seq` corretto senza duplicare gli eventi.
  };

  const flushKeepalive = () => {
    // non svuota la coda: se la pagina torna dal bfcache il flush normale
    // deve poter riconfermare le stesse operazioni
    const pendingOps = [...(inFlightBatch ?? []), ...queue].slice(0, 500);
    if (pendingOps.length === 0) return;
    const payload: BoardOpsRequest = { clientId, ops: pendingOps };
    try {
      void fetch(`/api/boards/${boardId}/ops`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(payload),
        keepalive: true,
      }).catch(() => {});
    } catch {
      /* pagina in chiusura */
    }
  };

  const onPageHide = () => flushKeepalive();

  connect();
  window.addEventListener("pagehide", onPageHide);

  return () => {
    closed = true;
    unsubscribe();
    source?.close();
    source = null;
    window.removeEventListener("pagehide", onPageHide);
    if (flushTimer) clearTimeout(flushTimer);
    flushTimer = null;
    flushKeepalive();
  };
}
