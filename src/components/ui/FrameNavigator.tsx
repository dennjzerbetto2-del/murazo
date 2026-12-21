"use client";

import { ChevronRight, Frame, Maximize } from "lucide-react";
import { useId, useRef, useState, type KeyboardEvent } from "react";
import { fitViewport, viewportBoardBounds, viewportElementBounds } from "@/lib/viewport-fit";
import { useBoardStore } from "@/store/useBoardStore";

export default function FrameNavigator() {
  const panelId = useId();
  const toggleRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const elements = useBoardStore((state) => state.elements);
  const order = useBoardStore((state) => state.order);
  const frames = open
    ? order.flatMap((id) => {
        const element = elements[id];
        return element?.type === "frame" ? [element] : [];
      })
    : [];

  const closePanel = () => {
    setOpen(false);
    toggleRef.current?.focus();
  };

  const navigate = (frameId?: string) => {
    const { elements: currentElements, setViewport } = useBoardStore.getState();
    const frame = frameId === undefined ? undefined : currentElements[frameId];
    const bounds = frameId === undefined
      ? viewportBoardBounds(currentElements)
      : frame?.type === "frame" ? viewportElementBounds(frame, currentElements) : null;
    const viewport = fitViewport(bounds, { width: window.innerWidth, height: window.innerHeight });
    if (viewport) setViewport(viewport);
    closePanel();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape" && open) {
      event.preventDefault();
      event.stopPropagation();
      closePanel();
    }
    // Con il focus su questi controlli, il tasto Canc non deve agire sulla board.
    if (event.key === "Delete" || event.key === "Backspace") event.stopPropagation();
  };

  return (
    <div className="absolute bottom-[max(1rem,env(safe-area-inset-bottom))] left-4 z-40" onKeyDown={onKeyDown}>
      <button
        ref={toggleRef}
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((value) => !value)}
        className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-neutral-200 bg-white px-3 text-sm font-medium text-neutral-800 shadow-lg hover:bg-neutral-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600"
      >
        <Frame size={16} aria-hidden="true" />
        Navigatore
      </button>

      <section
        id={panelId}
        aria-label="Navigazione della board"
        hidden={!open}
        className="absolute bottom-full left-0 mb-2 w-72 max-w-[calc(100vw-2rem)] rounded-xl border border-neutral-200 bg-white p-2 text-sm text-neutral-800 shadow-lg"
      >
        <button
          type="button"
          disabled={order.length === 0}
          onClick={() => navigate()}
          className="flex min-h-11 w-full items-center gap-2 rounded-lg px-2 text-left font-medium hover:bg-neutral-100 focus-visible:outline-2 focus-visible:outline-indigo-600 disabled:cursor-not-allowed disabled:text-neutral-500 disabled:hover:bg-transparent"
        >
          <Maximize size={16} aria-hidden="true" />
          Inquadra tutto
        </button>

        <div className="mt-1 border-t border-neutral-200 pt-2">
          <h2 className="px-2 text-xs font-semibold text-neutral-600">Frame della board</h2>
          {frames.length === 0 ? (
            <p className="px-2 py-2 text-sm text-neutral-600">Nessun frame nella board.</p>
          ) : (
            <ul className="mt-1 max-h-[min(42dvh,18rem)] overflow-y-auto overscroll-contain">
              {frames.map((frame) => {
                const title = (typeof frame.title === "string" && frame.title.trim()) || "Frame senza titolo";
                return (
                  <li key={frame.id}>
                    <button
                      type="button"
                      aria-label={`Vai al frame: ${title}`}
                      title={title}
                      onClick={() => navigate(frame.id)}
                      className="flex min-h-11 w-full items-center gap-2 rounded-lg px-2 text-left hover:bg-neutral-100 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-indigo-600"
                    >
                      <span className="min-w-0 flex-1 truncate">{title}</span>
                      <ChevronRight className="shrink-0" size={16} aria-hidden="true" />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </section>
    </div>
  );
}
