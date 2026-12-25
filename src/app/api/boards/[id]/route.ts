import { boardAccess, googleClientId } from "@/lib/google-access";
import type { CanvasElement } from "@/types";
import { crossOriginRejection, jsonContentTypeRejection } from "@/lib/api-security";
import { adminOnlyRejection } from "@/lib/board-auth";
import { deleteBoard, getBoard, saveBoard, setGoogleOnly } from "@/lib/db";
import { accessEvents, publishBoardEvent } from "@/lib/board-events";
import { isCanvasElement } from "@/lib/element-validation";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: Ctx) {
  const { id } = await params;
  const access = await boardAccess(request, id);
  if (access.rejection) return access.rejection;
  const board = await getBoard(id);
  if (!board) return Response.json({ error: "Board non trovata" }, { status: 404 });
  return Response.json(board);
}

export async function PATCH(request: Request, { params }: Ctx) {
  const rejection = crossOriginRejection(request) ?? jsonContentTypeRejection(request) ?? await adminOnlyRejection(request);
  if (rejection) return rejection;
  const { id } = await params;
  const body = await request.json().catch(() => null);
  if (typeof body?.googleOnly !== "boolean") {
    return Response.json({ error: "Accesso non valido" }, { status: 400 });
  }
  if (body.googleOnly && !googleClientId()) {
    return Response.json({ error: "Configura MURAZO_GOOGLE_CLIENT_ID sul server per attivare Google." }, { status: 503 });
  }
  if (!(await setGoogleOnly(id, body.googleOnly))) {
    return Response.json({ error: "Board non trovata" }, { status: 404 });
  }
  if (body.googleOnly) accessEvents.dispatchEvent(new Event(id));
  return Response.json({ googleOnly: body.googleOnly });
}

export async function PUT(request: Request, { params }: Ctx) {
  const csrf = crossOriginRejection(request);
  if (csrf) return csrf;
  const invalidType = jsonContentTypeRejection(request);
  if (invalidType) return invalidType;

  const forbidden = await adminOnlyRejection(request);
  if (forbidden) return forbidden;

  const { id } = await params;
  const access = await boardAccess(request, id);
  if (access.rejection) return access.rejection;
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object") {
    return Response.json({ error: "Payload non valido" }, { status: 400 });
  }

  const elements = Array.isArray(body.elements) ? (body.elements as CanvasElement[]) : undefined;
  if (elements && !elements.every(isCanvasElement)) {
    return Response.json({ error: "Elementi non validi" }, { status: 400 });
  }

  const viewport =
    body.viewport && typeof body.viewport === "object"
      ? {
          x: Number(body.viewport.x) || 0,
          y: Number(body.viewport.y) || 0,
          scale: Number(body.viewport.scale) || 1,
        }
      : undefined;

  const saved = await saveBoard(id, {
    title: typeof body.title === "string" ? body.title : undefined,
    viewport,
    elements,
  });

  if (!saved) return Response.json({ error: "Board non trovata" }, { status: 404 });
  if (saved.event) publishBoardEvent(id, saved.event);
  return Response.json({ ok: true, updatedAt: saved.updatedAt });
}

export async function DELETE(request: Request, { params }: Ctx) {
  const csrf = crossOriginRejection(request);
  if (csrf) return csrf;

  const forbidden = await adminOnlyRejection(request);
  if (forbidden) return forbidden;

  const { id } = await params;
  const removed = await deleteBoard(id);
  if (!removed) return Response.json({ error: "Board non trovata" }, { status: 404 });
  return Response.json({ ok: true });
}
