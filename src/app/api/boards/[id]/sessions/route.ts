import { boardAccess } from "@/lib/google-access";
import { crossOriginRejection, jsonContentTypeRejection } from "@/lib/api-security";
import { boardExists, createSession, listActiveSessions } from "@/lib/db";
import { normalizeAvatar, normalizeName } from "@/lib/session-profile";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: Ctx) {
  void new URL(request.url);
  const { id } = await params;
  const access = await boardAccess(request, id);
  if (access.rejection) return access.rejection;
  if (!(await boardExists(id))) {
    return Response.json({ error: "Board non trovata" }, { status: 404 });
  }
  return Response.json({ sessions: await listActiveSessions(id) });
}

export async function POST(request: Request, { params }: Ctx) {
  const csrf = crossOriginRejection(request);
  if (csrf) return csrf;
  const invalidType = jsonContentTypeRejection(request);
  if (invalidType) return invalidType;

  const { id } = await params;
  const access = await boardAccess(request, id);
  if (access.rejection) return access.rejection;
  if (!(await boardExists(id))) {
    return Response.json({ error: "Board non trovata" }, { status: 404 });
  }

  const body = await request.json().catch(() => ({}));
  const name = normalizeName(typeof body?.name === "string" ? body.name : "");
  if (!name) {
    return Response.json({ error: "Inserisci un nome per entrare" }, { status: 400 });
  }
  const avatar = normalizeAvatar(typeof body?.avatar === "string" ? body.avatar : "");
  return Response.json(await createSession(id, name, avatar), { status: 201 });
}
