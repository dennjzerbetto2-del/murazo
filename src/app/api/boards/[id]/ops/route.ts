import { boardAccess } from "@/lib/google-access";
import { HISTORY_CLIENT_PREFIX } from "@/lib/board-history";
import { crossOriginRejection, jsonContentTypeRejection } from "@/lib/api-security";
import { boardPrincipalFromRequest } from "@/lib/board-auth";
import { applyBoardOps } from "@/lib/db";
import { isCanvasElement, isSafeElementId } from "@/lib/element-validation";
import { isBoardComment } from "@/lib/comment-validation";
import { publishBoardEvent } from "@/lib/board-events";
import type { BoardOp, BoardOpsResponse } from "@/types/sync";

type Ctx = { params: Promise<{ id: string }> };

const MAX_OPS = 500;
const MAX_ORDER = 5000;

function isBoardOp(value: unknown): value is BoardOp {
  if (!value || typeof value !== "object") return false;
  const op = value as Record<string, unknown>;

  switch (op.kind) {
    case "history": {
      if (!isSafeElementId(op.requestId)) return false;
      const before = op.before;
      const after = op.after;
      if (before === null) return isCanvasElement(after) && after.type === "sticky";
      if (after === null) return isCanvasElement(before) && before.type === "sticky";
      return (
        isCanvasElement(before) && isCanvasElement(after) &&
        before.id === after.id && before.type === after.type
      );
    }
    case "upsert":
      return isCanvasElement(op.element);
    case "delete":
      return typeof op.id === "string" && op.id.length > 0;
    case "order":
      return (
        Array.isArray(op.order) &&
        op.order.length <= MAX_ORDER &&
        op.order.every((id) => typeof id === "string")
      );
    case "move":
      return (
        isSafeElementId(op.id) &&
        (op.position === "front" || op.position === "back" ||
          ((op.position === "before" || op.position === "after") &&
            isSafeElementId(op.anchorId) && op.anchorId !== op.id))
      );
    case "title":
      return typeof op.title === "string" && op.title.length <= 500;
    case "timer":
      // il timer passa solo dall'endpoint dedicato, che usa l'orologio del server
      return false;
    case "comment_upsert":
      return (
        isBoardComment(op.comment) &&
        (op.deletedReplyIds === undefined ||
          (Array.isArray(op.deletedReplyIds) &&
            op.deletedReplyIds.length <= 200 &&
            op.deletedReplyIds.every(
              (id) => typeof id === "string" && id.length > 0 && id.length <= 64
            )))
      );
    case "comment_delete":
      return typeof op.id === "string" && op.id.length > 0 && op.id.length <= 64;
    default:
      return false;
  }
}

export async function POST(request: Request, { params }: Ctx) {
  const csrf = crossOriginRejection(request);
  if (csrf) return csrf;
  const invalidType = jsonContentTypeRejection(request);
  if (invalidType) return invalidType;

  const principal = await boardPrincipalFromRequest(request);
  if (!principal) {
    return Response.json(
      { error: "Serve un'identità ospite o amministratore per modificare la board" },
      { status: 401 }
    );
  }

  const { id } = await params;
  const access = await boardAccess(request, id);
  if (access.rejection) return access.rejection;
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object") {
    return Response.json({ error: "Payload non valido" }, { status: 400 });
  }
  if (JSON.stringify(body).length > 2_000_000) {
    return Response.json({ error: "Payload troppo grande" }, { status: 413 });
  }

  const { clientId, ops } = body as { clientId?: unknown; ops?: unknown };
  if (
    typeof clientId !== "string" || clientId.length === 0 || clientId.length > 100 ||
    clientId.startsWith(HISTORY_CLIENT_PREFIX)
  ) {
    return Response.json({ error: "clientId non valido" }, { status: 400 });
  }
  if (!Array.isArray(ops) || ops.length === 0 || ops.length > MAX_OPS) {
    return Response.json({ error: "Operazioni non valide" }, { status: 400 });
  }
  if (!ops.every(isBoardOp)) {
    return Response.json({ error: "Operazione non valida" }, { status: 400 });
  }

  const result = await applyBoardOps(id, clientId, ops, principal);
  if (result.status === "not-found") {
    return Response.json({ error: "Board non trovata" }, { status: 404 });
  }
  if (result.status === "forbidden") {
    return Response.json(
      { error: "Non puoi modificare gli elementi di un altro partecipante" },
      { status: 403 }
    );
  }

  for (const event of result.events) publishBoardEvent(id, event);

  const response: BoardOpsResponse = {
    ok: true,
    lastSeq: result.events.length > 0 ? result.events[result.events.length - 1].seq : 0,
    ...(result.historyResults.length ? { historyResults: result.historyResults } : {}),
  };
  return Response.json(response);
}
