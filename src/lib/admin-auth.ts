import { createHash, timingSafeEqual } from "node:crypto";

/**
 * Password dell'amministratore.
 *
 * In un'app local-first non ci sono account: una sola password condivisa
 * sblocca la gestione delle board. Può essere configurata con
 * `MURAZO_ADMIN_PASSWORD`; il default è pensato per lo sviluppo in locale.
 */
const DEFAULT_ADMIN_PASSWORD = "admin";

function adminPassword(): string {
  return process.env.MURAZO_ADMIN_PASSWORD?.trim() || DEFAULT_ADMIN_PASSWORD;
}

function hashToken(token: string): Buffer {
  return createHash("sha256").update(token).digest();
}

/**
 * Token deterministico derivato dalla password: cambiare la password invalida
 * automaticamente tutti i token emessi in precedenza.
 */
export function createAdminToken(): string {
  return createHash("sha256").update(`murazo-admin:${adminPassword()}`).digest("base64url");
}

/** Confronto a tempo costante tra la password inviata e quella configurata. */
export function verifyAdminPassword(password: string): boolean {
  const expected = Buffer.from(adminPassword());
  const provided = Buffer.from(password.trim());
  if (expected.length === 0 || expected.length !== provided.length) return false;
  return timingSafeEqual(expected, provided);
}

export function verifyAdminToken(token: string): boolean {
  if (!token) return false;
  return timingSafeEqual(hashToken(token), hashToken(createAdminToken()));
}
