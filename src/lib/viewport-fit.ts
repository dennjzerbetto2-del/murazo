import { drawingBounds } from "@/lib/drawing";
import { lineEndpoints } from "@/lib/line-geometry";
import type { BoardState, CanvasElement } from "@/types";

export interface WorldBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

const MIN_SCALE = 0.1;
const MAX_SCALE = 4;
const MARGIN = 64;

function validBounds(bounds: WorldBounds): boolean {
  return [bounds.minX, bounds.minY, bounds.maxX, bounds.maxY].every(Number.isFinite)
    && bounds.minX <= bounds.maxX && bounds.minY <= bounds.maxY;
}

function padBounds(bounds: WorldBounds, padding: number): WorldBounds {
  return {
    minX: bounds.minX - padding,
    minY: bounds.minY - padding,
    maxX: bounds.maxX + padding,
    maxY: bounds.maxY + padding,
  };
}

function halfStroke(width: number): number {
  return Number.isFinite(width) ? Math.max(0, width) / 2 : 0;
}

export function viewportElementBounds(
  element: CanvasElement,
  elements: Record<string, CanvasElement>,
): WorldBounds | null {
  let bounds: WorldBounds;
  if (element.type === "line") {
    const { p0, p1 } = lineEndpoints(element, elements);
    // I due segmenti della punta arrivano fino a 12 unità dall'estremo.
    const arrowMargin = element.arrowStart || element.arrowEnd !== false ? 12 : 0;
    bounds = padBounds({
      minX: Math.min(p0.x, p1.x),
      minY: Math.min(p0.y, p1.y),
      maxX: Math.max(p0.x, p1.x),
      maxY: Math.max(p0.y, p1.y),
    }, halfStroke(element.strokeWidth) + arrowMargin);
  } else if (element.type === "drawing") {
    const drawing = drawingBounds(element);
    if (!drawing) return null;
    bounds = padBounds(drawing, halfStroke(element.strokeWidth));
  } else {
    const endX = element.x + element.width;
    const endY = element.y + element.height;
    bounds = {
      minX: Math.min(element.x, endX),
      minY: Math.min(element.y, endY),
      maxX: Math.max(element.x, endX),
      maxY: Math.max(element.y, endY),
    };

    if (element.type === "frame") {
      // Il titolo viene disegnato sopra il bordo del frame.
      bounds.minY -= 20;
      bounds = padBounds(bounds, 1);
    } else if (element.type === "rect" || element.type === "ellipse") {
      if (element.label) bounds.maxX += 12 + 220;
      bounds = padBounds(bounds, halfStroke(element.strokeWidth));
    }
  }
  return validBounds(bounds) ? bounds : null;
}

export function viewportBoardBounds(elements: Record<string, CanvasElement>): WorldBounds | null {
  let board: WorldBounds | null = null;
  for (const element of Object.values(elements)) {
    const bounds = viewportElementBounds(element, elements);
    if (!bounds) continue;
    if (!board) {
      board = bounds;
    } else {
      board.minX = Math.min(board.minX, bounds.minX);
      board.minY = Math.min(board.minY, bounds.minY);
      board.maxX = Math.max(board.maxX, bounds.maxX);
      board.maxY = Math.max(board.maxY, bounds.maxY);
    }
  }
  return board;
}

export function fitViewport(
  bounds: WorldBounds | null,
  screen: { width: number; height: number },
): BoardState["viewport"] | null {
  const { width, height } = screen;
  if (!bounds || !validBounds(bounds)
    || !Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return null;

  // Mantiene spazio utile anche su schermi molto piccoli.
  const margin = Math.min(MARGIN, width / 4, height / 4);
  const targetScale = Math.min(
    (width - 2 * margin) / Math.max(1, bounds.maxX - bounds.minX),
    (height - 2 * margin) / Math.max(1, bounds.maxY - bounds.minY),
  );
  const scale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, targetScale));
  const x = width / 2 - (bounds.minX / 2 + bounds.maxX / 2) * scale;
  const y = height / 2 - (bounds.minY / 2 + bounds.maxY / 2) * scale;
  return Number.isFinite(x) && Number.isFinite(y) ? { x, y, scale } : null;
}
