import type { CanvasElement } from "@/types";
import { isSafeImageSource } from "@/lib/image-source";

const ELEMENT_TYPES = new Set(["sticky", "rect", "ellipse", "line", "frame", "image", "text", "drawing"]);

/**
 * Gli id sono generati da `nanoid` e finiscono in attributi HTML/SVG (per
 * esempio nei clipPath dell'export): vanno limitati a caratteri innocui per
 * non permettere di iniettare markup.
 */
const ELEMENT_ID = /^[A-Za-z0-9_-]{1,64}$/;

export function isSafeElementId(value: unknown): value is string {
  return typeof value === "string" && ELEMENT_ID.test(value);
}

/** Validazione minima ma sufficiente per accettare un elemento dal client. */
export function isCanvasElement(value: unknown): value is CanvasElement {
  if (!value || typeof value !== "object") return false;
  const el = value as Record<string, unknown>;

  if (!isSafeElementId(el.id)) return false;
  if (typeof el.type !== "string" || !ELEMENT_TYPES.has(el.type)) return false;
  if (!Number.isFinite(el.x) || !Number.isFinite(el.y)) return false;

  if (el.type === "line") {
    // `lineEndpoints` legge almeno quattro coordinate: senza `points` il
    // canvas va in errore e la board resta inutilizzabile.
    return (
      Array.isArray(el.points) &&
      el.points.length >= 4 &&
      el.points.length % 2 === 0 &&
      el.points.every((point) => typeof point === "number" && Number.isFinite(point))
    );
  }

  if (el.type === "drawing") {
    // un tratto libero può essere anche un singolo punto (due coordinate)
    return (
      Array.isArray(el.points) &&
      el.points.length >= 2 &&
      el.points.length % 2 === 0 &&
      el.points.every((point) => typeof point === "number" && Number.isFinite(point))
    );
  }

  if (el.type === "image") return isSafeImageSource(el.src);

  return true;
}
