"use client";

import { useEffect, useRef, useState } from "react";
import { Smile } from "lucide-react";
import { EMOJI_CATEGORIES } from "@/lib/emojis";

type Placement = "bottom-left" | "bottom-right" | "top-left" | "top-right";

interface EmojiPickerProps {
  onSelect: (emoji: string) => void;
  title?: string;
  /** Testo opzionale accanto all'icona; senza, il pulsante mostra solo la faccina. */
  label?: string;
  triggerClassName?: string;
  panelClassName?: string;
  placement?: Placement;
  iconSize?: number;
}

const PLACEMENT_CLASSES: Record<Placement, string> = {
  "bottom-left": "left-0 top-full mt-1",
  "bottom-right": "right-0 top-full mt-1",
  "top-left": "left-0 bottom-full mb-1",
  "top-right": "right-0 bottom-full mb-1",
};

export default function EmojiPicker({
  onSelect,
  title = "Scegli un'emoji",
  label,
  triggerClassName,
  panelClassName,
  placement = "bottom-left",
  iconSize = 15,
}: EmojiPickerProps) {
  const [open, setOpen] = useState(false);
  const [categoryId, setCategoryId] = useState(EMOJI_CATEGORIES[0].id);
  const wrapperRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: PointerEvent) => {
      if (wrapperRef.current && !wrapperRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        setOpen(false);
      }
    };
    document.addEventListener("pointerdown", handlePointerDown);
    // in fase di cattura: Esc chiude solo il selettore, non il popover che lo ospita
    document.addEventListener("keydown", handleKeyDown, true);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown, true);
    };
  }, [open]);

  const category =
    EMOJI_CATEGORIES.find((item) => item.id === categoryId) ?? EMOJI_CATEGORIES[0];

  return (
    <div ref={wrapperRef} className="relative inline-flex">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-label={title}
        aria-expanded={open}
        aria-haspopup="dialog"
        title={title}
        className={
          triggerClassName ??
          "flex h-8 w-8 items-center justify-center rounded-lg border border-neutral-200 text-neutral-600 hover:bg-neutral-100 hover:text-neutral-900 cursor-pointer"
        }
      >
        <Smile size={iconSize} />
        {label && <span>{label}</span>}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label={title}
          className={`absolute z-[90] w-64 rounded-xl border border-neutral-200 bg-white p-2 shadow-xl ${PLACEMENT_CLASSES[placement]} ${panelClassName ?? ""}`}
        >
          <div className="flex items-center gap-0.5 overflow-x-auto border-b border-neutral-100 pb-1.5">
            {EMOJI_CATEGORIES.map((item) => {
              const active = item.id === category.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setCategoryId(item.id)}
                  title={item.label}
                  aria-label={item.label}
                  aria-pressed={active}
                  className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-base cursor-pointer ${
                    active
                      ? "bg-neutral-900 text-white"
                      : "text-neutral-600 hover:bg-neutral-100"
                  }`}
                >
                  {item.icon}
                </button>
              );
            })}
          </div>
          <div className="mt-1.5 grid max-h-52 grid-cols-8 gap-0.5 overflow-y-auto pr-0.5">
            {category.emojis.map((emoji, index) => (
              <button
                key={`${emoji}-${index}`}
                type="button"
                onClick={() => {
                  onSelect(emoji);
                  setOpen(false);
                }}
                title={emoji}
                aria-label={`Inserisci ${emoji}`}
                className="flex h-7 w-7 items-center justify-center rounded-md text-lg hover:bg-neutral-100 cursor-pointer"
              >
                {emoji}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
