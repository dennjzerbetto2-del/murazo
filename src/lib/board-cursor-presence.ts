import { CURSOR_TTL_MS, type CursorEvent, type CursorPoint } from "@/lib/board-cursor-protocol";

import { getOwnedActiveSession } from "@/lib/db";
import { hashSessionToken, sessionTokenMatches } from "@/lib/session-token";

type Listener = (event: CursorEvent) => void;

interface CursorSession {
  id: string;
  boardId: string;
  name: string;
  color: string;
}

interface Entry {
  boardId: string;
  seq: number;
  updatedAt: number;
  lastMoveAt: number | null;
  revoked: boolean;
  position: Extract<CursorEvent, { kind: "move" }> | null;
}

interface CursorState {
  listeners: Map<string, Set<Listener>>;
  entries: Map<string, Entry>;
  auth: Map<string, { session: CursorSession; hash: string; validUntil: number }>;
  sweep: ReturnType<typeof setInterval> | null;
}

declare global {
  // Condivide il fan-out con le route Next caricate in bundle distinti.
  var __murazoCursorState: CursorState | undefined;
}

const MIN_MOVE_INTERVAL_MS = 100;
const AUTH_CACHE_MS = 1_500;
const TRACK_STATE_MS = 60_000;
const MAX_TRACKED_SESSIONS = 1_000;
const MAX_VISIBLE_PER_BOARD = 100;

function getState(): CursorState {
  return globalThis.__murazoCursorState ??= {
    listeners: new Map(),
    entries: new Map(),
    auth: new Map(),
    sweep: null,
  };
}

function send(listener: Listener, event: CursorEvent) {
  try {
    listener(event);
  } catch {
    // Un ascoltatore lento non blocca gli altri.
  }
}

function emit(state: CursorState, boardId: string, event: CursorEvent) {
  for (const listener of state.listeners.get(boardId) ?? []) send(listener, event);
}

function hide(state: CursorState, id: string, entry: Entry) {
  if (!entry.position) return;
  entry.position = null;
  emit(state, entry.boardId, { kind: "leave", sessionId: id });
}

export function expireBoardCursors(now = Date.now()) {
  const state = getState();
  for (const [id, entry] of state.entries) {
    if (entry.lastMoveAt !== null && now - entry.lastMoveAt >= CURSOR_TTL_MS) hide(state, id, entry);
    if (now - entry.updatedAt >= TRACK_STATE_MS) state.entries.delete(id);
  }
  for (const [id, entry] of state.auth) if (now >= entry.validUntil) state.auth.delete(id);
  if (state.entries.size === 0 && state.auth.size === 0 && state.sweep) {
    clearInterval(state.sweep);
    state.sweep = null;
  }
}

function scheduleSweep(state: CursorState) {
  if (state.sweep) return;
  state.sweep = setInterval(expireBoardCursors, 1_000);
  state.sweep.unref();
}

/**
 * Memorizza per poco solo credenziali verificate: niente letture DB a ogni movimento.
 * Il token di presenza non cambia; la cache non supera né l'heartbeat né la revoca.
 */
export async function authenticateBoardCursor(boardId: string, id: string, token: string): Promise<CursorSession | null> {
  const state = getState();
  if (state.entries.get(id)?.revoked) return null;
  const cached = state.auth.get(id);
  if (cached && Date.now() < cached.validUntil) {
    return cached.session.boardId === boardId && sessionTokenMatches(cached.hash, token) ? cached.session : null;
  }
  const session = await getOwnedActiveSession(boardId, id, token);
  const now = Date.now();
  if (!session || session.expiresAt <= now || state.entries.get(id)?.revoked) return null;
  if (state.auth.size < MAX_TRACKED_SESSIONS || state.auth.has(id)) {
    state.auth.set(id, {
      session,
      hash: hashSessionToken(token),
      validUntil: Math.min(now + AUTH_CACHE_MS, session.expiresAt),
    });
    scheduleSweep(state);
  }
  return session;
}

export function invalidateBoardCursorProfile(id: string) {
  getState().auth.delete(id);
}

/** Registra un ascoltatore e invia solo le posizioni ancora attive, mai una cronologia. */
export function subscribeBoardCursors(boardId: string, listener: Listener): () => void {
  expireBoardCursors();
  const state = getState();
  const subscriptions = state.listeners.get(boardId) ?? new Set<Listener>();
  subscriptions.add(listener);
  state.listeners.set(boardId, subscriptions);
  for (const entry of state.entries.values()) {
    if (entry.boardId === boardId && entry.position) send(listener, entry.position);
  }
  return () => {
    subscriptions.delete(listener);
    if (subscriptions.size === 0) state.listeners.delete(boardId);
  };
}

/** Chiamare solo dopo la verifica della credenziale della sessione lato server. */
export function updateBoardCursor(session: CursorSession, seq: number, point: CursorPoint | null) {
  const state = getState();
  const now = Date.now();
  let entry = state.entries.get(session.id);
  if (entry?.revoked || (entry && seq <= entry.seq)) return;

  if (!entry) {
    if (state.entries.size >= MAX_TRACKED_SESSIONS) {
      expireBoardCursors(now);
      if (state.entries.size >= MAX_TRACKED_SESSIONS) return;
    }
    entry = {
      boardId: session.boardId,
      seq: 0,
      updatedAt: now,
      lastMoveAt: null,
      revoked: false,
      position: null,
    };
    state.entries.set(session.id, entry);
    scheduleSweep(state);
  }
  entry.seq = seq;
  if (point && entry.lastMoveAt !== null && now - entry.lastMoveAt < MIN_MOVE_INTERVAL_MS) return;
  if (point && !entry.position) {
    let count = 0;
    for (const other of state.entries.values()) {
      if (other.boardId === session.boardId && other.position && ++count >= MAX_VISIBLE_PER_BOARD) return;
    }
  }
  entry.updatedAt = now;
  if (!point) {
    hide(state, session.id, entry);
    return;
  }
  entry.lastMoveAt = now;
  entry.position = { kind: "move", sessionId: session.id, name: session.name, color: session.color, point };
  emit(state, session.boardId, entry.position);
}

/** Una sessione rimossa non può ricomparire per un aggiornamento già in volo. */
export function revokeBoardCursor(boardId: string, sessionId: string) {
  const state = getState();
  state.auth.delete(sessionId);
  let entry = state.entries.get(sessionId);
  if (!entry) {
    if (state.entries.size >= MAX_TRACKED_SESSIONS) return;
    entry = { boardId, seq: 0, updatedAt: Date.now(), lastMoveAt: null, revoked: true, position: null };
    state.entries.set(sessionId, entry);
    scheduleSweep(state);
  }
  entry.revoked = true;
  entry.updatedAt = Date.now();
  hide(state, sessionId, entry);
}
