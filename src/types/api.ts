import type { BoardComment, BoardTimer, CanvasElement } from "@/types";

export interface BoardSummary {
  googleOnly: boolean;
  id: string;
  title: string;
  elementCount: number;
  createdAt: number;
  updatedAt: number;
}

export interface BoardDetail {
  id: string;
  title: string;
  viewport: { x: number; y: number; scale: number };
  elements: CanvasElement[];
  /** Timer condiviso attivo (o scaduto) sulla board. */
  timer: BoardTimer | null;
  /** Thread di commento della board, in ordine di creazione. */
  comments: BoardComment[];
  /** Ultimo `seq` dell'op log al momento della lettura. */
  rev: number;
  createdAt: number;
  updatedAt: number;
}

export interface SessionInfo {
  id: string;
  boardId: string;
  name: string;
  /** Emoji scelta dall'utente; stringa vuota = iniziali. */
  avatar: string;
  color: string;
  lastSeenAt: number;
}

/**
 * Risposta alla creazione di una sessione.
 *
 * `token` è la credenziale privata: va conservata dal client e inviata come
 * `Authorization: Bearer <token>` per heartbeat, rinomina e uscita.
 */
export interface CreatedSession {
  session: SessionInfo;
  token: string;
}

export interface TemplateSummary {
  id: string;
  title: string;
  elementCount: number;
  createdAt: number;
  updatedAt: number;
}

export interface TemplateDetail {
  id: string;
  title: string;
  elements: CanvasElement[];
  createdAt: number;
  updatedAt: number;
}
