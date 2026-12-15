import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";
import { nanoid } from "nanoid";
import type { BoardComment, BoardTimer, CanvasElement, CommentAuthor, CommentReply } from "@/types";
import type { BoardDetail, BoardSummary, CreatedSession, SessionInfo, TemplateDetail, TemplateSummary } from "@/types/api";
import type { BoardEvent, BoardOp } from "@/types/sync";
import { instantiateTemplateAt } from "@/lib/template-elements";
import { createSessionToken, hashSessionToken, sessionTokenMatches } from "@/lib/session-token";
import { COMMENT_MAX_LENGTH, COMMENT_REPLY_MAX_LENGTH } from "@/lib/comments";
import {
  ADMIN_OWNER_ID,
  canModifyElement,
  elementOwnerId,
  type BoardPrincipal,
} from "@/lib/ownership";

const DB_PATH = process.env.MURAZO_DB ?? path.join(process.cwd(), "data", "murazo.db");

type Row = Record<string, unknown>;

declare global {
  // evita di riaprire il database ad ogni hot reload in sviluppo
  var __murazoDb: DatabaseSync | undefined;
}

function ensureSchema(db: DatabaseSync) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS boards (
      id         TEXT PRIMARY KEY,
      title      TEXT NOT NULL,
      viewport   TEXT NOT NULL DEFAULT '{"x":0,"y":0,"scale":1}',
      timer      TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS elements (
      board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
      id       TEXT NOT NULL,
      type     TEXT NOT NULL,
      data     TEXT NOT NULL,
      z        INTEGER NOT NULL,
      PRIMARY KEY (board_id, id)
    );

    CREATE TABLE IF NOT EXISTS sessions (
      id           TEXT PRIMARY KEY,
      board_id     TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
      name         TEXT NOT NULL,
      avatar       TEXT NOT NULL DEFAULT '',
      color        TEXT NOT NULL,
      token_hash   TEXT NOT NULL DEFAULT '',
      created_at   INTEGER NOT NULL,
      last_seen_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS guests (
      id         TEXT PRIMARY KEY,
      token_hash TEXT NOT NULL UNIQUE,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS board_ops (
      seq        INTEGER PRIMARY KEY AUTOINCREMENT,
      board_id   TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
      client_id  TEXT NOT NULL,
      op         TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS element_tombstones (
      board_id   TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
      id         TEXT NOT NULL,
      deleted_at INTEGER NOT NULL,
      PRIMARY KEY (board_id, id)
    );

    CREATE TABLE IF NOT EXISTS comments (
      board_id   TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
      id         TEXT NOT NULL,
      data       TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (board_id, id)
    );

    CREATE TABLE IF NOT EXISTS comment_tombstones (
      board_id   TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
      id         TEXT NOT NULL,
      deleted_at INTEGER NOT NULL,
      PRIMARY KEY (board_id, id)
    );

    CREATE TABLE IF NOT EXISTS templates (
      id         TEXT PRIMARY KEY,
      title      TEXT NOT NULL,
      elements   TEXT NOT NULL DEFAULT '[]',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_elements_board ON elements(board_id, z);
    CREATE INDEX IF NOT EXISTS idx_sessions_board ON sessions(board_id, last_seen_at);
    CREATE INDEX IF NOT EXISTS idx_board_ops_board ON board_ops(board_id, seq);
    CREATE INDEX IF NOT EXISTS idx_comments_board ON comments(board_id, created_at);
  `);

  // migrazione per i database creati prima dell'introduzione del timer
  const boardColumns = db.prepare("PRAGMA table_info(boards)").all() as Row[];
  if (!boardColumns.some((column) => String(column.name) === "timer")) {
    db.exec("ALTER TABLE boards ADD COLUMN timer TEXT");
  }

  // migrazione per i database creati prima dell'introduzione degli avatar
  const sessionColumns = db.prepare("PRAGMA table_info(sessions)").all() as Row[];
  if (!sessionColumns.some((column) => String(column.name) === "avatar")) {
    db.exec("ALTER TABLE sessions ADD COLUMN avatar TEXT NOT NULL DEFAULT ''");
  }
  // migrazione per le sessioni create prima dell'introduzione del token privato:
  // restano valide per la presenza ma non possono più essere modificate.
  if (!sessionColumns.some((column) => String(column.name) === "token_hash")) {
    db.exec("ALTER TABLE sessions ADD COLUMN token_hash TEXT NOT NULL DEFAULT ''");
  }
}

function openDatabase(): DatabaseSync {
  fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
  const db = new DatabaseSync(DB_PATH);
  db.exec("PRAGMA journal_mode = WAL");
  db.exec("PRAGMA foreign_keys = ON");
  ensureSchema(db);
  return db;
}

// dopo un hot reload il modulo viene rivalutato ma la connessione resta in
// globalThis: questo flag forza una nuova verifica dello schema.
let schemaEnsured = false;

export function getDb(): DatabaseSync {
  if (!globalThis.__murazoDb) {
    globalThis.__murazoDb = openDatabase();
    schemaEnsured = true;
  } else if (!schemaEnsured) {
    ensureSchema(globalThis.__murazoDb);
    schemaEnsured = true;
  }
  return globalThis.__murazoDb;
}

/* ------------------------------- boards ------------------------------- */

export function listBoards(): BoardSummary[] {
  const rows = getDb()
    .prepare(
      `SELECT b.id, b.title, b.created_at, b.updated_at,
              (SELECT COUNT(*) FROM elements e WHERE e.board_id = b.id) AS element_count
       FROM boards b
       ORDER BY b.updated_at DESC`
    )
    .all() as Row[];

  return rows.map((r) => ({
    id: String(r.id),
    title: String(r.title),
    elementCount: Number(r.element_count ?? 0),
    createdAt: Number(r.created_at),
    updatedAt: Number(r.updated_at),
  }));
}

function parseTimer(raw: unknown): BoardTimer | null {
  if (typeof raw !== "string" || raw.length === 0) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<BoardTimer>;
    if (
      typeof parsed.id !== "string" ||
      typeof parsed.startedAt !== "number" ||
      typeof parsed.endsAt !== "number" ||
      typeof parsed.durationMs !== "number" ||
      typeof parsed.hideTexts !== "boolean"
    ) {
      return null;
    }
    return {
      id: parsed.id,
      startedAt: parsed.startedAt,
      endsAt: parsed.endsAt,
      durationMs: parsed.durationMs,
      hideTexts: parsed.hideTexts,
    };
  } catch {
    return null;
  }
}

export function getBoard(id: string): BoardDetail | null {
  const row = getDb()
    .prepare("SELECT id, title, viewport, timer, created_at, updated_at FROM boards WHERE id = ?")
    .get(id) as Row | undefined;
  if (!row) return null;

  // `rev` va letto prima degli elementi: se un'operazione arriva nel mezzo,
  // gli elementi la includono già e il replay da `rev` è idempotente.
  const rev = getBoardRev(String(row.id));

  const elementRows = getDb()
    .prepare("SELECT data FROM elements WHERE board_id = ? ORDER BY z ASC")
    .all(id) as Row[];

  const commentRows = getDb()
    .prepare("SELECT data FROM comments WHERE board_id = ? ORDER BY created_at ASC, id ASC")
    .all(id) as Row[];
  const comments: BoardComment[] = [];
  for (const row of commentRows) {
    try {
      comments.push(JSON.parse(String(row.data)) as BoardComment);
    } catch {
      /* commento corrotto: si ignora */
    }
  }

  let viewport = { x: 0, y: 0, scale: 1 };
  try {
    viewport = JSON.parse(String(row.viewport));
  } catch {
    /* valore corrotto: si riparte dal default */
  }

  return {
    id: String(row.id),
    title: String(row.title),
    viewport,
    elements: elementRows.map((r) => JSON.parse(String(r.data)) as CanvasElement),
    timer: parseTimer(row.timer),
    comments,
    rev,
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };
}

/** Ultimo `seq` dell'op log per la board (0 se non ci sono operazioni). */
export function getBoardRev(id: string): number {
  const row = getDb()
    .prepare("SELECT COALESCE(MAX(seq), 0) AS rev FROM board_ops WHERE board_id = ?")
    .get(id) as Row | undefined;
  return Number(row?.rev ?? 0);
}

export function createBoard(title = "Board senza titolo", id = nanoid()): BoardDetail {
  const now = Date.now();
  getDb()
    .prepare("INSERT INTO boards (id, title, viewport, created_at, updated_at) VALUES (?, ?, ?, ?, ?)")
    .run(id, title, JSON.stringify({ x: 0, y: 0, scale: 1 }), now, now);

  return {
    id,
    title,
    viewport: { x: 0, y: 0, scale: 1 },
    elements: [],
    timer: null,
    comments: [],
    rev: 0,
    createdAt: now,
    updatedAt: now,
  };
}

export function boardExists(id: string): boolean {
  const row = getDb().prepare("SELECT 1 AS ok FROM boards WHERE id = ?").get(id) as Row | undefined;
  return Boolean(row);
}

export function saveBoard(
  id: string,
  payload: {
    title?: string;
    viewport?: { x: number; y: number; scale: number };
    elements?: CanvasElement[];
  }
): BoardDetail | null {
  const db = getDb();
  if (!boardExists(id)) return null;

  const now = Date.now();
  db.exec("BEGIN");
  try {
    if (typeof payload.title === "string") {
      db.prepare("UPDATE boards SET title = ? WHERE id = ?").run(payload.title, id);
    }
    if (payload.viewport) {
      db.prepare("UPDATE boards SET viewport = ? WHERE id = ?").run(JSON.stringify(payload.viewport), id);
    }
    if (Array.isArray(payload.elements)) {
      // l'endpoint legacy è riservato all'admin, ma non deve rubare gli
      // elementi degli ospiti già presenti: conserva il proprietario originale
      const previousOwners = new Map<string, string>();
      const existingRows = db
        .prepare("SELECT id, data FROM elements WHERE board_id = ?")
        .all(id) as Row[];
      for (const row of existingRows) {
        try {
          const existing = JSON.parse(String(row.data)) as CanvasElement;
          previousOwners.set(String(row.id), elementOwnerId(existing));
        } catch {
          /* elemento corrotto: verrà sostituito */
        }
      }

      db.prepare("DELETE FROM elements WHERE board_id = ?").run(id);
      db.prepare("DELETE FROM element_tombstones WHERE board_id = ?").run(id);
      const insert = db.prepare("INSERT INTO elements (board_id, id, type, data, z) VALUES (?, ?, ?, ?, ?)");
      payload.elements.forEach((el, index) => {
        const ownerId = previousOwners.get(el.id) ?? ADMIN_OWNER_ID;
        const element = { ...el, ownerId } as CanvasElement;
        insert.run(id, element.id, element.type, JSON.stringify(element), index);
      });
    }
    db.prepare("UPDATE boards SET updated_at = ? WHERE id = ?").run(now, id);
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }

  return getBoard(id);
}

export function deleteBoard(id: string): boolean {
  const result = getDb().prepare("DELETE FROM boards WHERE id = ?").run(id);
  return Number(result.changes) > 0;
}

/* ------------------------------ templates ----------------------------- */

function parseTemplateElements(raw: unknown): CanvasElement[] {
  try {
    const parsed = JSON.parse(String(raw));
    return Array.isArray(parsed) ? (parsed as CanvasElement[]) : [];
  } catch {
    return [];
  }
}

export function listTemplates(): TemplateSummary[] {
  const rows = getDb()
    .prepare("SELECT id, title, elements, created_at, updated_at FROM templates ORDER BY updated_at DESC")
    .all() as Row[];

  return rows.map((r) => ({
    id: String(r.id),
    title: String(r.title),
    elementCount: parseTemplateElements(r.elements).length,
    createdAt: Number(r.created_at),
    updatedAt: Number(r.updated_at),
  }));
}

export function getTemplate(id: string): TemplateDetail | null {
  const row = getDb()
    .prepare("SELECT id, title, elements, created_at, updated_at FROM templates WHERE id = ?")
    .get(id) as Row | undefined;
  if (!row) return null;

  return {
    id: String(row.id),
    title: String(row.title),
    elements: parseTemplateElements(row.elements),
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };
}

export function createTemplate(
  title = "Template senza titolo",
  elements: CanvasElement[] = [],
  id = nanoid()
): TemplateDetail {
  const now = Date.now();
  const finalTitle = title.trim() || "Template senza titolo";
  getDb()
    .prepare("INSERT INTO templates (id, title, elements, created_at, updated_at) VALUES (?, ?, ?, ?, ?)")
    .run(id, finalTitle, JSON.stringify(elements), now, now);

  return { id, title: finalTitle, elements, createdAt: now, updatedAt: now };
}

export function renameTemplate(id: string, title: string): TemplateDetail | null {
  const finalTitle = title.trim();
  if (!finalTitle) return null;

  const result = getDb()
    .prepare("UPDATE templates SET title = ?, updated_at = ? WHERE id = ?")
    .run(finalTitle, Date.now(), id);
  if (Number(result.changes) === 0) return null;
  return getTemplate(id);
}

export function deleteTemplate(id: string): boolean {
  const result = getDb().prepare("DELETE FROM templates WHERE id = ?").run(id);
  return Number(result.changes) > 0;
}

/**
 * Crea una board copiando il contenuto di un template. Gli elementi vengono
 * riposizionati vicino all'origine, così la nuova board si apre sul contenuto
 * anche senza una viewport salvata.
 */
export function createBoardFromTemplate(
  templateId: string,
  title?: string,
  id = nanoid()
): BoardDetail | null {
  const template = getTemplate(templateId);
  if (!template) return null;

  const elements = instantiateTemplateAt(template.elements, { x: 80, y: 80 }).map(
    (el) => ({ ...el, ownerId: ADMIN_OWNER_ID }) as CanvasElement
  );
  const boardTitle = title?.trim() || template.title;
  const now = Date.now();
  const db = getDb();

  db.exec("BEGIN");
  try {
    db.prepare("INSERT INTO boards (id, title, viewport, created_at, updated_at) VALUES (?, ?, ?, ?, ?)").run(
      id,
      boardTitle,
      JSON.stringify({ x: 0, y: 0, scale: 1 }),
      now,
      now
    );

    const insert = db.prepare("INSERT INTO elements (board_id, id, type, data, z) VALUES (?, ?, ?, ?, ?)");
    elements.forEach((el, index) => {
      insert.run(id, el.id, el.type, JSON.stringify(el), index);
    });

    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }

  return getBoard(id);
}

/* ------------------------------ op log ------------------------------- */

/** Errore interno usato per annullare un batch con operazioni non autorizzate. */
class ForbiddenOpError extends Error {}

type AppliedOp = {
  op: BoardOp;
  /** L'upsert è stato scartato perché l'id è tombstonato. */
  ignored: boolean;
};

function readElementRow(db: DatabaseSync, boardId: string, id: string): CanvasElement | null {
  const row = db
    .prepare("SELECT data FROM elements WHERE board_id = ? AND id = ?")
    .get(boardId, id) as Row | undefined;
  if (!row) return null;
  try {
    return JSON.parse(String(row.data)) as CanvasElement;
  } catch {
    return null;
  }
}

const MAX_COMMENT_AUTHOR_NAME = 60;
const MAX_COMMENT_AVATAR = 32;

/** Normalizza l'autore del commento: l'id è sempre quello del principal. */
function sanitizeCommentAuthor(raw: unknown, principal: BoardPrincipal): CommentAuthor {
  const author =
    raw && typeof raw === "object" ? (raw as Partial<CommentAuthor>) : {};
  const name =
    typeof author.name === "string" && author.name.trim()
      ? author.name.trim().slice(0, MAX_COMMENT_AUTHOR_NAME)
      : principal.kind === "admin"
        ? "Amministratore"
        : "Ospite";
  const avatar =
    typeof author.avatar === "string"
      ? author.avatar.trim().slice(0, MAX_COMMENT_AVATAR)
      : "";
  const color =
    typeof author.color === "string" && /^#[0-9a-fA-F]{3,8}$/.test(author.color)
      ? author.color
      : principal.kind === "admin"
        ? "#2563eb"
        : "#64748b";
  return { id: principal.ownerId, name, avatar, color };
}

function readCommentRow(db: DatabaseSync, boardId: string, id: string): BoardComment | null {
  const row = db
    .prepare("SELECT data FROM comments WHERE board_id = ? AND id = ?")
    .get(boardId, id) as Row | undefined;
  if (!row) return null;
  try {
    return JSON.parse(String(row.data)) as BoardComment;
  } catch {
    return null;
  }
}

function ownsComment(principal: BoardPrincipal, authorId: string): boolean {
  return principal.kind === "admin" || authorId === principal.ownerId;
}

/**
 * Applica una singola operazione alla tabella `elements` (dentro una
 * transazione). Lancia `ForbiddenOpError` se il principal non può modificare
 * l'elemento: il chiamante annulla l'intero batch.
 */
function applyOpToDb(
  db: DatabaseSync,
  boardId: string,
  op: BoardOp,
  principal: BoardPrincipal
): AppliedOp {
  switch (op.kind) {
    case "upsert": {
      const incoming = op.element;
      // un id cancellato non può essere resuscitato da un upsert in ritardo
      const tombstone = db
        .prepare("SELECT 1 AS ok FROM element_tombstones WHERE board_id = ? AND id = ?")
        .get(boardId, incoming.id);
      if (tombstone) return { op, ignored: true };

      const existing = readElementRow(db, boardId, incoming.id);
      if (existing) {
        if (!canModifyElement(principal, existing)) throw new ForbiddenOpError();
        // il proprietario non cambia: l'admin può modificare gli elementi
        // degli ospiti senza impossessarsene
        const element = { ...incoming, ownerId: elementOwnerId(existing) } as CanvasElement;
        db.prepare("UPDATE elements SET type = ?, data = ? WHERE board_id = ? AND id = ?").run(
          element.type,
          JSON.stringify(element),
          boardId,
          element.id
        );
        return { op: { kind: "upsert", element }, ignored: false };
      }

      const element = { ...incoming, ownerId: principal.ownerId } as CanvasElement;
      const row = db
        .prepare("SELECT COALESCE(MAX(z), -1) + 1 AS next FROM elements WHERE board_id = ?")
        .get(boardId) as Row;
      db.prepare("INSERT INTO elements (board_id, id, type, data, z) VALUES (?, ?, ?, ?, ?)").run(
        boardId,
        element.id,
        element.type,
        JSON.stringify(element),
        Number(row.next ?? 0)
      );
      return { op: { kind: "upsert", element }, ignored: false };
    }
    case "delete": {
      const existing = readElementRow(db, boardId, op.id);
      if (existing && !canModifyElement(principal, existing)) throw new ForbiddenOpError();

      db.prepare("DELETE FROM elements WHERE board_id = ? AND id = ?").run(boardId, op.id);
      db.prepare(
        "INSERT OR REPLACE INTO element_tombstones (board_id, id, deleted_at) VALUES (?, ?, ?)"
      ).run(boardId, op.id, Date.now());
      // scollega le linee che puntavano all'elemento rimosso: i client fanno
      // la stessa pulizia applicando l'evento di delete, quindi restano allineati
      {
        const lines = db
          .prepare("SELECT id, data FROM elements WHERE board_id = ? AND type = 'line'")
          .all(boardId) as Row[];
        const update = db.prepare("UPDATE elements SET data = ? WHERE board_id = ? AND id = ?");
        for (const row of lines) {
          try {
            const line = JSON.parse(String(row.data)) as {
              startId?: string;
              endId?: string;
              startAnchor?: unknown;
              endAnchor?: unknown;
            };
            if (line.startId === op.id || line.endId === op.id) {
              line.startId = undefined;
              line.endId = undefined;
              line.startAnchor = undefined;
              line.endAnchor = undefined;
              update.run(JSON.stringify(line), boardId, String(row.id));
            }
          } catch {
            /* linea corrotta: si ignora */
          }
        }
      }
      return { op, ignored: false };
    }
    case "order": {
      const update = db.prepare("UPDATE elements SET z = ? WHERE board_id = ? AND id = ?");
      op.order.forEach((id, index) => update.run(index, boardId, id));
      return { op, ignored: false };
    }
    case "timer":
      // il timer condiviso è una prerogativa dell'amministratore
      if (principal.kind !== "admin") throw new ForbiddenOpError();
      db.prepare("UPDATE boards SET timer = ? WHERE id = ?").run(
        op.timer ? JSON.stringify(op.timer) : null,
        boardId
      );
      return { op, ignored: false };
    case "comment_upsert": {
      const incoming = op.comment;
      const tombstone = db
        .prepare("SELECT 1 AS ok FROM comment_tombstones WHERE board_id = ? AND id = ?")
        .get(boardId, incoming.id);
      // un commento eliminato non può essere resuscitato da un upsert in ritardo
      if (tombstone) return { op, ignored: true };

      const existing = readCommentRow(db, boardId, incoming.id);
      const now = Date.now();

      if (existing) {
        const canEditRoot = ownsComment(principal, existing.author.id);
        const deletedReplyIds = new Set(
          Array.isArray(op.deletedReplyIds) ? op.deletedReplyIds : []
        );

        const existingReplies = new Map(existing.replies.map((reply) => [reply.id, reply]));
        const nextReplies: CommentReply[] = [];
        for (const reply of Array.isArray(incoming.replies) ? incoming.replies : []) {
          const old = existingReplies.get(reply.id);
          if (!old) {
            // nuova risposta: l'autore è chi la sta inviando
            nextReplies.push({
              id: reply.id,
              author: sanitizeCommentAuthor(reply.author, principal),
              text: reply.text.slice(0, COMMENT_REPLY_MAX_LENGTH),
              createdAt: Number.isFinite(reply.createdAt) ? reply.createdAt : now,
            });
            continue;
          }
          existingReplies.delete(reply.id);
          const canEditReply = ownsComment(principal, old.author.id);
          nextReplies.push({
            ...old,
            // un client non aggiornato non può riscrivere le risposte altrui
            text: canEditReply ? reply.text.slice(0, COMMENT_REPLY_MAX_LENGTH) : old.text,
          });
        }
        // le risposte mancanti dal payload si rimuovono solo se indicate
        // esplicitamente: un client rimasto indietro non le cancella per errore
        for (const old of existingReplies.values()) {
          if (!deletedReplyIds.has(old.id)) {
            nextReplies.push(old);
            continue;
          }
          if (!ownsComment(principal, old.author.id)) throw new ForbiddenOpError();
        }

        const resolved =
          typeof incoming.resolved === "boolean" ? incoming.resolved : existing.resolved;
        const comment: BoardComment = {
          ...existing,
          text: canEditRoot ? incoming.text.slice(0, COMMENT_MAX_LENGTH) : existing.text,
          resolved,
          resolvedAt: resolved ? existing.resolvedAt ?? now : undefined,
          resolvedBy: resolved ? existing.resolvedBy ?? principal.ownerId : undefined,
          replies: nextReplies,
          updatedAt: now,
        };
        db.prepare("UPDATE comments SET data = ? WHERE board_id = ? AND id = ?").run(
          JSON.stringify(comment),
          boardId,
          comment.id
        );
        return { op: { kind: "comment_upsert", comment }, ignored: false };
      }

      // nuovo thread: autore e risposte appartengono a chi scrive
      const comments = Array.isArray(incoming.replies) ? incoming.replies : [];
      const replies: CommentReply[] = comments.map((reply) => ({
        id: reply.id,
        author: sanitizeCommentAuthor(reply.author, principal),
        text: reply.text.slice(0, COMMENT_REPLY_MAX_LENGTH),
        createdAt: Number.isFinite(reply.createdAt) ? reply.createdAt : now,
      }));
      const createdAt = Number.isFinite(incoming.createdAt) ? incoming.createdAt : now;
      const comment: BoardComment = {
        id: incoming.id,
        x: incoming.x,
        y: incoming.y,
        author: sanitizeCommentAuthor(incoming.author, principal),
        text: incoming.text.slice(0, COMMENT_MAX_LENGTH),
        createdAt,
        resolved: incoming.resolved === true,
        replies,
      };
      if (comment.resolved) {
        comment.resolvedAt = now;
        comment.resolvedBy = principal.ownerId;
      }
      db.prepare(
        "INSERT INTO comments (board_id, id, data, created_at) VALUES (?, ?, ?, ?)"
      ).run(boardId, comment.id, JSON.stringify(comment), createdAt);
      return { op: { kind: "comment_upsert", comment }, ignored: false };
    }
    case "comment_delete": {
      const existing = readCommentRow(db, boardId, op.id);
      if (existing && !ownsComment(principal, existing.author.id)) throw new ForbiddenOpError();
      db.prepare("DELETE FROM comments WHERE board_id = ? AND id = ?").run(boardId, op.id);
      db.prepare(
        "INSERT OR REPLACE INTO comment_tombstones (board_id, id, deleted_at) VALUES (?, ?, ?)"
      ).run(boardId, op.id, Date.now());
      return { op, ignored: false };
    }
    case "title":
      // solo l'amministratore può rinominare la board
      if (principal.kind !== "admin") throw new ForbiddenOpError();
      db.prepare("UPDATE boards SET title = ? WHERE id = ?").run(op.title, boardId);
      return { op, ignored: false };
  }
}

export type ApplyBoardOpsResult =
  | { status: "ok"; events: BoardEvent[] }
  | { status: "not-found" }
  | { status: "forbidden" };

/**
 * Registra un batch di operazioni nell'op log e le applica agli elementi.
 * Restituisce gli eventi con il `seq` assegnato, da pubblicare via SSE.
 *
 * Se una singola operazione non è autorizzata l'intera transazione viene
 * annullata: l'op log non deve contenere modifiche parziali.
 */
export function applyBoardOps(
  boardId: string,
  clientId: string,
  ops: BoardOp[],
  principal: BoardPrincipal
): ApplyBoardOpsResult {
  const db = getDb();
  if (!boardExists(boardId)) return { status: "not-found" };

  const now = Date.now();
  const events: BoardEvent[] = [];
  db.exec("BEGIN IMMEDIATE");
  try {
    const insert = db.prepare(
      "INSERT INTO board_ops (board_id, client_id, op, created_at) VALUES (?, ?, ?, ?)"
    );
    for (const op of ops) {
      const applied = applyOpToDb(db, boardId, op, principal);
      // se l'upsert riguarda un id cancellato, il server lo rispedisce come
      // delete: anche il client che l'ha inviato deve rimuoverlo dallo stato
      const effectiveOp: BoardOp =
        applied.ignored && op.kind === "upsert"
          ? { kind: "delete", id: op.element.id }
          : applied.ignored && op.kind === "comment_upsert"
            ? { kind: "comment_delete", id: op.comment.id }
            : applied.op;
      const effectiveClientId = applied.ignored ? "__server__" : clientId;
      const result = insert.run(boardId, effectiveClientId, JSON.stringify(effectiveOp), now);
      events.push({
        seq: Number(result.lastInsertRowid),
        clientId: effectiveClientId,
        op: effectiveOp,
      });
    }
    db.prepare("UPDATE boards SET updated_at = ? WHERE id = ?").run(now, boardId);
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    if (error instanceof ForbiddenOpError) return { status: "forbidden" };
    throw error;
  }

  return { status: "ok", events };
}

/**
 * Operazioni successive a `since`, in ordine di `seq`.
 *
 * `limit` evita di caricare in memoria un op log arbitrariamente lungo:
 * quando viene passato, il chiamante riceve al massimo quel numero di righe.
 */
export function listBoardOps(boardId: string, since: number, limit?: number): BoardEvent[] {
  const db = getDb();
  const query = "SELECT seq, client_id, op FROM board_ops WHERE board_id = ? AND seq > ? ORDER BY seq ASC";
  const rows = (
    typeof limit === "number"
      ? db.prepare(`${query} LIMIT ?`).all(boardId, since, limit)
      : db.prepare(query).all(boardId, since)
  ) as Row[];

  const events: BoardEvent[] = [];
  for (const row of rows) {
    try {
      events.push({
        seq: Number(row.seq),
        clientId: String(row.client_id),
        op: JSON.parse(String(row.op)) as BoardOp,
      });
    } catch {
      /* operazione corrotta: si ignora */
    }
  }
  return events;
}

/* ------------------------------- guests ------------------------------- */

export interface GuestIdentity {
  id: string;
  token: string;
}

/**
 * Identità anonima e persistente di un ospite. Non richiede autenticazione:
 * il browser conserva il token e lo presenta per poter modificare i propri
 * elementi. L'id non è un nome e non viene mostrato agli altri utenti.
 */
export function createGuest(): GuestIdentity {
  const id = nanoid();
  const token = createSessionToken();
  getDb()
    .prepare("INSERT INTO guests (id, token_hash, created_at) VALUES (?, ?, ?)")
    .run(id, hashSessionToken(token), Date.now());
  return { id, token };
}

/** Restituisce l'id dell'ospite se il token corrisponde, altrimenti `null`. */
export function guestIdForToken(token: string): string | null {
  if (!token) return null;
  const row = getDb()
    .prepare("SELECT id FROM guests WHERE token_hash = ?")
    .get(hashSessionToken(token)) as Row | undefined;
  return row ? String(row.id) : null;
}

/* ------------------------------ sessions ------------------------------ */

const SESSION_COLORS = ["#2563eb", "#16a34a", "#db2777", "#ea580c", "#7c3aed", "#0891b2"];

export function createSession(boardId: string, name: string, avatar = ""): CreatedSession {
  const db = getDb();
  const id = nanoid();
  const token = createSessionToken();
  const now = Date.now();
  const color = SESSION_COLORS[Math.floor(Math.random() * SESSION_COLORS.length)];
  const finalName = name.trim();

  db.prepare(
    "INSERT INTO sessions (id, board_id, name, avatar, color, token_hash, created_at, last_seen_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
  ).run(id, boardId, finalName, avatar, color, hashSessionToken(token), now, now);

  return {
    session: { id, boardId, name: finalName, avatar, color, lastSeenAt: now },
    token,
  };
}

/**
 * Aggiorna una sessione solo se il token corrisponde a quello consegnato alla
 * creazione. Id e token mancanti o non validi restituiscono `null`.
 */
export function touchSession(
  id: string,
  token: string,
  updates: { name?: string; avatar?: string } = {}
): SessionInfo | null {
  const db = getDb();
  const owned = db.prepare("SELECT token_hash FROM sessions WHERE id = ?").get(id) as Row | undefined;
  if (!owned || !sessionTokenMatches(String(owned.token_hash), token)) return null;

  const now = Date.now();

  const sets = ["last_seen_at = ?"];
  const values: (string | number)[] = [now];
  if (updates.name !== undefined) {
    sets.push("name = ?");
    values.push(updates.name);
  }
  if (updates.avatar !== undefined) {
    sets.push("avatar = ?");
    values.push(updates.avatar);
  }
  values.push(id);

  const result = db.prepare(`UPDATE sessions SET ${sets.join(", ")} WHERE id = ?`).run(...values);
  if (Number(result.changes) === 0) return null;

  const row = db
    .prepare("SELECT id, board_id, name, avatar, color, last_seen_at FROM sessions WHERE id = ?")
    .get(id) as Row;
  return {
    id: String(row.id),
    boardId: String(row.board_id),
    name: String(row.name),
    avatar: String(row.avatar),
    color: String(row.color),
    lastSeenAt: Number(row.last_seen_at),
  };
}

export function listActiveSessions(boardId: string, ttlMs = 60_000): SessionInfo[] {
  const db = getDb();
  const threshold = Date.now() - ttlMs;
  db.prepare("DELETE FROM sessions WHERE board_id = ? AND last_seen_at < ?").run(boardId, threshold);

  const rows = db
    .prepare(
      "SELECT id, board_id, name, avatar, color, last_seen_at FROM sessions WHERE board_id = ? ORDER BY created_at ASC"
    )
    .all(boardId) as Row[];

  return rows.map((r) => ({
    id: String(r.id),
    boardId: String(r.board_id),
    name: String(r.name),
    avatar: String(r.avatar),
    color: String(r.color),
    lastSeenAt: Number(r.last_seen_at),
  }));
}

/** Elimina una sessione solo se il token corrisponde a quello del proprietario. */
export function deleteSession(id: string, token: string): boolean {
  const db = getDb();
  const owned = db.prepare("SELECT token_hash FROM sessions WHERE id = ?").get(id) as Row | undefined;
  if (!owned || !sessionTokenMatches(String(owned.token_hash), token)) return false;

  const result = db.prepare("DELETE FROM sessions WHERE id = ?").run(id);
  return Number(result.changes) > 0;
}
