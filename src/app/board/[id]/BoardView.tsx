"use client";

import GoogleAccess from "@/components/ui/GoogleAccess";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import CanvasBoard from "@/components/canvas/CanvasBoard";
import BoardCursors from "@/components/canvas/BoardCursors";
import Toolbar from "@/components/ui/Toolbar";
import PropertiesPanel from "@/components/ui/PropertiesPanel";
import BoardHeader from "@/components/ui/BoardHeader";
import BoardTimer from "@/components/ui/BoardTimer";
import BoardUndoControls from "@/components/ui/BoardUndoControls";
import FrameNavigator from "@/components/ui/FrameNavigator";
import CommentsLayer from "@/components/ui/CommentsLayer";
import NamePrompt from "@/components/ui/NamePrompt";
import { useBoardStore } from "@/store/useBoardStore";
import {
  createBoardWithId,
  createSession,
  GoogleRequired,
  fetchBoard,
  fetchSessions,
  heartbeatSession,
  leaveSession,
  renameSession,
} from "@/lib/boards-client";
import { checkAdminSession, clearAdminToken, readAdminToken } from "@/lib/admin-client";
import { ensureGuestIdentity } from "@/lib/guest-identity";
import { startBoardSync } from "@/lib/board-sync";
import { isOwnedByViewer } from "@/lib/ownership";
import { readStoredProfile, storeProfile, type StoredProfile } from "@/lib/session-profile";
import type { SessionInfo } from "@/types/api";

const HEARTBEAT_MS = 20_000;
const SESSIONS_POLL_MS = 10_000;

type Viewport = { x: number; y: number; scale: number };

function viewportKey(boardId: string): string {
  return `murazo:viewport:${boardId}`;
}

/** La viewport è locale: ogni utente mantiene pan e zoom indipendenti. */
function readLocalViewport(boardId: string): Viewport | undefined {
  try {
    const raw = localStorage.getItem(viewportKey(boardId));
    if (!raw) return undefined;
    const parsed = JSON.parse(raw) as Partial<Record<keyof Viewport, unknown>>;
    const x = Number(parsed.x);
    const y = Number(parsed.y);
    const scale = Number(parsed.scale);
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(scale) || scale <= 0) {
      return undefined;
    }
    return { x, y, scale };
  } catch {
    return undefined;
  }
}

function writeLocalViewport(boardId: string, viewport: Viewport) {
  try {
    localStorage.setItem(viewportKey(boardId), JSON.stringify(viewport));
  } catch {
    /* storage non disponibile: nessun problema */
  }
}

/** Identità admin (se il token salvato è valido) oppure ospite anonimo. */
async function resolveBoardIdentity(): Promise<{
  role: "admin" | "guest";
  guestId: string | null;
  token: string;
}> {
  const adminToken = readAdminToken();
  if (adminToken) {
    if (await checkAdminSession(adminToken)) {
      return { role: "admin", guestId: null, token: adminToken };
    }
    clearAdminToken();
  }

  const guest = await ensureGuestIdentity();
  return { role: "guest", guestId: guest.id, token: guest.token };
}

export default function BoardView({ boardId }: { boardId: string | null }) {
  const hydrateBoard = useBoardStore((s) => s.hydrateBoard);
  const setIdentity = useBoardStore((s) => s.setIdentity);
  const selectedIds = useBoardStore((s) => s.selectedIds);
  const removeElement = useBoardStore((s) => s.removeElement);

  const [googleId, setGoogleId] = useState<string | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [loadedBoardId, setLoadedBoardId] = useState<string | null>(null);
  const [sessions, setSessions] = useState<SessionInfo[]>([]);
  const [activeSession, setActiveSession] = useState<{
    boardId: string;
    id: string;
    token: string;
  } | null>(null);
  const currentSession = activeSession?.boardId === boardId ? activeSession : null;
  const sessionId = currentSession?.id ?? null;
  /** Id pubblico e token privato della sessione corrente. */
  const sessionRef = useRef<{ id: string; token: string } | null>(null);
  /** Token admin oppure token ospite, usato per le scritture sulla board. */
  const boardTokenRef = useRef<string | null>(null);
  const boardRevRef = useRef(0);
  const [profile, setProfile] = useState<StoredProfile>(() => readStoredProfile());
  const profileRef = useRef<StoredProfile>(profile);
  const hasName = Boolean(profile.name);

  /* ------------------------------- nome utente ---------------------------- */

  const handleNameSubmit = (value: string, avatar: string) => {
    const stored = storeProfile({ name: value, avatar });
    if (!stored.name) return;
    profileRef.current = stored;
    setProfile(stored);
  };

  const handleRename = (value: string, avatar: string) => {
    const stored = storeProfile({ name: value, avatar });
    if (!stored.name) return;
    profileRef.current = stored;
    setProfile(stored);

    const current = sessionRef.current;
    if (!current) return;
    setSessions((prev) =>
      prev.map((s) => (s.id === current.id ? { ...s, name: stored.name, avatar: stored.avatar } : s))
    );
    void renameSession(current.id, current.token, stored.name, stored.avatar).catch(() => {});
  };

  /* ----------------------------- caricamento ----------------------------- */

  useEffect(() => {
    if (!boardId) return;
    let cancelled = false;
    setGoogleId(null);
    setStatus("loading");
    setLoadedBoardId(null);
    boardRevRef.current = 0;

    (async () => {
      try {
        const identity = await resolveBoardIdentity();
        if (cancelled) return;

        setIdentity(identity.role, identity.guestId);
        boardTokenRef.current = identity.token;

        let board = await fetchBoard(boardId);
        if (!board) {
          // solo l'amministratore può creare una board: un ospite con un link
          // errato deve ricevere un errore, non una board vuota
          if (identity.role !== "admin") throw new Error("Board non trovata");
          board = await createBoardWithId(identity.token, boardId);
        }
        if (cancelled) return;

        hydrateBoard({
          id: board.id,
          title: board.title,
          viewport: readLocalViewport(boardId) ?? board.viewport,
          elements: board.elements,
          timer: board.timer,
          comments: board.comments ?? [],
        });
        boardRevRef.current = board.rev;
        setLoadedBoardId(boardId);
        setStatus("ready");
      } catch (error) {
        if (cancelled) return;
        if (error instanceof GoogleRequired) setGoogleId(error.clientId);
        else setStatus("error");
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [boardId, hydrateBoard, setIdentity]);

  /* -------------------------- sincronizzazione --------------------------- */

  useEffect(() => {
    if (!boardId || loadedBoardId !== boardId) return;
    const token = boardTokenRef.current;
    if (!token) return;
    return startBoardSync(boardId, boardRevRef.current, token);
  }, [boardId, loadedBoardId]);

  /* ------------------------------ viewport ------------------------------- */

  useEffect(() => {
    if (!boardId) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const unsubscribe = useBoardStore.subscribe((state, prev) => {
      if (state.viewport === prev.viewport) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        writeLocalViewport(boardId, useBoardStore.getState().viewport);
      }, 200);
    });
    return () => {
      unsubscribe();
      if (timer) {
        clearTimeout(timer);
        writeLocalViewport(boardId, useBoardStore.getState().viewport);
      }
    };
  }, [boardId]);

  /* ------------------------------ sessioni ------------------------------- */

  useEffect(() => {
    if (status !== "ready" || !boardId || loadedBoardId !== boardId || !hasName) return;

    let cancelled = false;
    const currentProfile = profileRef.current;
    if (!currentProfile.name) return;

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
        const created = await createSession(boardId, currentProfile.name, currentProfile.avatar);
        if (cancelled) {
          void leaveSession(created.session.id, created.token);
          return;
        }
        sessionRef.current = { id: created.session.id, token: created.token };
        setActiveSession({ boardId, id: created.session.id, token: created.token });
        await refresh();
      } catch {
        /* presenza non disponibile: la board resta usabile */
      }
    })();

    const heartbeat = setInterval(() => {
      const current = sessionRef.current;
      if (current) void heartbeatSession(current.id, current.token).catch(() => {});
    }, HEARTBEAT_MS);

    const poll = setInterval(() => void refresh(), SESSIONS_POLL_MS);

    const leave = () => {
      const current = sessionRef.current;
      if (current) void leaveSession(current.id, current.token).catch(() => {});
    };
    window.addEventListener("beforeunload", leave);

    return () => {
      cancelled = true;
      clearInterval(heartbeat);
      clearInterval(poll);
      window.removeEventListener("beforeunload", leave);
      leave();
      sessionRef.current = null;
    };
  }, [status, boardId, loadedBoardId, hasName]);

  /* ------------------------------ cancella ------------------------------- */

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key !== "Delete" && e.key !== "Backspace") return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) return;
      if (selectedIds.length === 0) return;
      e.preventDefault();
      const state = useBoardStore.getState();
      const removable = selectedIds.filter((elementId) => {
        const el = state.elements[elementId];
        return el ? isOwnedByViewer(el, state.role, state.guestId) : false;
      });
      if (removable.length === 0) return;
      removable.forEach((elementId) => removeElement(elementId));
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [selectedIds, removeElement]);

  /* -------------------------------- render -------------------------------- */

  if (googleId !== null) return <GoogleAccess clientId={googleId} />;

  if (status === "error") {
    return (
      <div className="w-screen h-screen flex flex-col items-center justify-center gap-3 bg-neutral-50 text-center px-6">
        <h1 className="text-lg font-semibold text-neutral-900">Board non disponibile</h1>
        <p className="text-sm text-neutral-600 max-w-sm">
          Non è stato possibile caricare questa board. Verifica il link e che il server sia attivo.
        </p>
        <Link href="/" className="mt-2 px-4 py-2 text-sm bg-neutral-900 text-white rounded-lg hover:bg-neutral-800 transition">
          Torna alla home
        </Link>
      </div>
    );
  }

  if (status === "loading" || loadedBoardId !== boardId) {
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
      {boardId && <BoardCursors boardId={boardId} session={currentSession} />}
      <FrameNavigator />
      {boardId && (
        <div className="absolute right-4 bottom-[max(1rem,env(safe-area-inset-bottom))] z-50">
          <BoardUndoControls boardId={boardId} />
        </div>
      )}
      <BoardHeader sessions={sessions} currentSessionId={sessionId} onRename={handleRename} />
      <Toolbar />
      <BoardTimer
        key={boardId ?? ""}
        boardId={boardId ?? ""}
        getToken={() => boardTokenRef.current ?? ""}
      />
      <PropertiesPanel />
      <CommentsLayer
        profile={profile}
        sessions={sessions}
        currentSessionId={sessionId}
      />
      {!hasName && <NamePrompt onSubmit={handleNameSubmit} />}
    </div>
  );
}
