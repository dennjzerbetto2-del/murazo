import type { CanvasElement } from "@/types";

export const HISTORY_CLIENT_PREFIX = "__history__:";

export type HistoryEntry = { before: CanvasElement | null; after: CanvasElement | null };
export type HistoryCommand = HistoryEntry & { requestId: string };
export type HistoryDirection = "undo" | "redo";

type JsonObject = Record<string, unknown>;

/** Compare the JSON persisted by SQLite/PostgreSQL, independently of property order. */
function canonical(value: unknown): string | undefined {
  return JSON.stringify(value, (_key, nested: unknown) =>
    nested && typeof nested === "object" && !Array.isArray(nested)
      ? Object.fromEntries(Object.entries(nested).sort(([a], [b]) => a.localeCompare(b)))
      : nested
  );
}

export function sameHistoryValue(a: unknown, b: unknown): boolean {
  return canonical(a) === canonical(b);
}

/**
 * Apply only fields changed by the original action, if those fields are still
 * as expected. A newer change in a different field is preserved.
 */
export function resolveHistoryUpdate(
  current: CanvasElement,
  expected: CanvasElement,
  target: CanvasElement
): CanvasElement | null {
  if (
    current.id !== expected.id || target.id !== expected.id ||
    current.type !== expected.type || target.type !== expected.type
  ) return null;

  const before = expected as unknown as JsonObject;
  const after = target as unknown as JsonObject;
  const actual = current as unknown as JsonObject;
  const result = { ...actual };
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (key === "id" || key === "type" || key === "ownerId" || sameHistoryValue(before[key], after[key])) continue;
    if (!sameHistoryValue(actual[key], before[key])) return null;
    if (after[key] === undefined) delete result[key];
    else Object.defineProperty(result, key, {
      value: after[key], configurable: true, enumerable: true, writable: true,
    });
  }
  return result as unknown as CanvasElement;
}
