"use client";

import { isSafeImageSource } from "@/lib/image-source";
import { lineEndpoints } from "@/lib/line-geometry";
import { drawingBounds, drawingPoints } from "@/lib/drawing";
import type {
  CanvasElement,
  DrawingElement,
  FrameElement,
  ImageElement,
  LineElement,
  ShapeElement,
  StickyElement,
  TextElement,
} from "@/types";

/** Margine attorno al contenuto esportato. */
const PADDING = 32;
const SANS_FONT = "Arial, Helvetica, sans-serif";
const EMOJI_FONT = "'Apple Color Emoji', 'Segoe UI Emoji', 'Noto Color Emoji', sans-serif";

interface Box {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

interface RenderResult {
  svg: string;
  width: number;
  height: number;
}

type Align = "left" | "center" | "right";

/* ------------------------------ utilità SVG ------------------------------ */

function fmt(value: number): string {
  if (!Number.isFinite(value)) return "0";
  return String(Math.round(value * 100) / 100);
}

function escapeXml(value: string): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/** Id del clipPath SVG: l'id dell'elemento non va mai interpolato grezzo. */
function clipId(id: string): string {
  return `clip-${escapeXml(id)}`;
}

/**
 * Converte `rgba(...)`/`rgb(...)` in `fill`/`stroke` + opacità, per una resa
 * corretta anche nei lettori SVG meno recenti (la board usa fill trasparenti).
 */
function paint(attribute: "fill" | "stroke", color: string): string {
  const match = String(color ?? "").match(/^rgba?\(([^)]+)\)$/i);
  if (match) {
    const parts = match[1].split(",").map((part) => part.trim());
    const channels = parts.slice(0, 3).map((part) => Number.parseFloat(part));
    const alpha = parts.length >= 4 ? Number.parseFloat(parts[3]) : 1;
    if (channels.length === 3 && channels.every((value) => Number.isFinite(value))) {
      const hex = `#${channels
        .map((value) => Math.max(0, Math.min(255, Math.round(value))).toString(16).padStart(2, "0"))
        .join("")}`;
      const opacity = Number.isFinite(alpha) && alpha < 1 ? ` ${attribute}-opacity="${fmt(alpha)}"` : "";
      return `${attribute}="${hex}"${opacity}`;
    }
  }
  return `${attribute}="${escapeXml(color)}"`;
}

/* ---------------------------- misura del testo --------------------------- */

let measureCtx: CanvasRenderingContext2D | null | undefined;

function getMeasureContext(): CanvasRenderingContext2D | null {
  if (measureCtx === undefined) {
    measureCtx =
      typeof document !== "undefined" ? document.createElement("canvas").getContext("2d") : null;
  }
  return measureCtx;
}

function wrapText(
  text: string,
  maxWidth: number,
  fontSize: number,
  opts: { bold?: boolean; italic?: boolean; family?: string } = {}
): string[] {
  const width = Math.max(1, maxWidth);
  const ctx = getMeasureContext();
  if (ctx) {
    const style = `${opts.italic ? "italic " : ""}${opts.bold ? "bold " : ""}`;
    ctx.font = `${style}${fontSize}px ${opts.family ?? SANS_FONT}`;
  }
  const measure = (value: string) =>
    ctx ? ctx.measureText(value).width : value.length * fontSize * 0.55;

  const lines: string[] = [];

  const breakWord = (word: string): string[] => {
    const parts: string[] = [];
    let chunk = "";
    for (const char of Array.from(word)) {
      const next = chunk + char;
      if (chunk && measure(next) > width) {
        parts.push(chunk);
        chunk = char;
      } else {
        chunk = next;
      }
    }
    if (chunk) parts.push(chunk);
    return parts.length > 0 ? parts : [word];
  };

  for (const paragraph of String(text ?? "").split("\n")) {
    const words = paragraph.split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      lines.push("");
      continue;
    }

    let current = "";
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (measure(candidate) <= width) {
        current = candidate;
        continue;
      }
      if (current) {
        lines.push(current);
        current = "";
      }
      if (measure(word) <= width) {
        current = word;
      } else {
        const parts = breakWord(word);
        lines.push(...parts.slice(0, -1));
        current = parts[parts.length - 1] ?? "";
      }
    }
    lines.push(current);
  }

  return lines.length > 0 ? lines : [""];
}

/** Konva interrompe il testo quando supera l'altezza fissa del nodo. */
function fitLines(lines: string[], fontSize: number, lineHeight: number, maxHeight: number): string[] {
  if (!Number.isFinite(maxHeight) || maxHeight <= 0) return lines;
  const maxLines = Math.max(1, Math.floor(maxHeight / (fontSize * lineHeight)));
  return lines.slice(0, maxLines);
}

function renderText(params: {
  lines: string[];
  x: number;
  top: number;
  width: number;
  fontSize: number;
  lineHeight: number;
  fill: string;
  align?: Align;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  family?: string;
}): string {
  if (params.lines.length === 0) return "";

  const align = params.align ?? "left";
  const anchor = align === "center" ? "middle" : align === "right" ? "end" : "start";
  const x =
    align === "center"
      ? params.x + params.width / 2
      : align === "right"
        ? params.x + params.width
        : params.x;

  const lineHeightPx = params.fontSize * params.lineHeight;
  // Konva usa un baseline alfabetico spostato di mezza riga: replichiamo l'offset.
  const firstBaseline = params.top + lineHeightPx / 2 + params.fontSize * 0.35;

  const tspans = params.lines
    .map(
      (line, index) =>
        `<tspan x="${fmt(x)}" y="${fmt(firstBaseline + index * lineHeightPx)}">${escapeXml(line)}</tspan>`
    )
    .join("");

  const attrs = [
    `font-family="${escapeXml(params.family ?? SANS_FONT)}"`,
    `font-size="${fmt(params.fontSize)}"`,
    paint("fill", params.fill),
    `text-anchor="${anchor}"`,
    'xml:space="preserve"',
  ];
  if (params.bold) attrs.push('font-weight="bold"');
  if (params.italic) attrs.push('font-style="italic"');
  if (params.underline) attrs.push('text-decoration="underline"');

  return `<text ${attrs.join(" ")}>${tspans}</text>`;
}

function renderArrow(tip: { x: number; y: number }, dir: number, stroke: string, width: number): string {
  const len = 12;
  const a1 = {
    x: tip.x - len * Math.cos(dir - Math.PI / 7),
    y: tip.y - len * Math.sin(dir - Math.PI / 7),
  };
  const a2 = {
    x: tip.x - len * Math.cos(dir + Math.PI / 7),
    y: tip.y - len * Math.sin(dir + Math.PI / 7),
  };
  return (
    `<line x1="${fmt(a1.x)}" y1="${fmt(a1.y)}" x2="${fmt(tip.x)}" y2="${fmt(tip.y)}" ${paint("stroke", stroke)} stroke-width="${fmt(width)}" stroke-linecap="round"/>` +
    `<line x1="${fmt(a2.x)}" y1="${fmt(a2.y)}" x2="${fmt(tip.x)}" y2="${fmt(tip.y)}" ${paint("stroke", stroke)} stroke-width="${fmt(width)}" stroke-linecap="round"/>`
  );
}

/* -------------------------------- limiti --------------------------------- */

function elementBounds(el: CanvasElement, elements: Record<string, CanvasElement>): Box {
  if (el.type === "line") {
    const { p0, p1 } = lineEndpoints(el, elements);
    return {
      minX: Math.min(p0.x, p1.x),
      minY: Math.min(p0.y, p1.y),
      maxX: Math.max(p0.x, p1.x),
      maxY: Math.max(p0.y, p1.y),
    };
  }

  if (el.type === "drawing") {
    const bounds = drawingBounds(el);
    if (!bounds) {
      return { minX: el.x, minY: el.y, maxX: el.x, maxY: el.y };
    }
    const half = (Number.isFinite(el.strokeWidth) ? Math.max(0, el.strokeWidth) : 2) / 2;
    return {
      minX: bounds.minX - half,
      minY: bounds.minY - half,
      maxX: bounds.maxX + half,
      maxY: bounds.maxY + half,
    };
  }

  let minY = el.y;
  const minX = el.x;
  let maxX = el.x + el.width;
  const maxY = el.y + el.height;

  if (el.type === "frame") {
    // il titolo del frame è disegnato sopra il rettangolo
    minY -= 20;
  }

  if ((el.type === "rect" || el.type === "ellipse") && el.label) {
    // l'etichetta testuale vive a destra della forma
    maxX = Math.max(maxX, el.x + el.width + 12 + 220);
  }

  return { minX, minY, maxX, maxY };
}

function boardBounds(
  list: CanvasElement[],
  elements: Record<string, CanvasElement>
): Box {
  if (list.length === 0) return { minX: 0, minY: 0, maxX: 800, maxY: 600 };

  const box: Box = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  for (const el of list) {
    const b = elementBounds(el, elements);
    box.minX = Math.min(box.minX, b.minX);
    box.minY = Math.min(box.minY, b.minY);
    box.maxX = Math.max(box.maxX, b.maxX);
    box.maxY = Math.max(box.maxY, b.maxY);
  }
  return box;
}

/* ------------------------------- immagini -------------------------------- */

async function resolveImageSource(src: string): Promise<string | null> {
  if (!isSafeImageSource(src)) return null;
  if (src.startsWith("data:")) return src;

  try {
    const response = await fetch(src);
    if (!response.ok) return null;
    const blob = await response.blob();
    return await new Promise<string | null>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : null);
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    });
  } catch {
    return null;
  }
}

/* ------------------------------- rendering ------------------------------- */

function renderElement(
  el: CanvasElement,
  elements: Record<string, CanvasElement>,
  imageSources: Map<string, string | null>
): string {
  if (el.type === "sticky") {
    const s = el as StickyElement;
    const lines = fitLines(wrapText(s.text, s.width - 24, 14), 14, 1.4, s.height - 24);
    return (
      `<g>` +
      `<rect x="${fmt(s.x)}" y="${fmt(s.y)}" width="${fmt(s.width)}" height="${fmt(s.height)}" rx="4" ${paint("fill", s.color)} filter="url(#murazo-shadow)"/>` +
      renderText({
        lines,
        x: s.x + 12,
        top: s.y + 12,
        width: s.width - 24,
        fontSize: 14,
        lineHeight: 1.4,
        fill: "#1e293b",
      }) +
      `</g>`
    );
  }

  if (el.type === "frame") {
    const f = el as FrameElement;
    return (
      `<g>` +
      `<rect x="${fmt(f.x)}" y="${fmt(f.y)}" width="${fmt(f.width)}" height="${fmt(f.height)}" fill="none" ${paint("stroke", f.stroke)} stroke-width="2" stroke-dasharray="8 4"/>` +
      renderText({
        lines: [f.title],
        x: f.x + 8,
        top: f.y - 20,
        width: 500,
        fontSize: 14,
        lineHeight: 1,
        fill: "#475569",
        bold: true,
      }) +
      `</g>`
    );
  }

  if (el.type === "image") {
    const img = el as ImageElement;
    const data = imageSources.get(img.id);
    return (
      `<g>` +
      `<rect x="${fmt(img.x)}" y="${fmt(img.y)}" width="${fmt(img.width)}" height="${fmt(img.height)}" rx="4" fill="#f8fafc" stroke="#e2e8f0" stroke-width="1"/>` +
      (data
        ? `<g clip-path="url(#${clipId(img.id)})"><image x="${fmt(img.x)}" y="${fmt(img.y)}" width="${fmt(img.width)}" height="${fmt(img.height)}" preserveAspectRatio="none" xlink:href="${escapeXml(data)}"/></g>`
        : "") +
      `</g>`
    );
  }

  if (el.type === "rect" || el.type === "ellipse") {
    const shape = el as ShapeElement;
    const geometry =
      shape.type === "ellipse"
        ? `<ellipse cx="${fmt(shape.x + shape.width / 2)}" cy="${fmt(shape.y + shape.height / 2)}" rx="${fmt(shape.width / 2)}" ry="${fmt(shape.height / 2)}" ${paint("fill", shape.fill)} ${paint("stroke", shape.stroke)} stroke-width="${fmt(shape.strokeWidth)}"/>`
        : `<rect x="${fmt(shape.x)}" y="${fmt(shape.y)}" width="${fmt(shape.width)}" height="${fmt(shape.height)}" rx="6" ${paint("fill", shape.fill)} ${paint("stroke", shape.stroke)} stroke-width="${fmt(shape.strokeWidth)}"/>`;

    const emojiSize = Math.min(shape.width, shape.height) * 0.45;
    const emoji = shape.emoji
      ? `<text x="${fmt(shape.x + shape.width / 2)}" y="${fmt(shape.y + shape.height / 2)}" font-size="${fmt(emojiSize)}" font-family="${escapeXml(EMOJI_FONT)}" text-anchor="middle" dominant-baseline="central">${escapeXml(shape.emoji)}</text>`
      : "";

    let label = "";
    if (shape.label) {
      const lines = fitLines(wrapText(shape.label, 220, 14, { bold: true }), 14, 1.35, shape.height);
      const blockHeight = lines.length * 14 * 1.35;
      label = renderText({
        lines,
        x: shape.x + shape.width + 12,
        top: shape.y + (shape.height - blockHeight) / 2,
        width: 220,
        fontSize: 14,
        lineHeight: 1.35,
        fill: "#1e293b",
        bold: true,
      });
    }

    return `<g>${geometry}${emoji}${label}</g>`;
  }

  if (el.type === "text") {
    const t = el as TextElement;
    const lineHeight = t.lineHeight ?? 1.3;
    const lines = fitLines(wrapText(t.text, t.width, t.fontSize), t.fontSize, lineHeight, t.height);
    return renderText({
      lines,
      x: t.x,
      top: t.y,
      width: t.width,
      fontSize: t.fontSize,
      lineHeight,
      fill: t.fill,
      align: t.align ?? "left",
      bold: t.bold,
      italic: t.italic,
      underline: t.underline,
    });
  }

  if (el.type === "line") {
    const l = el as LineElement;
    const { p0, p1 } = lineEndpoints(l, elements);
    const dash =
      l.style === "dashed" ? ' stroke-dasharray="12 8"' : l.style === "dotted" ? ' stroke-dasharray="1 9"' : "";
    const body = `<line x1="${fmt(p0.x)}" y1="${fmt(p0.y)}" x2="${fmt(p1.x)}" y2="${fmt(p1.y)}" ${paint("stroke", l.stroke)} stroke-width="${fmt(l.strokeWidth)}" stroke-linecap="round" stroke-linejoin="round"${dash}/>`;

    const angle = Math.atan2(p1.y - p0.y, p1.x - p0.x);
    const endArrow = l.arrowEnd !== false ? renderArrow(p1, angle, l.stroke, l.strokeWidth) : "";
    const startArrow = l.arrowStart ? renderArrow(p0, angle + Math.PI, l.stroke, l.strokeWidth) : "";

    return `<g>${body}${startArrow}${endArrow}</g>`;
  }

  if (el.type === "drawing") {
    const d = el as DrawingElement;
    const points = drawingPoints(d);
    if (points.length < 2) return "";
    const width = Number.isFinite(d.strokeWidth) && d.strokeWidth > 0 ? d.strokeWidth : 2;
    const opacity = Number.isFinite(d.opacity) ? Math.max(0, Math.min(1, d.opacity)) : 1;
    const blend = d.mode === "highlighter" ? ' style="mix-blend-mode:multiply"' : "";

    if (points.length === 2) {
      return `<g><circle cx="${fmt(points[0])}" cy="${fmt(points[1])}" r="${fmt(width / 2)}" ${paint("fill", d.stroke)} opacity="${fmt(opacity)}"${blend}/></g>`;
    }

    const pairs: string[] = [];
    for (let i = 0; i + 1 < points.length; i += 2) {
      pairs.push(`${fmt(points[i])},${fmt(points[i + 1])}`);
    }
    return `<g><polyline points="${pairs.join(" ")}" fill="none" ${paint("stroke", d.stroke)} stroke-width="${fmt(width)}" stroke-linecap="round" stroke-linejoin="round" opacity="${fmt(opacity)}"${blend}/></g>`;
  }

  return "";
}

/** Genera il markup SVG dell'intera board (solo elementi, senza UI). */
export async function buildBoardSvg(
  elements: Record<string, CanvasElement>,
  order: string[]
): Promise<RenderResult> {
  const list = order.map((id) => elements[id]).filter((el): el is CanvasElement => Boolean(el));

  const imageSources = new Map<string, string | null>();
  await Promise.all(
    list
      .filter((el): el is ImageElement => el.type === "image")
      .map(async (el) => {
        imageSources.set(el.id, await resolveImageSource(el.src));
      })
  );

  const box = boardBounds(list, elements);
  const width = Math.max(1, Math.ceil(box.maxX - box.minX + PADDING * 2));
  const height = Math.max(1, Math.ceil(box.maxY - box.minY + PADDING * 2));
  const viewX = box.minX - PADDING;
  const viewY = box.minY - PADDING;

  const clips = list
    .filter((el): el is ImageElement => el.type === "image")
    .map(
      (el) =>
        `<clipPath id="${clipId(el.id)}"><rect x="${fmt(el.x)}" y="${fmt(el.y)}" width="${fmt(el.width)}" height="${fmt(el.height)}" rx="4"/></clipPath>`
    )
    .join("");

  const body = list.map((el) => renderElement(el, elements, imageSources)).join("");

  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${width}" height="${height}" viewBox="${fmt(viewX)} ${fmt(viewY)} ${width} ${height}">` +
    `<defs>` +
    `<filter id="murazo-shadow" x="-20%" y="-20%" width="140%" height="140%"><feDropShadow dx="0" dy="2" stdDeviation="3" flood-color="#000000" flood-opacity="0.15"/></filter>` +
    clips +
    `</defs>` +
    body +
    `</svg>`;

  return { svg, width, height };
}

/* ------------------------------- download -------------------------------- */

function safeFileName(title: string): string {
  const base = title
    .trim()
    .replace(/[\\/:*?"<>|]+/g, "-")
    .replace(/\s+/g, " ")
    .slice(0, 80);
  return base || "board";
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  // lascia il tempo al browser di avviare il download
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function exportBoardAsSvg(
  elements: Record<string, CanvasElement>,
  order: string[],
  title: string
): Promise<void> {
  const { svg } = await buildBoardSvg(elements, order);
  downloadBlob(
    new Blob([svg], { type: "image/svg+xml;charset=utf-8" }),
    `${safeFileName(title)}.svg`
  );
}

/* ---------------------------------- PDF ---------------------------------- */

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    if (!isSafeImageSource(src)) {
      reject(new Error("Sorgente immagine non consentita"));
      return;
    }
    const image = new window.Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("Impossibile rasterizzare l'immagine"));
    image.src = src;
  });
}

function latin1(text: string): Uint8Array {
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i += 1) bytes[i] = text.charCodeAt(i) & 0xff;
  return bytes;
}

/** Costruisce un PDF minimo con una sola pagina e l'immagine JPEG a tutta pagina. */
function buildPdf(
  jpeg: Uint8Array,
  pageWidth: number,
  pageHeight: number,
  imageWidth: number,
  imageHeight: number
): Blob {
  const chunks: Uint8Array[] = [];
  let size = 0;
  const offsets: number[] = [];

  const push = (data: string | Uint8Array) => {
    const bytes = typeof data === "string" ? latin1(data) : data;
    chunks.push(bytes);
    size += bytes.length;
  };

  const begin = (id: number) => {
    offsets[id] = size;
    push(`${id} 0 obj\n`);
  };

  push("%PDF-1.4\n");

  begin(1);
  push("<< /Type /Catalog /Pages 2 0 R >>\nendobj\n");

  begin(2);
  push("<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n");

  begin(3);
  push(
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${fmt(pageWidth)} ${fmt(pageHeight)}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>\nendobj\n`
  );

  begin(4);
  push(
    `<< /Type /XObject /Subtype /Image /Width ${imageWidth} /Height ${imageHeight} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`
  );
  push(jpeg);
  push("\nendstream\nendobj\n");

  const content = `q\n${fmt(pageWidth)} 0 0 ${fmt(pageHeight)} 0 0 cm\n/Im0 Do\nQ\n`;
  begin(5);
  push(`<< /Length ${content.length} >>\nstream\n${content}endstream\nendobj\n`);

  const xrefOffset = size;
  push("xref\n0 6\n0000000000 65535 f \n");
  for (let id = 1; id <= 5; id += 1) {
    push(`${String(offsets[id]).padStart(10, "0")} 00000 n \n`);
  }
  push(`trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`);

  return new Blob(chunks as BlobPart[], { type: "application/pdf" });
}

export async function exportBoardAsPdf(
  elements: Record<string, CanvasElement>,
  order: string[],
  title: string
): Promise<void> {
  const { svg, width, height } = await buildBoardSvg(elements, order);

  // Rasterizza l'SVG su canvas: l'immagine va poi incorporata nel PDF.
  const scale = Math.min(2, 4096 / Math.max(width, height));
  const canvasWidth = Math.max(1, Math.round(width * scale));
  const canvasHeight = Math.max(1, Math.round(height * scale));

  const svgUrl = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml;charset=utf-8" }));
  let image: HTMLImageElement;
  try {
    image = await loadImage(svgUrl);
  } finally {
    URL.revokeObjectURL(svgUrl);
  }

  const canvas = document.createElement("canvas");
  canvas.width = canvasWidth;
  canvas.height = canvasHeight;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas non disponibile");

  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvasWidth, canvasHeight);
  ctx.drawImage(image, 0, 0, canvasWidth, canvasHeight);

  const dataUrl = canvas.toDataURL("image/jpeg", 0.95);
  const base64 = dataUrl.slice(dataUrl.indexOf(",") + 1);
  const binary = atob(base64);
  const jpeg = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) jpeg[i] = binary.charCodeAt(i);

  // limita la dimensione fisica della pagina mantenendo le proporzioni
  const pageScale = Math.min(1, 2000 / Math.max(width, height));
  const pdf = buildPdf(
    jpeg,
    width * pageScale,
    height * pageScale,
    canvasWidth,
    canvasHeight
  );

  downloadBlob(pdf, `${safeFileName(title)}.pdf`);
}
