import fs from "node:fs";
import path from "node:path";
import { nanoid } from "nanoid";
import { getUpload, saveUpload } from "@/lib/db";

// Cartella legacy: le nuove immagini stanno nel database, ma i file già su
// disco vengono ancora letti e migrati nel database alla prima richiesta.
const LEGACY_UPLOAD_DIR =
  process.env.MURAZO_UPLOADS_DIR ??
  path.join(process.cwd(), "data", "uploads");

/** Limite ragionevole per un'immagine incollata nella board. */
export const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;

const EXT_BY_MIME: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
  "image/avif": "avif",
};

const MIME_BY_EXT: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  avif: "image/avif",
};

const SAFE_ID = /^[A-Za-z0-9_-]{8,64}\.(png|jpe?g|webp|gif|avif)$/;

/**
 * Legge il body senza superare `maxBytes`.
 *
 * `Content-Length` può mancare (richieste chunked) o mentire, quindi il limite
 * va applicato mentre lo stream viene consumato: altrimenti un client può far
 * allocare in memoria un body arbitrariamente grande.
 */
export async function readRequestBodyWithLimit(
  request: Request,
  maxBytes: number
): Promise<Buffer | null> {
  const stream = request.body;
  if (!stream) return Buffer.alloc(0);

  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;

      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  return Buffer.concat(chunks, total);
}

/** Salva un'immagine nel database e restituisce l'URL pubblico. */
export async function saveImageUpload(data: Buffer, contentType: string): Promise<string | null> {
  const mime = contentType.split(";")[0]?.trim().toLowerCase() ?? "";
  const ext = EXT_BY_MIME[mime];
  if (!ext) return null;
  if (data.byteLength === 0 || data.byteLength > MAX_UPLOAD_BYTES) return null;

  const id = `${nanoid()}.${ext}`;
  await saveUpload(id, mime, data);
  return `/api/uploads/${id}`;
}

/**
 * Legge un'immagine dal database. Per compatibilità con le board esistenti,
 * se non è nel database prova a leggerla dalla vecchia cartella su disco e la
 * migra nel database.
 */
export async function readImageUpload(
  id: string
): Promise<{ data: Buffer; contentType: string } | null> {
  if (!SAFE_ID.test(id)) return null;

  const stored = await getUpload(id);
  if (stored) {
    return { data: Buffer.from(stored.data), contentType: stored.contentType };
  }

  const ext = path.extname(id).slice(1).toLowerCase();
  const contentType = MIME_BY_EXT[ext];
  if (!contentType) return null;

  let data: Buffer;
  try {
    data = fs.readFileSync(path.join(/* turbopackIgnore: true */ LEGACY_UPLOAD_DIR, id));
  } catch {
    return null;
  }

  // la migrazione è opportunistica: se fallisce l'immagine resta leggibile
  await saveUpload(id, contentType, data).catch(() => {});
  return { data, contentType };
}
