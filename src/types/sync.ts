import type { BoardComment, BoardTimer, CanvasElement } from "@/types";
import type { HistoryCommand } from "@/lib/board-history";

/** Spostamento assoluto, ripetibile anche dopo una risposta HTTP persa. */
export type LayerMove = { id: string } & (
  | { position: "front" | "back" }
  | { position: "before" | "after"; anchorId: string }
);

/** Operazione incrementale applicata a una board. */
export type BoardOp =
  | ({ kind: "history" } & HistoryCommand)
  | { kind: "upsert"; element: CanvasElement }
  | { kind: "delete"; id: string }
  | { kind: "order"; order: string[] }
  | ({ kind: "move" } & LayerMove)
  | { kind: "title"; title: string }
  | { kind: "timer"; timer: BoardTimer | null }
  | { kind: "comment_upsert"; comment: BoardComment; deletedReplyIds?: string[] }
  | { kind: "comment_delete"; id: string };

/**
 * Snapshot completo prodotto dal server per il recupero SSE o per una
 * sostituzione legacy. Non è accettato come operazione inviata dai client.
 */
export interface BoardResetOp {
  kind: "reset";
  elements: CanvasElement[];
  order: string[];
  title: string;
  timer: BoardTimer | null;
  comments: BoardComment[];
}

/** Operazione presente nel flusso SSE: le operazioni dei client più il reset. */
export type BoardEventOp = Exclude<BoardOp, { kind: "history" }> | BoardResetOp;

/** Evento pubblicato dal server: ogni operazione ha un `seq` monotono per board. */
export interface BoardEvent {
  seq: number;
  clientId: string;
  op: BoardEventOp;
}

export interface BoardOpsRequest {
  clientId: string;
  ops: BoardOp[];
}

export type HistoryResult = { requestId: string; event: BoardEvent | null };

export interface BoardOpsResponse {
  ok: true;
  lastSeq: number;
  historyResults?: HistoryResult[];
}
