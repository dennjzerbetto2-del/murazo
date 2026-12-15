import type { BoardComment } from "@/types";

export const COMMENT_MAX_LENGTH = 4000;
export const COMMENT_REPLY_MAX_LENGTH = 4000;
export const MAX_COMMENT_REPLIES = 200;

/** Data relativa in italiano, es. "qualche secondo fa", "3 minuti fa". */
export function formatRelativeCommentTime(timestamp: number, now = Date.now()): string {
  const seconds = Math.max(0, Math.floor((now - timestamp) / 1000));
  if (seconds < 10) return "qualche secondo fa";
  if (seconds < 60) return `${seconds} secondi fa`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return minutes === 1 ? "1 minuto fa" : `${minutes} minuti fa`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return hours === 1 ? "1 ora fa" : `${hours} ore fa`;
  const days = Math.floor(hours / 24);
  return days === 1 ? "1 giorno fa" : `${days} giorni fa`;
}

/** Autore del commento o della risposta: l'admin può moderare tutto. */
export function canDeleteCommentByAuthor(
  authorId: string,
  role: "admin" | "guest",
  guestId: string | null
): boolean {
  if (role === "admin") return true;
  return guestId !== null && authorId === guestId;
}

export function canDeleteBoardComment(
  comment: BoardComment,
  role: "admin" | "guest",
  guestId: string | null
): boolean {
  return canDeleteCommentByAuthor(comment.author.id, role, guestId);
}
