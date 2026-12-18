import { nanoid } from "nanoid";
import type { CanvasElement, Point } from "@/types";
import { withSafeImageSource } from "@/lib/image-source";
import { lineEndpoints } from "@/lib/line-geometry";
import { drawingBounds } from "@/lib/drawing";

export interface ElementsBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  width: number;
  height: number;
}

const EMPTY_BOUNDS: ElementsBounds = { minX: 0, minY: 0, maxX: 0, maxY: 0, width: 0, height: 0 };

/** Riquadro che contiene tutti gli elementi, linee comprese. */
export function elementsBounds(elements: CanvasElement[]): ElementsBounds {
  if (elements.length === 0) return EMPTY_BOUNDS;

  const map: Record<string, CanvasElement> = {};
  for (const el of elements) map[el.id] = el;

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  const include = (x: number, y: number) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  };

  for (const el of elements) {
    if (el.type === "line") {
      if (Array.isArray(el.points) && el.points.length >= 4) {
        const { p0, p1 } = lineEndpoints(el, map);
        include(p0.x, p0.y);
        include(p1.x, p1.y);
      } else {
        include(el.x, el.y);
      }
    } else if (el.type === "drawing") {
      const bounds = drawingBounds(el);
      if (bounds) {
        include(bounds.minX, bounds.minY);
        include(bounds.maxX, bounds.maxY);
      }
    } else {
      include(el.x, el.y);
      include(el.x + el.width, el.y + el.height);
    }
  }

  if (!Number.isFinite(minX) || !Number.isFinite(minY)) return EMPTY_BOUNDS;

  return { minX, minY, maxX, maxY, width: maxX - minX, height: maxY - minY };
}

function translateElement(
  el: CanvasElement,
  id: string,
  dx: number,
  dy: number,
  idMap: Map<string, string>
): CanvasElement {
  if (el.type === "line") {
    const startId = el.startId ? idMap.get(el.startId) : undefined;
    const endId = el.endId ? idMap.get(el.endId) : undefined;
    const points =
      Array.isArray(el.points) && el.points.length >= 4
        ? el.points
        : [el.x, el.y, el.x, el.y];
    return {
      ...el,
      id,
      points: points.map((value, index) => value + (index % 2 === 0 ? dx : dy)),
      startId,
      endId,
      startAnchor: startId ? el.startAnchor : undefined,
      endAnchor: endId ? el.endAnchor : undefined,
    };
  }

  if (el.type === "drawing") {
    const points = Array.isArray(el.points) ? el.points : [];
    return {
      ...el,
      id,
      points: points.map((value, index) => value + (index % 2 === 0 ? dx : dy)),
    };
  }

  return withSafeImageSource({ ...el, id, x: el.x + dx, y: el.y + dy });
}

/**
 * Crea una copia indipendente degli elementi del template, centrata su
 * `center`. Gli id vengono rigenerati e i collegamenti delle linee rimappati,
 * così il template può essere inserito più volte nella stessa board.
 */
export function instantiateTemplate(elements: CanvasElement[], center: Point): CanvasElement[] {
  if (elements.length === 0) return [];

  const bounds = elementsBounds(elements);
  const dx = center.x - (bounds.minX + bounds.maxX) / 2;
  const dy = center.y - (bounds.minY + bounds.maxY) / 2;

  const idMap = new Map<string, string>();
  for (const el of elements) idMap.set(el.id, nanoid());

  return elements.map((el) => translateElement(el, idMap.get(el.id) as string, dx, dy, idMap));
}

/** Come `instantiateTemplate`, ma posiziona l'angolo in alto a sinistra in `topLeft`. */
export function instantiateTemplateAt(elements: CanvasElement[], topLeft: Point): CanvasElement[] {
  const bounds = elementsBounds(elements);
  return instantiateTemplate(elements, {
    x: topLeft.x + bounds.width / 2,
    y: topLeft.y + bounds.height / 2,
  });
}
