import type { CanvasElement } from "@/types";

/** Operazione incrementale applicata a una board. */
export type BoardOp =
  | { kind: "upsert"; element: CanvasElement }
  | { kind: "delete"; id: string }
  | { kind: "order"; order: string[] }
  | { kind: "title"; title: string };

/**
 * Snapshot completo inviato dal server quando il client è troppo indietro
 * nell'op log. Non viene mai accettato dalle API di scrittura né salvato in
 * `board_ops`: esiste solo nel flusso SSE.
 */
export interface BoardResetOp {
  kind: "reset";
  elements: CanvasElement[];
  order: string[];
  title: string;
}

/** Operazione presente nel flusso SSE: le operazioni dei client più il reset. */
export type BoardEventOp = BoardOp | BoardResetOp;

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

export interface BoardOpsResponse {
  ok: true;
  lastSeq: number;
}
