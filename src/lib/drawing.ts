import type { DrawingElement, DrawingMode, Point } from "@/types";

export type DrawingToolMode = DrawingMode | "eraser";

export const DRAWING_DEFAULT_COLOR = "#111827";

/** Palette rapida mostrata nel selettore colore del disegno. */
export const DRAWING_COLORS = [
  "#111827",
  "#64748b",
  "#ef4444",
  "#f97316",
  "#eab308",
  "#22c55e",
  "#0ea5e9",
  "#3b82f6",
  "#8b5cf6",
  "#ec4899",
];

export const DRAWING_SIZE_LABELS = ["Sottile", "Media", "Spessa", "Molto spessa"];

const BASE_WIDTHS = [2, 4, 6, 9];
const ERASER_RADII = [8, 14, 22, 32];

const MODE_STYLES: Record<DrawingMode, { widthMultiplier: number; opacity: number }> = {
  pen: { widthMultiplier: 1, opacity: 1 },
  marker: { widthMultiplier: 2, opacity: 0.85 },
  highlighter: { widthMultiplier: 4, opacity: 0.35 },
};

export function clampDrawingSize(index: number): number {
  if (!Number.isFinite(index)) return 0;
  return Math.max(0, Math.min(BASE_WIDTHS.length - 1, Math.round(index)));
}

/** Stile completo del tratto per lo strumento, la grandezza e il colore scelti. */
export function strokeStyleFor(
  mode: DrawingMode,
  sizeIndex: number,
  color: string
): { mode: DrawingMode; stroke: string; strokeWidth: number; opacity: number } {
  const index = clampDrawingSize(sizeIndex);
  const preset = MODE_STYLES[mode] ?? MODE_STYLES.pen;
  return {
    mode,
    stroke: color,
    strokeWidth: BASE_WIDTHS[index] * preset.widthMultiplier,
    opacity: preset.opacity,
  };
}

export function drawingSizeLabel(mode: DrawingToolMode, index: number): string {
  const label = DRAWING_SIZE_LABELS[clampDrawingSize(index)] ?? "Media";
  return mode === "eraser" ? `Gomma: ${label.toLowerCase()}` : label;
}

/** Raggio della gomma in coordinate mondo. */
export function eraserRadiusFor(sizeIndex: number): number {
  return ERASER_RADII[clampDrawingSize(sizeIndex)];
}

/** Punti validi del tratto; array vuoto per dati malformati. */
export function drawingPoints(el: Pick<DrawingElement, "points">): number[] {
  const points = el.points;
  if (!Array.isArray(points) || points.length < 2) return [];
  const usable = points.length - (points.length % 2);
  if (usable < 2) return [];
  for (let i = 0; i < usable; i += 1) {
    if (typeof points[i] !== "number" || !Number.isFinite(points[i])) return [];
  }
  return points.slice(0, usable);
}

export function drawingBounds(
  el: Pick<DrawingElement, "points" | "strokeWidth">
): { minX: number; minY: number; maxX: number; maxY: number } | null {
  const points = drawingPoints(el);
  if (points.length < 2) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < points.length; i += 2) {
    const x = points[i];
    const y = points[i + 1];
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  return { minX, minY, maxX, maxY };
}

function pointSegmentDistanceSq(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lengthSq = dx * dx + dy * dy;
  if (lengthSq < 1e-12) {
    const ex = p.x - a.x;
    const ey = p.y - a.y;
    return ex * ex + ey * ey;
  }
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lengthSq));
  const px = a.x + dx * t;
  const py = a.y + dy * t;
  const ex = p.x - px;
  const ey = p.y - py;
  return ex * ex + ey * ey;
}

/** Vero se il cerchio della gomma tocca almeno un segmento del tratto. */
export function strokeHitsCircle(points: number[], center: Point, radius: number): boolean {
  if (points.length < 2) return false;
  const r2 = radius * radius;
  if (points.length === 2) {
    const dx = points[0] - center.x;
    const dy = points[1] - center.y;
    return dx * dx + dy * dy <= r2;
  }
  for (let i = 0; i + 3 < points.length; i += 2) {
    const a = { x: points[i], y: points[i + 1] };
    const b = { x: points[i + 2], y: points[i + 3] };
    if (pointSegmentDistanceSq(center, a, b) <= r2) return true;
  }
  return false;
}

interface LocalPoint {
  x: number;
  y: number;
}

function insideCircle(p: LocalPoint, center: Point, r2: number): boolean {
  const dx = p.x - center.x;
  const dy = p.y - center.y;
  return dx * dx + dy * dy <= r2;
}

function lerpPoint(a: LocalPoint, b: LocalPoint, t: number): LocalPoint {
  if (t <= 0) return a;
  if (t >= 1) return b;
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}

/**
 * Rimuove da un tratto la porzione coperta dal cerchio della gomma.
 * Restituisce zero o più tratti residui (una gomma a metà tratto lo divide).
 */
export function erasePoints(points: number[], center: Point, radius: number): number[][] {
  const clean = drawingPoints({ points });
  if (clean.length < 2) return [];
  if (radius <= 0) return [clean];

  if (clean.length === 2) {
    const p = { x: clean[0], y: clean[1] };
    return insideCircle(p, center, radius * radius) ? [] : [clean];
  }

  const pts: LocalPoint[] = [];
  for (let i = 0; i + 1 < clean.length; i += 2) {
    pts.push({ x: clean[i], y: clean[i + 1] });
  }

  const r2 = radius * radius;
  const runs: LocalPoint[][] = [];

  const pushPiece = (p0: LocalPoint, p1: LocalPoint) => {
    const dx = p1.x - p0.x;
    const dy = p1.y - p0.y;
    if (dx * dx + dy * dy < 1e-12) return;
    const lastRun = runs.length > 0 ? runs[runs.length - 1] : null;
    if (lastRun) {
      const tail = lastRun[lastRun.length - 1];
      const tx = tail.x - p0.x;
      const ty = tail.y - p0.y;
      if (tx * tx + ty * ty < 1e-12) {
        lastRun.push(p1);
        return;
      }
    }
    runs.push([p0, p1]);
  };

  for (let i = 0; i + 1 < pts.length; i += 1) {
    const a = pts[i];
    const b = pts[i + 1];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const qa = dx * dx + dy * dy;
    if (qa < 1e-12) {
      // segmento degenere: è visibile solo se il punto è fuori dalla gomma
      if (!insideCircle(a, center, r2)) {
        // nessuna lunghezza da aggiungere; i segmenti adiacenti creano i run
      }
      continue;
    }

    const fx = a.x - center.x;
    const fy = a.y - center.y;
    const qb = 2 * (fx * dx + fy * dy);
    const qc = fx * fx + fy * fy - r2;
    const disc = qb * qb - 4 * qa * qc;

    if (disc <= 0) {
      // la retta non attraversa il cerchio: tutto visibile se il punto è fuori
      if (qc > 0) pushPiece(a, b);
      continue;
    }

    const sq = Math.sqrt(disc);
    const t1 = (-qb - sq) / (2 * qa);
    const t2 = (-qb + sq) / (2 * qa);
    const start = Math.max(0, t1);
    const end = Math.min(1, t2);

    if (start >= end) {
      pushPiece(a, b);
      continue;
    }
    if (start > 0) pushPiece(a, lerpPoint(a, b, start));
    if (end < 1) pushPiece(lerpPoint(a, b, end), b);
  }

  return runs.map((run) => {
    const flat: number[] = [];
    for (const point of run) flat.push(point.x, point.y);
    return flat;
  });
}
