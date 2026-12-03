import type { CanvasElement } from "@/types";
import type { BoardDetail, BoardSummary, SessionInfo } from "@/types/api";

async function json<T>(res: Response): Promise<T> {
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`Richiesta fallita (${res.status}) ${text}`);
  }
  return (await res.json()) as T;
}

export async function fetchBoards(): Promise<BoardSummary[]> {
  const res = await fetch("/api/boards", { cache: "no-store" });
  const data = await json<{ boards: BoardSummary[] }>(res);
  return data.boards;
}

export async function createBoard(title?: string): Promise<BoardDetail> {
  const res = await fetch("/api/boards", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(title ? { title } : {}),
  });
  return json<BoardDetail>(res);
}

export async function fetchBoard(id: string): Promise<BoardDetail | null> {
  const res = await fetch(`/api/boards/${id}`, { cache: "no-store" });
  if (res.status === 404) return null;
  return json<BoardDetail>(res);
}

export async function createBoardWithId(id: string, title?: string): Promise<BoardDetail> {
  const res = await fetch("/api/boards", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id, title }),
  });
  return json<BoardDetail>(res);
}

export async function saveBoard(
  id: string,
  payload: {
    title?: string;
    viewport?: { x: number; y: number; scale: number };
    elements?: CanvasElement[];
  }
): Promise<number> {
  const res = await fetch(`/api/boards/${id}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = await json<{ ok: boolean; updatedAt: number }>(res);
  return data.updatedAt;
}

/** Salvataggio "fire and forget" usato quando la pagina viene chiusa. */
export function saveBoardKeepalive(
  id: string,
  payload: {
    title?: string;
    viewport?: { x: number; y: number; scale: number };
    elements?: CanvasElement[];
  }
): void {
  try {
    void fetch(`/api/boards/${id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      keepalive: true,
    }).catch(() => {});
  } catch {
    /* pagina in chiusura: nulla da fare */
  }
}

export async function deleteBoard(id: string): Promise<void> {
  await fetch(`/api/boards/${id}`, { method: "DELETE" });
}

export async function fetchSessions(boardId: string): Promise<SessionInfo[]> {
  const res = await fetch(`/api/boards/${boardId}/sessions`, { cache: "no-store" });
  const data = await json<{ sessions: SessionInfo[] }>(res);
  return data.sessions;
}

export async function createSession(boardId: string, name?: string): Promise<SessionInfo> {
  const res = await fetch(`/api/boards/${boardId}/sessions`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(name ? { name } : {}),
  });
  return json<SessionInfo>(res);
}

export async function heartbeatSession(sessionId: string): Promise<void> {
  await fetch(`/api/sessions/${sessionId}`, { method: "PATCH" });
}

export async function leaveSession(sessionId: string): Promise<void> {
  await fetch(`/api/sessions/${sessionId}`, { method: "DELETE" });
}
