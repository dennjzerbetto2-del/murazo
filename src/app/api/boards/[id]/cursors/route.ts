import { boardAccess } from "@/lib/google-access";
import { crossOriginRejection, jsonContentTypeRejection } from "@/lib/api-security";
import { authenticateBoardCursor, updateBoardCursor } from "@/lib/board-cursor-presence";
import { isCursorPoint, isCursorSessionId } from "@/lib/board-cursor-protocol";
import { sessionTokenFromRequest } from "@/lib/session-token";

type Ctx = { params: Promise<{ id: string }> };
const MAX_BODY_BYTES = 512;

async function readCursorUpdate(request: Request): Promise<unknown> {
  if (Number(request.headers.get("content-length")) > MAX_BODY_BYTES || !request.body) return null;
  const reader = request.body.getReader();
  const bytes = new Uint8Array(MAX_BODY_BYTES);
  let length = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return JSON.parse(new TextDecoder().decode(bytes.subarray(0, length)));
      if (length + value.byteLength > MAX_BODY_BYTES) {
        void reader.cancel().catch(() => {});
        return null;
      }
      bytes.set(value, length);
      length += value.byteLength;
    }
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}

export async function POST(request: Request, { params }: Ctx) {
  const csrf = crossOriginRejection(request);
  if (csrf) return csrf;
  const invalidType = jsonContentTypeRejection(request);
  if (invalidType) return invalidType;

  const token = sessionTokenFromRequest(request);
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) {
    return Response.json({ error: "Serve una sessione attiva" }, { status: 401 });
  }
  const body = await readCursorUpdate(request);
  if (!body || typeof body !== "object") return Response.json({ error: "Cursore non valido" }, { status: 400 });
  const { sessionId, seq, point } = body as Record<string, unknown>;
  if (!isCursorSessionId(sessionId) || typeof seq !== "number" || !Number.isSafeInteger(seq) ||
      seq <= 0 || (point !== null && !isCursorPoint(point))) {
    return Response.json({ error: "Cursore non valido" }, { status: 400 });
  }
  const { id } = await params;
  const access = await boardAccess(request, id);
  if (access.rejection) return access.rejection;
  const session = await authenticateBoardCursor(id, sessionId, token);
  if (!session) return Response.json({ error: "Sessione non trovata" }, { status: 404 });

  updateBoardCursor(session, seq, point);
  return new Response(null, { status: 204 });
}
