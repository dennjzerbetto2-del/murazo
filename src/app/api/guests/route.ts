import { crossOriginRejection, jsonContentTypeRejection } from "@/lib/api-security";
import { createGuest, guestIdForToken } from "@/lib/db";

/**
 * Crea o riconferma l'identità anonima di un ospite.
 *
 * Il client conserva `{ id, token }` in localStorage e lo ripresenta: se il
 * token è ancora valido riceve la stessa identità (quindi mantiene la
 * proprietà dei propri elementi), altrimenti ne viene creata una nuova.
 */
export async function POST(request: Request) {
  const csrf = crossOriginRejection(request);
  if (csrf) return csrf;
  const invalidType = jsonContentTypeRejection(request);
  if (invalidType) return invalidType;

  const body = await request.json().catch(() => ({}));
  const id = typeof body?.id === "string" ? body.id.trim() : "";
  const token = typeof body?.token === "string" ? body.token : "";

  if (id && token && (await guestIdForToken(token)) === id) {
    return Response.json({ id, token });
  }

  return Response.json(await createGuest(), { status: 201 });
}
