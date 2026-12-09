/**
 * Protezione CSRF per le API che modificano lo stato.
 *
 * Le richieste cross-origin "semplici" (form HTML, `text/plain`) non fanno
 * scattare il preflight CORS: senza controlli un sito terzo potrebbe invocare
 * queste API con il browser della vittima. Rifiutiamo quindi le richieste
 * cross-site e verifichiamo che `Origin` corrisponda all'host della richiesta.
 */

const MUTATING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/** Host contattato dal browser, considerando un eventuale reverse proxy. */
function requestHost(request: Request): string | null {
  const forwarded = request.headers.get("x-forwarded-host");
  const host = forwarded?.split(",")[0]?.trim() || request.headers.get("host");
  return host && host.length > 0 ? host : null;
}

/**
 * Vero se la richiesta proviene dalla stessa origine dell'app.
 *
 * Le richieste non browser (curl, script, test) non inviano `Origin`: non sono
 * CSRF e restano consentite. `Origin: null` (iframe sandbox, `file://`) viene
 * invece rifiutato.
 */
export function isSameOriginRequest(request: Request): boolean {
  // Segnalato dai browser su ogni richiesta: se è cross-site blocca subito.
  if (request.headers.get("sec-fetch-site") === "cross-site") return false;

  const origin = request.headers.get("origin");
  if (!origin) return true;

  let originHost: string;
  try {
    originHost = new URL(origin).host;
  } catch {
    return false;
  }

  const host = requestHost(request);
  return host !== null && originHost === host;
}

/** Risposta 403 per le richieste cross-site, altrimenti `null`. */
export function crossOriginRejection(request: Request): Response | null {
  if (!MUTATING_METHODS.has(request.method)) return null;
  if (isSameOriginRequest(request)) return null;

  return Response.json(
    { error: "Richiesta cross-origin non consentita" },
    { status: 403 }
  );
}

/**
 * Le API JSON pretendono `application/json`.
 *
 * Serve a respingere i form cross-origin (che usano `text/plain`,
 * `application/x-www-form-urlencoded` o `multipart/form-data`). Le richieste
 * senza `Content-Type` sono ammesse: non hanno body, come l'heartbeat PATCH.
 */
export function jsonContentTypeRejection(request: Request): Response | null {
  const contentType = request.headers.get("content-type");
  if (!contentType) return null;

  const mime = contentType.split(";")[0]?.trim().toLowerCase();
  if (mime === "application/json") return null;

  return Response.json(
    { error: "Content-Type non supportato: usa application/json" },
    { status: 415 }
  );
}
