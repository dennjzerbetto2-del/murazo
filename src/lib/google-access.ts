import { createRemoteJWKSet, jwtVerify } from "jose";
import { requiresGoogle } from "@/lib/db";

const keys = createRemoteJWKSet(new URL("https://www.googleapis.com/oauth2/v3/certs"));

export function googleClientId() {
  return process.env.MURAZO_GOOGLE_CLIENT_ID?.trim() || "";
}

export async function googleExpiry(token: string) {
  const audience = googleClientId();
  if (!audience || !token || token.length > 3800) return 0;
  try {
    const { payload } = await jwtVerify(token, keys, {
      issuer: ["https://accounts.google.com", "accounts.google.com"],
      audience,
      algorithms: ["RS256"],
      requiredClaims: ["sub", "exp", "iat"],
    });
    return payload.sub && payload.exp ? payload.exp * 1000 : 0;
  } catch {
    return 0;
  }
}

export async function boardAccess(request: Request, id: string) {
  if (!(await requiresGoogle(id))) return { expires: Infinity };
  const token = request.headers.get("cookie")?.match(/(?:^|;\s*)murazo_google=([^;]+)/)?.[1];
  const expires = await googleExpiry(token ?? "");
  if (expires > Date.now()) return { expires };
  return {
    expires: 0,
    rejection: Response.json(
      { error: "Accesso Google richiesto", googleClientId: googleClientId() },
      { status: 401, headers: { "Cache-Control": "no-store" } }
    ),
  };
}
