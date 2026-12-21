"use client";

import { useEffect } from "react";
import { Redo2, Undo2 } from "lucide-react";
import { useBoardStore } from "@/store/useBoardStore";

function isEditorEvent(event: KeyboardEvent): boolean {
  return event.composedPath().some((target) =>
    target instanceof HTMLElement &&
    (target.isContentEditable || target.matches("input, textarea, select, [role='textbox']"))
  );
}

export default function BoardUndoControls({ boardId }: { boardId: string | null }) {
  const active = useBoardStore((state) => Boolean(boardId && state.boardId === boardId && state.tool !== "draw"));
  const busy = useBoardStore((state) => Boolean(state.history.pending || state.history.dragStart));
  const canUndo = useBoardStore((state) => state.history.past.length > 0);
  const canRedo = useBoardStore((state) => state.history.future.length > 0);
  const notice = useBoardStore((state) => state.history.notice);
  const run = useBoardStore((state) => state.runBoardHistory);

  useEffect(() => {
    if (!active) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented || event.isComposing || event.altKey || !(event.ctrlKey || event.metaKey) ||
        isEditorEvent(event)
      ) return;
      const key = event.key.toLowerCase();
      if (key !== "z" && key !== "y") return;
      const direction = key === "y" || event.shiftKey ? "redo" : "undo";
      if (busy || (direction === "undo" ? !canUndo : !canRedo)) return;
      event.preventDefault();
      run(direction);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [active, busy, canUndo, canRedo, run]);

  if (!active) return null;
  const buttonClass =
    "flex h-9 w-9 items-center justify-center rounded-md text-neutral-700 hover:bg-neutral-100 disabled:opacity-40";
  return (
    <div className="relative flex items-center gap-1 rounded-xl border border-neutral-200 bg-white p-1 shadow-lg">
      <div role="status" className={notice ? "absolute bottom-full right-0 mb-2 w-max max-w-56 rounded-md border border-neutral-200 bg-white px-2 py-1 text-xs text-neutral-700 shadow-sm" : "sr-only"}>
        {notice?.text}
      </div>
      <button type="button" className={buttonClass} title="Annulla (Ctrl/⌘+Z)"
        aria-label="Annulla sulla board" aria-keyshortcuts="Control+Z Meta+Z"
        disabled={busy || !canUndo} onClick={() => run("undo")}>
        <Undo2 size={17} aria-hidden="true" />
      </button>
      <button type="button" className={buttonClass} title="Ripristina (Ctrl/⌘+Maiusc+Z)"
        aria-label="Ripristina sulla board" aria-keyshortcuts="Control+Shift+Z Meta+Shift+Z Control+Y"
        disabled={busy || !canRedo} onClick={() => run("redo")}>
        <Redo2 size={17} aria-hidden="true" />
      </button>
    </div>
  );
}
