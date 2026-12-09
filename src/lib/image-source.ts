import type { CanvasElement } from "@/types";

/**
 * Sorgenti immagine accettate dalle board.
 *
 * Le immagini inserite nell'editor vengono salvate su `/api/uploads` oppure,
 * se l'upload fallisce, incorporate come data URL. Qualsiasi altro URL è
 * esterno alla sfera dell'app: un collaboratore potrebbe inserire un URL di
 * tracking (o verso la rete locale) e farlo richiedere automaticamente a chi
 * apre la board. La validazione è usata sia lato server sia lato client.
 */

// stesso formato degli id generati da `saveImageUpload` (nanoid + estensione)
const UPLOAD_PATH = /^\/api\/uploads\/[A-Za-z0-9_-]{8,64}\.(?:png|jpe?g|webp|gif|avif)$/;
const DATA_URL = /^data:image\/(?:png|jpe?g|webp|gif|avif);base64,[A-Za-z0-9+/]+={0,2}$/;

/** Limite difensivo: il payload delle operazioni è già limitato a 2 MB. */
const MAX_SRC_LENGTH = 2_000_000;

export function isSafeImageSource(src: unknown): src is string {
  if (typeof src !== "string" || src.length === 0 || src.length > MAX_SRC_LENGTH) return false;
  return UPLOAD_PATH.test(src) || DATA_URL.test(src);
}

/** GIF trasparente 1×1 mostrato al posto di una sorgente non consentita. */
export const BLOCKED_IMAGE_SRC =
  "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";

/**
 * Le board possono contenere immagini con sorgenti esterne (dati creati prima
 * della validazione): non vanno mai caricate, quindi le sostituiamo con un
 * placeholder. Così anche un upsert successivo resta valido per il server.
 */
export function withSafeImageSource(el: CanvasElement): CanvasElement {
  if (el.type !== "image" || isSafeImageSource(el.src)) return el;
  return { ...el, src: BLOCKED_IMAGE_SRC };
}
