"use client";

import { create } from "zustand";
import { nanoid } from "nanoid";
import type {
  CanvasElement,
  StickyElement,
  ShapeElement,
  LineElement,
  FrameElement,
  ImageElement,
  TextElement,
  Point,
} from "@/types";

export type SaveStatus = "idle" | "saving" | "saved" | "error";

interface BoardStore {
  elements: Record<string, CanvasElement>;
  order: string[];
  selectedIds: string[];
  viewport: { x: number; y: number; scale: number };
  tool: "select" | "sticky" | "text" | "rect" | "ellipse" | "circle" | "line" | "frame";

  boardId: string | null;
  boardTitle: string;
  saveStatus: SaveStatus;
  lastSavedAt: number | null;

  hydrateBoard: (data: {
    id: string;
    title: string;
    viewport?: { x: number; y: number; scale: number };
    elements: CanvasElement[];
  }) => void;
  setBoardTitle: (title: string) => void;
  setSaveStatus: (status: SaveStatus) => void;
  markSaved: (at: number) => void;

  setTool: (tool: BoardStore["tool"]) => void;
  addElement: (el: CanvasElement) => void;
  updateElement: (id: string, updates: Partial<CanvasElement>) => void;
  removeElement: (id: string) => void;
  select: (ids: string[], add?: boolean) => void;
  clearSelection: () => void;
  setViewport: (v: Partial<BoardStore["viewport"]>) => void;

  addSticky: (pos: Point) => string;
  addText: (pos: Point) => string;
  addRect: (pos: Point) => string;
  addEllipse: (pos: Point, shape?: "ellipse" | "circle") => string;
  addFrame: (pos: Point) => string;
  addLine: (start: Point, end: Point) => string;
  addImage: (pos: Point, src: string, size: { width: number; height: number }, alt?: string) => string;

  bringToFront: (id: string) => void;
  sendToBack: (id: string) => void;
  bringForward: (id: string) => void;
  sendBackward: (id: string) => void;
}

const colors = ["#fef3c7", "#dcfce7", "#dbeafe", "#fce7f3", "#f3e8ff"];

export const useBoardStore = create<BoardStore>((set) => ({
  elements: {},
  order: [],
  selectedIds: [],
  viewport: { x: 0, y: 0, scale: 1 },
  tool: "select",

  boardId: null,
  boardTitle: "Board senza titolo",
  saveStatus: "idle",
  lastSavedAt: null,

  hydrateBoard: ({ id, title, viewport, elements }) =>
    set(() => {
      const map: Record<string, CanvasElement> = {};
      const order: string[] = [];
      for (const el of elements) {
        map[el.id] = el;
        order.push(el.id);
      }
      return {
        boardId: id,
        boardTitle: title,
        elements: map,
        order,
        selectedIds: [],
        viewport: viewport ?? { x: 0, y: 0, scale: 1 },
        saveStatus: "saved",
        lastSavedAt: Date.now(),
      };
    }),

  setBoardTitle: (title) => set({ boardTitle: title }),
  setSaveStatus: (status) => set({ saveStatus: status }),
  markSaved: (at) => set({ saveStatus: "saved", lastSavedAt: at }),

  setTool: (tool) => set({ tool }),

  addElement: (el) =>
    set((state) => ({
      elements: { ...state.elements, [el.id]: el },
      order: state.order.includes(el.id) ? state.order : [...state.order, el.id],
    })),

  updateElement: (id, updates) =>
    set((state) => {
      const el = state.elements[id];
      if (!el) return state;
      return {
        elements: {
          ...state.elements,
          [id]: { ...el, ...updates } as CanvasElement,
        },
      };
    }),

  removeElement: (id) =>
    set((state) => {
      const { [id]: _, ...rest } = state.elements;
      // scollega le linee che puntavano all'elemento rimosso
      const cleaned: Record<string, CanvasElement> = {};
      for (const [key, el] of Object.entries(rest)) {
        if (el.type === "line" && (el.startId === id || el.endId === id)) {
          const { startId, endId, startAnchor, endAnchor, ...lineRest } = el;
          cleaned[key] = { ...lineRest, startId: undefined, endId: undefined } as CanvasElement;
        } else {
          cleaned[key] = el;
        }
      }
      return {
        elements: cleaned,
        order: state.order.filter((oid) => oid !== id),
        selectedIds: state.selectedIds.filter((sid) => sid !== id),
      };
    }),

  select: (ids, add = false) =>
    set((state) => ({
      selectedIds: add ? [...new Set([...state.selectedIds, ...ids])] : ids,
    })),

  clearSelection: () => set({ selectedIds: [] }),

  setViewport: (v) =>
    set((state) => ({ viewport: { ...state.viewport, ...v } })),

  addSticky: (pos) => {
    const id = nanoid();
    const el: StickyElement = {
      id,
      type: "sticky",
      x: pos.x,
      y: pos.y,
      width: 200,
      height: 160,
      text: "New note",
      color: colors[Math.floor(Math.random() * colors.length)],
    };
    set((state) => ({ elements: { ...state.elements, [id]: el }, order: [...state.order, id], tool: "select", selectedIds: [id] }));
    return id;
  },

  addText: (pos) => {
    const id = nanoid();
    const el: TextElement = {
      id,
      type: "text",
      x: pos.x,
      y: pos.y,
      width: 360,
      height: 90,
      text: "Scrivi qualcosa…",
      fontSize: 20,
      fill: "#1e293b",
      bold: false,
      italic: false,
      align: "left",
      lineHeight: 1.3,
    };
    set((state) => ({ elements: { ...state.elements, [id]: el }, order: [...state.order, id], tool: "select", selectedIds: [id] }));
    return id;
  },

  addRect: (pos) => {
    const id = nanoid();
    const el: ShapeElement = {
      id,
      type: "rect",
      x: pos.x,
      y: pos.y,
      width: 160,
      height: 120,
      fill: "rgba(59,130,246,0.1)",
      stroke: "#3b82f6",
      strokeWidth: 2,
    };
    set((state) => ({ elements: { ...state.elements, [id]: el }, order: [...state.order, id], tool: "select", selectedIds: [id] }));
    return id;
  },

  addEllipse: (pos, shape = "ellipse") => {
    const id = nanoid();
    const size = shape === "circle" ? { width: 140, height: 140 } : { width: 160, height: 120 };
    const el: ShapeElement = {
      id,
      type: "ellipse",
      x: pos.x,
      y: pos.y,
      ...size,
      fill: "rgba(16,185,129,0.1)",
      stroke: "#10b981",
      strokeWidth: 2,
    };
    set((state) => ({ elements: { ...state.elements, [id]: el }, order: [...state.order, id], tool: "select", selectedIds: [id] }));
    return id;
  },

  addFrame: (pos) => {
    const id = nanoid();
    const el: FrameElement = {
      id,
      type: "frame",
      x: pos.x,
      y: pos.y,
      width: 400,
      height: 300,
      title: "Frame",
      stroke: "#94a3b8",
    };
    set((state) => ({ elements: { ...state.elements, [id]: el }, order: [...state.order, id], tool: "select", selectedIds: [id] }));
    return id;
  },

  addLine: (start, end) => {
    const id = nanoid();
    const el: LineElement = {
      id,
      type: "line",
      x: 0,
      y: 0,
      points: [start.x, start.y, end.x, end.y],
      stroke: "#1f2937",
      strokeWidth: 2,
      style: "solid",
      arrowEnd: true,
    };
    set((state) => ({ elements: { ...state.elements, [id]: el }, order: [...state.order, id], tool: "select", selectedIds: [id] }));
    return id;
  },

  addImage: (pos, src, size, alt) => {
    const id = nanoid();
    const naturalWidth = Math.max(1, size.width);
    const naturalHeight = Math.max(1, size.height);
    const maxDimension = 640;
    const scale = Math.min(1, maxDimension / Math.max(naturalWidth, naturalHeight));
    const width = Math.max(40, Math.round(naturalWidth * scale));
    const height = Math.max(40, Math.round(naturalHeight * scale));
    const el: ImageElement = {
      id,
      type: "image",
      x: pos.x - width / 2,
      y: pos.y - height / 2,
      width,
      height,
      src,
      alt,
    };
    set((state) => ({ elements: { ...state.elements, [id]: el }, order: [...state.order, id], tool: "select", selectedIds: [id] }));
    return id;
  },

  bringToFront: (id) =>
    set((state) => {
      const order = state.order.filter((oid) => oid !== id);
      if (!state.elements[id]) return state;
      return { order: [...order, id] };
    }),

  sendToBack: (id) =>
    set((state) => {
      const order = state.order.filter((oid) => oid !== id);
      if (!state.elements[id]) return state;
      return { order: [id, ...order] };
    }),

  bringForward: (id) =>
    set((state) => {
      const idx = state.order.indexOf(id);
      if (idx === -1 || idx === state.order.length - 1) return state;
      const order = [...state.order];
      const tmp = order[idx];
      order[idx] = order[idx + 1];
      order[idx + 1] = tmp;
      return { order };
    }),

  sendBackward: (id) =>
    set((state) => {
      const idx = state.order.indexOf(id);
      if (idx <= 0) return state;
      const order = [...state.order];
      const tmp = order[idx];
      order[idx] = order[idx - 1];
      order[idx - 1] = tmp;
      return { order };
    }),
}));
