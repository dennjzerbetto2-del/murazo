"use client";

import type { CanvasElement } from "@/types";

/**
 * Appunti interni alla board per copiare/incollare qualsiasi elemento.
 *
 * Gli appunti di sistema servono solo per le immagini: qui conserviamo una
 * copia degli elementi (anche di quelli di altri ospiti) così chiunque possa
 * incollarne una propria copia. Il proprietario viene riassegnato all'atto
 * dell'incolla, lato client e lato server.
 */
let clipboard: CanvasElement[] = [];

/**
 * Testo scritto negli appunti di sistema quando si copia un elemento.
 *
 * Serve a distinguere una copia fatta dentro Murazo da un'immagine copiata
 * altrove: in quest'ultimo caso il Ctrl/Cmd+V deve incollare l'immagine.
 */
export const ELEMENT_CLIPBOARD_MARKER = "Elementi Murazo copiati";

export function setElementClipboard(elements: CanvasElement[]): void {
  clipboard = elements.map((el) => ({ ...el }));
}

export function readElementClipboard(): CanvasElement[] {
  return clipboard.map((el) => ({ ...el }));
}

/**
 * Sovrascrive gli appunti di sistema con un marcatore testuale.
 *
 * Serve a evitare che, dopo aver copiato un elemento, un Ctrl/Cmd+V incolli
 * un'immagine rimasta negli appunti di sistema invece dell'elemento interno.
 * Se gli appunti non sono accessibili l'operazione fallisce in silenzio: la
 * copia interna funziona comunque.
 */
export function markSystemClipboard(): void {
  if (typeof navigator === "undefined" || !navigator.clipboard?.writeText) return;
  void navigator.clipboard.writeText(ELEMENT_CLIPBOARD_MARKER).catch(() => {});
}

