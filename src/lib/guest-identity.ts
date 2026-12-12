"use client";

const GUEST_KEY = "murazo:guest";

export interface GuestIdentity {
  id: string;
  token: string;
}

function readStoredGuest(): GuestIdentity | null {
  try {
    const raw = localStorage.getItem(GUEST_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<GuestIdentity>;
    if (typeof parsed.id !== "string" || typeof parsed.token !== "string") return null;
    if (!parsed.id || !parsed.token) return null;
    return { id: parsed.id, token: parsed.token };
  } catch {
    return null;
  }
}

function storeGuest(identity: GuestIdentity): void {
  try {
    localStorage.setItem(GUEST_KEY, JSON.stringify(identity));
  } catch {
    /* storage non disponibile: l'identità vale per la visita corrente */
  }
}

/**
 * Recupera l'identità anonima dell'ospite. Il server riconferma il token
 * esistente oppure ne crea uno nuovo (es. database azzerato): in entrambi i
 * casi il browser conserva una credenziale con cui modificare i propri
 * elementi senza registrazione.
 */
let inflight: Promise<GuestIdentity> | null = null;

export function ensureGuestIdentity(): Promise<GuestIdentity> {
  if (!inflight) {
    inflight = createOrRestoreGuest().finally(() => {
      inflight = null;
    });
  }
  return inflight;
}

async function createOrRestoreGuest(): Promise<GuestIdentity> {
  const stored = readStoredGuest();
  const res = await fetch("/api/guests", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(stored ?? {}),
  });
  if (!res.ok) throw new Error(`Identità ospite non disponibile (${res.status})`);

  const data = (await res.json()) as Partial<GuestIdentity>;
  if (typeof data.id !== "string" || typeof data.token !== "string" || !data.id || !data.token) {
    throw new Error("Risposta del server non valida");
  }

  const identity = { id: data.id, token: data.token };
  storeGuest(identity);
  return identity;
}
