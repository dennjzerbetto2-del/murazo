"use client";

import { Fragment, useRef, useState, useEffect, useCallback } from "react";
import { Stage, Layer, Rect, Ellipse, Line, Group, Text, Transformer, Image as KonvaImage } from "react-konva";
import { useBoardStore } from "@/store/useBoardStore";
import { copyImagesToClipboard, readImageDimensions, uploadImageFile } from "@/lib/images-client";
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

function shapeCenter(el: CanvasElement): Pt {
  if (el.type === "line") {
    return { x: (el.points[0] + el.points[2]) / 2, y: (el.points[1] + el.points[3]) / 2 };
  }
  return { x: el.x + el.width / 2, y: el.y + el.height / 2 };
}

/** Punto sul bordo della forma lungo la direzione verso `toward`. */
function borderPoint(el: CanvasElement, toward: Pt): Pt {
  if (el.type === "line") return { x: el.points[2], y: el.points[3] };
  const c = shapeCenter(el);
  const dx = toward.x - c.x;
  const dy = toward.y - c.y;
  if (dx === 0 && dy === 0) return c;

  if (el.type === "ellipse") {
    const a = el.width / 2;
    const b = el.height / 2;
    const t = 1 / Math.sqrt((dx * dx) / (a * a) + (dy * dy) / (b * b));
    return { x: c.x + dx * t, y: c.y + dy * t };
  }

  const hw = el.width / 2;
  const hh = el.height / 2;
  const tx = dx !== 0 ? hw / Math.abs(dx) : Infinity;
  const ty = dy !== 0 ? hh / Math.abs(dy) : Infinity;
  const t = Math.min(tx, ty);
  return { x: c.x + dx * t, y: c.y + dy * t };
}

/** Endpoint effettivi di una linea (derivati dalle forme collegate). */
function lineEndpoints(l: LineElement, elements: Record<string, CanvasElement>): { p0: Pt; p1: Pt } {
  let p0: Pt = { x: l.points[0], y: l.points[1] };
  let p1: Pt = { x: l.points[2], y: l.points[3] };
  const s = l.startId ? elements[l.startId] : undefined;
  const e = l.endId ? elements[l.endId] : undefined;

  if (s && e) {
    p0 = borderPoint(s, shapeCenter(e));
    p1 = borderPoint(e, shapeCenter(s));
  } else if (s) {
    p0 = borderPoint(s, p1);
  } else if (e) {
    p1 = borderPoint(e, p0);
  }
  return { p0, p1 };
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

function useLoadedImage(src: string): HTMLImageElement | null {
  const [image, setImage] = useState<HTMLImageElement | null>(null);

  useEffect(() => {
    let cancelled = false;
    const img = new window.Image();
    img.onload = () => {
      if (!cancelled) setImage(img);
    };
    img.onerror = () => {
      if (!cancelled) setImage(null);
    };
    img.src = src;
    return () => {
      cancelled = true;
    };
  }, [src]);

  return image;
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

function TextNode({
  el,
  draggable,
  editing,
  onSelect,
  onEdit,
  onUpdate,
}: {
  el: TextElement;
  draggable: boolean;
  editing: boolean;
  onSelect: () => void;
  onEdit: () => void;
  onUpdate: (updates: Partial<TextElement>) => void;
}) {
  const fontStyle =
    [el.italic ? "italic" : "", el.bold ? "bold" : ""].filter(Boolean).join(" ") || "normal";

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
        onUpdate({
          x: node.x(),
          y: node.y(),
          width: Math.max(40, el.width * sx),
          height: Math.max(24, el.height * sy),
        });
      }}
    >
      {/* area di click, utile anche quando il testo è vuoto */}
      <Rect width={el.width} height={el.height} fill="#ffffff" opacity={0.001} />
      {!editing && (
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
          lineHeight={el.lineHeight ?? 1.3}
          wrap="word"
          listening={false}
        />
      )}
    </Group>
  );
}

export default function CanvasBoard() {
  const stageRef = useRef<any>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const transformerRef = useRef<any>(null);
  const dragBase = useRef<Record<string, number[]>>({});

  const {
    elements,
    order,
    selectedIds,
    viewport,
    tool,
    setViewport,
    addSticky,
    addText,
    addRect,
    addEllipse,
    addFrame,
    addLine,
    select,
    clearSelection,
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
      const files = imageFilesFromClipboard(e.clipboardData);
      if (files.length === 0) return;
      e.preventDefault();
      void pasteImages(files);
    };

    window.addEventListener("paste", handlePaste);
    return () => window.removeEventListener("paste", handlePaste);
  }, [pasteImages]);

  useEffect(() => {
    const handleCopy = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== "c") return;
      if (editingIdRef.current || isEditableTarget(e.target)) return;

      const state = useBoardStore.getState();
      const images = state.selectedIds
        .map((id) => state.elements[id])
        .filter((el): el is ImageElement => el?.type === "image");
      if (images.length === 0) return;

      e.preventDefault();
      void copyImagesToClipboard(images);
    };

    window.addEventListener("keydown", handleCopy);
    return () => window.removeEventListener("keydown", handleCopy);
  }, []);

  useEffect(() => {
    if (!transformerRef.current || !stageRef.current) return;
    const stage = stageRef.current;
    const nodes = selectedIds
      .filter((id) => elements[id] && elements[id].type !== "line")
      .map((id) => stage.findOne("#" + id))
      .filter(Boolean);
    transformerRef.current.nodes(nodes);
    transformerRef.current.getLayer()?.batchDraw();
  }, [selectedIds, elements]);

  useEffect(() => {
    if (tool !== "line") {
      lineStartRef.current = null;
      lineDragRef.current = null;
      setLineStart(null);
      setLineDrag(null);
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
    if (el && el.type === "text") updateElement(editingId, { text: editText });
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
  const snapAngle = (start: Pt, pos: Pt): Pt => {
    if (!ctrlRef.current) return pos;
    const dx = pos.x - start.x;
    const dy = pos.y - start.y;
    const len = Math.hypot(dx, dy);
    if (len < 1) return pos;
    const step = Math.PI / 4;
    const ang = Math.round(Math.atan2(dy, dx) / step) * step;
    return { x: start.x + Math.cos(ang) * len, y: start.y + Math.sin(ang) * len };
  };

  const handleMouseDown = (e: any) => {
    ctrlRef.current = !!(e?.evt?.ctrlKey || e?.evt?.metaKey);
    if (tool !== "line" || editingId) return;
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
  const editingEl = editingId ? elements[editingId] : undefined;
  const editingTextEl = editingEl?.type === "text" ? editingEl : undefined;
  const editingSticky = editingEl?.type === "sticky";
  const editingFrame = editingEl?.type === "frame";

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
        style={{
          cursor:
            tool === "line"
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
                  draggable={tool === "select" && !editingId}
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
                  draggable={tool === "select" && !editingId}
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
                  {editingId !== s.id && (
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
                  )}
                </Group>
              );
            }

            if (el.type === "image") {
              const img = el as ImageElement;
              return (
                <ImageNode
                  key={img.id}
                  el={img}
                  draggable={tool === "select" && !editingId}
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
                  draggable={tool === "select" && !editingId}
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
                  draggable={tool === "select" && !editingId}
                  editing={editingId === t.id}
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
                  draggable={tool === "select" && !editingId}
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
