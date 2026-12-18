"use client";

import { useEffect, useRef, useState } from "react";
import {
  Eraser,
  Highlighter,
  Paintbrush,
  Palette,
  PenTool,
  Redo2,
  Undo2,
} from "lucide-react";
import { useBoardStore } from "@/store/useBoardStore";
import { useDrawingStore } from "@/store/useDrawingStore";
import {
  DRAWING_COLORS,
  drawingSizeLabel,
  type DrawingToolMode,
} from "@/lib/drawing";

const MODES: Array<{
  id: DrawingToolMode;
  label: string;
  icon: typeof PenTool;
}> = [
  { id: "pen", label: "Penna", icon: PenTool },
  { id: "marker", label: "Marker", icon: Paintbrush },
  { id: "highlighter", label: "Evidenziatore", icon: Highlighter },
  { id: "eraser", label: "Gomma", icon: Eraser },
];

const DOT_SIZES = [5, 9, 13, 18];

export default function DrawingToolbar() {
  const setTool = useBoardStore((s) => s.setTool);
  const mode = useDrawingStore((s) => s.mode);
  const color = useDrawingStore((s) => s.color);
  const sizeIndex = useDrawingStore((s) => s.sizeIndex);
  const pastCount = useDrawingStore((s) => s.past.length);
  const futureCount = useDrawingStore((s) => s.future.length);
  const setMode = useDrawingStore((s) => s.setMode);
  const setColor = useDrawingStore((s) => s.setColor);
  const setSizeIndex = useDrawingStore((s) => s.setSizeIndex);
  const undo = useDrawingStore((s) => s.undo);
  const redo = useDrawingStore((s) => s.redo);

  const [colorOpen, setColorOpen] = useState(false);
  const colorRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!colorOpen) return;
    const handlePointerDown = (event: PointerEvent) => {
      if (colorRef.current && !colorRef.current.contains(event.target as Node)) {
        setColorOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        setColorOpen(false);
      }
    };
    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown, true);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown, true);
    };
  }, [colorOpen]);

  const iconButton =
    "flex h-9 w-9 items-center justify-center rounded-lg cursor-pointer transition-colors disabled:opacity-35 disabled:cursor-not-allowed";

  return (
    <div className="absolute top-4 left-1/2 -translate-x-1/2 z-50 max-w-[calc(100vw-24px)] bg-white rounded-xl shadow-lg border border-neutral-200 px-1.5 py-1 flex flex-wrap items-center justify-center gap-0.5 pointer-events-auto">
      <button
        type="button"
        onClick={undo}
        disabled={pastCount === 0}
        title="Annulla"
        aria-label="Annulla ultimo tratto"
        className={`${iconButton} text-neutral-700 hover:bg-neutral-100`}
      >
        <Undo2 size={18} />
      </button>
      <button
        type="button"
        onClick={redo}
        disabled={futureCount === 0}
        title="Ripeti"
        aria-label="Ripeti ultimo tratto"
        className={`${iconButton} text-neutral-700 hover:bg-neutral-100`}
      >
        <Redo2 size={18} />
      </button>

      <span className="mx-1 my-1 h-6 w-px bg-neutral-200" />

      {MODES.map((item) => {
        const Icon = item.icon;
        const active = mode === item.id;
        return (
          <button
            key={item.id}
            type="button"
            onClick={() => setMode(item.id)}
            aria-pressed={active}
            aria-label={item.label}
            title={item.label}
            className={`flex h-9 items-center justify-center rounded-lg px-2 cursor-pointer transition-colors ${
              active
                ? "bg-neutral-900 text-white"
                : "text-neutral-600 hover:bg-neutral-100 hover:text-neutral-900"
            }`}
          >
            <Icon size={18} strokeWidth={2} />
          </button>
        );
      })}

      <span className="mx-1 my-1 h-6 w-px bg-neutral-200" />

      {DOT_SIZES.map((dot, index) => {
        const active = sizeIndex === index;
        return (
          <button
            key={index}
            type="button"
            onClick={() => setSizeIndex(index)}
            aria-pressed={active}
            aria-label={drawingSizeLabel(mode, index)}
            title={drawingSizeLabel(mode, index)}
            className={`flex h-9 w-8 items-center justify-center rounded-lg cursor-pointer transition-colors ${
              active ? "bg-neutral-900" : "hover:bg-neutral-100"
            }`}
          >
            <span
              className="rounded-full"
              style={{
                width: dot,
                height: dot,
                backgroundColor:
                  mode === "eraser" ? (active ? "#ffffff" : "#64748b") : active ? "#ffffff" : color,
              }}
            />
          </button>
        );
      })}

      <span className="mx-1 my-1 h-6 w-px bg-neutral-200" />

      <div ref={colorRef} className="relative">
        <button
          type="button"
          onClick={() => setColorOpen((open) => !open)}
          aria-expanded={colorOpen}
          aria-haspopup="dialog"
          aria-label="Colore del tratto"
          title="Colore del tratto"
          className="flex h-9 items-center gap-1 rounded-lg px-2 cursor-pointer text-neutral-600 hover:bg-neutral-100 hover:text-neutral-900"
        >
          <span
            className="h-5 w-5 rounded-full border border-neutral-300 shadow-inner"
            style={{ backgroundColor: color }}
          />
          <Palette size={16} />
        </button>

        {colorOpen && (
          <div
            role="dialog"
            aria-label="Scegli il colore del tratto"
            className="absolute right-0 top-full z-[90] mt-1 w-56 rounded-xl border border-neutral-200 bg-white p-2 shadow-xl"
          >
            <div className="mb-1.5 text-[11px] font-medium text-neutral-500">
              Colore del tratto
            </div>
            <div className="flex flex-wrap gap-1.5">
              {DRAWING_COLORS.map((swatch) => {
                const active = color.toLowerCase() === swatch.toLowerCase();
                return (
                  <button
                    key={swatch}
                    type="button"
                    onClick={() => {
                      setColor(swatch);
                      setColorOpen(false);
                    }}
                    className={`h-7 w-7 rounded-md border cursor-pointer ${
                      active
                        ? "border-neutral-900 ring-2 ring-neutral-900/10"
                        : "border-neutral-200 hover:border-neutral-400"
                    }`}
                    style={{ backgroundColor: swatch }}
                    title={swatch}
                    aria-label={`Usa colore ${swatch}`}
                  />
                );
              })}
            </div>
            <label className="mt-2 flex items-center justify-between gap-2 text-[11px] text-neutral-500">
              Personalizzato
              <input
                type="color"
                value={/^#[0-9a-fA-F]{6}$/.test(color) ? color : "#111827"}
                onChange={(event) => setColor(event.target.value)}
                className="h-7 w-10 cursor-pointer rounded border border-neutral-200 bg-white p-0.5"
                title="Colore personalizzato"
              />
            </label>
          </div>
        )}
      </div>

      <button
        type="button"
        onClick={() => setTool("select")}
        className="ml-1 whitespace-nowrap rounded-lg bg-red-500 px-3 py-1.5 text-sm font-semibold text-white shadow-sm transition hover:bg-red-600 cursor-pointer"
      >
        Fine disegno
      </button>
    </div>
  );
}
