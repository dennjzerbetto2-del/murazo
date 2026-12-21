"use client";

import { isCursorPoint, type CursorEvent, type CursorPoint } from "@/lib/board-cursor-protocol";

export type CursorSessionCredentials = { id: string; token: string };
export type CursorViewport = CursorPoint & { scale: number };

const CURSOR_SEND_INTERVAL_MS = 125;
const dispatch = new EventTarget();
let lastSequence = 0;

export function receiveBoardCursor(boardId: string, event: CursorEvent) {
  dispatch.dispatchEvent(new CustomEvent(boardId, { detail: event }));
}

export function listenToBoardCursors(boardId: string, callback: (event: CursorEvent) => void): () => void {
  const receive = (event: Event) => callback((event as CustomEvent<CursorEvent>).detail);
  dispatch.addEventListener(boardId, receive);
  return () => dispatch.removeEventListener(boardId, receive);
}

export function screenToCursorPoint(screen: CursorPoint, viewport: CursorViewport): CursorPoint | null {
  const point = {
    x: Math.round(((screen.x - viewport.x) / viewport.scale) * 10) / 10,
    y: Math.round(((screen.y - viewport.y) / viewport.scale) * 10) / 10,
  };
  return isCursorPoint(point) ? point : null;
}

export function cursorPointToScreen(point: CursorPoint, viewport: CursorViewport): CursorPoint {
  return { x: point.x * viewport.scale + viewport.x, y: point.y * viewport.scale + viewport.y };
}

export function startBoardCursorReporting(
  root: HTMLElement,
  boardId: string,
  session: CursorSessionCredentials,
  getViewport: () => CursorViewport
): () => void {
  const endpoint = `/api/boards/${encodeURIComponent(boardId)}/cursors`;
  let latest: CursorPoint | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let prevSentAt = -Infinity;
  let firstMoveSent = false;
  let inFlight = false;
  let closed = false;

  const post = (point: CursorPoint | null) => {
    lastSequence = Math.max(lastSequence + 1, Date.now() * 1_000);
    return fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.token}` },
      body: JSON.stringify({ sessionId: session.id, seq: lastSequence, point }),
      ...(point === null ? { keepalive: true } : { signal: AbortSignal.timeout(1_500) }),
    }).catch(() => {
      // La presenza è best effort: non interferisce con il salvataggio della board.
    });
  };

  const schedule = () => {
    if (closed || inFlight || !latest || timer !== null) return;
    timer = setTimeout(() => {
      timer = null;
      const point = latest;
      latest = null;
      if (!point || closed) return;
      inFlight = true;
      firstMoveSent = true;
      prevSentAt = performance.now();
      void post(point).finally(() => {
        inFlight = false;
        schedule();
      });
    }, Math.max(0, CURSOR_SEND_INTERVAL_MS - (performance.now() - prevSentAt)));
  };

  const hide = () => {
    latest = null;
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    if (!firstMoveSent) return;
    firstMoveSent = false;
    void post(null);
  };

  const move = (event: PointerEvent) => {
    const target = event.target instanceof Element ? event.target.closest(".konvajs-content") : null;
    if (event.pointerType === "touch" || !target || !root.contains(target)) return hide();
    const rect = target.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;
    if (x < 0 || y < 0 || x >= rect.width || y >= rect.height) return hide();
    latest = screenToCursorPoint({ x, y }, getViewport());
    if (!latest) return hide();
    schedule();
  };

  const down = (event: PointerEvent) => {
    if (event.pointerType === "touch") hide();
  };
  const visibility = () => {
    if (document.visibilityState === "hidden") hide();
  };
  root.addEventListener("pointermove", move, { passive: true });
  root.addEventListener("pointerdown", down, { passive: true });
  root.addEventListener("pointerleave", hide);
  root.addEventListener("pointercancel", hide);
  document.addEventListener("visibilitychange", visibility);
  window.addEventListener("blur", hide);
  window.addEventListener("pagehide", hide);
  return () => {
    closed = true;
    root.removeEventListener("pointermove", move);
    root.removeEventListener("pointerdown", down);
    root.removeEventListener("pointerleave", hide);
    root.removeEventListener("pointercancel", hide);
    document.removeEventListener("visibilitychange", visibility);
    window.removeEventListener("blur", hide);
    window.removeEventListener("pagehide", hide);
    hide();
  };
}
