import {
  COMMENT_MAX_LENGTH,
  COMMENT_REPLY_MAX_LENGTH,
  MAX_COMMENT_REPLIES,
} from "@/lib/comments";
import type { BoardComment, CommentAuthor, CommentReply } from "@/types";

const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/;

function isCommentAuthor(value: unknown): value is CommentAuthor {
  if (!value || typeof value !== "object") return false;
  const author = value as Record<string, unknown>;
  return (
    typeof author.id === "string" &&
    author.id.length > 0 &&
    author.id.length <= 64 &&
    typeof author.name === "string" &&
    author.name.length <= 80 &&
    typeof author.avatar === "string" &&
    author.avatar.length <= 32 &&
    typeof author.color === "string" &&
    author.color.length <= 32
  );
}

function isCommentText(value: unknown, maxLength: number): value is string {
  return (
    typeof value === "string" &&
    value.trim().length > 0 &&
    value.length <= maxLength
  );
}

function isCommentReply(value: unknown): value is CommentReply {
  if (!value || typeof value !== "object") return false;
  const reply = value as Record<string, unknown>;
  return (
    typeof reply.id === "string" &&
    SAFE_ID.test(reply.id) &&
    isCommentAuthor(reply.author) &&
    isCommentText(reply.text, COMMENT_REPLY_MAX_LENGTH) &&
    typeof reply.createdAt === "number" &&
    Number.isFinite(reply.createdAt)
  );
}

/** Validazione strutturale dei commenti prima di applicarli all'op log. */
export function isBoardComment(value: unknown): value is BoardComment {
  if (!value || typeof value !== "object") return false;
  const comment = value as Record<string, unknown>;
  return (
    typeof comment.id === "string" &&
    SAFE_ID.test(comment.id) &&
    typeof comment.x === "number" &&
    Number.isFinite(comment.x) &&
    typeof comment.y === "number" &&
    Number.isFinite(comment.y) &&
    isCommentAuthor(comment.author) &&
    isCommentText(comment.text, COMMENT_MAX_LENGTH) &&
    typeof comment.createdAt === "number" &&
    Number.isFinite(comment.createdAt) &&
    typeof comment.resolved === "boolean" &&
    Array.isArray(comment.replies) &&
    comment.replies.length <= MAX_COMMENT_REPLIES &&
    comment.replies.every(isCommentReply)
  );
}
