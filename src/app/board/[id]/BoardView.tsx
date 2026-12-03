"use client";

import { useEffect, useRef, useState } from "react";
import CanvasBoard from "@/components/canvas/CanvasBoard";
import Toolbar from "@/components/ui/Toolbar";
import PropertiesPanel from "@/components/ui/PropertiesPanel";
import BoardHeader from "@/components/ui/BoardHeader";
import { useBoardStore } from "@/store/useBoardStore";
import {
  createBoardWithId,
  createSession,
  fetchBoard,
  fetchSessions,
  heartbeatSession,
  leaveSession,
  saveBoard,
  saveBoardKeepalive,
} from "@/lib/boards-client";
import type { CanvasElement } from "@/types";
import type { SessionInfo } from "@/types/api";

const NAME_KEY = "murazo:session-name";
const HEARTBEAT_MS = 20_000;
const SESSIONS_POLL_MS = 10_000;
const AUTOSAVE_MS = 700;

function readLocalName(): string | undefined {
  try {
    return sessionStorage.getItem(NAME_KEY) ?? undefined;
  } catch {
    return undefined;
  }
}

function writeLocalName(name: string) {
  try {
    sessionStorage.setItem(NAME_KEY, name);
  } catch {
    /* storage non disponibile: nessun problema */
  }
}

function currentElements(): CanvasElement[] {
  const { elements, order } = useBoardStore.getState();
  return order.map((id) => elements[id]).filter(Boolean);
}

export default function BoardView({ boardId }: { boardId: string | null }) {
  const hydrateBoard = useBoardStore((s) => s.hydrateBoard);
  const selectedIds = useBoardStore((s) => s.selectedIds);
  const removeElement = useBoardStore((s) => s.removeElement);

  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [sessions, setSessions] = useState<SessionInfo[]>([]);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const sessionIdRef = useRef<string | null>(null);

  /* ----------------------------- caricamento ----------------------------- */

  useEffect(() => {
    if (!boardId) return;
    let cancelled = false;
    setStatus("loading");

    (async () => {
      try {
        let board = await fetchBoard(boardId);
        if (!board) board = await createBoardWithId(boardId);
        if (cancelled) return;

        hydrateBoard({
          id: board.id,
          title: board.title,
          viewport: board.viewport,
          elements: board.elements,
        });
        setStatus("ready");
      } catch {
        if (!cancelled) setStatus("error");
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [boardId, hydrateBoard]);

  /* ------------------------------ autosave ------------------------------- */

  useEffect(() => {
    if (status !== "ready" || !boardId) return;

    let timer: ReturnType<typeof setTimeout> | null = null;
    let inFlight = false;
    let dirty = false;

    const push = async () => {
      if (inFlight) {
        dirty = true;
        return;
      }
      inFlight = true;
      dirty = false;

      const state = useBoardStore.getState();
      state.setSaveStatus("saving");
      try {
        const updatedAt = await saveBoard(boardId, {
          title: state.boardTitle,
          viewport: state.viewport,
          elements: currentElements(),
        });
        useBoardStore.getState().markSaved(updatedAt);
      } catch {
        useBoardStore.getState().setSaveStatus("error");
      } finally {
        inFlight = false;
        if (dirty) {
          dirty = false;
          void push();
        }
      }
    };

    const unsubscribe = useBoardStore.subscribe((state, prev) => {
      const changed =
        state.elements !== prev.elements ||
        state.order !== prev.order ||
        state.viewport !== prev.viewport ||
        state.boardTitle !== prev.boardTitle;
      if (!changed) return;

      useBoardStore.getState().setSaveStatus("saving");
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        void push();
      }, AUTOSAVE_MS);
    });

    // salvataggio immediato quando la pagina viene chiusa o si cambia route
    const flush = () => {
      if (!timer) return;
      clearTimeout(timer);
      timer = null;
      const state = useBoardStore.getState();
      saveBoardKeepalive(boardId, {
        title: state.boardTitle,
        viewport: state.viewport,
        elements: currentElements(),
      });
    };

    window.addEventListener("pagehide", flush);

    return () => {
      window.removeEventListener("pagehide", flush);
      unsubscribe();
      flush();
    };
  }, [status, boardId]);

  /* ------------------------------ sessioni ------------------------------- */

  useEffect(() => {
    if (status !== "ready" || !boardId) return;

    let cancelled = false;

    const refresh = async () => {
      try {
        const list = await fetchSessions(boardId);
        if (!cancelled) setSessions(list);
      } catch {
        /* rete momentaneamente assente */
      }
    };

    (async () => {
      try {
        const session = await createSession(boardId, readLocalName());
        if (cancelled) {
          void leaveSession(session.id);
          return;
        }
        writeLocalName(session.name);
        sessionIdRef.current = session.id;
        setSessionId(session.id);
        await refresh();
      } catch {
        /* presenza non disponibile: la board resta usabile */
      }
    })();

    const heartbeat = setInterval(() => {
      const current = sessionIdRef.current;
      if (current) void heartbeatSession(current).catch(() => {});
    }, HEARTBEAT_MS);

    const poll = setInterval(() => void refresh(), SESSIONS_POLL_MS);

    const leave = () => {
      const current = sessionIdRef.current;
      if (current) void leaveSession(current).catch(() => {});
    };
    window.addEventListener("beforeunload", leave);

    return () => {
      cancelled = true;
      clearInterval(heartbeat);
      clearInterval(poll);
      window.removeEventListener("beforeunload", leave);
      leave();
      sessionIdRef.current = null;
    };
  }, [status, boardId]);

  /* ------------------------------ cancella ------------------------------- */

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key !== "Delete" && e.key !== "Backspace") return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) return;
      if (selectedIds.length === 0) return;
      e.preventDefault();
      selectedIds.forEach((elementId) => removeElement(elementId));
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [selectedIds, removeElement]);

  /* -------------------------------- render -------------------------------- */

  if (status === "error") {
    return (
      <div className="w-screen h-screen flex flex-col items-center justify-center gap-3 bg-neutral-50 text-center px-6">
        <h1 className="text-lg font-semibold text-neutral-900">Board non disponibile</h1>
        <p className="text-sm text-neutral-600 max-w-sm">
          Non è stato possibile caricare questa board. Verifica che il server sia attivo e riprova.
        </p>
        <a href="/" className="mt-2 px-4 py-2 text-sm bg-neutral-900 text-white rounded-lg hover:bg-neutral-800 transition">
          Torna alle board
        </a>
      </div>
    );
  }

  if (status === "loading") {
    return (
      <div className="w-screen h-screen flex items-center justify-center bg-neutral-50">
        <div className="flex flex-col items-center gap-3">
          <div className="w-6 h-6 rounded-full border-2 border-neutral-300 border-t-neutral-900 animate-spin" />
          <p className="text-sm text-neutral-500">Caricamento board…</p>
        </div>
      </div>
    );
  }

  return (
    <div className="relative w-screen h-screen overflow-hidden">
      <CanvasBoard />
      <BoardHeader sessions={sessions} currentSessionId={sessionId} />
      <Toolbar />
      <PropertiesPanel />
    </div>
  );
}
