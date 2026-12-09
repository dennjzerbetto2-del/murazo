import { crossOriginRejection, jsonContentTypeRejection } from "@/lib/api-security";
import { applyBoardOps } from "@/lib/db";
import { isSafeImageSource } from "@/lib/image-source";
import { publishBoardEvent } from "@/lib/board-events";
import type { CanvasElement } from "@/types";
import type { BoardOp, BoardOpsResponse } from "@/types/sync";

type Ctx = { params: Promise<{ id: string }> };

const ELEMENT_TYPES = new Set(["sticky", "rect", "ellipse", "line", "frame", "image", "text"]);
const MAX_OPS = 500;
const MAX_ORDER = 5000;

function isElement(value: unknown): value is CanvasElement {
  if (!value || typeof value !== "object") return false;
  const el = value as Record<string, unknown>;
  return (
    typeof el.id === "string" &&
    el.id.length > 0 &&
    typeof el.type === "string" &&
    ELEMENT_TYPES.has(el.type) &&
    Number.isFinite(el.x) &&
    Number.isFinite(el.y) &&
    (el.type !== "image" || isSafeImageSource(el.src))
  );
}

function isBoardOp(value: unknown): value is BoardOp {
  if (!value || typeof value !== "object") return false;
  const op = value as Record<string, unknown>;

  switch (op.kind) {
    case "upsert":
      return isElement(op.element);
    case "delete":
      return typeof op.id === "string" && op.id.length > 0;
    case "order":
      return (
        Array.isArray(op.order) &&
        op.order.length <= MAX_ORDER &&
        op.order.every((id) => typeof id === "string")
      );
    case "title":
      return typeof op.title === "string" && op.title.length <= 500;
    default:
      return false;
  }
}

export async function POST(request: Request, { params }: Ctx) {
  const csrf = crossOriginRejection(request);
  if (csrf) return csrf;
  const invalidType = jsonContentTypeRejection(request);
  if (invalidType) return invalidType;

  const { id } = await params;
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object") {
    return Response.json({ error: "Payload non valido" }, { status: 400 });
  }
  if (JSON.stringify(body).length > 2_000_000) {
    return Response.json({ error: "Payload troppo grande" }, { status: 413 });
  }

  const { clientId, ops } = body as { clientId?: unknown; ops?: unknown };
  if (typeof clientId !== "string" || clientId.length === 0 || clientId.length > 100) {
    return Response.json({ error: "clientId non valido" }, { status: 400 });
  }
  if (!Array.isArray(ops) || ops.length === 0 || ops.length > MAX_OPS) {
    return Response.json({ error: "Operazioni non valide" }, { status: 400 });
  }
  if (!ops.every(isBoardOp)) {
    return Response.json({ error: "Operazione non valida" }, { status: 400 });
  }

  const events = applyBoardOps(id, clientId, ops);
  if (!events) return Response.json({ error: "Board non trovata" }, { status: 404 });

  for (const event of events) publishBoardEvent(id, event);

  const response: BoardOpsResponse = {
    ok: true,
    lastSeq: events.length > 0 ? events[events.length - 1].seq : 0,
  };
  return Response.json(response);
}
