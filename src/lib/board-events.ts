import type { BoardEvent } from "@/types/sync";

type Listener = (event: BoardEvent) => void;

declare global {
  // il fan-out vive in memoria: una sola istanza Node serve tutte le SSE
  var __murazoBoardListeners: Map<string, Set<Listener>> | undefined;
}

function listeners(): Map<string, Set<Listener>> {
  if (!globalThis.__murazoBoardListeners) {
    globalThis.__murazoBoardListeners = new Map();
  }
  return globalThis.__murazoBoardListeners;
}

/** Registra un ascoltatore SSE per una board. Restituisce la funzione di cleanup. */
export function subscribeBoard(boardId: string, listener: Listener): () => void {
  const map = listeners();
  let set = map.get(boardId);
  if (!set) {
    set = new Set();
    map.set(boardId, set);
  }
  set.add(listener);

  return () => {
    set.delete(listener);
    if (set.size === 0) map.delete(boardId);
  };
}

/** Pubblica un evento a tutti gli ascoltatori della board. */
export function publishBoardEvent(boardId: string, event: BoardEvent): void {
  const set = listeners().get(boardId);
  if (!set) return;
  for (const listener of [...set]) {
    try {
      listener(event);
    } catch {
      /* un client lento non deve bloccare gli altri */
    }
  }
}

declare global {
  var __murazoAccessEvents: EventTarget | undefined;
}

export const accessEvents = globalThis.__murazoAccessEvents ??= new EventTarget();
