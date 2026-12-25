import { nanoid } from "nanoid";
import type { BoardComment, BoardTimer, CanvasElement, CommentAuthor, CommentReply } from "@/types";
import type { BoardEvent, BoardOp } from "@/types/sync";
import type { BoardPrincipal } from "@/lib/ownership";
import { publishBoardEvent } from "@/lib/board-events";
import {
  requiresGoogle,
  applyBoardOps,
  boardExists,
  createBoard,
  createBoardFromTemplate,
  createTemplate,
  deleteBoard,
  deleteTemplate,
  getBoard,
  getTemplate,
  listBoards,
  listTemplates,
  renameTemplate,
} from "@/lib/db";
import { isCanvasElement, isSafeElementId } from "@/lib/element-validation";
import {
  COMMENT_MAX_LENGTH,
  COMMENT_REPLY_MAX_LENGTH,
  MAX_COMMENT_REPLIES,
} from "@/lib/comments";
import { MAX_UPLOAD_BYTES, saveImageUpload } from "@/lib/uploads";
import {
  JsonRpcError,
  JsonRpcErrorCode,
  MCP_LATEST_PROTOCOL_VERSION,
  MCP_SERVER_NAME,
  MCP_SERVER_VERSION,
} from "@/lib/mcp/protocol";

export interface McpContext {
  principal: BoardPrincipal | null;
}

export interface McpToolResult {
  content: Array<{ type: "text"; text: string }>;
  isError?: boolean;
}

export interface McpToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

type ToolHandler = (
  args: Record<string, unknown>,
  context: McpContext
) => Promise<McpToolResult>;

interface RegisteredTool extends McpToolDefinition {
  handler: ToolHandler;
}

/** Errore di esecuzione di uno strumento: torna al client come `isError`. */
class ToolError extends Error {}

/** Identificativo client usato negli eventi SSE pubblicati dalle chiamate MCP. */
const MCP_CLIENT_ID = "__mcp__";

const ELEMENT_TYPES = new Set([
  "sticky",
  "rect",
  "ellipse",
  "line",
  "frame",
  "image",
  "text",
  "drawing",
]);

const BOARD_ID_MAX = 128;
const TITLE_MAX = 500;
const TIMER_MIN_DURATION_MS = 1_000;
const TIMER_MAX_DURATION_MS = 24 * 60 * 60 * 1000;
const MAX_ORDER = 5000;

/* ------------------------------ utilità ------------------------------- */

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function ok(data: unknown): McpToolResult {
  return {
    content: [{ type: "text", text: JSON.stringify(data, null, 2) }],
  };
}

function fail(message: string): McpToolResult {
  return { isError: true, content: [{ type: "text", text: message }] };
}

function requirePrincipal(context: McpContext): BoardPrincipal {
  if (!context.principal) {
    throw new ToolError(
      "Serve un'identità ospite o amministratore: invia un token valido in Authorization: Bearer <token>"
    );
  }
  return context.principal;
}

function requireAdmin(
  context: McpContext
): Extract<BoardPrincipal, { kind: "admin" }> {
  const principal = context.principal;
  if (!principal) {
    throw new ToolError(
      "Autenticazione amministratore richiesta: invia il token admin in Authorization: Bearer <token>"
    );
  }
  if (principal.kind !== "admin") {
    throw new ToolError("Solo l'amministratore può eseguire questa operazione");
  }
  return principal;
}

function requireString(
  args: Record<string, unknown>,
  key: string,
  options: { min?: number; max?: number; trim?: boolean } = {}
): string {
  const value = args[key];
  if (typeof value !== "string") {
    throw new ToolError(`Parametro "${key}" mancante o non valido`);
  }
  const result = options.trim ? value.trim() : value;
  if (result.length < (options.min ?? 1)) {
    throw new ToolError(`Parametro "${key}" non valido`);
  }
  if (options.max !== undefined && result.length > options.max) {
    throw new ToolError(`Parametro "${key}" troppo lungo (max ${options.max})`);
  }
  return result;
}

function optionalString(
  args: Record<string, unknown>,
  key: string,
  options: { max?: number } = {}
): string | undefined {
  const value = args[key];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string") {
    throw new ToolError(`Parametro "${key}" non valido`);
  }
  if (options.max !== undefined && value.length > options.max) {
    throw new ToolError(`Parametro "${key}" troppo lungo (max ${options.max})`);
  }
  return value;
}

function requireNumber(
  args: Record<string, unknown>,
  key: string
): number {
  const value = args[key];
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new ToolError(`Parametro "${key}" mancante o non valido`);
  }
  return value;
}

function optionalBoolean(
  args: Record<string, unknown>,
  key: string,
  fallback: boolean
): boolean {
  const value = args[key];
  if (value === undefined || value === null) return fallback;
  if (typeof value !== "boolean") {
    throw new ToolError(`Parametro "${key}" non valido`);
  }
  return value;
}

function requireStringArray(
  args: Record<string, unknown>,
  key: string,
  maxLength: number
): string[] {
  const value = args[key];
  if (
    !Array.isArray(value) ||
    value.length > maxLength ||
    !value.every(
      (item) => typeof item === "string" && item.length > 0 && item.length <= BOARD_ID_MAX
    )
  ) {
    throw new ToolError(
      `Parametro "${key}" non valido: attesa una lista di al massimo ${maxLength} id`
    );
  }
  return value as string[];
}

/** Pubblica gli eventi generati dalle scritture MCP, come l'endpoint ops. */
async function applyOps(
  boardId: string,
  ops: BoardOp[],
  principal: BoardPrincipal
): Promise<BoardEvent[]> {
  const result = await applyBoardOps(boardId, MCP_CLIENT_ID, ops, principal);
  if (result.status === "not-found") throw new ToolError("Board non trovata");
  if (result.status === "forbidden") {
    throw new ToolError(
      "Non puoi modificare elementi o contenuti di un altro partecipante"
    );
  }
  for (const event of result.events) publishBoardEvent(boardId, event);
  return result.events;
}

function lastOp(events: BoardEvent[]): BoardEvent["op"] | null {
  return events.length > 0 ? events[events.length - 1].op : null;
}

/* ----------------------------- elementi ------------------------------- */

const ELEMENT_DEFAULTS: Record<string, Record<string, unknown>> = {
  sticky: {
    width: 200,
    height: 160,
    text: "",
    color: "#fde68a",
  },
  rect: {
    width: 160,
    height: 120,
    fill: "rgba(59,130,246,0.1)",
    stroke: "#3b82f6",
    strokeWidth: 2,
  },
  ellipse: {
    width: 160,
    height: 120,
    fill: "rgba(16,185,129,0.1)",
    stroke: "#10b981",
    strokeWidth: 2,
  },
  line: {
    stroke: "#1f2937",
    strokeWidth: 2,
    style: "solid",
    arrowEnd: true,
  },
  frame: {
    width: 320,
    height: 240,
    title: "Frame",
    stroke: "#94a3b8",
  },
  text: {
    width: 360,
    height: 90,
    text: "",
    fontSize: 20,
    fill: "#1e293b",
    bold: false,
    italic: false,
    align: "left",
    lineHeight: 1.3,
  },
  image: {
    width: 200,
    height: 150,
    alt: "",
  },
  drawing: {
    stroke: "#1f2937",
    strokeWidth: 2,
    opacity: 1,
    mode: "pen",
  },
};

function isPositiveFinite(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

/**
 * Completa un elemento passato dall'LLM con i default del tipo e lo valida.
 * L'id mancante viene generato; il proprietario viene sempre deciso dal server.
 */
function prepareElement(raw: unknown): CanvasElement {
  if (!isRecord(raw)) {
    throw new ToolError('Parametro "element" non valido: atteso un oggetto');
  }

  const type = raw.type;
  if (typeof type !== "string" || !ELEMENT_TYPES.has(type)) {
    throw new ToolError(
      'Parametro "element.type" non valido: usa sticky, rect, ellipse, line, frame, image, text o drawing'
    );
  }

  const id = raw.id === undefined || raw.id === null ? nanoid() : raw.id;
  if (typeof id !== "string" || !isSafeElementId(id)) {
    throw new ToolError(
      'Parametro "element.id" non valido: usa lettere, numeri, "_" o "-" (max 64)'
    );
  }

  const merged: Record<string, unknown> = {
    x: 0,
    y: 0,
    ...ELEMENT_DEFAULTS[type],
    ...raw,
    id,
    type,
  };

  // proprietà locali o decise dal server: non vanno accettate dal chiamante
  delete merged.ownerId;
  delete merged.selected;

  if (type !== "line" && type !== "drawing") {
    if (!isPositiveFinite(merged.width) || !isPositiveFinite(merged.height)) {
      throw new ToolError(
        'Per questo tipo di elemento "width" e "height" devono essere numeri positivi'
      );
    }
  }

  if (type === "sticky" && typeof merged.text !== "string") {
    throw new ToolError('"text" deve essere una stringa');
  }
  if (type === "frame" && typeof merged.title !== "string") {
    throw new ToolError('"title" deve essere una stringa');
  }
  if (type === "text") {
    if (typeof merged.text !== "string") {
      throw new ToolError('"text" deve essere una stringa');
    }
    if (!isPositiveFinite(merged.fontSize)) {
      throw new ToolError('"fontSize" deve essere un numero positivo');
    }
  }
  if (type === "line" || type === "drawing") {
    const minPoints = type === "line" ? 4 : 2;
    if (
      !Array.isArray(merged.points) ||
      merged.points.length < minPoints ||
      merged.points.length % 2 !== 0 ||
      !merged.points.every((point) => typeof point === "number" && Number.isFinite(point))
    ) {
      throw new ToolError(
        type === "line"
          ? 'Per una linea "points" deve essere una lista di numeri [x1,y1,x2,y2,...] con almeno 4 valori'
          : 'Per un disegno "points" deve essere una lista di numeri [x1,y1,x2,y2,...] con almeno 2 valori'
      );
    }
  }
  if (type === "image" && typeof merged.src !== "string") {
    throw new ToolError(
      'Per un\'immagine "src" è obbligatorio (usa upload_image per ottenere un URL valido)'
    );
  }

  if (!isCanvasElement(merged)) {
    throw new ToolError(
      "Elemento non valido: controlla coordinate, campi del tipo e sorgente immagine consentita"
    );
  }

  return merged as unknown as CanvasElement;
}

/* ------------------------------ commenti ------------------------------ */

function authorFromArgs(
  principal: BoardPrincipal,
  raw: unknown
): CommentAuthor {
  if (raw !== undefined && raw !== null && !isRecord(raw)) {
    throw new ToolError('Parametro "author" non valido: atteso un oggetto');
  }
  const author = isRecord(raw) ? raw : {};
  const fallbackName = principal.kind === "admin" ? "Amministratore" : "Ospite";
  const fallbackColor = principal.kind === "admin" ? "#2563eb" : "#64748b";

  return {
    // l'id dell'autore è sempre deciso dal server in base al token
    id: principal.ownerId,
    name:
      typeof author.name === "string" && author.name.trim().length > 0
        ? author.name.trim().slice(0, 60)
        : fallbackName,
    avatar: typeof author.avatar === "string" ? author.avatar.slice(0, 32) : "",
    color:
      typeof author.color === "string" && /^#[0-9a-fA-F]{3,8}$/.test(author.color)
        ? author.color
        : fallbackColor,
  };
}

const commentAuthorSchema = {
  type: "object",
  description:
    'Identità mostrata per il commento. L\'id è sempre quello del token; "name", "avatar" e "color" sono facoltativi.',
  properties: {
    name: { type: "string", maxLength: 60 },
    avatar: { type: "string", maxLength: 32 },
    color: { type: "string", pattern: "^#[0-9a-fA-F]{3,8}$" },
  },
  additionalProperties: false,
};

/* ------------------------------- board -------------------------------- */

const boardIdProperty = {
  type: "string",
  description: "Identificativo della board",
};

const elementSchema = {
  type: "object",
  description:
    "Elemento della board. I campi mancanti vengono completati con i default del tipo; l'id viene generato se assente.",
  properties: {
    id: {
      type: "string",
      description: 'Id opzionale (lettere, numeri, "_" o "-", max 64)',
    },
    type: {
      type: "string",
      enum: ["sticky", "rect", "ellipse", "line", "frame", "image", "text", "drawing"],
    },
    x: { type: "number" },
    y: { type: "number" },
    width: { type: "number" },
    height: { type: "number" },
    text: { type: "string" },
    color: { type: "string" },
    fill: { type: "string" },
    stroke: { type: "string" },
    strokeWidth: { type: "number" },
    opacity: { type: "number" },
    mode: { type: "string", enum: ["pen", "marker", "highlighter"] },
    label: { type: "string" },
    emoji: { type: "string" },
    fontSize: { type: "number" },
    bold: { type: "boolean" },
    italic: { type: "boolean" },
    underline: { type: "boolean" },
    align: { type: "string", enum: ["left", "center", "right"] },
    lineHeight: { type: "number" },
    isEmoji: { type: "boolean" },
    points: {
      type: "array",
      items: { type: "number" },
      description: "Solo line e drawing: [x1,y1,x2,y2,...]; almeno 4 valori per line, 2 per drawing",
    },
    style: { type: "string", enum: ["solid", "dashed", "dotted"] },
    arrowStart: { type: "boolean" },
    arrowEnd: { type: "boolean" },
    pointerLength: { type: "number" },
    pointerWidth: { type: "number" },
    startId: { type: "string" },
    endId: { type: "string" },
    startAnchor: { type: ["number", "string"] },
    endAnchor: { type: ["number", "string"] },
    title: { type: "string" },
    src: {
      type: "string",
      description: "Solo image: URL restituito da upload_image o data URL immagine",
    },
    alt: { type: "string" },
    rotation: { type: "number" },
    locked: { type: "boolean" },
  },
  required: ["type"],
  additionalProperties: true,
};

const tools: RegisteredTool[] = [
  {
    name: "list_boards",
    description:
      "Elenca tutte le board di Murazo con id, titolo, numero di elementi e date. Richiede token amministratore.",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
    handler: async (_args, context) => {
      requireAdmin(context);
      return ok({ boards: await listBoards() });
    },
  },
  {
    name: "get_board",
    description:
      "Legge una board: titolo, elementi, commenti, timer, viewport e revisione dell'op log. Utile come primo passo prima di modificarla.",
    inputSchema: {
      type: "object",
      properties: {
        boardId: boardIdProperty,
        includeElements: {
          type: "boolean",
          description: "Includi gli elementi (default true)",
        },
        includeComments: {
          type: "boolean",
          description: "Includi i thread di commento (default true)",
        },
      },
      required: ["boardId"],
      additionalProperties: false,
    },
    handler: async (args) => {
      const boardId = requireString(args, "boardId", { max: BOARD_ID_MAX });
      const includeElements = optionalBoolean(args, "includeElements", true);
      const includeComments = optionalBoolean(args, "includeComments", true);
      const board = await getBoard(boardId);
      if (!board) throw new ToolError("Board non trovata");

      const result: Record<string, unknown> = { ...board };
      if (!includeElements) {
        result.elementCount = board.elements.length;
        delete result.elements;
      }
      if (!includeComments) {
        result.commentCount = board.comments.length;
        delete result.comments;
      }
      return ok(result);
    },
  },
  {
    name: "create_board",
    description:
      "Crea una nuova board vuota o a partire da un template. Richiede token amministratore.",
    inputSchema: {
      type: "object",
      properties: {
        title: {
          type: "string",
          description: "Titolo della board (default: Board senza titolo)",
        },
        id: {
          type: "string",
          description: "Id opzionale della board (generato se assente)",
        },
        templateId: {
          type: "string",
          description: "Id di un template da cui copiare gli elementi",
        },
      },
      additionalProperties: false,
    },
    handler: async (args, context) => {
      requireAdmin(context);
      const rawTitle = optionalString(args, "title", { max: TITLE_MAX });
      const title = rawTitle?.trim() || undefined;
      const rawId = optionalString(args, "id", { max: 64 });
      const id = rawId?.trim() || nanoid();
      if (!isSafeElementId(id)) {
        throw new ToolError('Parametro "id" non valido');
      }
      const templateId = optionalString(args, "templateId", { max: BOARD_ID_MAX })?.trim();

      if (await boardExists(id)) {
        throw new ToolError("Esiste già una board con questo id");
      }

      if (templateId) {
        const board = await createBoardFromTemplate(templateId, title, id);
        if (!board) throw new ToolError("Template non trovato");
        return ok(board);
      }

      return ok(await createBoard(title || "Board senza titolo", id));
    },
  },
  {
    name: "delete_board",
    description: "Elimina definitivamente una board. Richiede token amministratore.",
    inputSchema: {
      type: "object",
      properties: { boardId: boardIdProperty },
      required: ["boardId"],
      additionalProperties: false,
    },
    handler: async (args, context) => {
      requireAdmin(context);
      const boardId = requireString(args, "boardId", { max: BOARD_ID_MAX });
      const removed = await deleteBoard(boardId);
      if (!removed) throw new ToolError("Board non trovata");
      return ok({ ok: true, id: boardId });
    },
  },
  {
    name: "update_board_title",
    description:
      "Cambia il titolo di una board. Richiede token amministratore.",
    inputSchema: {
      type: "object",
      properties: {
        boardId: boardIdProperty,
        title: { type: "string", description: "Nuovo titolo (1-500 caratteri)" },
      },
      required: ["boardId", "title"],
      additionalProperties: false,
    },
    handler: async (args, context) => {
      const admin = requireAdmin(context);
      const boardId = requireString(args, "boardId", { max: BOARD_ID_MAX });
      const title = requireString(args, "title", {
        min: 1,
        max: TITLE_MAX,
        trim: true,
      });
      await applyOps(boardId, [{ kind: "title", title }], admin);
      return ok({ ok: true, id: boardId, title });
    },
  },
  {
    name: "upsert_element",
    description:
      "Crea o aggiorna un elemento della board (post-it, forma, testo, linea, frame, immagine). Se l'elemento esiste, il proprietario viene conservato; un ospite può modificare solo i propri elementi. Gli eventi vengono diffusi in tempo reale agli utenti connessi.",
    inputSchema: {
      type: "object",
      properties: {
        boardId: boardIdProperty,
        element: elementSchema,
      },
      required: ["boardId", "element"],
      additionalProperties: false,
    },
    handler: async (args, context) => {
      const principal = requirePrincipal(context);
      const boardId = requireString(args, "boardId", { max: BOARD_ID_MAX });
      const element = prepareElement(args.element);
      const events = await applyOps(
        boardId,
        [{ kind: "upsert", element }],
        principal
      );
      const op = lastOp(events);
      // un id cancellato in precedenza (tombstone) non può essere ricreato
      if (op?.kind === "delete") {
        return ok({
          ok: true,
          ignored: true,
          id: element.id,
          message:
            "L'id era già stato eliminato in precedenza: scegli un id nuovo per creare l'elemento",
        });
      }
      return ok({
        ok: true,
        element: op?.kind === "upsert" ? op.element : element,
      });
    },
  },
  {
    name: "delete_element",
    description:
      "Elimina un elemento dalla board. Un ospite può eliminare solo i propri elementi; l'admin può eliminare qualsiasi elemento. Le linee collegate vengono scollegate.",
    inputSchema: {
      type: "object",
      properties: {
        boardId: boardIdProperty,
        elementId: { type: "string", description: "Id dell'elemento da eliminare" },
      },
      required: ["boardId", "elementId"],
      additionalProperties: false,
    },
    handler: async (args, context) => {
      const principal = requirePrincipal(context);
      const boardId = requireString(args, "boardId", { max: BOARD_ID_MAX });
      const elementId = requireString(args, "elementId", { max: 64 });
      await applyOps(
        boardId,
        [{ kind: "delete", id: elementId }],
        principal
      );
      return ok({ ok: true, id: elementId });
    },
  },
  {
    name: "reorder_elements",
    description:
      "Imposta l'ordine di profondità (z-index) degli elementi della board: il primo è in fondo, l'ultimo in cima.",
    inputSchema: {
      type: "object",
      properties: {
        boardId: boardIdProperty,
        order: {
          type: "array",
          items: { type: "string" },
          description: "Lista di id degli elementi dal più basso al più alto",
        },
      },
      required: ["boardId", "order"],
      additionalProperties: false,
    },
    handler: async (args, context) => {
      const principal = requirePrincipal(context);
      const boardId = requireString(args, "boardId", { max: BOARD_ID_MAX });
      const order = requireStringArray(args, "order", MAX_ORDER);
      await applyOps(boardId, [{ kind: "order", order }], principal);
      return ok({ ok: true, count: order.length });
    },
  },
  {
    name: "list_comments",
    description: "Elenca i thread di commento di una board, con risposte e stato di risoluzione.",
    inputSchema: {
      type: "object",
      properties: {
        boardId: boardIdProperty,
        includeResolved: {
          type: "boolean",
          description: "Includi i thread risolti (default true)",
        },
      },
      required: ["boardId"],
      additionalProperties: false,
    },
    handler: async (args) => {
      const boardId = requireString(args, "boardId", { max: BOARD_ID_MAX });
      const includeResolved = optionalBoolean(args, "includeResolved", true);
      const board = await getBoard(boardId);
      if (!board) throw new ToolError("Board non trovata");
      const comments = includeResolved
        ? board.comments
        : board.comments.filter((comment) => !comment.resolved);
      return ok({ comments });
    },
  },
  {
    name: "add_comment",
    description:
      "Aggiunge un nuovo thread di commento ancorato a coordinate mondo sulla board. Richiede token admin o ospite; l'autore viene forzato dal server.",
    inputSchema: {
      type: "object",
      properties: {
        boardId: boardIdProperty,
        x: { type: "number", description: "Coordinata x nel mondo" },
        y: { type: "number", description: "Coordinata y nel mondo" },
        text: {
          type: "string",
          description: `Testo del commento (max ${COMMENT_MAX_LENGTH} caratteri)`,
        },
        author: commentAuthorSchema,
      },
      required: ["boardId", "x", "y", "text"],
      additionalProperties: false,
    },
    handler: async (args, context) => {
      const principal = requirePrincipal(context);
      const boardId = requireString(args, "boardId", { max: BOARD_ID_MAX });
      const x = requireNumber(args, "x");
      const y = requireNumber(args, "y");
      const text = requireString(args, "text", {
        min: 1,
        max: COMMENT_MAX_LENGTH,
        trim: true,
      });
      const comment: BoardComment = {
        id: nanoid(),
        x,
        y,
        author: authorFromArgs(principal, args.author),
        text,
        createdAt: Date.now(),
        resolved: false,
        replies: [],
      };
      const events = await applyOps(
        boardId,
        [{ kind: "comment_upsert", comment }],
        principal
      );
      const op = lastOp(events);
      if (op?.kind === "comment_delete") {
        throw new ToolError("Il commento non è stato salvato: thread eliminato");
      }
      return ok({
        ok: true,
        comment: op?.kind === "comment_upsert" ? op.comment : comment,
      });
    },
  },
  {
    name: "reply_to_comment",
    description:
      "Aggiunge una risposta a un thread di commento esistente. Richiede token admin o ospite; l'autore viene forzato dal server.",
    inputSchema: {
      type: "object",
      properties: {
        boardId: boardIdProperty,
        commentId: { type: "string", description: "Id del thread di commento" },
        text: {
          type: "string",
          description: `Testo della risposta (max ${COMMENT_REPLY_MAX_LENGTH} caratteri)`,
        },
        author: commentAuthorSchema,
      },
      required: ["boardId", "commentId", "text"],
      additionalProperties: false,
    },
    handler: async (args, context) => {
      const principal = requirePrincipal(context);
      const boardId = requireString(args, "boardId", { max: BOARD_ID_MAX });
      const commentId = requireString(args, "commentId", { max: 64 });
      const text = requireString(args, "text", {
        min: 1,
        max: COMMENT_REPLY_MAX_LENGTH,
        trim: true,
      });

      const board = await getBoard(boardId);
      if (!board) throw new ToolError("Board non trovata");
      const comment = board.comments.find((item) => item.id === commentId);
      if (!comment) throw new ToolError("Commento non trovato");
      if (comment.replies.length >= MAX_COMMENT_REPLIES) {
        throw new ToolError("Numero massimo di risposte raggiunto per questo commento");
      }

      const reply: CommentReply = {
        id: nanoid(),
        author: authorFromArgs(principal, args.author),
        text,
        createdAt: Date.now(),
      };
      const updated: BoardComment = {
        ...comment,
        replies: [...comment.replies, reply],
      };
      const events = await applyOps(
        boardId,
        [{ kind: "comment_upsert", comment: updated }],
        principal
      );
      const op = lastOp(events);
      if (op?.kind === "comment_delete") {
        throw new ToolError("Il commento non è più disponibile");
      }
      return ok({
        ok: true,
        comment: op?.kind === "comment_upsert" ? op.comment : updated,
      });
    },
  },
  {
    name: "resolve_comment",
    description:
      "Segna un thread di commento come risolto (o lo riapre) e registra chi lo ha risolto.",
    inputSchema: {
      type: "object",
      properties: {
        boardId: boardIdProperty,
        commentId: { type: "string", description: "Id del thread di commento" },
        resolved: {
          type: "boolean",
          description: "true per risolvere (default), false per riaprire",
        },
      },
      required: ["boardId", "commentId"],
      additionalProperties: false,
    },
    handler: async (args, context) => {
      const principal = requirePrincipal(context);
      const boardId = requireString(args, "boardId", { max: BOARD_ID_MAX });
      const commentId = requireString(args, "commentId", { max: 64 });
      const resolved = optionalBoolean(args, "resolved", true);

      const board = await getBoard(boardId);
      if (!board) throw new ToolError("Board non trovata");
      const comment = board.comments.find((item) => item.id === commentId);
      if (!comment) throw new ToolError("Commento non trovato");

      const updated: BoardComment = { ...comment, resolved };
      const events = await applyOps(
        boardId,
        [{ kind: "comment_upsert", comment: updated }],
        principal
      );
      const op = lastOp(events);
      if (op?.kind === "comment_delete") {
        throw new ToolError("Il commento non è più disponibile");
      }
      return ok({
        ok: true,
        comment: op?.kind === "comment_upsert" ? op.comment : updated,
      });
    },
  },
  {
    name: "delete_comment",
    description:
      "Elimina un thread di commento. Consentito all'autore del thread o all'amministratore.",
    inputSchema: {
      type: "object",
      properties: {
        boardId: boardIdProperty,
        commentId: { type: "string", description: "Id del thread di commento" },
      },
      required: ["boardId", "commentId"],
      additionalProperties: false,
    },
    handler: async (args, context) => {
      const principal = requirePrincipal(context);
      const boardId = requireString(args, "boardId", { max: BOARD_ID_MAX });
      const commentId = requireString(args, "commentId", { max: 64 });

      const board = await getBoard(boardId);
      if (!board) throw new ToolError("Board non trovata");
      if (!board.comments.some((item) => item.id === commentId)) {
        throw new ToolError("Commento non trovato");
      }

      await applyOps(
        boardId,
        [{ kind: "comment_delete", id: commentId }],
        principal
      );
      return ok({ ok: true, id: commentId });
    },
  },
  {
    name: "list_templates",
    description: "Elenca i template disponibili per creare board.",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
    handler: async () => ok({ templates: await listTemplates() }),
  },
  {
    name: "get_template",
    description: "Legge un template con tutti i suoi elementi.",
    inputSchema: {
      type: "object",
      properties: {
        templateId: { type: "string", description: "Id del template" },
      },
      required: ["templateId"],
      additionalProperties: false,
    },
    handler: async (args) => {
      const templateId = requireString(args, "templateId", { max: BOARD_ID_MAX });
      const template = await getTemplate(templateId);
      if (!template) throw new ToolError("Template non trovato");
      return ok(template);
    },
  },
  {
    name: "create_template",
    description:
      "Salva un template a partire dagli elementi di una board oppure da una lista di elementi esplicita. Richiede token amministratore.",
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string", description: "Titolo del template" },
        boardId: {
          type: "string",
          description: "Board da cui copiare gli elementi",
        },
        elements: {
          type: "array",
          items: elementSchema,
          description: "Elementi espliciti (alternativa a boardId)",
        },
      },
      additionalProperties: false,
    },
    handler: async (args, context) => {
      requireAdmin(context);
      const title = optionalString(args, "title", { max: TITLE_MAX })?.trim();
      const boardId = optionalString(args, "boardId", { max: BOARD_ID_MAX })?.trim();

      let elements: CanvasElement[];
      let defaultTitle = "Template senza titolo";

      if (boardId) {
        const board = await getBoard(boardId);
        if (!board) throw new ToolError("Board non trovata");
        elements = board.elements;
        defaultTitle = board.title;
      } else if (args.elements !== undefined) {
        if (!Array.isArray(args.elements)) {
          throw new ToolError('Parametro "elements" non valido: attesa una lista');
        }
        if (!args.elements.every(isCanvasElement)) {
          throw new ToolError(
            "Elementi non validi: ogni elemento deve essere completo e valido"
          );
        }
        elements = args.elements as CanvasElement[];
      } else {
        throw new ToolError("Specifica una boardId o una lista elements");
      }

      if (!elements.every(isCanvasElement)) {
        throw new ToolError("Elementi non validi");
      }

      return ok(
        await createTemplate(title || defaultTitle, elements)
      );
    },
  },
  {
    name: "rename_template",
    description: "Rinomina un template. Richiede token amministratore.",
    inputSchema: {
      type: "object",
      properties: {
        templateId: { type: "string", description: "Id del template" },
        title: { type: "string", description: "Nuovo titolo del template" },
      },
      required: ["templateId", "title"],
      additionalProperties: false,
    },
    handler: async (args, context) => {
      requireAdmin(context);
      const templateId = requireString(args, "templateId", { max: BOARD_ID_MAX });
      const title = requireString(args, "title", {
        min: 1,
        max: TITLE_MAX,
        trim: true,
      });
      const template = await renameTemplate(templateId, title);
      if (!template) throw new ToolError("Template non trovato");
      return ok(template);
    },
  },
  {
    name: "delete_template",
    description: "Elimina un template. Richiede token amministratore.",
    inputSchema: {
      type: "object",
      properties: {
        templateId: { type: "string", description: "Id del template" },
      },
      required: ["templateId"],
      additionalProperties: false,
    },
    handler: async (args, context) => {
      requireAdmin(context);
      const templateId = requireString(args, "templateId", { max: BOARD_ID_MAX });
      const removed = await deleteTemplate(templateId);
      if (!removed) throw new ToolError("Template non trovato");
      return ok({ ok: true, id: templateId });
    },
  },
  {
    name: "start_timer",
    description:
      "Avvia il timer condiviso della board. Richiede token amministratore. Con hideTexts i testi vengono nascosti agli altri fino alla scadenza.",
    inputSchema: {
      type: "object",
      properties: {
        boardId: boardIdProperty,
        durationMs: {
          type: "number",
          description: "Durata in millisecondi (tra 1 secondo e 24 ore)",
        },
        hideTexts: {
          type: "boolean",
          description: "Nascondi i testi finché il timer è attivo (default false)",
        },
      },
      required: ["boardId", "durationMs"],
      additionalProperties: false,
    },
    handler: async (args, context) => {
      const admin = requireAdmin(context);
      const boardId = requireString(args, "boardId", { max: BOARD_ID_MAX });
      const rawDuration = requireNumber(args, "durationMs");
      const durationMs = Math.round(rawDuration);
      if (
        durationMs < TIMER_MIN_DURATION_MS ||
        durationMs > TIMER_MAX_DURATION_MS
      ) {
        throw new ToolError(
          "La durata deve essere compresa tra 1 secondo e 24 ore"
        );
      }
      const hideTexts = optionalBoolean(args, "hideTexts", false);
      const now = Date.now();
      const timer: BoardTimer = {
        id: nanoid(),
        startedAt: now,
        endsAt: now + durationMs,
        durationMs,
        hideTexts,
      };
      await applyOps(boardId, [{ kind: "timer", timer }], admin);
      return ok({ timer });
    },
  },
  {
    name: "stop_timer",
    description:
      "Ferma e rimuove il timer condiviso della board. Richiede token amministratore.",
    inputSchema: {
      type: "object",
      properties: { boardId: boardIdProperty },
      required: ["boardId"],
      additionalProperties: false,
    },
    handler: async (args, context) => {
      const admin = requireAdmin(context);
      const boardId = requireString(args, "boardId", { max: BOARD_ID_MAX });
      await applyOps(boardId, [{ kind: "timer", timer: null }], admin);
      return ok({ ok: true, id: boardId });
    },
  },
  {
    name: "upload_image",
    description:
      "Carica un'immagine nel database e restituisce un URL da usare come src di un elemento image. Richiede token admin o ospite. Formati: png, jpeg, webp, gif, avif (max 20 MB).",
    inputSchema: {
      type: "object",
      properties: {
        contentType: {
          type: "string",
          description: "MIME type, ad esempio image/png",
        },
        dataBase64: {
          type: "string",
          description: "Contenuto binario dell'immagine codificato in base64",
        },
      },
      required: ["contentType", "dataBase64"],
      additionalProperties: false,
    },
    handler: async (args, context) => {
      requirePrincipal(context);
      const contentType = requireString(args, "contentType", { max: 100 });
      const dataBase64 = requireString(args, "dataBase64", {
        max: Math.ceil((MAX_UPLOAD_BYTES * 4) / 3) + 16,
      });
      const compact = dataBase64.replace(/\s+/g, "");
      if (compact.length === 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(compact)) {
        throw new ToolError('Parametro "dataBase64" non valido');
      }
      const data = Buffer.from(compact, "base64");
      if (data.byteLength === 0 || data.byteLength > MAX_UPLOAD_BYTES) {
        throw new ToolError("Immagine vuota o troppo grande (max 20 MB)");
      }
      const url = await saveImageUpload(data, contentType);
      if (!url) {
        throw new ToolError(
          "Formato immagine non supportato: usa png, jpeg, webp, gif o avif"
        );
      }
      return ok({ url, contentType, bytes: data.byteLength });
    },
  },
];

/* ---------------------------- protocollo MCP --------------------------- */

export function buildInitializeResult(params: unknown): unknown {
  const requested =
    isRecord(params) && typeof params.protocolVersion === "string"
      ? params.protocolVersion
      : null;
  // il sottoinsieme usato (tools/resources) è stabile tra le versioni note:
  // si rispecchia la versione richiesta quando ha un formato valido
  const protocolVersion =
    requested && /^\d{4}-\d{2}-\d{2}$/.test(requested)
      ? requested
      : MCP_LATEST_PROTOCOL_VERSION;

  return {
    protocolVersion,
    capabilities: {
      tools: { listChanged: false },
      resources: { subscribe: false, listChanged: false },
      prompts: { listChanged: false },
    },
    serverInfo: {
      name: MCP_SERVER_NAME,
      version: MCP_SERVER_VERSION,
    },
    instructions:
      "Murazo è una whiteboard collaborativa. Usa list_boards o get_board per leggere lo stato, poi upsert_element, delete_element, reorder_elements, i tool per i commenti, i template, il timer o upload_image per modificarlo. Le scritture richiedono un token in Authorization: Bearer <token>: token amministratore (da POST /api/admin/login) oppure token ospite (da POST /api/guests). Le modifiche vengono diffuse in tempo reale agli utenti connessi.",
  };
}

export function listToolDefinitions(): McpToolDefinition[] {
  return tools.map(({ name, description, inputSchema }) => ({
    name,
    description,
    inputSchema,
  }));
}

export async function callTool(
  name: string,
  args: Record<string, unknown>,
  context: McpContext
): Promise<McpToolResult> {
  const tool = tools.find((item) => item.name === name);
  if (!tool) {
    throw new JsonRpcError(
      JsonRpcErrorCode.InvalidParams,
      `Strumento sconosciuto: ${name}`
    );
  }

  try {
    if (typeof args.boardId === "string" && (await requiresGoogle(args.boardId) ||
        (args.boardId !== args.boardId.trim() && await requiresGoogle(args.boardId.trim())))) {
      return fail("Questa board richiede l’accesso Google nell’editor");
    }
    return await tool.handler(args, context);
  } catch (error) {
    if (error instanceof ToolError) return fail(error.message);
    if (error instanceof JsonRpcError) throw error;
    console.error("[mcp] errore nello strumento", name, error);
    return fail("Errore interno durante l'esecuzione dello strumento");
  }
}

export interface McpResource {
  uri: string;
  name: string;
  description?: string;
  mimeType?: string;
}

export async function listResources(
  principal: BoardPrincipal | null
): Promise<{ resources: McpResource[] }> {
  // l'elenco delle board è riservato all'amministratore
  if (principal?.kind !== "admin") return { resources: [] };

  const boards = await listBoards();
  return {
    resources: boards.map((board) => ({
      uri: `murazo://board/${board.id}`,
      name: board.title || board.id,
      description: `Board con ${board.elementCount} elementi`,
      mimeType: "application/json",
    })),
  };
}

export function listResourceTemplates(): {
  resourceTemplates: Array<{
    uriTemplate: string;
    name: string;
    description: string;
    mimeType: string;
  }>;
} {
  return {
    resourceTemplates: [
      {
        uriTemplate: "murazo://board/{boardId}",
        name: "Board",
        description: "Contenuto completo di una board in JSON",
        mimeType: "application/json",
      },
      {
        uriTemplate: "murazo://template/{templateId}",
        name: "Template",
        description: "Contenuto completo di un template in JSON",
        mimeType: "application/json",
      },
    ],
  };
}

function resourceContent(uri: string, data: unknown) {
  return {
    contents: [
      {
        uri,
        mimeType: "application/json",
        text: JSON.stringify(data, null, 2),
      },
    ],
  };
}

export async function readResource(
  uri: string,
  principal: BoardPrincipal | null
) {
  let parsed: URL;
  try {
    parsed = new URL(uri);
  } catch {
    throw new JsonRpcError(
      JsonRpcErrorCode.ResourceNotFound,
      "Risorsa non trovata"
    );
  }
  if (parsed.protocol !== "murazo:") {
    throw new JsonRpcError(
      JsonRpcErrorCode.ResourceNotFound,
      "Risorsa non trovata"
    );
  }

  const kind = parsed.hostname;
  let id: string;
  try {
    id = decodeURIComponent(parsed.pathname.replace(/^\/+/, ""));
  } catch {
    throw new JsonRpcError(
      JsonRpcErrorCode.ResourceNotFound,
      "Risorsa non trovata"
    );
  }

  if (kind === "boards") {
    if (principal?.kind !== "admin") {
      throw new JsonRpcError(
        JsonRpcErrorCode.ResourceNotFound,
        "Risorsa non trovata"
      );
    }
    return resourceContent(uri, { boards: await listBoards() });
  }

  if (!id) {
    throw new JsonRpcError(
      JsonRpcErrorCode.ResourceNotFound,
      "Risorsa non trovata"
    );
  }

  if (kind === "board") {
    const board = await requiresGoogle(id) ? null : await getBoard(id);
    if (!board) {
      throw new JsonRpcError(
        JsonRpcErrorCode.ResourceNotFound,
        "Board non trovata"
      );
    }
    return resourceContent(uri, board);
  }

  if (kind === "template") {
    const template = await getTemplate(id);
    if (!template) {
      throw new JsonRpcError(
        JsonRpcErrorCode.ResourceNotFound,
        "Template non trovato"
      );
    }
    return resourceContent(uri, template);
  }

  throw new JsonRpcError(
    JsonRpcErrorCode.ResourceNotFound,
    "Risorsa non trovata"
  );
}

export async function dispatchMcpMethod(
  method: string,
  params: unknown,
  context: McpContext
): Promise<unknown> {
  switch (method) {
    case "initialize":
      return buildInitializeResult(params);
    case "ping":
      return {};
    case "tools/list":
      return { tools: listToolDefinitions() };
    case "tools/call": {
      if (!isRecord(params)) {
        throw new JsonRpcError(
          JsonRpcErrorCode.InvalidParams,
          'Parametri non validi per "tools/call"'
        );
      }
      const name = params.name;
      if (typeof name !== "string" || name.length === 0) {
        throw new JsonRpcError(
          JsonRpcErrorCode.InvalidParams,
          'Parametro "name" mancante'
        );
      }
      const rawArgs = params.arguments === undefined ? {} : params.arguments;
      if (!isRecord(rawArgs)) {
        throw new JsonRpcError(
          JsonRpcErrorCode.InvalidParams,
          'Parametro "arguments" non valido'
        );
      }
      return callTool(name, rawArgs, context);
    }
    case "resources/list":
      return listResources(context.principal);
    case "resources/templates/list":
      return listResourceTemplates();
    case "resources/read": {
      if (!isRecord(params) || typeof params.uri !== "string") {
        throw new JsonRpcError(
          JsonRpcErrorCode.InvalidParams,
          'Parametro "uri" mancante'
        );
      }
      return readResource(params.uri, context.principal);
    }
    case "prompts/list":
      return { prompts: [] };
    default:
      throw new JsonRpcError(
        JsonRpcErrorCode.MethodNotFound,
        `Metodo non supportato: ${method}`
      );
  }
}
