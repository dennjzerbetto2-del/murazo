import { boardAccess } from "@/lib/google-access";
import { nanoid } from "nanoid";
import { crossOriginRejection, jsonContentTypeRejection } from "@/lib/api-security";
import { boardPrincipalFromRequest } from "@/lib/board-auth";
import { applyBoardOps, type ApplyBoardOpsResult } from "@/lib/db";
import { publishBoardEvent } from "@/lib/board-events";
import type { BoardPrincipal } from "@/lib/ownership";
import type { BoardTimer } from "@/types";

type Ctx = { params: Promise<{ id: string }> };

const MIN_DURATION_MS = 1_000;
const MAX_DURATION_MS = 24 * 60 * 60 * 1000;
const TIMER_CLIENT_ID = "__timer__";

/**
 * Il timer è una prerogativa dell'amministratore. L'orologio usato è quello
 * del server: `endsAt` è un istante assoluto, quindi tutti i client possono
 * calcolare il tempo rimanente senza sincronizzare i singoli tick.
 */
async function adminPrincipal(request: Request): Promise<BoardPrincipal | Response> {
  const principal = await boardPrincipalFromRequest(request);
  if (!principal) {
    return Response.json({ error: "Autenticazione amministratore richiesta" }, { status: 401 });
  }
  if (principal.kind !== "admin") {
    return Response.json(
      { error: "Solo l'amministratore può gestire il timer della board" },
      { status: 403 }
    );
  }
  return principal;
}

function resultRejection(result: ApplyBoardOpsResult): Response | null {
  if (result.status === "not-found") {
    return Response.json({ error: "Board non trovata" }, { status: 404 });
  }
  if (result.status === "forbidden") {
    return Response.json(
      { error: "Solo l'amministratore può gestire il timer della board" },
      { status: 403 }
    );
  }
  return null;
}

export async function POST(request: Request, { params }: Ctx) {
  const csrf = crossOriginRejection(request);
  if (csrf) return csrf;
  const invalidType = jsonContentTypeRejection(request);
  if (invalidType) return invalidType;

  const principal = await adminPrincipal(request);
  if (principal instanceof Response) return principal;

  const body = await request.json().catch(() => null);
  const rawDuration = Number((body as { durationMs?: unknown } | null)?.durationMs);
  if (!Number.isFinite(rawDuration)) {
    return Response.json({ error: "Durata non valida" }, { status: 400 });
  }

  const durationMs = Math.round(rawDuration);
  if (durationMs < MIN_DURATION_MS || durationMs > MAX_DURATION_MS) {
    return Response.json(
      { error: "La durata deve essere compresa tra 1 secondo e 24 ore" },
      { status: 400 }
    );
  }

  const hideTexts = (body as { hideTexts?: unknown } | null)?.hideTexts === true;
  const { id } = await params;
  const access = await boardAccess(request, id);
  if (access.rejection) return access.rejection;
  const now = Date.now();
  const timer: BoardTimer = {
    id: nanoid(),
    startedAt: now,
    endsAt: now + durationMs,
    durationMs,
    hideTexts,
  };

  const result = await applyBoardOps(id, TIMER_CLIENT_ID, [{ kind: "timer", timer }], principal);
  const rejection = resultRejection(result);
  if (rejection) return rejection;

  if (result.status === "ok") {
    for (const event of result.events) publishBoardEvent(id, event);
  }

  return Response.json({ timer }, { status: 201 });
}

export async function DELETE(request: Request, { params }: Ctx) {
  const csrf = crossOriginRejection(request);
  if (csrf) return csrf;

  const principal = await adminPrincipal(request);
  if (principal instanceof Response) return principal;

  const { id } = await params;
  const access = await boardAccess(request, id);
  if (access.rejection) return access.rejection;
  const result = await applyBoardOps(id, TIMER_CLIENT_ID, [{ kind: "timer", timer: null }], principal);
  const rejection = resultRejection(result);
  if (rejection) return rejection;

  if (result.status === "ok") {
    for (const event of result.events) publishBoardEvent(id, event);
  }

  return Response.json({ ok: true });
}
