"use client";

import type { ImageElement } from "@/types";
import { isSafeImageSource } from "@/lib/image-source";

/** Carica un'immagine in un elemento HTML, pronta per essere disegnata. */
function loadHtmlImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    if (!isSafeImageSource(src)) {
      reject(new Error("Sorgente immagine non consentita"));
      return;
    }
    const img = new window.Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Impossibile leggere l'immagine"));
    img.src = src;
  });
}

export function fileToDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error("Lettura del file fallita"));
    reader.readAsDataURL(file);
  });
}

/** Dimensioni naturali dell'immagine (prima di applicare la scala di visualizzazione). */
export async function readImageDimensions(file: Blob): Promise<{ width: number; height: number }> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new window.Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error("Impossibile leggere l'immagine"));
      image.src = url;
    });
    return {
      width: img.naturalWidth || img.width || 1,
      height: img.naturalHeight || img.height || 1,
    };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Carica un'immagine sul server; in caso di errore ricade sul data URL locale. */
export async function uploadImageFile(file: Blob): Promise<string> {
  try {
    const res = await fetch("/api/uploads", {
      method: "POST",
      headers: { "Content-Type": file.type || "image/png" },
      body: file,
    });
    if (!res.ok) throw new Error(`Upload fallito (${res.status})`);
    const data = (await res.json()) as { url?: string };
    if (!data.url) throw new Error("Upload senza URL");
    return data.url;
  } catch {
    return fileToDataUrl(file);
  }
}

/** Disegna una o più immagini su una tela PNG, mantenendone la posizione relativa. */
async function renderImagesToPng(images: ImageElement[]): Promise<Blob | null> {
  const loaded = (
    await Promise.all(
      images.map(async (el) => {
        try {
          return { el, img: await loadHtmlImage(el.src) };
        } catch {
          return null;
        }
      })
    )
  ).filter((entry): entry is { el: ImageElement; img: HTMLImageElement } => entry !== null);

  if (loaded.length === 0) return null;

  const minX = Math.min(...loaded.map(({ el }) => el.x));
  const minY = Math.min(...loaded.map(({ el }) => el.y));
  const maxX = Math.max(...loaded.map(({ el }) => el.x + el.width));
  const maxY = Math.max(...loaded.map(({ el }) => el.y + el.height));
  const width = Math.max(1, maxX - minX);
  const height = Math.max(1, maxY - minY);

  // evita canvas enorme quando l'immagine è molto grande
  const scale = Math.min(1, 4096 / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));

  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.imageSmoothingQuality = "high";
  ctx.scale(scale, scale);
  ctx.translate(-minX, -minY);

  for (const { el, img } of loaded) {
    ctx.drawImage(img, el.x, el.y, el.width, el.height);
  }

  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), "image/png");
  });
}

/** Copia negli appunti le immagini selezionate, come singolo PNG. */
export async function copyImagesToClipboard(images: ImageElement[]): Promise<boolean> {
  if (images.length === 0) return false;
  if (
    typeof navigator === "undefined" ||
    !navigator.clipboard?.write ||
    typeof ClipboardItem === "undefined"
  ) {
    return false;
  }

  try {
    const blob = await renderImagesToPng(images);
    if (!blob) return false;
    await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
    return true;
  } catch {
    return false;
  }
}
