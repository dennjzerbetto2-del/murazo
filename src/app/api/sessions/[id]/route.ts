import { crossOriginRejection, jsonContentTypeRejection } from "@/lib/api-security";
import { invalidateBoardCursorProfile, revokeBoardCursor } from "@/lib/board-cursor-presence";
import { deleteSession, touchSession } from "@/lib/db";
import { normalizeAvatar, normalizeName } from "@/lib/session-profile";
import { sessionTokenFromRequest } from "@/lib/session-token";

type Ctx = { params: Promise<{ id: string }> };

/** Heartbeat della sessione e, se presenti, aggiornamento di nome e avatar. */
export async function PATCH(request: Request, { params }: Ctx) {
  const csrf = crossOriginRejection(request);
  if (csrf) return csrf;
  const invalidType = jsonContentTypeRejection(request);
  if (invalidType) return invalidType;

  const { id } = await params;
  const token = sessionTokenFromRequest(request);

  const body = await request.json().catch(() => ({}));
  const updates: { name?: string; avatar?: string } = {};

  if (typeof body?.name === "string") {
    const name = normalizeName(body.name);
    if (!name) {
      return Response.json({ error: "Il nome non può essere vuoto" }, { status: 400 });
    }
    updates.name = name;
  }
  if (typeof body?.avatar === "string") {
    updates.avatar = normalizeAvatar(body.avatar);
  }

  const session = await touchSession(id, token, updates);
  if (!session) return Response.json({ error: "Sessione non trovata" }, { status: 404 });
  if (updates.name !== undefined) invalidateBoardCursorProfile(id);
  return Response.json(session);
}

/** Uscita dalla board. */
export async function DELETE(request: Request, { params }: Ctx) {
  const csrf = crossOriginRejection(request);
  if (csrf) return csrf;

  const { id } = await params;
  const token = sessionTokenFromRequest(request);
  const boardId = await deleteSession(id, token);
  if (boardId !== null) revokeBoardCursor(boardId, id);
  return Response.json({ ok: true });
}
