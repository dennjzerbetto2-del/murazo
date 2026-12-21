export const CURSOR_EVENT_NAME = "cursor";
export const CURSOR_TTL_MS = 5_000;
export const CURSOR_COORDINATE_LIMIT = 10_000_000;

export interface CursorPoint {
  x: number;
  y: number;
}

export type CursorEvent =
  | { kind: "move"; sessionId: string; name: string; color: string; point: CursorPoint }
  | { kind: "leave"; sessionId: string };

export function isCursorSessionId(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(value);
}

export function isCursorPoint(value: unknown): value is CursorPoint {
  if (!value || typeof value !== "object") return false;
  const { x, y } = value as Partial<CursorPoint>;
  return typeof x === "number" && typeof y === "number" &&
    Number.isFinite(x) && Number.isFinite(y) &&
    Math.abs(x) <= CURSOR_COORDINATE_LIMIT && Math.abs(y) <= CURSOR_COORDINATE_LIMIT;
}

export function isCursorEvent(value: unknown): value is CursorEvent {
  if (!value || typeof value !== "object") return false;
  const event = value as Record<string, unknown>;
  return isCursorSessionId(event.sessionId) &&
    (event.kind === "leave" ||
      (event.kind === "move" &&
        typeof event.name === "string" && event.name.length > 0 && event.name.length <= 40 &&
        typeof event.color === "string" && /^#[0-9a-f]{6}$/i.test(event.color) &&
        isCursorPoint(event.point)));
}
