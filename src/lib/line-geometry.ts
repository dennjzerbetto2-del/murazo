import type { CanvasElement, LineElement, Point } from "@/types";
import { drawingBounds } from "@/lib/drawing";

/**
 * Coordinate della linea, con fallback per dati storici privi di `points`:
 * un elemento malformato non deve far crashare il canvas.
 */
function linePoints(l: LineElement): [number, number, number, number] {
  const points = Array.isArray(l.points) ? l.points : [];
  const valid = points.length >= 4 && points.every((value) => Number.isFinite(value));
  return valid ? [points[0], points[1], points[2], points[3]] : [l.x, l.y, l.x, l.y];
}

/** Centro geometrico di un elemento (per le linee, punto medio degli estremi). */
export function shapeCenter(el: CanvasElement): Point {
  if (el.type === "line") {
    const [x0, y0, x1, y1] = linePoints(el);
    return { x: (x0 + x1) / 2, y: (y0 + y1) / 2 };
  }
  if (el.type === "drawing") {
    const bounds = drawingBounds(el);
    if (bounds) {
      return {
        x: (bounds.minX + bounds.maxX) / 2,
        y: (bounds.minY + bounds.maxY) / 2,
      };
    }
    return { x: el.x, y: el.y };
  }
  return { x: el.x + el.width / 2, y: el.y + el.height / 2 };
}

/** Punto sul bordo della forma lungo la direzione verso `toward`. */
export function borderPoint(el: CanvasElement, toward: Point): Point {
  if (el.type === "line") {
    const [, , x1, y1] = linePoints(el);
    return { x: x1, y: y1 };
  }
  const c = shapeCenter(el);
  const dx = toward.x - c.x;
  const dy = toward.y - c.y;
  if (dx === 0 && dy === 0) return c;

  if (el.type === "drawing") return c;

  if (el.type === "ellipse") {
    const a = el.width / 2;
    const b = el.height / 2;
    const t = 1 / Math.sqrt((dx * dx) / (a * a) + (dy * dy) / (b * b));
    return { x: c.x + dx * t, y: c.y + dy * t };
  }

  const hw = el.width / 2;
  const hh = el.height / 2;
  const tx = dx !== 0 ? hw / Math.abs(dx) : Infinity;
  const ty = dy !== 0 ? hh / Math.abs(dy) : Infinity;
  const t = Math.min(tx, ty);
  return { x: c.x + dx * t, y: c.y + dy * t };
}

/** Endpoint effettivi di una linea (derivati dalle forme collegate). */
export function lineEndpoints(
  l: LineElement,
  elements: Record<string, CanvasElement>
): { p0: Point; p1: Point } {
  const [x0, y0, x1, y1] = linePoints(l);
  let p0: Point = { x: x0, y: y0 };
  let p1: Point = { x: x1, y: y1 };
  const s = l.startId ? elements[l.startId] : undefined;
  const e = l.endId ? elements[l.endId] : undefined;

  if (s && e) {
    p0 = borderPoint(s, shapeCenter(e));
    p1 = borderPoint(e, shapeCenter(s));
  } else if (s) {
    p0 = borderPoint(s, p1);
  } else if (e) {
    p1 = borderPoint(e, p0);
  }
  return { p0, p1 };
}

/** Lunghezza della linea fra i due estremi. */
export function lineLength(p0: Point, p1: Point): number {
  return Math.hypot(p1.x - p0.x, p1.y - p0.y);
}

/** Angolo in gradi dell'estremo `p1` rispetto a `p0` (0 = destra, 90 = giù). */
export function lineAngleDeg(p0: Point, p1: Point): number {
  return (Math.atan2(p1.y - p0.y, p1.x - p0.x) * 180) / Math.PI;
}
