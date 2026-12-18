"use client";

import { useState } from "react";
import { useBoardStore } from "@/store/useBoardStore";
import { copyImagesToClipboard } from "@/lib/images-client";
import { markSystemClipboard, setElementClipboard } from "@/lib/element-clipboard";
import { isOwnedByViewer } from "@/lib/ownership";
import { isElementRedacted } from "@/lib/timer";
import { useTimerNow } from "@/lib/use-timer-now";
import { lineAngleDeg, lineEndpoints, lineLength } from "@/lib/line-geometry";
import { DRAWING_COLORS } from "@/lib/drawing";
import EmojiPicker from "@/components/ui/EmojiPicker";
import { isEmojiOnlyText } from "@/lib/emojis";
import type {
  StickyElement,
  ShapeElement,
  LineElement,
  FrameElement,
  ImageElement,
  TextElement,
  DrawingElement,
} from "@/types";
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  ArrowDownToLine,
  ArrowUpToLine,
  Bold,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Italic,
  Underline,
} from "lucide-react";

const stickyColors = [
  "#fef3c7",
  "#dcfce7",
  "#dbeafe",
  "#fce7f3",
  "#f3e8ff",
  "#fef2f2",
  "#f0f9ff",
  "#f7fee7",
];

export default function PropertiesPanel() {
  const {
    elements,
    selectedIds,
    updateElement,
    bringToFront,
    sendToBack,
    bringForward,
    sendBackward,
    role,
    guestId,
    timer,
  } = useBoardStore();
  const [copyState, setCopyState] = useState<"idle" | "ok" | "error">("idle");
  const [copied, setCopied] = useState(false);
  const now = useTimerNow();

  if (selectedIds.length !== 1) return null;
  const el = elements[selectedIds[0]];
  if (!el) return null;

  if (!isOwnedByViewer(el, role, guestId)) {
    const redacted = isElementRedacted(el, timer, role, guestId, now);

    if (redacted) {
      return (
        <div className="absolute top-4 right-4 z-50 w-56 rounded-xl border border-neutral-200 bg-white p-3 shadow-lg">
          <div className="text-sm font-medium text-neutral-700">Contenuto nascosto</div>
          <p className="mt-1 text-xs leading-relaxed text-neutral-500">
            Durante il timer i testi sono visibili solo a chi li ha scritti. Alla fine tornano
            visibili a tutti.
          </p>
        </div>
      );
    }

    return (
      <div className="absolute top-4 right-4 z-50 w-56 rounded-xl border border-neutral-200 bg-white p-3 shadow-lg">
        <div className="text-sm font-medium text-neutral-700">Elemento di un altro partecipante</div>
        <p className="mt-1 text-xs leading-relaxed text-neutral-500">
          Puoi copiarlo e incollarlo per creare una tua copia, ma non modificarlo né eliminarlo.
        </p>
        <button
          type="button"
          onClick={() => {
            const state = useBoardStore.getState();
            if (isElementRedacted(el, state.timer, state.role, state.guestId, Date.now())) return;
            setElementClipboard([el]);
            markSystemClipboard();
            setCopied(true);
            window.setTimeout(() => setCopied(false), 1500);
          }}
          className="mt-3 flex w-full items-center justify-center gap-1 rounded-lg border border-neutral-200 px-2 py-1.5 text-xs text-neutral-700 hover:bg-neutral-100 cursor-pointer"
        >
          {copied ? <Check size={14} /> : <Copy size={14} />}
          {copied ? "Copiato!" : "Copia elemento"}
        </button>
        <p className="mt-2 text-[10px] leading-tight text-neutral-400">
          Oppure premi Ctrl/Cmd + C e poi Ctrl/Cmd + V sulla board.
        </p>
      </div>
    );
  }

  if (el.type === "sticky") {
    const sticky = el as StickyElement;
    return (
      <div className="absolute top-4 right-4 z-50 bg-white rounded-xl shadow-lg border border-neutral-200 p-3 flex flex-col gap-2 w-56">
        <div className="text-sm font-medium text-neutral-700">Post-it</div>
        <div className="text-xs text-neutral-500">Colore</div>
        <div className="flex flex-wrap gap-1.5">
          {stickyColors.map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => updateElement(sticky.id, { color: c })}
              className={`w-7 h-7 rounded-md border cursor-pointer ${
                sticky.color === c ? "border-neutral-900 ring-2 ring-neutral-900/10" : "border-neutral-200 hover:border-neutral-400"
              }`}
              style={{ backgroundColor: c }}
              title={c}
            />
          ))}
        </div>
        <div className="text-xs text-neutral-500 mt-1">Emoji</div>
        <EmojiPicker
          label="Aggiungi emoji"
          placement="bottom-right"
          onSelect={(emoji) =>
            updateElement(sticky.id, {
              text: sticky.text
                ? `${sticky.text}${sticky.text.endsWith(" ") ? "" : " "}${emoji}`
                : emoji,
            })
          }
          triggerClassName="flex w-full items-center justify-center gap-1 rounded-lg border border-neutral-200 px-2 py-1.5 text-xs text-neutral-700 hover:bg-neutral-100 cursor-pointer"
        />
        <div className="text-xs text-neutral-500 mt-1">Livello</div>
        <div className="flex gap-1">
          <button type="button" onClick={() => bringToFront(sticky.id)} className="flex-1 px-2 py-1 text-xs rounded-lg border border-neutral-200 hover:bg-neutral-100 flex items-center justify-center gap-1 text-neutral-700"><ArrowUpToLine size={14} /> Primo piano</button>
          <button type="button" onClick={() => sendToBack(sticky.id)} className="flex-1 px-2 py-1 text-xs rounded-lg border border-neutral-200 hover:bg-neutral-100 flex items-center justify-center gap-1 text-neutral-700"><ArrowDownToLine size={14} /> Fondo</button>
        </div>
        <div className="flex gap-1">
          <button type="button" onClick={() => bringForward(sticky.id)} className="flex-1 px-2 py-1 text-xs rounded-lg border border-neutral-200 hover:bg-neutral-100 flex items-center justify-center gap-1 text-neutral-700"><ChevronUp size={14} /> Avanti</button>
          <button type="button" onClick={() => sendBackward(sticky.id)} className="flex-1 px-2 py-1 text-xs rounded-lg border border-neutral-200 hover:bg-neutral-100 flex items-center justify-center gap-1 text-neutral-700"><ChevronDown size={14} /> Indietro</button>
        </div>
      </div>
    );
  }

  if (el.type === "rect" || el.type === "ellipse") {
    const s = el as ShapeElement;
    const fillColors = ["rgba(59,130,246,0.1)", "rgba(16,185,129,0.1)", "rgba(249,115,22,0.1)", "rgba(236,72,153,0.1)", "rgba(168,85,247,0.1)", "rgba(250,204,21,0.1)"];
    const strokeColors = ["#3b82f6", "#10b981", "#f97316", "#ec4899", "#a855f7", "#eab308"];
    return (
      <div className="absolute top-4 right-4 z-50 bg-white rounded-xl shadow-lg border border-neutral-200 p-3 flex flex-col gap-2 w-56">
        <div className="text-sm font-medium text-neutral-700">
          {el.type === "rect"
            ? "Rettangolo"
            : Math.abs(s.width - s.height) < 0.5
              ? "Cerchio"
              : "Ellisse"}
        </div>
        <div className="text-xs text-neutral-500">Emoticon</div>
        <div className="flex items-center gap-1">
          <input
            type="text"
            value={s.emoji ?? ""}
            onChange={(e) => updateElement(s.id, { emoji: e.target.value })}
            placeholder="🙂"
            maxLength={16}
            className="min-w-0 flex-1 px-2 py-1.5 text-base text-center border border-neutral-200 rounded-lg outline-none focus:ring-2 focus:ring-neutral-900/10"
          />
          <EmojiPicker
            placement="bottom-right"
            title="Scegli un'emoticon"
            onSelect={(emoji) => updateElement(s.id, { emoji })}
            triggerClassName="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-neutral-200 text-neutral-600 hover:bg-neutral-100 hover:text-neutral-900 cursor-pointer"
          />
        </div>
        <div className="flex flex-wrap gap-1">
          {["✅", "🙂", "😕", "🚀", "💡", "📋"].map((emoji) => (
            <button
              key={emoji}
              type="button"
              onClick={() => updateElement(s.id, { emoji })}
              className={`w-7 h-7 rounded-md border cursor-pointer text-sm ${
                s.emoji === emoji
                  ? "border-neutral-900 ring-2 ring-neutral-900/10"
                  : "border-neutral-200 hover:border-neutral-400"
              }`}
              title={`Usa ${emoji}`}
            >
              {emoji}
            </button>
          ))}
        </div>
        <div className="text-xs text-neutral-500 mt-1">Testo a lato</div>
        <input
          type="text"
          value={s.label ?? ""}
          onChange={(e) => updateElement(s.id, { label: e.target.value })}
          placeholder="Es. What went well?"
          maxLength={160}
          className="w-full px-2 py-1.5 text-sm border border-neutral-200 rounded-lg outline-none focus:ring-2 focus:ring-neutral-900/10"
        />
        <div className="text-xs text-neutral-500 mt-1">Riempimento</div>
        <div className="flex flex-wrap gap-1.5">
          {fillColors.map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => updateElement(s.id, { fill: c })}
              className={`w-7 h-7 rounded-md border cursor-pointer ${
                s.fill === c ? "border-neutral-900 ring-2 ring-neutral-900/10" : "border-neutral-200 hover:border-neutral-400"
              }`}
              style={{ backgroundColor: c }}
              title={c}
            />
          ))}
        </div>
        <div className="text-xs text-neutral-500">Bordo</div>
        <div className="flex flex-wrap gap-1.5">
          {strokeColors.map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => updateElement(s.id, { stroke: c })}
              className={`w-7 h-7 rounded-md border cursor-pointer ${
                s.stroke === c ? "border-neutral-900 ring-2 ring-neutral-900/10" : "border-neutral-200 hover:border-neutral-400"
              }`}
              style={{ backgroundColor: c }}
              title={c}
            />
          ))}
        </div>
        <div className="text-xs text-neutral-500 mt-1">Livello</div>
        <div className="flex gap-1">
          <button type="button" onClick={() => bringToFront(s.id)} className="flex-1 px-2 py-1 text-xs rounded-lg border border-neutral-200 hover:bg-neutral-100 flex items-center justify-center gap-1 text-neutral-700"><ArrowUpToLine size={14} /> Primo piano</button>
          <button type="button" onClick={() => sendToBack(s.id)} className="flex-1 px-2 py-1 text-xs rounded-lg border border-neutral-200 hover:bg-neutral-100 flex items-center justify-center gap-1 text-neutral-700"><ArrowDownToLine size={14} /> Fondo</button>
        </div>
        <div className="flex gap-1">
          <button type="button" onClick={() => bringForward(s.id)} className="flex-1 px-2 py-1 text-xs rounded-lg border border-neutral-200 hover:bg-neutral-100 flex items-center justify-center gap-1 text-neutral-700"><ChevronUp size={14} /> Avanti</button>
          <button type="button" onClick={() => sendBackward(s.id)} className="flex-1 px-2 py-1 text-xs rounded-lg border border-neutral-200 hover:bg-neutral-100 flex items-center justify-center gap-1 text-neutral-700"><ChevronDown size={14} /> Indietro</button>
        </div>
      </div>
    );
  }

  if (el.type === "text") {
    const t = el as TextElement;
    const emojiElement = t.isEmoji === true || isEmojiOnlyText(t.text);
    const textColors = ["#1e293b", "#64748b", "#3b82f6", "#10b981", "#f97316", "#ec4899", "#a855f7"];
    const fontSizes = [14, 16, 20, 24, 32, 40];
    const aligns = [
      { id: "left" as const, icon: AlignLeft, label: "Allinea a sinistra" },
      { id: "center" as const, icon: AlignCenter, label: "Centra" },
      { id: "right" as const, icon: AlignRight, label: "Allinea a destra" },
    ];
    return (
      <div className="absolute top-4 right-4 z-50 bg-white rounded-xl shadow-lg border border-neutral-200 p-3 flex flex-col gap-2 w-56">
        <div className="text-sm font-medium text-neutral-700">
          {emojiElement ? "Emoticon" : "Testo"}
        </div>
        {!emojiElement && (
          <>
            <div className="text-xs text-neutral-500">Dimensione</div>
            <select
              value={t.fontSize}
              onChange={(e) => updateElement(t.id, { fontSize: Number(e.target.value) })}
              className="w-full px-2 py-1.5 text-sm border border-neutral-200 rounded-lg outline-none bg-white focus:ring-2 focus:ring-neutral-900/10"
            >
              {fontSizes.map((size) => (
                <option key={size} value={size}>
                  {size} px
                </option>
              ))}
            </select>
            <div className="text-xs text-neutral-500 mt-1">Stile</div>
            <div className="flex gap-1">
              <button
                type="button"
                onClick={() => updateElement(t.id, { bold: !t.bold })}
                aria-pressed={!!t.bold}
                title="Grassetto"
                className={`flex-1 px-2 py-1.5 rounded-lg border cursor-pointer flex items-center justify-center ${
                  t.bold
                    ? "border-neutral-900 bg-neutral-900 text-white"
                    : "border-neutral-200 text-neutral-700 hover:bg-neutral-100"
                }`}
              >
                <Bold size={14} />
              </button>
              <button
                type="button"
                onClick={() => updateElement(t.id, { italic: !t.italic })}
                aria-pressed={!!t.italic}
                title="Corsivo"
                className={`flex-1 px-2 py-1.5 rounded-lg border cursor-pointer flex items-center justify-center ${
                  t.italic
                    ? "border-neutral-900 bg-neutral-900 text-white"
                    : "border-neutral-200 text-neutral-700 hover:bg-neutral-100"
                }`}
              >
                <Italic size={14} />
              </button>
              <button
                type="button"
                onClick={() => updateElement(t.id, { underline: !t.underline })}
                aria-pressed={!!t.underline}
                title="Sottolineato"
                className={`flex-1 px-2 py-1.5 rounded-lg border cursor-pointer flex items-center justify-center ${
                  t.underline
                    ? "border-neutral-900 bg-neutral-900 text-white"
                    : "border-neutral-200 text-neutral-700 hover:bg-neutral-100"
                }`}
              >
                <Underline size={14} />
              </button>
              {aligns.map((a) => {
                const Icon = a.icon;
                const active = (t.align ?? "left") === a.id;
                return (
                  <button
                    key={a.id}
                    type="button"
                    onClick={() => updateElement(t.id, { align: a.id })}
                    aria-pressed={active}
                    title={a.label}
                    className={`flex-1 px-2 py-1.5 rounded-lg border cursor-pointer flex items-center justify-center ${
                      active
                        ? "border-neutral-900 bg-neutral-900 text-white"
                        : "border-neutral-200 text-neutral-700 hover:bg-neutral-100"
                    }`}
                  >
                    <Icon size={14} />
                  </button>
                );
              })}
            </div>
          </>
        )}
        <div className="text-xs text-neutral-500 mt-1">Colore</div>
        <div className="flex flex-wrap gap-1.5">
          {textColors.map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => updateElement(t.id, { fill: c })}
              className={`w-7 h-7 rounded-md border cursor-pointer ${
                t.fill === c ? "border-neutral-900 ring-2 ring-neutral-900/10" : "border-neutral-200 hover:border-neutral-400"
              }`}
              style={{ backgroundColor: c }}
              title={c}
            />
          ))}
        </div>
        <div className="text-xs text-neutral-500 mt-1">Emoji</div>
        <EmojiPicker
          label="Aggiungi emoji"
          placement="bottom-right"
          onSelect={(emoji) =>
            updateElement(t.id, {
              text: t.text ? `${t.text}${t.text.endsWith(" ") ? "" : " "}${emoji}` : emoji,
            })
          }
          triggerClassName="flex w-full items-center justify-center gap-1 rounded-lg border border-neutral-200 px-2 py-1.5 text-xs text-neutral-700 hover:bg-neutral-100 cursor-pointer"
        />
        <div className="text-xs text-neutral-500 mt-1">Livello</div>
        <div className="flex gap-1">
          <button type="button" onClick={() => bringToFront(t.id)} className="flex-1 px-2 py-1 text-xs rounded-lg border border-neutral-200 hover:bg-neutral-100 flex items-center justify-center gap-1 text-neutral-700"><ArrowUpToLine size={14} /> Primo piano</button>
          <button type="button" onClick={() => sendToBack(t.id)} className="flex-1 px-2 py-1 text-xs rounded-lg border border-neutral-200 hover:bg-neutral-100 flex items-center justify-center gap-1 text-neutral-700"><ArrowDownToLine size={14} /> Fondo</button>
        </div>
        <div className="flex gap-1">
          <button type="button" onClick={() => bringForward(t.id)} className="flex-1 px-2 py-1 text-xs rounded-lg border border-neutral-200 hover:bg-neutral-100 flex items-center justify-center gap-1 text-neutral-700"><ChevronUp size={14} /> Avanti</button>
          <button type="button" onClick={() => sendBackward(t.id)} className="flex-1 px-2 py-1 text-xs rounded-lg border border-neutral-200 hover:bg-neutral-100 flex items-center justify-center gap-1 text-neutral-700"><ChevronDown size={14} /> Indietro</button>
        </div>
      </div>
    );
  }

  if (el.type === "image") {
    const img = el as ImageElement;
    return (
      <div className="absolute top-4 right-4 z-50 bg-white rounded-xl shadow-lg border border-neutral-200 p-3 flex flex-col gap-2 w-56">
        <div className="text-sm font-medium text-neutral-700">Immagine</div>
        <div className="text-xs text-neutral-500">
          {Math.round(img.width)} × {Math.round(img.height)} px
        </div>
        <button
          type="button"
          onClick={async () => {
            const ok = await copyImagesToClipboard([img]);
            setCopyState(ok ? "ok" : "error");
            window.setTimeout(() => setCopyState("idle"), 1500);
          }}
          className="px-2 py-1 text-xs rounded-lg border border-neutral-200 hover:bg-neutral-100 flex items-center justify-center gap-1 text-neutral-700 cursor-pointer"
        >
          {copyState === "ok" ? <Check size={14} /> : <Copy size={14} />}
          {copyState === "ok"
            ? "Copiata!"
            : copyState === "error"
              ? "Copia non riuscita"
              : "Copia negli appunti"}
        </button>
        <div className="text-xs text-neutral-500 mt-1">Livello</div>
        <div className="flex gap-1">
          <button type="button" onClick={() => bringToFront(img.id)} className="flex-1 px-2 py-1 text-xs rounded-lg border border-neutral-200 hover:bg-neutral-100 flex items-center justify-center gap-1 text-neutral-700"><ArrowUpToLine size={14} /> Primo piano</button>
          <button type="button" onClick={() => sendToBack(img.id)} className="flex-1 px-2 py-1 text-xs rounded-lg border border-neutral-200 hover:bg-neutral-100 flex items-center justify-center gap-1 text-neutral-700"><ArrowDownToLine size={14} /> Fondo</button>
        </div>
        <div className="flex gap-1">
          <button type="button" onClick={() => bringForward(img.id)} className="flex-1 px-2 py-1 text-xs rounded-lg border border-neutral-200 hover:bg-neutral-100 flex items-center justify-center gap-1 text-neutral-700"><ChevronUp size={14} /> Avanti</button>
          <button type="button" onClick={() => sendBackward(img.id)} className="flex-1 px-2 py-1 text-xs rounded-lg border border-neutral-200 hover:bg-neutral-100 flex items-center justify-center gap-1 text-neutral-700"><ChevronDown size={14} /> Indietro</button>
        </div>
      </div>
    );
  }

  if (el.type === "drawing") {
    const d = el as DrawingElement;
    const modeLabel =
      d.mode === "marker" ? "Marker" : d.mode === "highlighter" ? "Evidenziatore" : "Penna";
    const opacity = typeof d.opacity === "number" ? d.opacity : 1;
    return (
      <div className="absolute top-4 right-4 z-50 bg-white rounded-xl shadow-lg border border-neutral-200 p-3 flex flex-col gap-2 w-56">
        <div className="text-sm font-medium text-neutral-700">Disegno · {modeLabel}</div>
        <div className="text-xs text-neutral-500">Colore</div>
        <div className="flex flex-wrap gap-1.5">
          {DRAWING_COLORS.map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => updateElement(d.id, { stroke: c })}
              className={`w-7 h-7 rounded-md border cursor-pointer ${
                d.stroke === c
                  ? "border-neutral-900 ring-2 ring-neutral-900/10"
                  : "border-neutral-200 hover:border-neutral-400"
              }`}
              style={{ backgroundColor: c }}
              title={c}
            />
          ))}
        </div>
        <div className="text-xs text-neutral-500 mt-1">Spessore</div>
        <div className="flex items-center gap-2">
          <input
            type="range"
            min={1}
            max={60}
            step={1}
            value={Math.round(d.strokeWidth)}
            onChange={(e) => updateElement(d.id, { strokeWidth: Number(e.target.value) })}
            className="flex-1 accent-neutral-900"
          />
          <span className="w-10 text-right text-xs text-neutral-600">
            {Math.round(d.strokeWidth)} px
          </span>
        </div>
        <div className="text-xs text-neutral-500 mt-1">Opacità</div>
        <div className="flex items-center gap-2">
          <input
            type="range"
            min={0.1}
            max={1}
            step={0.05}
            value={opacity}
            onChange={(e) => updateElement(d.id, { opacity: Number(e.target.value) })}
            className="flex-1 accent-neutral-900"
          />
          <span className="w-10 text-right text-xs text-neutral-600">
            {Math.round(opacity * 100)}%
          </span>
        </div>
        <div className="text-xs text-neutral-500 mt-1">Livello</div>
        <div className="flex gap-1">
          <button type="button" onClick={() => bringToFront(d.id)} className="flex-1 px-2 py-1 text-xs rounded-lg border border-neutral-200 hover:bg-neutral-100 flex items-center justify-center gap-1 text-neutral-700"><ArrowUpToLine size={14} /> Primo piano</button>
          <button type="button" onClick={() => sendToBack(d.id)} className="flex-1 px-2 py-1 text-xs rounded-lg border border-neutral-200 hover:bg-neutral-100 flex items-center justify-center gap-1 text-neutral-700"><ArrowDownToLine size={14} /> Fondo</button>
        </div>
        <div className="flex gap-1">
          <button type="button" onClick={() => bringForward(d.id)} className="flex-1 px-2 py-1 text-xs rounded-lg border border-neutral-200 hover:bg-neutral-100 flex items-center justify-center gap-1 text-neutral-700"><ChevronUp size={14} /> Avanti</button>
          <button type="button" onClick={() => sendBackward(d.id)} className="flex-1 px-2 py-1 text-xs rounded-lg border border-neutral-200 hover:bg-neutral-100 flex items-center justify-center gap-1 text-neutral-700"><ChevronDown size={14} /> Indietro</button>
        </div>
      </div>
    );
  }

  if (el.type === "line") {
    const l = el as LineElement;
    const lineColors = ["#1f2937", "#3b82f6", "#10b981", "#f97316", "#ec4899", "#a855f7"];
    const { p0, p1 } = lineEndpoints(l, elements);
    const length = lineLength(p0, p1);
    const angle = ((lineAngleDeg(p0, p1) % 360) + 360) % 360;

    /** Ricalcola gli estremi a partire da lunghezza e angolo, sganciando le forme collegate. */
    const applyGeometry = (nextLength: number, nextAngleDeg: number) => {
      const rad = (nextAngleDeg * Math.PI) / 180;
      const end = {
        x: p0.x + Math.cos(rad) * nextLength,
        y: p0.y + Math.sin(rad) * nextLength,
      };
      updateElement(l.id, {
        points: [p0.x, p0.y, end.x, end.y],
        startId: undefined,
        endId: undefined,
        startAnchor: undefined,
        endAnchor: undefined,
      });
    };

    return (
      <div className="absolute top-4 right-4 z-50 bg-white rounded-xl shadow-lg border border-neutral-200 p-3 flex flex-col gap-2 w-56">
        <div className="text-sm font-medium text-neutral-700">Linea</div>
        <div className="text-xs text-neutral-500">Dimensione e angolo</div>
        <div className="flex gap-1">
          <label className="flex-1 flex flex-col gap-0.5">
            <span className="text-[10px] text-neutral-400">Lunghezza (px)</span>
            <input
              type="number"
              min={1}
              step={1}
              value={Math.round(length)}
              onChange={(e) => {
                const value = Number(e.target.value);
                if (Number.isFinite(value) && value >= 1) applyGeometry(value, angle);
              }}
              className="w-full px-2 py-1 text-xs border border-neutral-200 rounded-lg outline-none focus:ring-2 focus:ring-neutral-900/10"
            />
          </label>
          <label className="flex-1 flex flex-col gap-0.5">
            <span className="text-[10px] text-neutral-400">Angolo (°)</span>
            <input
              type="number"
              step={1}
              value={Math.round(angle)}
              onChange={(e) => {
                const value = Number(e.target.value);
                if (Number.isFinite(value)) applyGeometry(length, value);
              }}
              className="w-full px-2 py-1 text-xs border border-neutral-200 rounded-lg outline-none focus:ring-2 focus:ring-neutral-900/10"
            />
          </label>
        </div>
        <div className="text-xs text-neutral-500 mt-1">Spessore</div>
        <div className="flex items-center gap-2">
          <input
            type="range"
            min={1}
            max={12}
            step={1}
            value={l.strokeWidth}
            onChange={(e) => updateElement(l.id, { strokeWidth: Number(e.target.value) })}
            className="flex-1 accent-neutral-900"
          />
          <span className="w-8 text-right text-xs text-neutral-600">{l.strokeWidth} px</span>
        </div>
        <div className="text-xs text-neutral-500">Colore</div>
        <div className="flex flex-wrap gap-1.5">
          {lineColors.map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => updateElement(l.id, { stroke: c })}
              className={`w-7 h-7 rounded-md border cursor-pointer ${
                l.stroke === c ? "border-neutral-900 ring-2 ring-neutral-900/10" : "border-neutral-200 hover:border-neutral-400"
              }`}
              style={{ backgroundColor: c }}
              title={c}
            />
          ))}
        </div>
        <div className="text-xs text-neutral-500 mt-1">Stile</div>
        <div className="flex gap-1">
          {[
            { id: "solid" as const, label: "Solida" },
            { id: "dashed" as const, label: "Tratteggiata" },
            { id: "dotted" as const, label: "Punti" },
          ].map((s) => {
            const active = (l.style ?? "solid") === s.id;
            return (
              <button
                key={s.id}
                type="button"
                onClick={() => updateElement(l.id, { style: s.id })}
                className={`flex-1 px-1 py-1 text-[11px] rounded-lg border cursor-pointer ${
                  active
                    ? "border-neutral-900 bg-neutral-900 text-white"
                    : "border-neutral-200 text-neutral-700 hover:bg-neutral-100"
                }`}
              >
                {s.label}
              </button>
            );
          })}
        </div>
        <div className="text-xs text-neutral-500 mt-1">Frecce</div>
        <div className="flex gap-1">
          <button type="button" onClick={() => updateElement(l.id, { arrowStart: !l.arrowStart })} className={`flex-1 px-2 py-1 text-xs rounded-lg border cursor-pointer ${l.arrowStart ? "border-neutral-900 bg-neutral-900 text-white" : "border-neutral-200 text-neutral-700"} hover:opacity-90`}>Inizio</button>
          <button type="button" onClick={() => updateElement(l.id, { arrowEnd: l.arrowEnd === false ? true : !l.arrowEnd })} className={`flex-1 px-2 py-1 text-xs rounded-lg border cursor-pointer ${l.arrowEnd !== false ? "border-neutral-900 bg-neutral-900 text-white" : "border-neutral-200 text-neutral-700"} hover:opacity-90`}>Fine</button>
        </div>
        <p className="text-[10px] leading-tight text-neutral-400">
          Trascina gli estremi sulla board per cambiare lunghezza e angolo (Ctrl per 45°).
        </p>
        <div className="text-xs text-neutral-500 mt-1">Livello</div>
        <div className="flex gap-1">
          <button type="button" onClick={() => bringToFront(l.id)} className="flex-1 px-2 py-1 text-xs rounded-lg border border-neutral-200 hover:bg-neutral-100 flex items-center justify-center gap-1 text-neutral-700"><ArrowUpToLine size={14} /> Primo piano</button>
          <button type="button" onClick={() => sendToBack(l.id)} className="flex-1 px-2 py-1 text-xs rounded-lg border border-neutral-200 hover:bg-neutral-100 flex items-center justify-center gap-1 text-neutral-700"><ArrowDownToLine size={14} /> Fondo</button>
        </div>
        <div className="flex gap-1">
          <button type="button" onClick={() => bringForward(l.id)} className="flex-1 px-2 py-1 text-xs rounded-lg border border-neutral-200 hover:bg-neutral-100 flex items-center justify-center gap-1 text-neutral-700"><ChevronUp size={14} /> Avanti</button>
          <button type="button" onClick={() => sendBackward(l.id)} className="flex-1 px-2 py-1 text-xs rounded-lg border border-neutral-200 hover:bg-neutral-100 flex items-center justify-center gap-1 text-neutral-700"><ChevronDown size={14} /> Indietro</button>
        </div>
      </div>
    );
  }

  if (el.type === "frame") {
    const f = el as FrameElement;
    return (
      <div className="absolute top-4 right-4 z-50 bg-white rounded-xl shadow-lg border border-neutral-200 p-3 flex flex-col gap-2 w-56">
        <div className="text-sm font-medium text-neutral-700">Frame</div>
        <div className="text-xs text-neutral-500">Livello</div>
        <div className="flex gap-1">
          <button type="button" onClick={() => bringToFront(f.id)} className="flex-1 px-2 py-1 text-xs rounded-lg border border-neutral-200 hover:bg-neutral-100 flex items-center justify-center gap-1 text-neutral-700"><ArrowUpToLine size={14} /> Primo piano</button>
          <button type="button" onClick={() => sendToBack(f.id)} className="flex-1 px-2 py-1 text-xs rounded-lg border border-neutral-200 hover:bg-neutral-100 flex items-center justify-center gap-1 text-neutral-700"><ArrowDownToLine size={14} /> Fondo</button>
        </div>
        <div className="flex gap-1">
          <button type="button" onClick={() => bringForward(f.id)} className="flex-1 px-2 py-1 text-xs rounded-lg border border-neutral-200 hover:bg-neutral-100 flex items-center justify-center gap-1 text-neutral-700"><ChevronUp size={14} /> Avanti</button>
          <button type="button" onClick={() => sendBackward(f.id)} className="flex-1 px-2 py-1 text-xs rounded-lg border border-neutral-200 hover:bg-neutral-100 flex items-center justify-center gap-1 text-neutral-700"><ChevronDown size={14} /> Indietro</button>
        </div>
      </div>
    );
  }

  return null;
}
