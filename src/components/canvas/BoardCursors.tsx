"use client";

import { useEffect, useRef, useState } from "react";
import { cursorPointToScreen, listenToBoardCursors, startBoardCursorReporting, type CursorSessionCredentials } from "@/lib/board-cursor-client";
import { CURSOR_TTL_MS, type CursorEvent } from "@/lib/board-cursor-protocol";
import { useBoardStore } from "@/store/useBoardStore";

type VisibleCursor = Extract<CursorEvent, { kind: "move" }> & { expiresAt: number };
type ScopedCursors = { boardId: string; byId: Map<string, VisibleCursor> };

interface BoardCursorsProps {
  boardId: string;
  session: CursorSessionCredentials | null;
}

export default function BoardCursors({ boardId, session }: BoardCursorsProps) {
  const overlay = useRef<HTMLDivElement>(null);
  const viewport = useBoardStore((state) => state.viewport);
  const [cursors, setCursors] = useState<ScopedCursors | null>(null);
  const sessionId = session?.id;
  const token = session?.token;

  useEffect(() => {
    const element = overlay.current;
    const root = element?.parentElement;
    if (!root || !sessionId || !token) return;
    return startBoardCursorReporting(root, boardId, { id: sessionId, token }, () => useBoardStore.getState().viewport);
  }, [boardId, sessionId, token]);

  useEffect(() => {
    const unsubscribe = listenToBoardCursors(boardId, (event) => {
      if (event.sessionId === sessionId) return;
      setCursors((state) => {
        const previous = state?.boardId === boardId ? state.byId : new Map<string, VisibleCursor>();
        if (event.kind === "leave" && !previous.has(event.sessionId)) return state;
        const byId = new Map(previous);
        if (event.kind === "leave") byId.delete(event.sessionId);
        else byId.set(event.sessionId, { ...event, expiresAt: Date.now() + CURSOR_TTL_MS });
        return { boardId, byId };
      });
    });
    const prune = setInterval(() => {
      const now = Date.now();
      setCursors((state) => {
        if (state?.boardId !== boardId) return state;
        const expired = [...state.byId].filter(([, cursor]) => cursor.expiresAt <= now);
        if (!expired.length) return state;
        const byId = new Map(state.byId);
        for (const [id] of expired) byId.delete(id);
        return { boardId, byId };
      });
    }, 1_000);
    return () => {
      clearInterval(prune);
      unsubscribe();
    };
  }, [boardId, sessionId]);

  return (
    <div ref={overlay} className="pointer-events-none absolute inset-0 z-30 overflow-hidden" aria-hidden="true">
      {cursors?.boardId === boardId && [...cursors.byId.values()].filter((cursor) => cursor.sessionId !== sessionId).map((cursor) => {
        const { x, y } = cursorPointToScreen(cursor.point, viewport);
        return (
          <div key={cursor.sessionId} className="absolute left-0 top-0" style={{ transform: `translate(${x}px, ${y}px)` }}>
            <svg width="16" height="19" viewBox="0 0 16 19" className="drop-shadow-sm">
              <path d="M1 1L14 10L8 11L5 17L1 1Z" fill={cursor.color} stroke="white" strokeWidth="1.25" />
            </svg>
            <span className="absolute left-4 top-3 max-w-36 truncate rounded border-l-2 bg-white/95 px-1.5 py-0.5 text-[11px] leading-none font-medium text-neutral-800 shadow-sm"
              style={{ borderColor: cursor.color }}>
              {cursor.name}
            </span>
          </div>
        );
      })}
    </div>
  );
}
