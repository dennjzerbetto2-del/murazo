import { boardAccess, googleClientId } from "@/lib/google-access";
import { nanoid } from "nanoid";
import { crossOriginRejection, jsonContentTypeRejection } from "@/lib/api-security";
import { adminOnlyRejection } from "@/lib/board-auth";
import { boardExists, createBoard, createBoardFromTemplate, getBoard, listBoards } from "@/lib/db";

export async function GET(request: Request) {
  const forbidden = await adminOnlyRejection(request);
  if (forbidden) return forbidden;

  // riferimento esplicito alla request: la risposta è sempre dinamica
  void new URL(request.url);
  return Response.json({ boards: await listBoards(), googleConfigured: Boolean(googleClientId()) });
}

export async function POST(request: Request) {
  const csrf = crossOriginRejection(request);
  if (csrf) return csrf;
  const invalidType = jsonContentTypeRejection(request);
  if (invalidType) return invalidType;

  const forbidden = await adminOnlyRejection(request);
  if (forbidden) return forbidden;

  const body = await request.json().catch(() => ({}));
  const rawId = typeof body?.id === "string" ? body.id.trim() : "";
  const id = rawId || nanoid();
  const title =
    typeof body?.title === "string" && body.title.trim().length > 0
      ? body.title.trim()
      : "Board senza titolo";

  if (await boardExists(id)) {
    const access = await boardAccess(request, id);
    if (access.rejection) return access.rejection;
    return Response.json(await getBoard(id));
  }

  const templateId = typeof body?.templateId === "string" ? body.templateId.trim() : "";
  if (templateId) {
    const board = await createBoardFromTemplate(
      templateId,
      typeof body.title === "string" ? body.title : undefined,
      id
    );
    if (!board) return Response.json({ error: "Template non trovato" }, { status: 404 });
    return Response.json(board, { status: 201 });
  }

  return Response.json(await createBoard(title, id), { status: 201 });
}
