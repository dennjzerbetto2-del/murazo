import type { CanvasElement } from "@/types";
import { crossOriginRejection, jsonContentTypeRejection } from "@/lib/api-security";
import { adminOnlyRejection } from "@/lib/board-auth";
import { deleteBoard, getBoard, saveBoard } from "@/lib/db";
import { publishBoardEvent } from "@/lib/board-events";
import { isCanvasElement } from "@/lib/element-validation";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: Ctx) {
  const { id } = await params;
  const board = await getBoard(id);
  if (!board) return Response.json({ error: "Board non trovata" }, { status: 404 });
  return Response.json(board);
}

export async function PUT(request: Request, { params }: Ctx) {
  const csrf = crossOriginRejection(request);
  if (csrf) return csrf;
  const invalidType = jsonContentTypeRejection(request);
  if (invalidType) return invalidType;

  const forbidden = await adminOnlyRejection(request);
  if (forbidden) return forbidden;

  const { id } = await params;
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
