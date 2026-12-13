"use client";

import { useEffect, useRef, useState } from "react";
import { Download, FileCode2, FileDown, Loader2 } from "lucide-react";
import { useBoardStore } from "@/store/useBoardStore";
import { exportBoardAsPdf, exportBoardAsSvg } from "@/lib/export-board";
import { isTimerActive } from "@/lib/timer";

type ExportFormat = "svg" | "pdf";

export default function ExportMenu() {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<ExportFormat | null>(null);
  const [error, setError] = useState<string | null>(null);
  const wrapperRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: PointerEvent) => {
      if (wrapperRef.current && !wrapperRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  const handleExport = async (format: ExportFormat) => {
    if (busy) return;

    const state = useBoardStore.getState();
    if (state.order.length === 0) {
      setError("La board è vuota: aggiungi almeno un elemento prima di esportare.");
      return;
    }

    // l'esportazione conterrebbe anche i testi che il timer nasconde ai non autori
    if (state.timer?.hideTexts && isTimerActive(state.timer, Date.now())) {
      setError("Durante il timer con i testi nascosti l'esportazione non è disponibile.");
      return;
    }

    setBusy(format);
    setError(null);
    try {
      if (format === "svg") {
        await exportBoardAsSvg(state.elements, state.order, state.boardTitle);
      } else {
        await exportBoardAsPdf(state.elements, state.order, state.boardTitle);
      }
      setOpen(false);
    } catch {
      setError("Esportazione non riuscita. Riprova.");
    } finally {
      setBusy(null);
    }
  };

  const handleToggle = () => {
    if (open) {
      setOpen(false);
      return;
    }
    setError(null);
    setOpen(true);
  };

  return (
    <div ref={wrapperRef} className="relative shrink-0">
      <button
        type="button"
        onClick={handleToggle}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label="Esporta board"
        title="Esporta board"
        className={`flex items-center justify-center w-9 h-9 bg-white rounded-xl shadow-lg border text-neutral-600 hover:text-neutral-900 hover:bg-neutral-50 transition-colors cursor-pointer ${
          open ? "border-neutral-400" : "border-neutral-200"
        }`}
      >
        {busy ? <Loader2 size={17} className="animate-spin" /> : <Download size={17} />}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Esporta board"
          className="absolute right-0 top-full mt-2 z-50 w-72 rounded-xl border border-neutral-200 bg-white p-3 shadow-xl"
        >
          <p className="text-sm font-semibold text-neutral-900">Esporta board</p>
          <p className="mt-0.5 text-[11px] text-neutral-500">
            Scarica il contenuto della board in un file. Immagini incluse.
          </p>

          {error && <p className="mt-2 text-xs text-red-600">{error}</p>}

          <div className="mt-3 space-y-1">
            <button
              type="button"
              onClick={() => void handleExport("svg")}
              disabled={busy !== null}
              className="flex w-full items-center gap-2.5 rounded-lg border border-neutral-200 px-2.5 py-2 text-left hover:border-neutral-300 hover:bg-neutral-50 disabled:cursor-not-allowed disabled:opacity-60 cursor-pointer transition-colors"
            >
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-neutral-100 text-neutral-600">
                {busy === "svg" ? <Loader2 size={15} className="animate-spin" /> : <FileCode2 size={15} />}
              </span>
              <span className="min-w-0">
                <span className="block text-xs font-medium text-neutral-800">Immagine SVG</span>
                <span className="block text-[10px] text-neutral-500">Vettoriale, nitida a ogni zoom</span>
              </span>
            </button>

            <button
              type="button"
              onClick={() => void handleExport("pdf")}
              disabled={busy !== null}
              className="flex w-full items-center gap-2.5 rounded-lg border border-neutral-200 px-2.5 py-2 text-left hover:border-neutral-300 hover:bg-neutral-50 disabled:cursor-not-allowed disabled:opacity-60 cursor-pointer transition-colors"
            >
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-neutral-100 text-neutral-600">
                {busy === "pdf" ? <Loader2 size={15} className="animate-spin" /> : <FileDown size={15} />}
              </span>
              <span className="min-w-0">
                <span className="block text-xs font-medium text-neutral-800">Documento PDF</span>
                <span className="block text-[10px] text-neutral-500">Una pagina, pronta da stampare</span>
              </span>
            </button>
          </div>

          <p className="mt-2 text-[10px] leading-tight text-neutral-400">
            L&apos;esportazione include tutti gli elementi della board, non solo quelli visibili.
          </p>
        </div>
      )}
    </div>
  );
}
