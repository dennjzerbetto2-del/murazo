import { boardAccess } from "@/lib/google-access";
import type { CanvasElement } from "@/types";
import { crossOriginRejection, jsonContentTypeRejection } from "@/lib/api-security";
import { adminOnlyRejection } from "@/lib/board-auth";
import { createTemplate, getBoard, listTemplates } from "@/lib/db";
import { isCanvasElement } from "@/lib/element-validation";

export async function GET(request: Request) {
  // riferimento esplicito alla request: la risposta è sempre dinamica
  void new URL(request.url);
  return Response.json({ templates: await listTemplates() });
}

export async function POST(request: Request) {
  const csrf = crossOriginRejection(request);
  if (csrf) return csrf;
  const invalidType = jsonContentTypeRejection(request);
  if (invalidType) return invalidType;

  // salvare un template modifica un asset condiviso: solo l'amministratore
  const forbidden = await adminOnlyRejection(request);
  if (forbidden) return forbidden;

  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object") {
    return Response.json({ error: "Payload non valido" }, { status: 400 });
  }

  let elements: CanvasElement[] = [];
  let defaultTitle = "Template senza titolo";

  if (typeof body.boardId === "string" && body.boardId.trim()) {
    const access = await boardAccess(request, body.boardId);
    if (access.rejection) return access.rejection;
    const board = await getBoard(body.boardId);
    if (!board) return Response.json({ error: "Board non trovata" }, { status: 404 });
    elements = board.elements;
    defaultTitle = board.title;
  } else if (Array.isArray(body.elements)) {
    if (!body.elements.every(isCanvasElement)) {
      return Response.json({ error: "Elementi non validi" }, { status: 400 });
    }
    elements = body.elements as CanvasElement[];
  } else {
    return Response.json({ error: "Elementi mancanti" }, { status: 400 });
  }

  // vale anche per gli elementi letti da una board (dati storici compresi)
  if (!elements.every(isCanvasElement)) {
    return Response.json({ error: "Elementi non validi" }, { status: 400 });
  }

  const title =
    typeof body.title === "string" && body.title.trim().length > 0 ? body.title.trim() : defaultTitle;

  return Response.json(await createTemplate(title, elements), { status: 201 });
}
