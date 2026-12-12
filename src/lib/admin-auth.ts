import { scryptSync, timingSafeEqual } from "node:crypto";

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

/**
 * Derivazione del token dalla password.
 *
 * Il token deve essere deterministico per restare valido tra riavvii e
 * richieste, quindi si usa scrypt con salt e parametri fissi invece di un hash
 * veloce: un eventuale dump o un tentativo di forza bruta offline paga il
 * costo della KDF. La cache evita di ricalcolarla a ogni richiesta.
 */
const TOKEN_SALT = "murazo:admin-token:v1";
const TOKEN_KEY_LENGTH = 32;
const SCRYPT_OPTIONS = { N: 16384, r: 8, p: 1 } as const;

let cachedPassword: string | null = null;
let cachedToken: string | null = null;

function adminToken(): string {
  const password = adminPassword();
  if (cachedToken !== null && cachedPassword === password) return cachedToken;

  cachedToken = scryptSync(password, TOKEN_SALT, TOKEN_KEY_LENGTH, SCRYPT_OPTIONS).toString("base64url");
  cachedPassword = password;
  return cachedToken;
}

/**
 * Token deterministico derivato dalla password: cambiare la password invalida
 * automaticamente tutti i token emessi in precedenza.
 */
export function createAdminToken(): string {
  return adminToken();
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
  const expected = Buffer.from(adminToken());
  const provided = Buffer.from(token);
  if (expected.length !== provided.length) return false;
  return timingSafeEqual(expected, provided);
}
