import type { CanvasElement } from "@/types";
import { crossOriginRejection, jsonContentTypeRejection } from "@/lib/api-security";
import { deleteBoard, getBoard, saveBoard } from "@/lib/db";
import { isSafeImageSource } from "@/lib/image-source";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: Ctx) {
  const { id } = await params;
  const board = getBoard(id);
  if (!board) return Response.json({ error: "Board non trovata" }, { status: 404 });
  return Response.json(board);
}

export async function PUT(request: Request, { params }: Ctx) {
  const csrf = crossOriginRejection(request);
  if (csrf) return csrf;
  const invalidType = jsonContentTypeRejection(request);
  if (invalidType) return invalidType;

  const { id } = await params;
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object") {
    return Response.json({ error: "Payload non valido" }, { status: 400 });
  }

  const elements = Array.isArray(body.elements) ? (body.elements as CanvasElement[]) : undefined;
  if (elements?.some((el) => el?.type === "image" && !isSafeImageSource(el.src))) {
    return Response.json({ error: "Sorgente immagine non valida" }, { status: 400 });
  }

  const viewport =
    body.viewport && typeof body.viewport === "object"
      ? {
          x: Number(body.viewport.x) || 0,
          y: Number(body.viewport.y) || 0,
          scale: Number(body.viewport.scale) || 1,
        }
      : undefined;

  const saved = saveBoard(id, {
    title: typeof body.title === "string" ? body.title : undefined,
    viewport,
    elements,
  });

  if (!saved) return Response.json({ error: "Board non trovata" }, { status: 404 });
  return Response.json({ ok: true, updatedAt: saved.updatedAt });
}

export async function DELETE(request: Request, { params }: Ctx) {
  const csrf = crossOriginRejection(request);
  if (csrf) return csrf;

  const { id } = await params;
  const removed = deleteBoard(id);
  if (!removed) return Response.json({ error: "Board non trovata" }, { status: 404 });
  return Response.json({ ok: true });
}
