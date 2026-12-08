/** Profilo scelto dall'utente: resta salvato tra una visita e l'altra. */
const NAME_KEY = "murazo:user-name";
const AVATAR_KEY = "murazo:user-avatar";

export const MAX_NAME_LENGTH = 40;

export const AVATARS = [
  "🦊",
  "🐼",
  "🐸",
  "🐙",
  "🦉",
  "🐝",
  "🦄",
  "🐳",
  "🌵",
  "🍀",
  "⚡",
  "🎨",
] as const;

export interface StoredProfile {
  name: string;
  avatar: string;
}

export function normalizeName(value: string): string {
  return value.replace(/\s+/g, " ").trim().slice(0, MAX_NAME_LENGTH);
}

export function normalizeAvatar(value: string | null | undefined): string {
  const avatar = (value ?? "").trim();
  return (AVATARS as readonly string[]).includes(avatar) ? avatar : "";
}

export function randomAvatar(): string {
  return AVATARS[Math.floor(Math.random() * AVATARS.length)];
}

export function readStoredProfile(): StoredProfile {
  try {
    return {
      name: normalizeName(localStorage.getItem(NAME_KEY) ?? ""),
      avatar: normalizeAvatar(localStorage.getItem(AVATAR_KEY)),
    };
  } catch {
    return { name: "", avatar: "" };
  }
}

export function storeProfile(value: StoredProfile): StoredProfile {
  const profile: StoredProfile = {
    name: normalizeName(value.name),
    avatar: normalizeAvatar(value.avatar),
  };
  if (!profile.name) return profile;
  try {
    localStorage.setItem(NAME_KEY, profile.name);
    localStorage.setItem(AVATAR_KEY, profile.avatar);
  } catch {
    /* storage non disponibile: il profilo resta valido per la visita corrente */
  }
  return profile;
}
