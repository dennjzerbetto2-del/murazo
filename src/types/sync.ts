import type { CanvasElement } from "@/types";

/** Operazione incrementale applicata a una board. */
export type BoardOp =
  | { kind: "upsert"; element: CanvasElement }
  | { kind: "delete"; id: string }
  | { kind: "order"; order: string[] }
  | { kind: "title"; title: string };

/** Evento pubblicato dal server: ogni operazione ha un `seq` monotono per board. */
export interface BoardEvent {
  seq: number;
  clientId: string;
  op: BoardOp;
}

export interface BoardOpsRequest {
  clientId: string;
  ops: BoardOp[];
}

export interface BoardOpsResponse {
  ok: true;
  lastSeq: number;
}
