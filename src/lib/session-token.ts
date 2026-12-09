import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

const TOKEN_BYTES = 32;

/**
 * Genera la credenziale privata di una sessione.
 *
 * L'id della sessione è pubblico (serve a mostrare i partecipanti e a
 * evidenziare "tu"), mentre il token non viene mai restituito dalle API di
 * lettura: solo chi ha creato la sessione lo riceve e può usarla.
 */
export function createSessionToken(): string {
  return randomBytes(TOKEN_BYTES).toString("base64url");
}

/** Nel database salviamo solo l'hash: un dump non espone le credenziali. */
export function hashSessionToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** Confronto a tempo costante tra l'hash salvato e il token ricevuto. */
export function sessionTokenMatches(expectedHash: string, token: string): boolean {
  if (!expectedHash || !token) return false;

  const expected = Buffer.from(expectedHash, "hex");
  const provided = Buffer.from(hashSessionToken(token), "hex");
  if (expected.length === 0 || expected.length !== provided.length) return false;

  return timingSafeEqual(expected, provided);
}

/** Legge il token dall'header `Authorization: Bearer <token>`. */
export function sessionTokenFromRequest(request: Request): string {
  const header = request.headers.get("authorization") ?? "";
  const match = /^Bearer\s+(\S+)$/i.exec(header);
  return match?.[1] ?? "";
}
