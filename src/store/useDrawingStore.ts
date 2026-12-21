import { nanoid } from "nanoid";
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

/** La cancellazione è definitiva per un id nel log della board. */
function applyHistoryEntry(
  entry: DrawingHistoryEntry,
  direction: "before" | "after",
  history: Pick<DrawingStore, "past" | "future">
): Pick<DrawingStore, "past" | "future"> {
  const board = useBoardStore.getState();
  const target = entry[direction];
  const previous = direction === "before" ? entry.after : entry.before;
  const replacements = new Map<string, string>();
  const changes: DrawingHistoryEntry["before"] = {};

  for (const [id, element] of Object.entries(target)) {
    if (element && !board.elements[id]) {
      // Un annullamento di una modifica non deve ricreare un tratto eliminato
      // nel frattempo da un altro partecipante.
      if (previous[id] !== null) continue;
      // Il server assegna il nuovo tratto al principal corrente, come per
      // ogni creazione: il ripristino non aggira le regole di proprietà.
      const newId = nanoid();
      replacements.set(id, newId);
      changes[newId] = { ...element, id: newId };
    } else {
      changes[id] = element;
    }
  }

  board.applyLocalElements(changes);
  if (!replacements.size) return history;

  // Lo stesso tratto può comparire in più gesti (ad es. penna e gomma).
  // Aggiorna tutte le voci: anche gli annullamenti successivi usano il nuovo id.
  const remap = (snapshot: DrawingHistoryEntry["before"]) =>
    Object.fromEntries(
      Object.entries(snapshot).map(([id, element]) => {
        const newId = replacements.get(id);
        return newId ? [newId, element ? { ...element, id: newId } : null] : [id, element];
      })
    );
  const remapEntries = (entries: DrawingHistoryEntry[]) =>
    entries.map(({ before, after }) => ({ before: remap(before), after: remap(after) }));
  return { past: remapEntries(history.past), future: remapEntries(history.future) };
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
    set(applyHistoryEntry(entry, "before", {
      past: state.past.slice(0, -1),
      future: [entry, ...state.future].slice(0, MAX_HISTORY),
    }));
  },

  redo: () => {
    const state = get();
    const entry = state.future[0];
    if (!entry) return;
    set(applyHistoryEntry(entry, "after", {
      past: [...state.past.slice(-(MAX_HISTORY - 1)), entry],
      future: state.future.slice(1),
    }));
  },

  clearHistory: () => set({ past: [], future: [] }),
}));
