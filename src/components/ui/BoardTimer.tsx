"use client";

import { useEffect, useRef, useState } from "react";
import { Clock3, EyeOff, GripVertical, Play, Square, Timer as TimerIcon, X } from "lucide-react";
import { useBoardStore } from "@/store/useBoardStore";
import { useTimerNow } from "@/lib/use-timer-now";
import { startBoardTimer, stopBoardTimer } from "@/lib/timer-client";
import {
  formatTimerClock,
  isTimerActive,
  playTimerChime,
  primeTimerAudio,
  timerRemainingMs,
} from "@/lib/timer";

const FORMAT_KEY = "murazo:timer-format";
const MAX_DURATION_MS = 24 * 60 * 60 * 1000;
const POSITION_MARGIN = 8;

type TimerFormat = "digital" | "analog";
type TimerPosition = { x: number; y: number };

function positionKey(boardId: string): string {
  return `murazo:timer-position:${boardId}`;
}

function readPosition(boardId: string): TimerPosition | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem(positionKey(boardId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<TimerPosition>;
    const x = Number(parsed.x);
    const y = Number(parsed.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    return { x, y };
  } catch {
    return null;
  }
}

function writePosition(boardId: string, position: TimerPosition) {
  try {
    localStorage.setItem(positionKey(boardId), JSON.stringify(position));
  } catch {
    /* storage non disponibile: la posizione vale per la visita corrente */
  }
}

/** Mantiene il widget interamente dentro la finestra. */
function clampToViewport(x: number, y: number, width: number, height: number): TimerPosition {
  const maxX = Math.max(POSITION_MARGIN, window.innerWidth - width - POSITION_MARGIN);
  const maxY = Math.max(POSITION_MARGIN, window.innerHeight - height - POSITION_MARGIN);
  return {
    x: Math.min(Math.max(POSITION_MARGIN, x), maxX),
    y: Math.min(Math.max(POSITION_MARGIN, y), maxY),
  };
}

function readFormat(): TimerFormat {
  if (typeof window === "undefined") return "digital";
  try {
    return localStorage.getItem(FORMAT_KEY) === "analog" ? "analog" : "digital";
  } catch {
    return "digital";
  }
}

function writeFormat(format: TimerFormat) {
  try {
    localStorage.setItem(FORMAT_KEY, format);
  } catch {
    /* storage non disponibile: la scelta vale per la visita corrente */
  }
}

function AnalogClock({
  remainingMs,
  durationMs,
  size = 64,
}: {
  remainingMs: number;
  durationMs: number;
  size?: number;
}) {
  const fraction = durationMs > 0 ? Math.max(0, Math.min(1, remainingMs / durationMs)) : 0;
  const center = size / 2;
  const radius = center - 5;
  const circumference = 2 * Math.PI * radius;
  const angle = fraction * Math.PI * 2;
  const handX = center + Math.sin(angle) * radius * 0.8;
  const handY = center - Math.cos(angle) * radius * 0.8;

  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      role="img"
      aria-label="Timer analogico"
      className="shrink-0"
    >
      <circle cx={center} cy={center} r={radius} fill="none" stroke="#e5e7eb" strokeWidth={5} />
      <circle
        cx={center}
        cy={center}
        r={radius}
        fill="none"
        stroke="#0f172a"
        strokeWidth={5}
        strokeLinecap="round"
        strokeDasharray={`${circumference * fraction} ${circumference}`}
        transform={`rotate(-90 ${center} ${center})`}
      />
      {Array.from({ length: 12 }, (_, index) => {
        const tickAngle = (index / 12) * Math.PI * 2;
        const inner = radius - 4;
        const outer = radius + 2;
        return (
          <line
            key={index}
            x1={center + Math.sin(tickAngle) * inner}
            y1={center - Math.cos(tickAngle) * inner}
            x2={center + Math.sin(tickAngle) * outer}
            y2={center - Math.cos(tickAngle) * outer}
            stroke="#cbd5e1"
            strokeWidth={1.5}
            strokeLinecap="round"
          />
        );
      })}
      <line
        x1={center}
        y1={center}
        x2={handX}
        y2={handY}
        stroke="#0f172a"
        strokeWidth={2.5}
        strokeLinecap="round"
      />
      <circle cx={center} cy={center} r={2.5} fill="#0f172a" />
    </svg>
  );
}

function AdminTimerForm({
  boardId,
  getToken,
  onClose,
}: {
  boardId: string;
  getToken: () => string;
  onClose: () => void;
}) {
  const [minutes, setMinutes] = useState("5");
  const [seconds, setSeconds] = useState("0");
  const [hideTexts, setHideTexts] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const start = async () => {
    if (busy) return;
    const token = getToken();
    if (!token) {
      setError("Sessione amministratore non disponibile.");
      return;
    }
    const totalMs =
      Math.max(0, Math.floor(Number(minutes) || 0)) * 60_000 +
      Math.max(0, Math.floor(Number(seconds) || 0)) * 1_000;

    if (totalMs < 1_000) {
      setError("Inserisci almeno un secondo.");
      return;
    }
    if (totalMs > MAX_DURATION_MS) {
      setError("La durata massima è di 24 ore.");
      return;
    }

    setBusy(true);
    setError(null);
    try {
      const timer = await startBoardTimer(boardId, token, totalMs, hideTexts);
      useBoardStore.getState().applyRemoteTimer(timer);
      onClose();
    } catch {
      setError("Non è stato possibile avviare il timer.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-label="Imposta il timer della board"
      className="w-80 rounded-2xl border border-neutral-200 bg-white p-3 shadow-xl"
    >
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="text-sm font-semibold text-neutral-900">Timer della board</p>
          <p className="mt-0.5 text-[11px] text-neutral-500">
            Tutti i partecipanti vedranno il conto alla rovescia.
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Chiudi"
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-neutral-500 hover:bg-neutral-100 hover:text-neutral-900 cursor-pointer"
        >
          <X size={15} />
        </button>
      </div>

      <div className="mt-3 flex items-end gap-2">
        <label className="flex flex-1 flex-col gap-1">
          <span className="text-[11px] text-neutral-500">Minuti</span>
          <input
            type="number"
            min={0}
            max={1440}
            step={1}
            value={minutes}
            onChange={(e) => setMinutes(e.target.value)}
            className="w-full rounded-lg border border-neutral-200 px-2 py-1.5 text-sm text-neutral-900 outline-none focus:ring-2 focus:ring-neutral-900/10"
          />
        </label>
        <label className="flex flex-1 flex-col gap-1">
          <span className="text-[11px] text-neutral-500">Secondi</span>
          <input
            type="number"
            min={0}
            max={59}
            step={1}
            value={seconds}
            onChange={(e) => setSeconds(e.target.value)}
            className="w-full rounded-lg border border-neutral-200 px-2 py-1.5 text-sm text-neutral-900 outline-none focus:ring-2 focus:ring-neutral-900/10"
          />
        </label>
      </div>

      <label className="mt-3 flex cursor-pointer items-start gap-2 rounded-xl border border-neutral-200 p-2.5 hover:border-neutral-300">
        <input
          type="checkbox"
          checked={hideTexts}
          onChange={(e) => setHideTexts(e.target.checked)}
          className="mt-0.5 h-4 w-4 shrink-0 accent-neutral-900"
        />
        <span className="min-w-0">
          <span className="flex items-center gap-1 text-xs font-medium text-neutral-800">
            <EyeOff size={13} /> Nascondi i testi durante il timer
          </span>
          <span className="mt-0.5 block text-[10px] leading-tight text-neutral-500">
            Ogni partecipante vede solo i testi che ha scritto. Alla fine del timer tornano visibili a
            tutti.
          </span>
        </span>
      </label>

      {error && <p className="mt-2 text-xs text-red-600">{error}</p>}

      <button
        type="button"
        onClick={() => void start()}
        disabled={busy}
        className="mt-3 flex w-full items-center justify-center gap-1.5 rounded-lg bg-neutral-900 px-3 py-2 text-sm font-medium text-white transition-colors hover:bg-neutral-800 disabled:cursor-not-allowed disabled:opacity-60 cursor-pointer"
      >
        <Play size={15} /> Avvia timer
      </button>
    </div>
  );
}

export default function BoardTimer({
  boardId,
  getToken,
}: {
  boardId: string;
  getToken: () => string;
}) {
  const timer = useBoardStore((s) => s.timer);
  const role = useBoardStore((s) => s.role);
  const now = useTimerNow();
  const [format, setFormat] = useState<TimerFormat>(readFormat);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ pointerId: number; offsetX: number; offsetY: number } | null>(null);
  const [position, setPosition] = useState<TimerPosition | null>(() => readPosition(boardId));

  const active = isTimerActive(timer, now);
  const remaining = timerRemainingMs(timer, now);

  // se la finestra si restringe, riporta il timer dentro l'area visibile
  useEffect(() => {
    const keepVisible = () => {
      const rect = wrapperRef.current?.getBoundingClientRect();
      if (!rect) return;
      setPosition((prev) =>
        prev ? clampToViewport(prev.x, prev.y, rect.width, rect.height) : prev
      );
    };
    window.addEventListener("resize", keepVisible);
    return () => window.removeEventListener("resize", keepVisible);
  }, []);

  // quando il timer ricompare, recupera una posizione rimasta fuori schermo
  useEffect(() => {
    if (!active) return;
    const frame = window.requestAnimationFrame(() => {
      const rect = wrapperRef.current?.getBoundingClientRect();
      if (!rect) return;
      setPosition((prev) => {
        if (!prev) return prev;
        const next = clampToViewport(prev.x, prev.y, rect.width, rect.height);
        if (next.x === prev.x && next.y === prev.y) return prev;
        writePosition(boardId, next);
        return next;
      });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [active, boardId]);

  const startDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    const target = event.target as HTMLElement;
    // i controlli (cambia formato, interrompi, …) restano cliccabili
    if (target.closest("button, a, input, label, select, textarea")) return;

    const rect = wrapperRef.current?.getBoundingClientRect();
    if (!rect) return;

    event.preventDefault();
    dragRef.current = {
      pointerId: event.pointerId,
      offsetX: event.clientX - rect.left,
      offsetY: event.clientY - rect.top,
    };
    setPosition(clampToViewport(rect.left, rect.top, rect.width, rect.height));
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const moveDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const rect = wrapperRef.current?.getBoundingClientRect();
    if (!rect) return;
    setPosition(
      clampToViewport(event.clientX - drag.offsetX, event.clientY - drag.offsetY, rect.width, rect.height)
    );
  };

  const endDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    dragRef.current = null;

    const rect = wrapperRef.current?.getBoundingClientRect();
    if (rect) {
      const next = { x: rect.left, y: rect.top };
      setPosition(next);
      writePosition(boardId, next);
    }

    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  // I browser consentono l'audio solo dopo un gesto: sblocca il contesto al
  // primo click/tocco sulla board, così la fine del timer può suonare.
  useEffect(() => {
    const unlock = () => primeTimerAudio();
    window.addEventListener("pointerdown", unlock, { once: true });
    return () => window.removeEventListener("pointerdown", unlock);
  }, []);

  // Suona una sola volta per ogni timer, e solo se il client lo ha visto
  // partire: chi apre la board a timer già scaduto non deve sentire nulla.
  const armed = useRef(new Set<string>());
  const played = useRef(new Set<string>());
  useEffect(() => {
    if (!timer) return;
    if (timer.endsAt > now) {
      armed.current.add(timer.id);
      return;
    }
    if (armed.current.has(timer.id) && !played.current.has(timer.id)) {
      played.current.add(timer.id);
      playTimerChime();
    }
  }, [timer, now]);

  const toggleFormat = () => {
    const next = format === "digital" ? "analog" : "digital";
    setFormat(next);
    writeFormat(next);
  };

  const stop = async () => {
    if (busy) return;
    const token = getToken();
    if (!token) return;
    setBusy(true);
    setError(null);
    try {
      await stopBoardTimer(boardId, token);
      useBoardStore.getState().applyRemoteTimer(null);
    } catch {
      setError("Non è stato possibile interrompere il timer.");
    } finally {
      setBusy(false);
    }
  };

  if (!active) {
    if (role !== "admin") return null;
    return (
      <div className="absolute left-1/2 top-16 z-50 flex -translate-x-1/2 flex-col items-center gap-2">
        {open ? (
          <AdminTimerForm boardId={boardId} getToken={getToken} onClose={() => setOpen(false)} />
        ) : (
          <button
            type="button"
            onClick={() => setOpen(true)}
            className="flex items-center gap-1.5 rounded-full border border-neutral-200 bg-white px-3.5 py-2 text-xs font-medium text-neutral-700 shadow-lg transition-colors hover:bg-neutral-50 hover:text-neutral-900 cursor-pointer"
          >
            <TimerIcon size={15} /> Timer
          </button>
        )}
      </div>
    );
  }

  const formatLabel = format === "digital" ? "Mostra orologio analogico" : "Mostra formato digitale";
  const positioned = position !== null;

  return (
    <div
      ref={wrapperRef}
      className={`absolute z-50 flex flex-col items-center gap-2 ${
        positioned ? "" : "left-1/2 top-16 -translate-x-1/2"
      }`}
      style={
        positioned
          ? { left: position.x, top: position.y, touchAction: "none" }
          : { touchAction: "none" }
      }
      onPointerDown={startDrag}
      onPointerMove={moveDrag}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
    >
      <div
        title="Trascina per spostare il timer"
        className="flex cursor-grab items-center gap-2 rounded-2xl border border-neutral-200 bg-white px-2 py-2 shadow-lg active:cursor-grabbing"
      >
        <span className="flex h-8 w-4 shrink-0 items-center justify-center text-neutral-400">
          <GripVertical size={14} />
        </span>
        {format === "digital" ? (
          <span className="min-w-[5.25rem] text-center text-2xl font-semibold tabular-nums leading-none text-neutral-900">
            {formatTimerClock(remaining)}
          </span>
        ) : (
          <AnalogClock remainingMs={remaining} durationMs={timer.durationMs} />
        )}

        <button
          type="button"
          onClick={toggleFormat}
          title={formatLabel}
          aria-label={formatLabel}
          className="flex h-8 w-8 items-center justify-center rounded-lg border border-neutral-200 text-neutral-600 transition-colors hover:bg-neutral-100 hover:text-neutral-900 cursor-pointer"
        >
          {format === "digital" ? <Clock3 size={15} /> : <TimerIcon size={15} />}
        </button>

        {role === "admin" && (
          <button
            type="button"
            onClick={() => void stop()}
            disabled={busy}
            className="flex items-center gap-1.5 rounded-lg border border-neutral-200 px-2.5 py-1.5 text-xs font-medium text-neutral-700 transition-colors hover:bg-neutral-100 hover:text-neutral-900 disabled:cursor-not-allowed disabled:opacity-60 cursor-pointer"
          >
            <Square size={12} /> Interrompi
          </button>
        )}
      </div>

      {timer.hideTexts && (
        <span className="flex items-center gap-1 rounded-full border border-neutral-200 bg-white/95 px-2.5 py-1 text-[10px] font-medium text-neutral-500 shadow-sm">
          <EyeOff size={11} /> Testi nascosti ai non autori fino alla fine
        </span>
      )}

      {error && <p className="text-xs text-red-600">{error}</p>}
    </div>
  );
}
