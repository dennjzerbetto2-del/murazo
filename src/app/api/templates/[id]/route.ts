import { crossOriginRejection, jsonContentTypeRejection } from "@/lib/api-security";
import { adminOnlyRejection } from "@/lib/board-auth";
import { deleteTemplate, getTemplate, renameTemplate } from "@/lib/db";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: Ctx) {
  const { id } = await params;
  const template = await getTemplate(id);
  if (!template) return Response.json({ error: "Template non trovato" }, { status: 404 });
  return Response.json(template);
}

export async function PATCH(request: Request, { params }: Ctx) {
  const csrf = crossOriginRejection(request);
  if (csrf) return csrf;
  const invalidType = jsonContentTypeRejection(request);
  if (invalidType) return invalidType;

  const forbidden = await adminOnlyRejection(request);
  if (forbidden) return forbidden;

  const { id } = await params;
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object" || typeof body.title !== "string") {
    return Response.json({ error: "Titolo non valido" }, { status: 400 });
  }

  const template = await renameTemplate(id, body.title);
  if (!template) return Response.json({ error: "Template non trovato" }, { status: 404 });
  return Response.json(template);
}

export async function DELETE(request: Request, { params }: Ctx) {
  const csrf = crossOriginRejection(request);
  if (csrf) return csrf;

  const forbidden = await adminOnlyRejection(request);
  if (forbidden) return forbidden;

  const { id } = await params;
  const removed = await deleteTemplate(id);
  if (!removed) return Response.json({ error: "Template non trovato" }, { status: 404 });
  return Response.json({ ok: true });
}
