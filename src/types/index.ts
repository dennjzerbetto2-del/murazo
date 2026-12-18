export type ElementType = "sticky" | "rect" | "ellipse" | "line" | "frame" | "image" | "text" | "drawing";

export interface Point {
  x: number;
  y: number;
}

export interface BaseElement {
  id: string;
  type: ElementType;
  x: number;
  y: number;
  rotation?: number;
  selected?: boolean;
  locked?: boolean;
  /**
   * Identità del creatore: `admin` per l'amministratore, l'id opaco della
   * sessione ospite altrimenti. Gli elementi storici senza proprietario sono
   * considerati dell'amministratore.
   */
  ownerId?: string;
}

export interface StickyElement extends BaseElement {
  type: "sticky";
  width: number;
  height: number;
  text: string;
  color: string;
}

export interface ShapeElement extends BaseElement {
  type: "rect" | "ellipse";
  width: number;
  height: number;
  fill: string;
  stroke: string;
  strokeWidth: number;
  /** Emoticon o simbolo mostrato al centro della forma. */
  emoji?: string;
  /** Testo mostrato a lato della forma. */
  label?: string;
}

export type LineStyle = "solid" | "dashed" | "dotted";

export interface LineElement extends BaseElement {
  type: "line";
  points: number[]; // [x1,y1,x2,y2,...]
  stroke: string;
  strokeWidth: number;
  style?: LineStyle;
  pointerLength?: number;
  pointerWidth?: number;
  startId?: string;
  endId?: string;
  startAnchor?: "auto" | number;
  endAnchor?: "auto" | number;
  arrowStart?: boolean;
  arrowEnd?: boolean;
}

export type DrawingMode = "pen" | "marker" | "highlighter";

/** Tratto libero (penna, marker o evidenziatore) in coordinate mondo. */
export interface DrawingElement extends BaseElement {
  type: "drawing";
  points: number[]; // [x1,y1,x2,y2,...]
  stroke: string;
  strokeWidth: number;
  /** Opacità complessiva del tratto (l'evidenziatore è semitrasparente). */
  opacity: number;
  mode: DrawingMode;
}

export interface FrameElement extends BaseElement {
  type: "frame";
  width: number;
  height: number;
  title: string;
  stroke: string;
}

export interface ImageElement extends BaseElement {
  type: "image";
  width: number;
  height: number;
  src: string;
  alt?: string;
}

export interface TextElement extends BaseElement {
  type: "text";
  width: number;
  height: number;
  text: string;
  fontSize: number;
  fill: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  align?: "left" | "center" | "right";
  lineHeight?: number;
  /** Elemento emoticon: il glifo segue la dimensione del riquadro. */
  isEmoji?: boolean;
}

export type CanvasElement =
  | StickyElement
  | ShapeElement
  | LineElement
  | FrameElement
  | ImageElement
  | TextElement
  | DrawingElement;

export interface BoardState {
  elements: Record<string, CanvasElement>;
  selectedIds: string[];
  viewport: { x: number; y: number; scale: number };
}

/**
 * Timer condiviso della board. `endsAt` è l'istante (epoch ms) in cui scade:
 * ogni client calcola il tempo rimanente localmente, quindi non serve
 * sincronizzare i singoli tick. `hideTexts` nasconde i contenuti testuali ai
 * partecipanti che non li hanno scritti finché il timer è in esecuzione.
 */
export interface BoardTimer {
  id: string;
  startedAt: number;
  endsAt: number;
  durationMs: number;
  hideTexts: boolean;
}

/** Identità mostrata accanto a un commento o a una risposta. */
export interface CommentAuthor {
  /** `admin` oppure l'id opaco dell'ospite. */
  id: string;
  name: string;
  /** Emoji scelta come avatar; stringa vuota = iniziali. */
  avatar: string;
  color: string;
}

export interface CommentReply {
  id: string;
  author: CommentAuthor;
  text: string;
  createdAt: number;
}

/**
 * Thread di commento ancorato a un punto della board (coordinate mondo, come
 * gli elementi). Le risposte sono annidate nel thread: ogni modifica viene
 * sincronizzata come upsert dell'intero commento.
 */
export interface BoardComment {
  id: string;
  x: number;
  y: number;
  author: CommentAuthor;
  text: string;
  createdAt: number;
  updatedAt?: number;
  resolved: boolean;
  resolvedAt?: number;
  resolvedBy?: string;
  replies: CommentReply[];
}
