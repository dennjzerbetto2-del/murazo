import type { BoardDetail, BoardSummary, CreatedSession, SessionInfo } from "@/types/api";

async function json<T>(res: Response): Promise<T> {
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`Richiesta fallita (${res.status}) ${text}`);
  }
  return (await res.json()) as T;
}

function adminAuth(token: string): HeadersInit {
  return { Authorization: `Bearer ${token}` };
}

export async function fetchBoards(token: string): Promise<BoardSummary[]> {
  const res = await fetch("/api/boards", { cache: "no-store", headers: adminAuth(token) });
  const data = await json<{ boards: BoardSummary[] }>(res);
  return data.boards;
}

export async function createBoard(token: string, title?: string): Promise<BoardDetail> {
  const res = await fetch("/api/boards", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...adminAuth(token) },
    body: JSON.stringify(title ? { title } : {}),
  });
  return json<BoardDetail>(res);
}

export class GoogleRequired extends Error {
  constructor(readonly clientId: string) {
    super("Accesso Google richiesto");
  }
}

export async function fetchBoard(id: string): Promise<BoardDetail | null> {
  const res = await fetch(`/api/boards/${id}`, { cache: "no-store" });
  if (res.status === 401) throw new GoogleRequired((await res.json()).googleClientId);
  if (res.status === 404) return null;
  return json<BoardDetail>(res);
}

export async function createBoardWithId(token: string, id: string, title?: string): Promise<BoardDetail> {
  const res = await fetch("/api/boards", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...adminAuth(token) },
    body: JSON.stringify({ id, title }),
  });
  return json<BoardDetail>(res);
}

export async function createBoardFromTemplate(
  token: string,
  templateId: string,
  title?: string
): Promise<BoardDetail> {
  const res = await fetch("/api/boards", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...adminAuth(token) },
    body: JSON.stringify({ templateId, title }),
  });
  return json<BoardDetail>(res);
}

export async function deleteBoard(token: string, id: string): Promise<void> {
  await fetch(`/api/boards/${id}`, { method: "DELETE", headers: adminAuth(token) });
}

export async function fetchSessions(boardId: string): Promise<SessionInfo[]> {
  const res = await fetch(`/api/boards/${boardId}/sessions`, { cache: "no-store" });
  const data = await json<{ sessions: SessionInfo[] }>(res);
  return data.sessions;
}

export async function createSession(
  boardId: string,
  name: string,
  avatar: string
): Promise<CreatedSession> {
  const res = await fetch(`/api/boards/${boardId}/sessions`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name, avatar }),
  });
  return json<CreatedSession>(res);
}

export async function renameSession(
  sessionId: string,
  token: string,
  name: string,
  avatar: string
): Promise<SessionInfo> {
  const res = await fetch(`/api/sessions/${sessionId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ name, avatar }),
  });
  return json<SessionInfo>(res);
}

export async function heartbeatSession(sessionId: string, token: string): Promise<void> {
  await fetch(`/api/sessions/${sessionId}`, {
    method: "PATCH",
    headers: { Authorization: `Bearer ${token}` },
  });
}

export async function leaveSession(sessionId: string, token: string): Promise<void> {
  await fetch(`/api/sessions/${sessionId}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${token}` },
  });
}
