"use client";

import { useEffect, useRef, useState } from "react";
import { nanoid } from "nanoid";
import { Check, Send, Trash2, X } from "lucide-react";
import { useBoardStore } from "@/store/useBoardStore";
import { canDeleteCommentByAuthor, formatRelativeCommentTime } from "@/lib/comments";
import { ADMIN_OWNER_ID } from "@/lib/ownership";
import EmojiPicker from "@/components/ui/EmojiPicker";
import type { BoardComment, CommentAuthor, CommentReply } from "@/types";
import type { SessionInfo } from "@/types/api";
import type { StoredProfile } from "@/lib/session-profile";

interface CommentsLayerProps {
  profile: StoredProfile;
  sessions: SessionInfo[];
  currentSessionId: string | null;
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).slice(0, 2);
  return parts.map((part) => part[0]?.toUpperCase() ?? "").join("") || "?";
}

function CommentAvatar({
  author,
  size = 28,
}: {
  author: CommentAuthor;
  size?: number;
}) {
  return (
    <span
      className="flex shrink-0 items-center justify-center rounded-full font-semibold text-white"
      style={{
        width: size,
        height: size,
        backgroundColor: author.color || "#64748b",
        fontSize: author.avatar ? size * 0.55 : size * 0.38,
      }}
    >
      {author.avatar || initials(author.name)}
    </span>
  );
}

/** Evidenzia le menzioni `@nome` nel testo del commento. */
function CommentText({ text }: { text: string }) {
  const parts = text.split(/(@[^\s@]+)/g);
  return (
    <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-neutral-800">
      {parts.map((part, index) =>
        part.startsWith("@") ? (
          <span key={index} className="font-medium text-blue-600">
            {part}
          </span>
        ) : (
          <span key={index}>{part}</span>
        )
      )}
    </p>
  );
}

function CommentComposer({
  placeholder,
  submitLabel,
  onSubmit,
  onCancel,
  autoFocus = false,
}: {
  placeholder: string;
  submitLabel: string;
  onSubmit: (text: string) => void;
  onCancel?: () => void;
  autoFocus?: boolean;
}) {
  const [text, setText] = useState("");
  const inputRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (autoFocus) inputRef.current?.focus();
  }, [autoFocus]);

  const submit = () => {
    const value = text.trim();
    if (!value) return;
    onSubmit(value);
    setText("");
  };

  const insertEmoji = (emoji: string) => {
    const input = inputRef.current;
    const start = input?.selectionStart ?? text.length;
    const end = input?.selectionEnd ?? text.length;
    const next = text.slice(0, start) + emoji + text.slice(end);
    setText(next);
    window.requestAnimationFrame(() => {
      input?.focus();
      const cursor = start + emoji.length;
      input?.setSelectionRange(cursor, cursor);
    });
  };

  return (
    <div className="rounded-xl border border-neutral-200 bg-white p-2 focus-within:border-neutral-400">
      <textarea
        ref={inputRef}
        value={text}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.shiftKey) {
            event.preventDefault();
            submit();
          } else if (event.key === "Escape" && onCancel) {
            event.preventDefault();
            onCancel();
          }
        }}
        rows={2}
        maxLength={4000}
        placeholder={placeholder}
        spellCheck={false}
        className="w-full resize-none bg-transparent px-1 py-0.5 text-sm text-neutral-800 outline-none placeholder:text-neutral-400"
      />
      <div className="mt-1 flex items-center justify-between gap-1">
        <EmojiPicker
          onSelect={insertEmoji}
          placement="top-left"
          title="Inserisci emoji"
          triggerClassName="flex h-8 w-8 items-center justify-center rounded-lg text-neutral-500 hover:bg-neutral-100 hover:text-neutral-900 cursor-pointer"
        />
        <div className="flex items-center gap-1">
          {onCancel && (
            <button
              type="button"
              onClick={onCancel}
              className="rounded-lg px-2 py-1.5 text-xs text-neutral-600 hover:bg-neutral-100 cursor-pointer"
            >
              Annulla
            </button>
          )}
          <button
            type="button"
            onClick={submit}
            disabled={!text.trim()}
            title={submitLabel}
            aria-label={submitLabel}
            className="flex h-8 w-8 items-center justify-center rounded-lg bg-neutral-900 text-white hover:bg-neutral-800 disabled:cursor-not-allowed disabled:opacity-40 cursor-pointer"
          >
            <Send size={15} />
          </button>
        </div>
      </div>
    </div>
  );
}

export default function CommentsLayer({
  profile,
  sessions,
  currentSessionId,
}: CommentsLayerProps) {
  const comments = useBoardStore((s) => s.comments);
  const viewport = useBoardStore((s) => s.viewport);
  const role = useBoardStore((s) => s.role);
  const guestId = useBoardStore((s) => s.guestId);
  const draft = useBoardStore((s) => s.commentDraft);
  const setCommentDraft = useBoardStore((s) => s.setCommentDraft);
  const addComment = useBoardStore((s) => s.addComment);
  const updateComment = useBoardStore((s) => s.updateComment);
  const removeComment = useBoardStore((s) => s.removeComment);

  const [activeId, setActiveId] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [, setResizeTick] = useState(0);

  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    const onResize = () => setResizeTick((value) => value + 1);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  // click fuori dalla UI dei commenti o Esc chiudono popover e bozza
  useEffect(() => {
    if (!activeId && !draft) return;
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Element | null;
      if (target?.closest?.("[data-comment-ui]")) return;
      setActiveId(null);
      if (draft) setCommentDraft(null);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setActiveId(null);
      if (draft) setCommentDraft(null);
    };
    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [activeId, draft, setCommentDraft]);

  const session = sessions.find((item) => item.id === currentSessionId) ?? null;
  const author: CommentAuthor = {
    id: role === "admin" ? ADMIN_OWNER_ID : guestId ?? "guest",
    name: profile.name || (role === "admin" ? "Amministratore" : "Ospite"),
    avatar: profile.avatar,
    color: session?.color ?? (role === "admin" ? "#2563eb" : "#64748b"),
  };

  const toScreen = (x: number, y: number) => ({
    x: x * viewport.scale + viewport.x,
    y: y * viewport.scale + viewport.y,
  });

  const popoverPosition = (x: number, y: number) => {
    const screen = toScreen(x, y);
    if (typeof window === "undefined") return screen;
    const width = 320;
    const height = 320;
    const left = Math.min(
      Math.max(16, screen.x + 22),
      Math.max(16, window.innerWidth - width - 16)
    );
    const top = Math.min(
      Math.max(16, screen.y - 16),
      Math.max(16, window.innerHeight - height - 16)
    );
    return { x: left, y: top };
  };

  const createComment = (text: string) => {
    if (!draft) return;
    const comment: BoardComment = {
      id: nanoid(),
      x: draft.x,
      y: draft.y,
      author,
      text,
      createdAt: Date.now(),
      resolved: false,
      replies: [],
    };
    addComment(comment);
    setCommentDraft(null);
    setActiveId(comment.id);
  };

  const addReply = (comment: BoardComment, text: string) => {
    const reply: CommentReply = {
      id: nanoid(),
      author,
      text,
      createdAt: Date.now(),
    };
    updateComment(comment.id, (current) => ({
      ...current,
      replies: [...current.replies, reply],
    }));
  };

  const removeReply = (comment: BoardComment, replyId: string) => {
    updateComment(comment.id, (current) => ({
      ...current,
      replies: current.replies.filter((reply) => reply.id !== replyId),
    }));
  };

  const toggleResolved = (comment: BoardComment) => {
    updateComment(comment.id, (current) => ({
      ...current,
      resolved: !current.resolved,
      resolvedAt: current.resolved ? undefined : Date.now(),
      resolvedBy: current.resolved ? undefined : author.id,
    }));
  };

  const list = Object.values(comments).sort((a, b) => a.createdAt - b.createdAt);
  const activeComment = activeId ? comments[activeId] : undefined;
  const activePosition = activeComment
    ? popoverPosition(activeComment.x, activeComment.y)
    : null;
  const draftPosition = draft ? popoverPosition(draft.x, draft.y) : null;

  return (
    <div className="pointer-events-none absolute inset-0 z-[55]">
      {list.map((comment) => {
        const screen = toScreen(comment.x, comment.y);
        const active = comment.id === activeId;
        return (
          <button
            key={comment.id}
            type="button"
            data-comment-ui
            onClick={() => setActiveId((prev) => (prev === comment.id ? null : comment.id))}
            title={
              comment.resolved
                ? `Commento risolto di ${comment.author.name}`
                : `Commento di ${comment.author.name}`
            }
            aria-label={
              comment.resolved
                ? `Commento risolto di ${comment.author.name}`
                : `Commento di ${comment.author.name}`
            }
            className={`pointer-events-auto absolute flex h-8 w-8 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-2 border-white font-semibold text-white shadow-lg transition-transform cursor-pointer ${
              active ? "scale-110 ring-2 ring-neutral-900/30" : "hover:scale-105"
            }`}
            style={{
              left: screen.x,
              top: screen.y,
              backgroundColor: comment.resolved
                ? "#10b981"
                : comment.author.color || "#64748b",
              fontSize: comment.author.avatar ? 16 : 12,
            }}
          >
            {comment.resolved ? (
              <Check size={16} />
            ) : (
              comment.author.avatar || initials(comment.author.name)
            )}
            {comment.replies.length > 0 && (
              <span className="absolute -right-1.5 -top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-neutral-900 px-1 text-[10px] font-semibold text-white">
                {comment.replies.length}
              </span>
            )}
          </button>
        );
      })}

      {activeComment && activePosition && !draft && (
        <div
          data-comment-ui
          className="pointer-events-auto absolute w-80 max-w-[calc(100vw-32px)] rounded-2xl border border-neutral-200 bg-white shadow-2xl"
          style={{ left: activePosition.x, top: activePosition.y }}
        >
          <div className="flex items-center justify-end gap-0.5 border-b border-neutral-100 px-2 py-1.5">
            <button
              type="button"
              onClick={() => toggleResolved(activeComment)}
              title={activeComment.resolved ? "Riapri commento" : "Risolvi commento"}
              aria-label={activeComment.resolved ? "Riapri commento" : "Risolvi commento"}
              className={`flex h-7 w-7 items-center justify-center rounded-lg cursor-pointer ${
                activeComment.resolved
                  ? "bg-emerald-50 text-emerald-600 hover:bg-emerald-100"
                  : "text-neutral-500 hover:bg-neutral-100 hover:text-neutral-900"
              }`}
            >
              <Check size={15} />
            </button>
            {canDeleteCommentByAuthor(activeComment.author.id, role, guestId) && (
              <button
                type="button"
                onClick={() => {
                  removeComment(activeComment.id);
                  setActiveId(null);
                }}
                title="Elimina commento"
                aria-label="Elimina commento"
                className="flex h-7 w-7 items-center justify-center rounded-lg text-neutral-400 hover:bg-red-50 hover:text-red-600 cursor-pointer"
              >
                <Trash2 size={14} />
              </button>
            )}
            <button
              type="button"
              onClick={() => setActiveId(null)}
              title="Chiudi"
              aria-label="Chiudi"
              className="flex h-7 w-7 items-center justify-center rounded-lg text-neutral-500 hover:bg-neutral-100 hover:text-neutral-900 cursor-pointer"
            >
              <X size={15} />
            </button>
          </div>

          <div className="max-h-80 overflow-y-auto px-3 py-2.5">
            <div className="flex gap-2.5">
              <CommentAvatar author={activeComment.author} size={30} />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-baseline gap-x-1.5">
                  <span className="max-w-full truncate text-sm font-semibold text-neutral-900">
                    {activeComment.author.name}
                  </span>
                  <span className="shrink-0 text-xs text-neutral-400">
                    {formatRelativeCommentTime(activeComment.createdAt, now)}
                  </span>
                </div>
                <div className="mt-1">
                  <CommentText text={activeComment.text} />
                </div>
                {activeComment.resolved && (
                  <span className="mt-1.5 inline-block rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-medium text-emerald-700">
                    Risolto
                  </span>
                )}
              </div>
            </div>

            {activeComment.replies.length > 0 && (
              <div className="mt-3 ml-3 space-y-3 border-l-2 border-neutral-100 pl-3">
                {activeComment.replies.map((reply) => (
                  <div key={reply.id} className="flex gap-2">
                    <CommentAvatar author={reply.author} size={24} />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-baseline gap-x-1.5">
                        <span className="max-w-full truncate text-xs font-semibold text-neutral-900">
                          {reply.author.name}
                        </span>
                        <span className="shrink-0 text-[11px] text-neutral-400">
                          {formatRelativeCommentTime(reply.createdAt, now)}
                        </span>
                        {canDeleteCommentByAuthor(reply.author.id, role, guestId) && (
                          <button
                            type="button"
                            onClick={() => removeReply(activeComment, reply.id)}
                            title="Elimina risposta"
                            aria-label="Elimina risposta"
                            className="ml-auto flex h-5 w-5 shrink-0 items-center justify-center rounded text-neutral-300 hover:bg-red-50 hover:text-red-600 cursor-pointer"
                          >
                            <Trash2 size={12} />
                          </button>
                        )}
                      </div>
                      <div className="mt-0.5">
                        <CommentText text={reply.text} />
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="border-t border-neutral-100 p-2">
            <CommentComposer
              key={activeComment.id}
              placeholder="Rispondi. Usa @ per menzionare."
              submitLabel="Invia risposta"
              onSubmit={(text) => addReply(activeComment, text)}
            />
          </div>
        </div>
      )}

      {draft && draftPosition && (
        <div
          data-comment-ui
          className="pointer-events-auto absolute w-80 max-w-[calc(100vw-32px)] rounded-2xl border border-neutral-200 bg-white p-2 shadow-2xl"
          style={{ left: draftPosition.x, top: draftPosition.y }}
        >
          <div className="mb-1.5 flex items-center justify-between px-1">
            <span className="text-xs font-semibold text-neutral-700">Nuovo commento</span>
            <button
              type="button"
              onClick={() => setCommentDraft(null)}
              title="Annulla"
              aria-label="Annulla"
              className="flex h-6 w-6 items-center justify-center rounded-md text-neutral-500 hover:bg-neutral-100 hover:text-neutral-900 cursor-pointer"
            >
              <X size={14} />
            </button>
          </div>
          <CommentComposer
            placeholder="Scrivi un commento…"
            submitLabel="Pubblica commento"
            onSubmit={createComment}
            onCancel={() => setCommentDraft(null)}
            autoFocus
          />
        </div>
      )}
    </div>
  );
}
