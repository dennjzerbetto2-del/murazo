import { verifyAdminPassword, createAdminToken } from "@/lib/admin-auth";
import { crossOriginRejection, jsonContentTypeRejection } from "@/lib/api-security";

export async function POST(request: Request) {
  const csrf = crossOriginRejection(request);
  if (csrf) return csrf;
  const invalidType = jsonContentTypeRejection(request);
  if (invalidType) return invalidType;

  const body = await request.json().catch(() => ({}));
  const password = typeof body?.password === "string" ? body.password : "";
  if (!verifyAdminPassword(password)) {
    return Response.json({ error: "Password non corretta" }, { status: 401 });
  }

  return Response.json({ token: createAdminToken() });
}
