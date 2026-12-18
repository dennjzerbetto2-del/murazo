import { create } from "zustand";
import { DRAWING_DEFAULT_COLOR, clampDrawingSize, type DrawingToolMode } from "@/lib/drawing";
import { useBoardStore } from "@/store/useBoardStore";
import type { CanvasElement } from "@/types";

export interface DrawingHistoryEntry {
  before: Record<string, CanvasElement | null>;
  after: Record<string, CanvasElement | null>;
}

const MAX_HISTORY = 100;

interface DrawingStore {
  mode: DrawingToolMode;
  color: string;
  sizeIndex: number;
  past: DrawingHistoryEntry[];
  future: DrawingHistoryEntry[];

  setMode: (mode: DrawingToolMode) => void;
  setColor: (color: string) => void;
  setSizeIndex: (index: number) => void;
  pushEntry: (entry: DrawingHistoryEntry) => void;
  undo: () => void;
  redo: () => void;
  clearHistory: () => void;
}

/**
 * Stato locale della sessione di disegno (strumento, colore, spessore e
 * cronologia dei soli tratti). Non viene sincronizzato: gli elementi disegnati
 * passano da useBoardStore e quindi dall'op log come qualsiasi altro elemento.
 */
export const useDrawingStore = create<DrawingStore>((set, get) => ({
  mode: "pen",
  color: DRAWING_DEFAULT_COLOR,
  sizeIndex: 1,
  past: [],
  future: [],

  setMode: (mode) => set({ mode }),
  setColor: (color) => set({ color }),
  setSizeIndex: (index) => set({ sizeIndex: clampDrawingSize(index) }),

  pushEntry: (entry) =>
    set((state) => ({
      past: [...state.past.slice(-(MAX_HISTORY - 1)), entry],
      future: [],
    })),

  undo: () => {
    const state = get();
    const entry = state.past[state.past.length - 1];
    if (!entry) return;
    useBoardStore.getState().applyLocalElements(entry.before);
    set({
      past: state.past.slice(0, -1),
      future: [entry, ...state.future].slice(0, MAX_HISTORY),
    });
  },

  redo: () => {
    const state = get();
    const entry = state.future[0];
    if (!entry) return;
    useBoardStore.getState().applyLocalElements(entry.after);
    set({
      past: [...state.past.slice(-(MAX_HISTORY - 1)), entry],
      future: state.future.slice(1),
    });
  },

  clearHistory: () => set({ past: [], future: [] }),
}));
