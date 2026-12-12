"use client";

/** Token admin conservato dal browser. È equivalente alla password: va usato solo in locale. */
const ADMIN_TOKEN_KEY = "murazo:admin-token";

export function readAdminToken(): string | null {
  try {
    const token = localStorage.getItem(ADMIN_TOKEN_KEY);
    return token && token.length > 0 ? token : null;
  } catch {
    return null;
  }
}

export function storeAdminToken(token: string): void {
  try {
    localStorage.setItem(ADMIN_TOKEN_KEY, token);
  } catch {
    /* storage non disponibile: il token resta valido per la visita corrente */
  }
}

export function clearAdminToken(): void {
  try {
    localStorage.removeItem(ADMIN_TOKEN_KEY);
  } catch {
    /* nulla da fare */
  }
}

export function adminHeaders(token: string): HeadersInit {
  return { Authorization: `Bearer ${token}` };
}

/** Login con la password configurata sul server. Restituisce il token admin. */
export async function adminLogin(password: string): Promise<string> {
  const res = await fetch("/api/admin/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ password }),
  });
  if (!res.ok) {
    const message = res.status === 401 ? "Password non corretta." : "Accesso non riuscito.";
    throw new Error(message);
  }
  const data = (await res.json()) as { token?: unknown };
  if (typeof data.token !== "string" || data.token.length === 0) {
    throw new Error("Risposta del server non valida.");
  }
  return data.token;
}

/** Verifica che il token salvato sia ancora valido. */
export async function checkAdminSession(token: string): Promise<boolean> {
  const res = await fetch("/api/admin/session", {
    headers: adminHeaders(token),
    cache: "no-store",
  });
  if (res.status === 401 || res.status === 403) return false;
  if (!res.ok) throw new Error(`Verifica admin fallita (${res.status})`);
  return true;
}
