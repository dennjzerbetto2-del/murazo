import type { CanvasElement } from "@/types";

/** Proprietario degli elementi creati dall'amministratore o senza owner. */
export const ADMIN_OWNER_ID = "admin";

/**
 * Chi sta scrivendo sulla board. L'admin può tutto; l'ospite solo sui propri
 * elementi. `ownerId` è l'id opaco della sessione ospite, mai un nome.
 */
export type BoardPrincipal =
  | { kind: "admin"; ownerId: typeof ADMIN_OWNER_ID }
  | { kind: "guest"; ownerId: string };

/** Gli elementi creati prima dell'introduzione dei proprietari sono dell'admin. */
export function elementOwnerId(element: CanvasElement): string {
  return element.ownerId ?? ADMIN_OWNER_ID;
}

export function canModifyElement(principal: BoardPrincipal, element: CanvasElement): boolean {
  return principal.kind === "admin" || elementOwnerId(element) === principal.ownerId;
}

/** Controllo equivalente lato client, dove il principal è nello store Zustand. */
export function isOwnedByViewer(
  element: CanvasElement,
  role: "admin" | "guest",
  guestId: string | null
): boolean {
  if (role === "admin") return true;
  if (!guestId) return false;
  return elementOwnerId(element) === guestId;
}
