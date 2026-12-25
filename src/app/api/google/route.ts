import { crossOriginRejection } from "@/lib/api-security";
import { googleExpiry } from "@/lib/google-access";

export async function POST(request: Request) {
  const csrf = crossOriginRejection(request);
  if (csrf) return csrf;
  if (request.headers.get("content-type") !== "application/json") {
    return new Response(null, { status: 415 });
  }
  const body = await request.json().catch(() => null);
  const token = typeof body?.credential === "string" ? body.credential : "";
  const seconds = Math.floor(((await googleExpiry(token)) - Date.now()) / 1000);
  if (seconds <= 0) return new Response(null, { status: 401 });

  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  return new Response(null, {
    status: 204,
    headers: {
      "Set-Cookie": `murazo_google=${token}; Path=/api; HttpOnly; SameSite=Lax; Max-Age=${seconds}${secure}`,
    },
  });
}
