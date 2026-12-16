"use client";

import { Fragment, useRef, useState, useEffect, useCallback } from "react";
import { Stage, Layer, Rect, Ellipse, Circle, Line, Group, Text, Transformer, Image as KonvaImage } from "react-konva";
import type Konva from "konva";
import { useBoardStore, ELEMENT_DEFAULTS } from "@/store/useBoardStore";
import { isSafeImageSource } from "@/lib/image-source";
import { copyImagesToClipboard, readImageDimensions, uploadImageFile } from "@/lib/images-client";
import {
  ELEMENT_CLIPBOARD_MARKER,
  markSystemClipboard,
  readElementClipboard,
  setElementClipboard,
} from "@/lib/element-clipboard";
import { isOwnedByViewer } from "@/lib/ownership";
import { isElementRedacted } from "@/lib/timer";
import { instantiateTemplate } from "@/lib/template-elements";
import { isEmojiOnlyText } from "@/lib/emojis";
import { borderPoint, lineEndpoints, shapeCenter } from "@/lib/line-geometry";
import type { CanvasElement, StickyElement, ShapeElement, LineElement, FrameElement, ImageElement, TextElement, LineStyle } from "@/types";

/** Tratto Konva in base allo stile scelto. */
function dashFor(style?: LineStyle): number[] | undefined {
  if (style === "dashed") return [12, 8];
  if (style === "dotted") return [1, 9];
  return undefined;
}

type Pt = { x: number; y: number };

function isBox(el: CanvasElement): el is StickyElement | ShapeElement | FrameElement | ImageElement | TextElement {
  return el.type !== "line";
}

/** Con `ctrl` attivo aggancia l'angolo ai multipli di 45°. */
function snapAngleTo(start: Pt, pos: Pt, ctrl: boolean): Pt {
  if (!ctrl) return pos;
  const dx = pos.x - start.x;
  const dy = pos.y - start.y;
  const len = Math.hypot(dx, dy);
  if (len < 1) return pos;
  const step = Math.PI / 4;
  const ang = Math.round(Math.atan2(dy, dx) / step) * step;
  return { x: start.x + Math.cos(ang) * len, y: start.y + Math.sin(ang) * len };
}

function distanceToShape(el: CanvasElement, p: Pt): number {
  if (!isBox(el)) return Infinity;
  const dx = Math.max(el.x - p.x, 0, p.x - (el.x + el.width));
  const dy = Math.max(el.y - p.y, 0, p.y - (el.y + el.height));
  return Math.hypot(dx, dy);
}

function findShapeAt(
  elements: Record<string, CanvasElement>,
  p: Pt,
  threshold = 30,
  exclude?: string
): CanvasElement | null {
  let best: CanvasElement | null = null;
  let bestDist = Infinity;
  for (const el of Object.values(elements)) {
    if (!isBox(el)) continue;
    if (exclude && el.id === exclude) continue;
    const d = distanceToShape(el, p);
    if (d <= threshold && d < bestDist) {
      best = el;
      bestDist = d;
    }
  }
  return best;
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.tagName === "INPUT" ||
    target.tagName === "TEXTAREA" ||
    target.isContentEditable
  );
}

/** Estrae i file immagine da un evento incolla (screenshot, immagini copiate, ecc.). */
function imageFilesFromClipboard(data: DataTransfer | null): File[] {
  if (!data) return [];

  const files: File[] = [];
  for (const item of Array.from(data.items ?? [])) {
    if (item.kind !== "file" || !item.type.startsWith("image/")) continue;
    const file = item.getAsFile();
    if (file) files.push(file);
  }

  if (files.length === 0) {
    for (const file of Array.from(data.files ?? [])) {
      if (file.type.startsWith("image/")) files.push(file);
    }
  }

  return files;
}

/** Estrae un URL immagine dagli appunti (es. "Copia immagine" dal browser). */
function imageUrlFromClipboard(data: DataTransfer | null): string | null {
  if (!data) return null;

  const html = data.getData("text/html");
  if (html) {
    try {
      const doc = new DOMParser().parseFromString(html, "text/html");
      const img = doc.querySelector("img[src]");
      const src = img?.getAttribute("src")?.trim();
      if (!src) {
        /* nessuna immagine nell'HTML */
      } else if (/^https?:\/\//i.test(src) || /^data:image\//i.test(src)) {
        return src;
      } else if (src.startsWith("/api/uploads/")) {
        return new URL(src, window.location.origin).toString();
      }
    } catch {
      /* HTML non leggibile: ignora */
    }
  }

  const uriList = data.getData("text/uri-list") || data.getData("text/plain");
  if (uriList) {
    const line = uriList
      .split("\n")
      .map((value) => value.trim())
      .find((value) => value && !value.startsWith("#"));
    if (line && /^https?:\/\//i.test(line) && /\.(avif|gif|jpe?g|png|svg|webp)(?:[?#].*)?$/i.test(line)) {
      return line;
    }
    if (line && /^data:image\//i.test(line)) return line;
  }

  return null;
}

async function fetchImageAsFile(url: string): Promise<File | null> {
  try {
    if (url.startsWith("data:image/")) {
      const res = await fetch(url);
      const blob = await res.blob();
      if (!blob.type.startsWith("image/")) return null;
      return new File([blob], "pasted-image", { type: blob.type });
    }

    const res = await fetch(url, { mode: "cors", credentials: "omit" });
    if (!res.ok) return null;
    const blob = await res.blob();
    if (!blob.type.startsWith("image/")) return null;

    const type = blob.type || "image/png";
    const ext = type.split("/")[1]?.split("+")[0] || "png";
    return new File([blob], `pasted-image.${ext}`, { type });
  } catch {
    return null;
  }
}

function useLoadedImage(src: string): HTMLImageElement | null {
  const [loaded, setLoaded] = useState<{ src: string; image: HTMLImageElement } | null>(null);

  useEffect(() => {
    let cancelled = false;
    // non caricare URL esterni: un collaboratore potrebbe inserire un URL di
    // tracking o verso la rete locale e farlo richiedere a ogni spettatore
    if (!isSafeImageSource(src)) return;

    const img = new window.Image();
    img.onload = () => {
      if (!cancelled) setLoaded({ src, image: img });
    };
    img.onerror = () => {
      if (!cancelled) setLoaded(null);
    };
    img.src = src;
    return () => {
      cancelled = true;
    };
  }, [src]);

  return loaded?.src === src ? loaded.image : null;
}

function ImageNode({
  el,
  draggable,
  onSelect,
  onUpdate,
}: {
  el: ImageElement;
  draggable: boolean;
  onSelect: () => void;
  onUpdate: (updates: Partial<ImageElement>) => void;
}) {
  const image = useLoadedImage(el.src);

  return (
    <Group
      id={el.id}
      x={el.x}
      y={el.y}
      draggable={draggable}
      onClick={(e) => {
        e.cancelBubble = true;
        onSelect();
      }}
      onDragMove={(e) => onUpdate({ x: e.target.x(), y: e.target.y() })}
      onDragEnd={(e) => onUpdate({ x: e.target.x(), y: e.target.y() })}
      onTransformEnd={(e) => {
        const node = e.target;
        const sx = node.scaleX();
        const sy = node.scaleY();
        node.scaleX(1);
        node.scaleY(1);
        onUpdate({
          x: node.x(),
          y: node.y(),
          width: Math.max(40, el.width * sx),
          height: Math.max(40, el.height * sy),
        });
      }}
    >
      {/* area di click/trascinamento, visibile mentre l'immagine carica */}
      <Rect width={el.width} height={el.height} fill="#f8fafc" stroke="#e2e8f0" strokeWidth={1} cornerRadius={4} />
      {image && (
        <KonvaImage
          image={image}
          width={el.width}
          height={el.height}
          cornerRadius={4}
          listening={false}
        />
      )}
    </Group>
  );
}

function ShapeNode({
  el,
  draggable,
  onSelect,
  onUpdate,
}: {
  el: ShapeElement;
  draggable: boolean;
  onSelect: () => void;
  onUpdate: (updates: Partial<ShapeElement>) => void;
}) {
  const emojiSize = Math.min(el.width, el.height) * 0.45;

  return (
    <Fragment>
      <Group
        id={el.id}
        x={el.x}
        y={el.y}
        draggable={draggable}
        onClick={(e) => {
          e.cancelBubble = true;
          onSelect();
        }}
        onDragMove={(e) => onUpdate({ x: e.target.x(), y: e.target.y() })}
        onDragEnd={(e) => onUpdate({ x: e.target.x(), y: e.target.y() })}
        onTransformEnd={(e) => {
          const node = e.target;
          const sx = node.scaleX();
          const sy = node.scaleY();
          node.scaleX(1);
          node.scaleY(1);
          onUpdate({
            x: node.x(),
            y: node.y(),
            width: Math.max(40, el.width * sx),
            height: Math.max(40, el.height * sy),
          });
        }}
      >
        {el.type === "ellipse" ? (
          <Ellipse
            x={el.width / 2}
            y={el.height / 2}
            radiusX={el.width / 2}
            radiusY={el.height / 2}
            fill={el.fill}
            stroke={el.stroke}
            strokeWidth={el.strokeWidth}
          />
        ) : (
          <Rect
            width={el.width}
            height={el.height}
            fill={el.fill}
            stroke={el.stroke}
            strokeWidth={el.strokeWidth}
            cornerRadius={6}
          />
        )}

        {el.emoji && (
          <Text
            text={el.emoji}
            width={el.width}
            height={el.height}
            align="center"
            verticalAlign="middle"
            fontSize={emojiSize}
            fontFamily="'Apple Color Emoji', 'Segoe UI Emoji', 'Noto Color Emoji', sans-serif"
            listening={false}
          />
        )}
      </Group>

      {el.label && (
        <Text
          x={el.x + el.width + 12}
          y={el.y}
          width={220}
          height={el.height}
          text={el.label}
          fontSize={14}
          fontStyle="bold"
          fill="#1e293b"
          wrap="word"
          lineHeight={1.35}
          verticalAlign="middle"
          listening={false}
        />
      )}
    </Fragment>
  );
}

function LineHandles({
  line,
  elements,
  scale,
  onUpdate,
}: {
  line: LineElement;
  elements: Record<string, CanvasElement>;
  scale: number;
  onUpdate: (id: string, updates: Partial<CanvasElement>) => void;
}) {
  const base = useRef<{ p0: Pt; p1: Pt } | null>(null);
  const { p0, p1 } = lineEndpoints(line, elements);

  /** Al primo movimento sgancia la linea dalle forme collegate. */
  const handleDragStart = () => {
    base.current = { p0, p1 };
    onUpdate(line.id, {
      points: [p0.x, p0.y, p1.x, p1.y],
      startId: undefined,
      endId: undefined,
      startAnchor: undefined,
      endAnchor: undefined,
    });
  };

  /** Sposta un estremo mantenendo fermo l'altro: cambiano lunghezza e angolo. */
  const handleDragMove = (which: 0 | 1, pos: Pt, ctrl: boolean) => {
    const b = base.current;
    if (!b) return;
    const fixed = which === 0 ? b.p1 : b.p0;
    const moved = snapAngleTo(fixed, pos, ctrl);
    const startPt = which === 0 ? moved : b.p0;
    const endPt = which === 0 ? b.p1 : moved;
    onUpdate(line.id, { points: [startPt.x, startPt.y, endPt.x, endPt.y] });
  };

  return (
    <>
      {[
        { which: 0 as const, point: p0 },
        { which: 1 as const, point: p1 },
      ].map(({ which, point }) => (
        <Circle
          key={`line-handle-${line.id}-${which}`}
          x={point.x}
          y={point.y}
          radius={7 / scale}
          fill="#ffffff"
          stroke="#0f172a"
          strokeWidth={2 / scale}
          draggable
          onClick={(e) => {
            e.cancelBubble = true;
          }}
          onDragStart={(e) => {
            e.cancelBubble = true;
            handleDragStart();
          }}
          onDragMove={(e) => {
            const node = e.target;
            handleDragMove(
              which,
              { x: node.x(), y: node.y() },
              !!(e.evt?.ctrlKey || e.evt?.metaKey)
            );
          }}
          onDragEnd={() => {
            base.current = null;
          }}
        />
      ))}
    </>
  );
}

function TextNode({
  el,
  draggable,
  editing,
  hidden,
  onSelect,
  onEdit,
  onUpdate,
}: {
  el: TextElement;
  draggable: boolean;
  editing: boolean;
  /** Contenuto riservato: il timer lo nasconde ai non autori. */
  hidden: boolean;
  onSelect: () => void;
  onEdit: () => void;
  onUpdate: (updates: Partial<TextElement>) => void;
}) {
  const fontStyle =
    [el.italic ? "italic" : "", el.bold ? "bold" : ""].filter(Boolean).join(" ") || "normal";
  const emojiElement = el.isEmoji === true || isEmojiOnlyText(el.text);

  return (
    <Group
      id={el.id}
      x={el.x}
      y={el.y}
      draggable={draggable}
      onClick={(e) => {
        e.cancelBubble = true;
        onSelect();
      }}
      onDblClick={(e) => {
        e.cancelBubble = true;
        onEdit();
      }}
      onDragMove={(e) => onUpdate({ x: e.target.x(), y: e.target.y() })}
      onDragEnd={(e) => onUpdate({ x: e.target.x(), y: e.target.y() })}
      onTransformEnd={(e) => {
        const node = e.target;
        const sx = node.scaleX();
        const sy = node.scaleY();
        node.scaleX(1);
        node.scaleY(1);
        const width = Math.max(40, el.width * sx);
        const height = Math.max(24, el.height * sy);
        if (emojiElement) {
          // l'emoticon occupa il riquadro: il font cresce insieme alla forma
          const fontSize = Math.max(8, Math.min(width, height) * (2 / 3));
          onUpdate({ x: node.x(), y: node.y(), width, height, fontSize });
        } else {
          onUpdate({ x: node.x(), y: node.y(), width, height });
        }
      }}
    >
      {/* area di click, utile anche quando il testo è vuoto */}
      <Rect width={el.width} height={el.height} fill="#ffffff" opacity={0.001} />
      {hidden ? (
        <>
          <Rect
            width={el.width}
            height={el.height}
            fill="rgba(148,163,184,0.14)"
            stroke="#cbd5e1"
            strokeWidth={1}
            dash={[6, 4]}
            cornerRadius={4}
            listening={false}
          />
          <Text
            text="Testo nascosto"
            width={el.width}
            height={el.height}
            fontSize={13}
            fontFamily="Arial, Helvetica, sans-serif"
            fontStyle="italic"
            fill="#94a3b8"
            align="center"
            verticalAlign="middle"
            wrap="word"
            listening={false}
          />
        </>
      ) : (
        !editing && (
          <Text
            text={el.text}
            width={el.width}
            height={el.height}
            fontSize={el.fontSize}
            fontFamily="Arial, Helvetica, sans-serif"
            fontStyle={fontStyle}
            textDecoration={el.underline ? "underline" : ""}
            fill={el.fill}
            align={el.align ?? "left"}
            verticalAlign={emojiElement ? "middle" : "top"}
            lineHeight={el.lineHeight ?? 1.3}
            wrap="word"
            listening={false}
          />
        )
      )}
    </Group>
  );
}

export default function CanvasBoard() {
  const stageRef = useRef<any>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const transformerRef = useRef<any>(null);
  const previewRef = useRef<Konva.Group>(null);
  const previewShownRef = useRef(false);
  const dragBase = useRef<Record<string, number[]>>({});

  const {
    elements,
    order,
    selectedIds,
    viewport,
    tool,
    pendingStickyColor,
    role,
    guestId,
    timer,
    setViewport,
    addSticky,
    addText,
    addRect,
    addEllipse,
    addFrame,
    addLine,
    select,
    clearSelection,
    setTool,
    setCommentDraft,
    updateElement,
  } = useBoardStore();

  const lineStartRef = useRef<{ x: number; y: number; id?: string } | null>(null);
  const lineDragRef = useRef<Pt | null>(null);
  const ctrlRef = useRef(false);
  const [lineStart, setLineStart] = useState<{ x: number; y: number; id?: string } | null>(null);
  const [lineDrag, setLineDrag] = useState<Pt | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editText, setEditText] = useState("");
  const [editPos, setEditPos] = useState({ x: 0, y: 0, width: 200, height: 160 });
  const [importing, setImporting] = useState(0);
  const editingIdRef = useRef<string | null>(null);
  /** I tool che creano un elemento con un click mostrano l'anteprima sotto il mouse. */
  const creationTool = tool !== "select" && tool !== "line" && tool !== "comment";

  /** Orologio locale per nascondere i testi finché il timer è in esecuzione. */
  const [timerNow, setTimerNow] = useState(() => Date.now());
  useEffect(() => {
    if (!timer) return;
    const id = window.setInterval(() => setTimerNow(Date.now()), 500);
    return () => window.clearInterval(id);
  }, [timer]);

  /** L'admin può modificare tutto; l'ospite solo gli elementi che ha creato. */
  const canEditElement = (el: CanvasElement) => isOwnedByViewer(el, role, guestId);

  /** Contenuto testuale riservato: visibile solo al suo autore durante il timer. */
  const isRedacted = (el: CanvasElement) =>
    isElementRedacted(el, timer, role, guestId, timerNow);

  useEffect(() => {
    editingIdRef.current = editingId;
  }, [editingId]);

  useEffect(() => {
    if (editingId && textareaRef.current) {
      textareaRef.current.focus();
      textareaRef.current.select();
    }
  }, [editingId]);

  const pasteImages = useCallback(async (files: File[]) => {
    const stage = stageRef.current;
    const { viewport: vp } = useBoardStore.getState();
    const pointer = stage?.getPointerPosition?.();
    const stageWidth = stage?.width?.() ?? window.innerWidth;
    const stageHeight = stage?.height?.() ?? window.innerHeight;
    const screen = pointer ?? { x: stageWidth / 2, y: stageHeight / 2 };
    const base = {
      x: (screen.x - vp.x) / vp.scale,
      y: (screen.y - vp.y) / vp.scale,
    };

    setImporting((count) => count + files.length);
    for (let index = 0; index < files.length; index += 1) {
      try {
        const file = files[index];
        const size = await readImageDimensions(file);
        const src = await uploadImageFile(file);
        const offset = index * 24;
        useBoardStore.getState().addImage(
          { x: base.x + offset, y: base.y + offset },
          src,
          size,
          file.name || undefined
        );
      } catch {
        /* file non decodificabile: lo si ignora */
      } finally {
        setImporting((count) => Math.max(0, count - 1));
      }
    }
  }, []);

  useEffect(() => {
    const handlePaste = (e: ClipboardEvent) => {
      if (editingIdRef.current || isEditableTarget(e.target)) return;

      const pasteInternalElements = () => {
        const copied = readElementClipboard();
        if (copied.length === 0) return false;
        const stage = stageRef.current;
        const { viewport: vp } = useBoardStore.getState();
        const pointer = stage?.getPointerPosition?.();
        const stageWidth = stage?.width?.() ?? window.innerWidth;
        const stageHeight = stage?.height?.() ?? window.innerHeight;
        const screen = pointer ?? { x: stageWidth / 2, y: stageHeight / 2 };
        const center = {
          x: (screen.x - vp.x) / vp.scale,
          y: (screen.y - vp.y) / vp.scale,
        };
        useBoardStore.getState().addElements(instantiateTemplate(copied, center));
        return true;
      };

      // prima le immagini vere (screenshot, file copiati dal sistema), a meno
      // che la copia non sia stata fatta poco fa dentro Murazo
      const files = imageFilesFromClipboard(e.clipboardData);
      const copiedHere =
        e.clipboardData?.getData("text/plain") === ELEMENT_CLIPBOARD_MARKER;
      if (files.length > 0 && !copiedHere) {
        e.preventDefault();
        void pasteImages(files);
        return;
      }

      // immagini copiate dal browser come URL/HTML (nessun file nel clipboard)
      if (!copiedHere) {
        const imageUrl = imageUrlFromClipboard(e.clipboardData);
        if (imageUrl) {
          e.preventDefault();
          void (async () => {
            const file = await fetchImageAsFile(imageUrl);
            if (file) {
              await pasteImages([file]);
              return;
            }
            pasteInternalElements();
          })();
          return;
        }
      }

      // poi gli elementi copiati dalla board: chiunque può incollarne una
      // copia, che il server assegna al nuovo proprietario
      if (pasteInternalElements()) e.preventDefault();
    };

    window.addEventListener("paste", handlePaste);
    return () => window.removeEventListener("paste", handlePaste);
  }, [pasteImages]);

  useEffect(() => {
    const handleCopy = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== "c") return;
      if (editingIdRef.current || isEditableTarget(e.target)) return;

      const state = useBoardStore.getState();
      const selected = state.selectedIds
        .map((id) => state.elements[id])
        .filter((el): el is CanvasElement => Boolean(el))
        // non copiare i testi nascosti: incollarli ne rivelerebbe il contenuto
        .filter((el) => !isElementRedacted(el, state.timer, state.role, state.guestId, Date.now()));
      if (selected.length === 0) return;

      e.preventDefault();
      setElementClipboard(selected);

      // conserva anche il comportamento storico: le sole immagini finiscono
      // negli appunti di sistema come PNG
      const images = selected.filter((el): el is ImageElement => el.type === "image");
      if (images.length === selected.length) {
        void copyImagesToClipboard(images);
      } else {
        // evita che un Ctrl/Cmd+V incolli un'immagine rimasta negli appunti
        // di sistema al posto dell'elemento appena copiato
        markSystemClipboard();
      }
    };

    window.addEventListener("keydown", handleCopy);
    return () => window.removeEventListener("keydown", handleCopy);
  }, []);

  useEffect(() => {
    if (!transformerRef.current || !stageRef.current) return;
    const stage = stageRef.current;
    const nodes = selectedIds
      .filter((id) => {
        const el = elements[id];
        return el && el.type !== "line" && isOwnedByViewer(el, role, guestId);
      })
      .map((id) => stage.findOne("#" + id))
      .filter(Boolean);
    transformerRef.current.nodes(nodes);
    transformerRef.current.getLayer()?.batchDraw();
  }, [selectedIds, elements, role, guestId]);

  useEffect(() => {
    if (tool !== "line") {
      lineStartRef.current = null;
      lineDragRef.current = null;
      setLineStart(null);
      setLineDrag(null);
    }
  }, [tool]);

  /** Nasconde l'anteprima quando si cambia tool. */
  useEffect(() => {
    previewShownRef.current = false;
    const node = previewRef.current;
    if (node) {
      node.visible(false);
      node.getLayer()?.batchDraw();
    }
  }, [tool]);

  const pointerPos = (): Pt => {
    const stage = stageRef.current;
    const pointer = stage.getPointerPosition();
    return {
      x: (pointer.x - viewport.x) / viewport.scale,
      y: (pointer.y - viewport.y) / viewport.scale,
    };
  };

  /** Sposta l'anteprima dell'elemento da creare sotto il puntatore. */
  const movePreview = () => {
    const node = previewRef.current;
    if (!node) return;
    node.position(pointerPos());
    if (!previewShownRef.current) {
      previewShownRef.current = true;
      node.visible(true);
    }
    node.getLayer()?.batchDraw();
  };

  const hidePreview = () => {
    previewShownRef.current = false;
    const node = previewRef.current;
    if (!node) return;
    node.visible(false);
    node.getLayer()?.batchDraw();
  };

  const handleWheel = (e: any) => {
    e.evt.preventDefault();
    const scaleBy = 1.05;
    const stage = stageRef.current;
    const oldScale = viewport.scale;
    const pointer = stage.getPointerPosition();

    const mousePointTo = {
      x: (pointer.x - viewport.x) / oldScale,
      y: (pointer.y - viewport.y) / oldScale,
    };

    const newScale = e.evt.deltaY < 0 ? oldScale * scaleBy : oldScale / scaleBy;
    const clamped = Math.max(0.1, Math.min(4, newScale));

    setViewport({
      scale: clamped,
      x: pointer.x - mousePointTo.x * clamped,
      y: pointer.y - mousePointTo.y * clamped,
    });
  };

  const startEdit = (el: StickyElement | FrameElement | TextElement) => {
    if (!canEditElement(el)) return;
    if (isRedacted(el)) return;
    const stage = stageRef.current;
    const x = stage.x() + el.x * viewport.scale;
    const y = stage.y() + el.y * viewport.scale;
    setEditingId(el.id);
    setEditText(el.type === "frame" ? el.title : el.text);
    if (el.type === "sticky") {
      setEditPos({ x, y, width: el.width * viewport.scale, height: el.height * viewport.scale });
    } else if (el.type === "text") {
      setEditPos({
        x,
        y,
        width: Math.max(80, el.width * viewport.scale),
        height: Math.max(24, el.height * viewport.scale),
      });
    } else {
      setEditPos({ x, y: y - 24, width: Math.max(120, el.width * viewport.scale), height: 24 });
    }
  };

  const commitEdit = () => {
    if (!editingId) return;
    const el = elements[editingId];
    if (el && el.type === "sticky") updateElement(editingId, { text: editText });
    if (el && el.type === "text") {
      updateElement(editingId, {
        text: editText,
        isEmoji: el.isEmoji ? isEmojiOnlyText(editText) : el.isEmoji,
      });
    }
    if (el && el.type === "frame") updateElement(editingId, { title: editText });
    setEditingId(null);
  };

  const clearLineDraft = () => {
    lineStartRef.current = null;
    lineDragRef.current = null;
    setLineStart(null);
    setLineDrag(null);
  };

  const completeLine = (pos: Pt) => {
    const start = lineStartRef.current;
    if (!start) return;
    const startEl = start.id ? elements[start.id] : undefined;
    const endEl = findShapeAt(elements, pos, 30, start.id);

    const startPt = startEl ? shapeCenter(startEl) : { x: start.x, y: start.y };
    const endPt = endEl ? shapeCenter(endEl) : pos;

    const id = addLine(startPt, endPt);
    updateElement(id, {
      points: [startPt.x, startPt.y, endPt.x, endPt.y],
      startId: startEl?.id,
      endId: endEl?.id,
    } as Partial<LineElement>);

    clearLineDraft();
  };

  /** Con Ctrl (o Cmd) attivo aggancia l'angolo ai multipli di 45°. */
  const snapAngle = (start: Pt, pos: Pt, ctrl = ctrlRef.current): Pt => snapAngleTo(start, pos, ctrl);

  const handleMouseDown = (e: any) => {
    ctrlRef.current = !!(e?.evt?.ctrlKey || e?.evt?.metaKey);
    if (editingId) return;
    if (tool === "comment") {
      // il thread viene creato solo quando l'utente invia il commento
      setCommentDraft(pointerPos());
      setTool("select");
      return;
    }
    if (tool !== "line") return;
    const raw = pointerPos();

    if (lineStartRef.current) {
      completeLine(snapAngle(lineStartRef.current, raw));
      return;
    }

    const hit = findShapeAt(elements, raw, 30);
    const start = hit
      ? { ...shapeCenter(hit), id: hit.id }
      : { x: raw.x, y: raw.y };
    lineStartRef.current = start;
    lineDragRef.current = raw;
    setLineStart(start);
    setLineDrag(raw);
  };

  const handleMouseMove = (e: any) => {
    ctrlRef.current = !!(e?.evt?.ctrlKey || e?.evt?.metaKey);
    if (creationTool) movePreview();
    if (tool !== "line" || !lineStartRef.current) return;
    const pos = snapAngle(lineStartRef.current, pointerPos());
    lineDragRef.current = pos;
    setLineDrag(pos);
  };

  const handleMouseUp = (e: any) => {
    ctrlRef.current = !!(e?.evt?.ctrlKey || e?.evt?.metaKey);
    if (tool !== "line" || !lineStartRef.current) return;
    const start = lineStartRef.current;
    const pos = snapAngle(start, pointerPos());
    const dist = Math.hypot(pos.x - start.x, pos.y - start.y);
    if (dist > 8) {
      completeLine(pos);
    }
  };

  const handleClick = (e: any) => {
    if (editingId) {
      commitEdit();
      return;
    }
    if (e.target !== e.target.getStage()) return;

    const pos = pointerPos();
    if (tool === "sticky") addSticky(pos);
    else if (tool === "text") {
      const id = addText(pos);
      const el = useBoardStore.getState().elements[id];
      if (el?.type === "text") startEdit(el);
    } else if (tool === "rect") addRect(pos);
    else if (tool === "ellipse") addEllipse(pos, e.evt?.shiftKey ? "circle" : "ellipse");
    else if (tool === "circle") addEllipse(pos, "circle");
    else if (tool === "frame") addFrame(pos);
    else if (tool === "select") clearSelection();
  };

  const elementList = order.map((id) => elements[id]).filter(Boolean) as CanvasElement[];
  const selectedEl = selectedIds.length === 1 ? elements[selectedIds[0]] : undefined;
  const selectedLine = selectedEl?.type === "line" ? (selectedEl as LineElement) : undefined;
  const editingEl = editingId ? elements[editingId] : undefined;
  const editingTextEl = editingEl?.type === "text" ? editingEl : undefined;
  const editingSticky = editingEl?.type === "sticky";
  const editingFrame = editingEl?.type === "frame";
  const previewEllipse = tool === "circle" ? ELEMENT_DEFAULTS.circle : ELEMENT_DEFAULTS.ellipse;

  return (
    <div className="w-full h-full relative">
      <Stage
        ref={stageRef}
        width={typeof window !== "undefined" ? window.innerWidth : 1920}
        height={typeof window !== "undefined" ? window.innerHeight : 1080}
        scaleX={viewport.scale}
        scaleY={viewport.scale}
        x={viewport.x}
        y={viewport.y}
        draggable={tool === "select" && !editingId}
        onDragMove={(e) => {
          if (e.target === stageRef.current) setViewport({ x: e.target.x(), y: e.target.y() });
        }}
        onDragEnd={(e) => {
          if (e.target === stageRef.current) setViewport({ x: e.target.x(), y: e.target.y() });
        }}
        onWheel={handleWheel}
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
        onClick={handleClick}
        onMouseLeave={hidePreview}
        style={{
          cursor:
            tool === "line" || tool === "comment"
              ? "crosshair"
              : tool === "text"
                ? "text"
                : tool === "select"
                  ? "default"
                  : "copy",
        }}
        className="bg-neutral-100"
      >
        <Layer>
          {/* anteprima linea in disegno */}
          {lineStart && lineDrag && tool === "line" && (() => {
            const s = lineStart.id ? elements[lineStart.id] : undefined;
            const p0 = s ? borderPoint(s, lineDrag) : { x: lineStart.x, y: lineStart.y };
            return (
              <Line
                points={[p0.x, p0.y, lineDrag.x, lineDrag.y]}
                stroke="#0f172a"
                strokeWidth={2}
                dash={[6, 3]}
                lineCap="round"
                listening={false}
              />
            );
          })()}

          {elementList.map((el) => {
            if (el.type === "frame") {
              const f = el as FrameElement;
              return (
                <Group
                  id={f.id}
                  key={f.id}
                  x={f.x}
                  y={f.y}
                  draggable={tool === "select" && !editingId && canEditElement(f)}
                  onClick={(e) => { e.cancelBubble = true; if (tool === "select") select([f.id]); }}
                  onDblClick={(e) => { e.cancelBubble = true; if (tool === "select") startEdit(f); }}
                  onDragMove={(e) => updateElement(f.id, { x: e.target.x(), y: e.target.y() })}
                  onDragEnd={(e) => updateElement(f.id, { x: e.target.x(), y: e.target.y() })}
                  onTransformEnd={(e) => {
                    const node: any = e.target;
                    const sx = node.scaleX();
                    const sy = node.scaleY();
                    node.scaleX(1);
                    node.scaleY(1);
                    updateElement(f.id, {
                      x: node.x(),
                      y: node.y(),
                      width: Math.max(120, f.width * sx),
                      height: Math.max(100, f.height * sy),
                    });
                  }}
                >
                  <Rect width={f.width} height={f.height} stroke={f.stroke} strokeWidth={2} dash={[8, 4]} fill="transparent" />
                  {editingId !== f.id && <Text text={f.title} x={8} y={-20} fontSize={14} fill="#475569" fontStyle="bold" />}
                </Group>
              );
            }

            if (el.type === "sticky") {
              const s = el as StickyElement;
              return (
                <Group
                  id={s.id}
                  key={s.id}
                  x={s.x}
                  y={s.y}
                  draggable={tool === "select" && !editingId && canEditElement(s) && !isRedacted(s)}
                  onClick={(e) => { e.cancelBubble = true; if (tool === "select") select([s.id]); }}
                  onDblClick={(e) => { e.cancelBubble = true; if (tool === "select") startEdit(s); }}
                  onDragMove={(e) => updateElement(s.id, { x: e.target.x(), y: e.target.y() })}
                  onDragEnd={(e) => updateElement(s.id, { x: e.target.x(), y: e.target.y() })}
                  onTransformEnd={(e) => {
                    const node: any = e.target;
                    const sx = node.scaleX();
                    const sy = node.scaleY();
                    node.scaleX(1);
                    node.scaleY(1);
                    updateElement(s.id, {
                      x: node.x(),
                      y: node.y(),
                      width: Math.max(100, s.width * sx),
                      height: Math.max(80, s.height * sy),
                    });
                  }}
                >
                  <Rect width={s.width} height={s.height} fill={s.color} shadowColor="black" shadowBlur={6} shadowOpacity={0.15} shadowOffsetY={2} cornerRadius={4} />
                  {editingId !== s.id &&
                    (isRedacted(s) ? (
                      <Text
                        text="Testo nascosto"
                        x={12}
                        y={12}
                        width={s.width - 24}
                        height={s.height - 24}
                        fontSize={14}
                        fontStyle="italic"
                        fill="#94a3b8"
                        align="center"
                        verticalAlign="middle"
                        wrap="word"
                        lineHeight={1.4}
                        listening={false}
                      />
                    ) : (
                      <Text
                        text={s.text}
                        x={12}
                        y={12}
                        width={s.width - 24}
                        height={s.height - 24}
                        fontSize={14}
                        fill="#1e293b"
                        wrap="word"
                        lineHeight={1.4}
                      />
                    ))}
                </Group>
              );
            }

            if (el.type === "image") {
              const img = el as ImageElement;
              return (
                <ImageNode
                  key={img.id}
                  el={img}
                  draggable={tool === "select" && !editingId && canEditElement(img)}
                  onSelect={() => {
                    if (tool === "select") select([img.id]);
                  }}
                  onUpdate={(updates) => updateElement(img.id, updates)}
                />
              );
            }

            if (el.type === "rect" || el.type === "ellipse") {
              const shape = el as ShapeElement;
              return (
                <ShapeNode
                  key={shape.id}
                  el={shape}
                  draggable={tool === "select" && !editingId && canEditElement(shape)}
                  onSelect={() => {
                    if (tool === "select") select([shape.id]);
                  }}
                  onUpdate={(updates) => updateElement(shape.id, updates)}
                />
              );
            }

            if (el.type === "text") {
              const t = el as TextElement;
              return (
                <TextNode
                  key={t.id}
                  el={t}
                  draggable={tool === "select" && !editingId && canEditElement(t) && !isRedacted(t)}
                  editing={editingId === t.id}
                  hidden={isRedacted(t)}
                  onSelect={() => {
                    if (tool === "select") select([t.id]);
                  }}
                  onEdit={() => {
                    if (tool === "select") startEdit(t);
                  }}
                  onUpdate={(updates) => updateElement(t.id, updates)}
                />
              );
            }

            if (el.type === "line") {
              const l = el as LineElement;
              const { p0, p1 } = lineEndpoints(l, elements);
              const ang = Math.atan2(p1.y - p0.y, p1.x - p0.x);
              const arrowLen = 12;

              const arrowAt = (tip: Pt, dir: number) => (
                <Group>
                  <Line
                    points={[
                      tip.x - arrowLen * Math.cos(dir - Math.PI / 7),
                      tip.y - arrowLen * Math.sin(dir - Math.PI / 7),
                      tip.x,
                      tip.y,
                    ]}
                    stroke={l.stroke}
                    strokeWidth={l.strokeWidth}
                    lineCap="round"
                    listening={false}
                  />
                  <Line
                    points={[
                      tip.x - arrowLen * Math.cos(dir + Math.PI / 7),
                      tip.y - arrowLen * Math.sin(dir + Math.PI / 7),
                      tip.x,
                      tip.y,
                    ]}
                    stroke={l.stroke}
                    strokeWidth={l.strokeWidth}
                    lineCap="round"
                    listening={false}
                  />
                </Group>
              );

              const dash = dashFor(l.style);

              return (
                <Group
                  id={l.id}
                  key={l.id}
                  draggable={tool === "select" && !editingId && canEditElement(l)}
                  onClick={(e) => { e.cancelBubble = true; if (tool === "select") select([l.id]); }}
                  onDragStart={() => {
                    dragBase.current[l.id] = [p0.x, p0.y, p1.x, p1.y];
                    if (l.startId || l.endId) {
                      updateElement(l.id, {
                        points: [p0.x, p0.y, p1.x, p1.y],
                        startId: undefined,
                        endId: undefined,
                        startAnchor: undefined,
                        endAnchor: undefined,
                      });
                    }
                  }}
                  onDragMove={(e) => {
                    const node = e.target;
                    const dx = node.x();
                    const dy = node.y();
                    node.x(0);
                    node.y(0);
                    const b = dragBase.current[l.id];
                    if (!b) return;
                    updateElement(l.id, { points: [b[0] + dx, b[1] + dy, b[2] + dx, b[3] + dy] });
                  }}
                  onDragEnd={(e) => {
                    const node = e.target;
                    node.x(0);
                    node.y(0);
                    delete dragBase.current[l.id];
                  }}
                >
                  {/* area di click più ampia */}
                  <Line points={[p0.x, p0.y, p1.x, p1.y]} stroke="transparent" strokeWidth={Math.max(14, l.strokeWidth + 12)} lineCap="round" />
                  <Line
                    points={[p0.x, p0.y, p1.x, p1.y]}
                    stroke={l.stroke}
                    strokeWidth={l.strokeWidth}
                    lineCap="round"
                    lineJoin="round"
                    dash={dash}
                    dashOffset={0}
                    listening={false}
                  />
                  {l.arrowEnd !== false && arrowAt(p1, ang)}
                  {l.arrowStart && arrowAt(p0, ang + Math.PI)}
                </Group>
              );
            }

            return null;
          })}

          {/* anteprima dell'elemento che verrà creato sotto il puntatore */}
          {creationTool && (
            <Group key={tool} ref={previewRef} listening={false} opacity={0.6} visible={false}>
              {tool === "sticky" && (
                <>
                  <Rect
                    width={ELEMENT_DEFAULTS.sticky.width}
                    height={ELEMENT_DEFAULTS.sticky.height}
                    fill={pendingStickyColor}
                    cornerRadius={4}
                    shadowColor="black"
                    shadowBlur={6}
                    shadowOpacity={0.15}
                    shadowOffsetY={2}
                  />
                  <Text
                    text="New note"
                    x={12}
                    y={12}
                    width={ELEMENT_DEFAULTS.sticky.width - 24}
                    height={ELEMENT_DEFAULTS.sticky.height - 24}
                    fontSize={14}
                    fill="#1e293b"
                    wrap="word"
                    lineHeight={1.4}
                  />
                </>
              )}

              {tool === "text" && (
                <>
                  <Rect
                    width={ELEMENT_DEFAULTS.text.width}
                    height={ELEMENT_DEFAULTS.text.height}
                    fill="rgba(148,163,184,0.08)"
                    stroke="#94a3b8"
                    strokeWidth={1}
                    dash={[6, 4]}
                  />
                  <Text
                    text="Scrivi qualcosa…"
                    width={ELEMENT_DEFAULTS.text.width}
                    height={ELEMENT_DEFAULTS.text.height}
                    fontSize={20}
                    fontFamily="Arial, Helvetica, sans-serif"
                    fill="#1e293b"
                    lineHeight={1.3}
                    wrap="word"
                  />
                </>
              )}

              {tool === "rect" && (
                <Rect
                  width={ELEMENT_DEFAULTS.rect.width}
                  height={ELEMENT_DEFAULTS.rect.height}
                  fill={ELEMENT_DEFAULTS.rect.fill}
                  stroke={ELEMENT_DEFAULTS.rect.stroke}
                  strokeWidth={ELEMENT_DEFAULTS.rect.strokeWidth}
                  cornerRadius={6}
                />
              )}

              {(tool === "ellipse" || tool === "circle") && (
                <Ellipse
                  x={previewEllipse.width / 2}
                  y={previewEllipse.height / 2}
                  radiusX={previewEllipse.width / 2}
                  radiusY={previewEllipse.height / 2}
                  fill={previewEllipse.fill}
                  stroke={previewEllipse.stroke}
                  strokeWidth={previewEllipse.strokeWidth}
                />
              )}

              {tool === "frame" && (
                <>
                  <Rect
                    width={ELEMENT_DEFAULTS.frame.width}
                    height={ELEMENT_DEFAULTS.frame.height}
                    stroke={ELEMENT_DEFAULTS.frame.stroke}
                    strokeWidth={2}
                    dash={[8, 4]}
                    fill="transparent"
                  />
                  <Text text="Frame" x={8} y={-20} fontSize={14} fill="#475569" fontStyle="bold" />
                </>
              )}
            </Group>
          )}

          {selectedLine && tool === "select" && !editingId && canEditElement(selectedLine) && (
            <LineHandles line={selectedLine} elements={elements} scale={viewport.scale} onUpdate={updateElement} />
          )}

          <Transformer
            ref={transformerRef}
            boundBoxFunc={(oldBox, newBox) => {
              if (newBox.width < 20 || newBox.height < 20) return oldBox;
              return newBox;
            }}
            rotateEnabled={false}
            enabledAnchors={["top-left", "top-right", "bottom-left", "bottom-right"]}
          />
        </Layer>
      </Stage>

      {importing > 0 && (
        <div className="absolute bottom-4 left-1/2 -translate-x-1/2 z-50 flex items-center gap-2 rounded-full bg-white px-3 py-1.5 text-xs text-neutral-600 shadow-lg border border-neutral-200">
          <span className="w-3.5 h-3.5 rounded-full border-2 border-neutral-300 border-t-neutral-900 animate-spin" />
          {importing > 1 ? "Incollaggio immagini…" : "Incollaggio immagine…"}
        </div>
      )}

      {editingId && (
        <textarea
          ref={textareaRef}
          value={editText}
          onChange={(e) => setEditText(e.target.value)}
          onBlur={commitEdit}
          onKeyDown={(e) => {
            if (e.key === "Escape" || (e.key === "Enter" && (e.metaKey || e.ctrlKey))) {
              e.preventDefault();
              commitEdit();
            }
          }}
          className={`absolute bg-white/90 border border-neutral-300 rounded outline-none resize-none font-sans text-slate-800 ${
            editingTextEl ? "p-0" : "p-1 text-sm"
          }`}
          style={{
            left: editPos.x + (editingSticky ? 12 : editingTextEl ? 0 : 8),
            top: editPos.y + (editingSticky ? 12 : 0),
            width: Math.max(
              40,
              editPos.width - (editingSticky ? 24 : editingTextEl ? 0 : 16)
            ),
            height: Math.max(
              24,
              editingSticky
                ? editPos.height - 24
                : editingTextEl
                  ? editPos.height
                  : 24
            ),
            fontSize: editingTextEl ? editingTextEl.fontSize * viewport.scale : 14,
            lineHeight: editingTextEl?.lineHeight ?? 1.4,
            overflow: editingTextEl ? "auto" : "hidden",
            wordBreak: "break-word",
            fontWeight: editingFrame ? 700 : editingTextEl?.bold ? 700 : 400,
            fontStyle: editingTextEl?.italic ? "italic" : "normal",
            textDecoration: editingTextEl?.underline ? "underline" : "none",
            color: editingTextEl?.fill ?? "#1e293b",
            textAlign: editingTextEl?.align ?? "left",
          }}
        />
      )}
    </div>
  );
}
