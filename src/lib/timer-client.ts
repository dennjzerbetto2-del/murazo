import type { BoardTimer } from "@/types";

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

export async function startBoardTimer(
  boardId: string,
  token: string,
  durationMs: number,
  hideTexts: boolean
): Promise<BoardTimer> {
  const res = await fetch(`/api/boards/${boardId}/timer`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...adminAuth(token) },
    body: JSON.stringify({ durationMs, hideTexts }),
  });
  const data = await json<{ timer: BoardTimer }>(res);
  return data.timer;
}

export async function stopBoardTimer(boardId: string, token: string): Promise<void> {
  const res = await fetch(`/api/boards/${boardId}/timer`, {
    method: "DELETE",
    headers: adminAuth(token),
  });
  await json<{ ok: true }>(res);
}
