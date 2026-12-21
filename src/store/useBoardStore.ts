"use client";

import { create } from "zustand";
import { nanoid } from "nanoid";
import { moveLayer } from "@/lib/layer-order";
import type { LayerMove } from "@/types/sync";
import { BLOCKED_IMAGE_SRC, isSafeImageSource, withSafeImageSource } from "@/lib/image-source";
import { ADMIN_OWNER_ID, isOwnedByViewer } from "@/lib/ownership";
import type {
  BoardComment,
  BoardTimer,
  CanvasElement,
  StickyElement,
  ShapeElement,
  LineElement,
  FrameElement,
  ImageElement,
  TextElement,
  Point,
} from "@/types";

export type SaveStatus = "idle" | "saving" | "saved" | "error" | "unsaved";
export type BoardRole = "admin" | "guest";

interface BoardStore {
  elements: Record<string, CanvasElement>;
  order: string[];
  layerMove: LayerMove | null;
  selectedIds: string[];
  viewport: { x: number; y: number; scale: number };
  tool: "select" | "sticky" | "text" | "rect" | "ellipse" | "circle" | "line" | "frame" | "comment" | "draw";
  /** Colore scelto per la prossima nota adesiva (mostrato nell'anteprima). */
  pendingStickyColor: string;

  boardId: string | null;
  boardTitle: string;
  saveStatus: SaveStatus;
  lastSavedAt: number | null;
  /** Ruolo del visitatore: l'admin modifica tutto, l'ospite solo i suoi elementi. */
  role: BoardRole;
  guestId: string | null;
  /** Timer condiviso impostato dall'amministratore. */
  timer: BoardTimer | null;
  /** Thread di commento sincronizzati con la board. */
  comments: Record<string, BoardComment>;
  /** Posizione (coordinate mondo) del nuovo commento in composizione. */
  commentDraft: Point | null;

  setIdentity: (role: BoardRole, guestId: string | null) => void;
  hydrateBoard: (data: {
    id: string;
    title: string;
    viewport?: { x: number; y: number; scale: number };
    elements: CanvasElement[];
    timer?: BoardTimer | null;
    comments?: BoardComment[];
  }) => void;
  setBoardTitle: (title: string) => void;
  setSaveStatus: (status: SaveStatus) => void;
  markSaved: (at: number) => void;

  setTool: (tool: BoardStore["tool"]) => void;
  addElement: (el: CanvasElement) => void;
  /** Inserisce più elementi in un solo aggiornamento (es. un template). */
  addElements: (els: CanvasElement[]) => void;
  updateElement: (id: string, updates: Partial<CanvasElement>) => void;
  removeElement: (id: string) => void;
  /** Applica un elemento ricevuto dal server senza riemettere operazioni. */
  applyRemoteElement: (el: CanvasElement) => void;
  /** Applica una cancellazione remota, scollegando le linee collegate. */
  applyRemoteDelete: (id: string) => void;
  /**
   * Applica modifiche locali già autorizzate (undo/redo del disegno):
   * `null` elimina l'elemento, un elemento lo inserisce o lo sostituisce.
   */
  applyLocalElements: (changes: Record<string, CanvasElement | null>) => void;
  applyRemoteOrder: (order: string[]) => void;
  applyRemoteTitle: (title: string) => void;
  applyRemoteTimer: (timer: BoardTimer | null) => void;
  applyRemoteComment: (comment: BoardComment) => void;
  applyRemoteCommentDelete: (id: string) => void;
  /** Sostituisce lo stato con uno snapshot completo inviato dal server. */
  applyRemoteReset: (snapshot: {
    elements: CanvasElement[];
    order: string[];
    title: string;
    timer: BoardTimer | null;
    comments: BoardComment[];
  }) => void;
  setCommentDraft: (draft: Point | null) => void;
  addComment: (comment: BoardComment) => void;
  updateComment: (id: string, updater: (comment: BoardComment) => BoardComment) => void;
  removeComment: (id: string) => void;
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
  /** Aggiunge un'emoticon come testo centrato alla posizione indicata. */
  addEmoji: (pos: Point, emoji: string) => string;

  bringToFront: (id: string) => void;
  sendToBack: (id: string) => void;
  bringForward: (id: string) => void;
  sendBackward: (id: string) => void;
}

const colors = ["#fef3c7", "#dcfce7", "#dbeafe", "#fce7f3", "#f3e8ff"];

function pickStickyColor(): string {
  return colors[Math.floor(Math.random() * colors.length)];
}

/** Misure e stile predefiniti degli elementi creati dai tool (riusati dall'anteprima). */
export const ELEMENT_DEFAULTS = {
  sticky: { width: 200, height: 160 },
  text: { width: 360, height: 90 },
  rect: {
    width: 160,
    height: 120,
    fill: "rgba(59,130,246,0.1)",
    stroke: "#3b82f6",
    strokeWidth: 2,
  },
  ellipse: {
    width: 160,
    height: 120,
    fill: "rgba(16,185,129,0.1)",
    stroke: "#10b981",
    strokeWidth: 2,
  },
  circle: {
    width: 140,
    height: 140,
    fill: "rgba(16,185,129,0.1)",
    stroke: "#10b981",
    strokeWidth: 2,
  },
  frame: { width: 400, height: 300, stroke: "#94a3b8" },
} as const;

/** Rimuove un elemento e scollega le linee che lo puntavano. */
function removeWithDetach(
  state: Pick<BoardStore, "elements" | "order" | "selectedIds">,
  id: string
) {
  const rest = { ...state.elements };
  delete rest[id];

  const elements: Record<string, CanvasElement> = {};
  for (const [key, el] of Object.entries(rest)) {
    if (el.type === "line" && (el.startId === id || el.endId === id)) {
      elements[key] = {
        ...el,
        startId: undefined,
        endId: undefined,
        startAnchor: undefined,
        endAnchor: undefined,
      };
    } else {
      elements[key] = el;
    }
  }

  return {
    elements,
    order: state.order.filter((oid) => oid !== id),
    selectedIds: state.selectedIds.filter((sid) => sid !== id),
  };
}

/** Proprietario da assegnare agli elementi creati localmente. */
function ownerFor(state: Pick<BoardStore, "role" | "guestId">): string | undefined {
  return state.role === "admin" ? ADMIN_OWNER_ID : state.guestId ?? undefined;
}

/** Marca un nuovo elemento con il proprietario corrente. */
function withOwner(
  element: CanvasElement,
  state: Pick<BoardStore, "role" | "guestId">
): CanvasElement {
  const ownerId = ownerFor(state);
  return ownerId ? ({ ...element, ownerId } as CanvasElement) : element;
}

function applyLayerMove(state: BoardStore, move: LayerMove): BoardStore | Partial<BoardStore> {
  const element = state.elements[move.id];
  if (!element || !isOwnedByViewer(element, state.role, state.guestId)) return state;
  const order = moveLayer(state.order, move);
  return order === state.order ? state : { order, layerMove: move };
}

export const useBoardStore = create<BoardStore>((set) => ({
  elements: {},
  order: [],
  layerMove: null,
  selectedIds: [],
  viewport: { x: 0, y: 0, scale: 1 },
  tool: "select",
  pendingStickyColor: colors[0],

  boardId: null,
  boardTitle: "Board senza titolo",
  saveStatus: "idle",
  lastSavedAt: null,
  role: "guest",
  guestId: null,
  timer: null,
  comments: {},
  commentDraft: null,

  setIdentity: (role, guestId) => set({ role, guestId }),

  hydrateBoard: ({ id, title, viewport, elements, timer, comments = [] }) =>
    set(() => {
      const map: Record<string, CanvasElement> = {};
      const order: string[] = [];
      for (const el of elements) {
        map[el.id] = withSafeImageSource(el);
        order.push(el.id);
      }
      const commentMap: Record<string, BoardComment> = {};
      for (const comment of comments) commentMap[comment.id] = comment;
      return {
        boardId: id,
        layerMove: null,
        boardTitle: title,
        elements: map,
        order,
        selectedIds: [],
        viewport: viewport ?? { x: 0, y: 0, scale: 1 },
        timer: timer ?? null,
        comments: commentMap,
        commentDraft: null,
        saveStatus: "saved",
        lastSavedAt: Date.now(),
      };
    }),

  setBoardTitle: (title) => set({ boardTitle: title }),
  setSaveStatus: (status) => set({ saveStatus: status }),
  markSaved: (at) => set({ saveStatus: "saved", lastSavedAt: at }),

  setTool: (tool) =>
    set((state) =>
      tool === "sticky" && state.tool !== "sticky"
        ? { tool, pendingStickyColor: pickStickyColor() }
        : { tool }
    ),

  addElement: (el) =>
    set((state) => ({
      elements: { ...state.elements, [el.id]: withOwner(withSafeImageSource(el), state) },
      order: state.order.includes(el.id) ? state.order : [...state.order, el.id],
    })),

  addElements: (els) =>
    set((state) => {
      if (els.length === 0) return state;
      const elements = { ...state.elements };
      const order = [...state.order];
      for (const el of els) {
        elements[el.id] = withOwner(withSafeImageSource(el), state);
        if (!order.includes(el.id)) order.push(el.id);
      }
      return { elements, order, selectedIds: els.map((el) => el.id), tool: "select" };
    }),

  updateElement: (id, updates) =>
    set((state) => {
      const el = state.elements[id];
      if (!el) return state;
      // difesa in profondità: il server rifiuta comunque le modifiche altrui
      if (!isOwnedByViewer(el, state.role, state.guestId)) return state;
      return {
        elements: {
          ...state.elements,
          [id]: withSafeImageSource({ ...el, ...updates } as CanvasElement),
        },
      };
    }),

  removeElement: (id) =>
    set((state) => {
      const el = state.elements[id];
      if (!el || !isOwnedByViewer(el, state.role, state.guestId)) return state;
      return removeWithDetach(state, id);
    }),

  applyRemoteElement: (el) =>
    set((state) => ({
      elements: { ...state.elements, [el.id]: withSafeImageSource(el) },
      order: state.order.includes(el.id) ? state.order : [...state.order, el.id],
    })),

  applyRemoteDelete: (id) =>
    set((state) => (state.elements[id] ? removeWithDetach(state, id) : state)),

  applyLocalElements: (changes) =>
    set((state) => {
      const elements = { ...state.elements };
      let order = state.order;
      let changed = false;

      for (const [id, el] of Object.entries(changes)) {
        if (el === null) {
          if (elements[id]) {
            delete elements[id];
            order = order.filter((oid) => oid !== id);
            changed = true;
          }
        } else {
          elements[id] = el;
          if (!order.includes(id)) order = [...order, id];
          changed = true;
        }
      }

      if (!changed) return state;
      return {
        elements,
        order,
        selectedIds: state.selectedIds.filter((id) => Boolean(elements[id])),
      };
    }),

  applyRemoteOrder: (order) =>
    set((state) => {
      const seen = new Set(order);
      const next = order.filter((id) => state.elements[id]);
      for (const id of state.order) {
        if (!seen.has(id) && state.elements[id]) {
          next.push(id);
          seen.add(id);
        }
      }
      for (const id of Object.keys(state.elements)) {
        if (!seen.has(id)) next.push(id);
      }
      return { order: next };
    }),

  applyRemoteTitle: (title) => set({ boardTitle: title }),

  applyRemoteTimer: (timer) => set({ timer }),

  applyRemoteComment: (comment) =>
    set((state) => ({ comments: { ...state.comments, [comment.id]: comment } })),

  applyRemoteCommentDelete: (id) =>
    set((state) => {
      if (!state.comments[id]) return state;
      const comments = { ...state.comments };
      delete comments[id];
      return { comments };
    }),

  applyRemoteReset: ({ elements, order, title, timer, comments }) =>
    set((state) => {
      const map: Record<string, CanvasElement> = {};
      for (const el of elements) map[el.id] = withSafeImageSource(el);

      const commentMap: Record<string, BoardComment> = {};
      for (const comment of comments) commentMap[comment.id] = comment;

      const seen = new Set<string>();
      const nextOrder: string[] = [];
      for (const id of order) {
        if (map[id] && !seen.has(id)) {
          seen.add(id);
          nextOrder.push(id);
        }
      }
      for (const id of Object.keys(map)) {
        if (!seen.has(id)) {
          seen.add(id);
          nextOrder.push(id);
        }
      }

      return {
        elements: map,
        order: nextOrder,
        boardTitle: title,
        timer,
        comments: commentMap,
        selectedIds: state.selectedIds.filter((id) => Boolean(map[id])),
      };
    }),

  setCommentDraft: (commentDraft) => set({ commentDraft }),

  addComment: (comment) =>
    set((state) => {
      const authorId = state.role === "admin" ? ADMIN_OWNER_ID : state.guestId ?? comment.author.id;
      return {
        comments: {
          ...state.comments,
          [comment.id]: { ...comment, author: { ...comment.author, id: authorId } },
        },
      };
    }),

  updateComment: (id, updater) =>
    set((state) => {
      const existing = state.comments[id];
      if (!existing) return state;
      const next = updater(existing);
      if (next === existing) return state;
      return { comments: { ...state.comments, [id]: next } };
    }),

  removeComment: (id) =>
    set((state) => {
      const existing = state.comments[id];
      if (!existing) return state;
      // difesa in profondità: il server rifiuta comunque le cancellazioni altrui
      if (
        state.role !== "admin" &&
        !(state.guestId !== null && existing.author.id === state.guestId)
      ) {
        return state;
      }
      const comments = { ...state.comments };
      delete comments[id];
      return { comments };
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
    const { width, height } = ELEMENT_DEFAULTS.sticky;
    set((state) => {
      const el: StickyElement = {
        id,
        type: "sticky",
        x: pos.x,
        y: pos.y,
        width,
        height,
        text: "New note",
        color: state.pendingStickyColor,
      };
      return { elements: { ...state.elements, [id]: withOwner(el, state) }, order: [...state.order, id], tool: "select", selectedIds: [id] };
    });
    return id;
  },

  addText: (pos) => {
    const id = nanoid();
    const { width, height } = ELEMENT_DEFAULTS.text;
    const el: TextElement = {
      id,
      type: "text",
      x: pos.x,
      y: pos.y,
      width,
      height,
      text: "Scrivi qualcosa…",
      fontSize: 20,
      fill: "#1e293b",
      bold: false,
      italic: false,
      align: "left",
      lineHeight: 1.3,
    };
    set((state) => ({ elements: { ...state.elements, [id]: withOwner(el, state) }, order: [...state.order, id], tool: "select", selectedIds: [id] }));
    return id;
  },

  addRect: (pos) => {
    const id = nanoid();
    const el: ShapeElement = {
      id,
      type: "rect",
      x: pos.x,
      y: pos.y,
      ...ELEMENT_DEFAULTS.rect,
    };
    set((state) => ({ elements: { ...state.elements, [id]: withOwner(el, state) }, order: [...state.order, id], tool: "select", selectedIds: [id] }));
    return id;
  },

  addEllipse: (pos, shape = "ellipse") => {
    const id = nanoid();
    const el: ShapeElement = {
      id,
      type: "ellipse",
      x: pos.x,
      y: pos.y,
      ...(shape === "circle" ? ELEMENT_DEFAULTS.circle : ELEMENT_DEFAULTS.ellipse),
    };
    set((state) => ({ elements: { ...state.elements, [id]: withOwner(el, state) }, order: [...state.order, id], tool: "select", selectedIds: [id] }));
    return id;
  },

  addFrame: (pos) => {
    const id = nanoid();
    const { width, height, stroke } = ELEMENT_DEFAULTS.frame;
    const el: FrameElement = {
      id,
      type: "frame",
      x: pos.x,
      y: pos.y,
      width,
      height,
      title: "Frame",
      stroke,
    };
    set((state) => ({ elements: { ...state.elements, [id]: withOwner(el, state) }, order: [...state.order, id], tool: "select", selectedIds: [id] }));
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
    set((state) => ({ elements: { ...state.elements, [id]: withOwner(el, state) }, order: [...state.order, id], tool: "select", selectedIds: [id] }));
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
      src: isSafeImageSource(src) ? src : BLOCKED_IMAGE_SRC,
      alt,
    };
    set((state) => ({ elements: { ...state.elements, [id]: withOwner(el, state) }, order: [...state.order, id], tool: "select", selectedIds: [id] }));
    return id;
  },

  addEmoji: (pos, emoji) => {
    const id = nanoid();
    const size = 96;
    const el: TextElement = {
      id,
      type: "text",
      x: pos.x - size / 2,
      y: pos.y - size / 2,
      width: size,
      height: size,
      text: emoji,
      fontSize: 64,
      fill: "#1e293b",
      align: "center",
      lineHeight: 1,
      isEmoji: true,
    };
    set((state) => ({
      elements: { ...state.elements, [id]: withOwner(el, state) },
      order: [...state.order, id],
      tool: "select",
      selectedIds: [id],
    }));
    return id;
  },

  bringToFront: (id) => set((state) => applyLayerMove(state, { id, position: "front" })),
  sendToBack: (id) => set((state) => applyLayerMove(state, { id, position: "back" })),
  bringForward: (id) =>
    set((state) => {
      const index = state.order.indexOf(id);
      const anchorId = state.order[index + 1];
      if (index === -1 || !anchorId) return state;
      return applyLayerMove(state, { id, position: "after", anchorId });
    }),
  sendBackward: (id) =>
    set((state) => {
      const index = state.order.indexOf(id);
      const anchorId = state.order[index - 1];
      if (index <= 0 || !anchorId) return state;
      return applyLayerMove(state, { id, position: "before", anchorId });
    }),
}));
