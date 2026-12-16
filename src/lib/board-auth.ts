import { verifyAdminToken } from "@/lib/admin-auth";
import { guestIdForToken } from "@/lib/db";
import type { BoardPrincipal } from "@/lib/ownership";
import { sessionTokenFromRequest } from "@/lib/session-token";

/**
 * Risolve il principal di una richiesta di scrittura sulla board.
 *
 * - token admin (derivato dalla password) -> amministratore;
 * - token ospite (salvato in `guests`) -> ospite;
 * - assente o sconosciuto -> nessun principal.
 */
export async function boardPrincipalFromRequest(request: Request): Promise<BoardPrincipal | null> {
  const token = sessionTokenFromRequest(request);
  if (!token) return null;

  if (verifyAdminToken(token)) return { kind: "admin", ownerId: "admin" };

  const guestId = await guestIdForToken(token);
  if (guestId) return { kind: "guest", ownerId: guestId };

  return null;
}

/** Risposta 401/403 per le API riservate all'amministratore, altrimenti `null`. */
export async function adminOnlyRejection(request: Request): Promise<Response | null> {
  const principal = await boardPrincipalFromRequest(request);
  if (principal?.kind === "admin") return null;

  return Response.json(
    {
      error: principal
        ? "Solo l'amministratore può eseguire questa operazione"
        : "Autenticazione amministratore richiesta",
    },
    { status: principal ? 403 : 401 }
  );
}
