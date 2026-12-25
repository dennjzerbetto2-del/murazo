import { createHash } from "node:crypto";
import { nanoid } from "nanoid";
import { moveLayer } from "@/lib/layer-order";
import type { BoardComment, BoardTimer, CanvasElement, CommentAuthor, CommentReply } from "@/types";
import type { BoardDetail, BoardSummary, CreatedSession, SessionInfo, TemplateDetail, TemplateSummary } from "@/types/api";
import type { BoardEvent, BoardEventOp, BoardOp, HistoryResult } from "@/types/sync";
import { HISTORY_CLIENT_PREFIX, resolveHistoryUpdate, sameHistoryValue } from "@/lib/board-history";
import type { DbDriver, DbExecutor, DbRow, SqlParam } from "@/lib/db-driver";
import { instantiateTemplateAt } from "@/lib/template-elements";
import { createSessionToken, hashSessionToken, sessionTokenMatches } from "@/lib/session-token";
import { COMMENT_MAX_LENGTH, COMMENT_REPLY_MAX_LENGTH } from "@/lib/comments";
import {
  ADMIN_OWNER_ID,
  canModifyElement,
  elementOwnerId,
  type BoardPrincipal,
} from "@/lib/ownership";

declare global {
  // evita di riaprire il database ad ogni hot reload in sviluppo
  var __murazoDbDriver: Promise<DbDriver> | undefined;
}

/**
 * Connessione PostgreSQL opzionale. Se `MURAZO_DATABASE_URL` (oppure
 * `MURAZO_DB`/`DATABASE_URL`) contiene un URL `postgres://`, l'app usa
 * PostgreSQL; altrimenti resta su SQLite (`MURAZO_DB` o `data/murazo.db`).
 */
function resolvePostgresUrl(): string | null {
  const explicit = process.env.MURAZO_DATABASE_URL?.trim();
  if (explicit) {
    if (!/^postgres(ql)?:\/\//i.test(explicit)) {
      throw new Error("MURAZO_DATABASE_URL deve essere un URL PostgreSQL");
    }
    return explicit;
  }

  const murazoDb = process.env.MURAZO_DB?.trim();
  if (murazoDb && /^postgres(ql)?:\/\//i.test(murazoDb)) return murazoDb;

  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (databaseUrl && /^postgres(ql)?:\/\//i.test(databaseUrl)) return databaseUrl;

  return null;
}

async function createDriver(): Promise<DbDriver> {
  const postgresUrl = resolvePostgresUrl();
  if (postgresUrl) {
    const { createPostgresDriver } = await import("@/lib/db-postgres");
    return createPostgresDriver(postgresUrl);
  }

  const { createSqliteDriver } = await import("@/lib/db-sqlite");
  return createSqliteDriver();
}

/** Driver attivo; la promessa evita di aprire più pool/connessioni. */
export function getDbDriver(): Promise<DbDriver> {
  if (!globalThis.__murazoDbDriver) {
    globalThis.__murazoDbDriver = createDriver().catch((error) => {
      globalThis.__murazoDbDriver = undefined;
      throw error;
    });
  }
  return globalThis.__murazoDbDriver;
}

/**
 * Su PostgreSQL `BEGIN IMMEDIATE` non esiste: si serializzano le operazioni
 * della stessa board con un advisory lock transazionale. Su SQLite la
 * transazione è già esclusiva.
 */
async function lockBoard(tx: DbExecutor, boardId: string) {
  if (tx.dialect === "postgres") {
    await tx.run("SELECT pg_advisory_xact_lock(hashtextextended(?, 0))", [boardId]);
  }
}

/* ------------------------------- boards ------------------------------- */

export async function requiresGoogle(id: string) {
  const db = await getDbDriver();
  const row = await db.get("SELECT google_only FROM boards WHERE id = ?", [id]);
  return Number(row?.google_only) === 1;
}

export async function setGoogleOnly(id: string, enabled: boolean) {
  const db = await getDbDriver();
  return db.transaction(async (tx) => {
    await lockBoard(tx, id);
    const result = await tx.run("UPDATE boards SET google_only = ? WHERE id = ?", [enabled ? 1 : 0, id]);
    return result.changes > 0;
  });
}

export async function listBoards(): Promise<BoardSummary[]> {
  const db = await getDbDriver();
  const rows = await db.all<DbRow>(
    `SELECT b.id, b.google_only, b.title, b.created_at, b.updated_at,
            (SELECT COUNT(*) FROM elements e WHERE e.board_id = b.id) AS element_count
     FROM boards b
     ORDER BY b.updated_at DESC`
  );

  return rows.map((r) => ({
    id: String(r.id),
    title: String(r.title),
    googleOnly: Number(r.google_only) === 1,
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

async function readBoard(db: DbExecutor, id: string): Promise<BoardDetail | null> {
  const row = await db.get<DbRow>(
    "SELECT id, title, viewport, timer, created_at, updated_at FROM boards WHERE id = ?",
    [id]
  );
  if (!row) return null;

  // `rev` va letto prima degli elementi: se un'operazione arriva nel mezzo,
  // gli elementi la includono già e il replay da `rev` è idempotente.
  const revRow = await db.get<DbRow>(
    "SELECT COALESCE(MAX(seq), 0) AS rev FROM board_ops WHERE board_id = ?",
    [id]
  );
  const rev = Number(revRow?.rev ?? 0);

  const elementRows = await db.all<DbRow>(
    "SELECT data FROM elements WHERE board_id = ? ORDER BY z ASC",
    [id]
  );

  const commentRows = await db.all<DbRow>(
    "SELECT data FROM comments WHERE board_id = ? ORDER BY created_at ASC, id ASC",
    [id]
  );
  const comments: BoardComment[] = [];
  for (const commentRow of commentRows) {
    try {
      comments.push(JSON.parse(String(commentRow.data)) as BoardComment);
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

export async function getBoard(id: string): Promise<BoardDetail | null> {
  const driver = await getDbDriver();
  // Revisione, elementi e commenti devono appartenere allo stesso snapshot.
  return driver.read((db) => readBoard(db, id));
}

/** Ultimo `seq` dell'op log per la board (0 se non ci sono operazioni). */
export async function getBoardRev(id: string): Promise<number> {
  const db = await getDbDriver();
  const row = await db.get<DbRow>(
    "SELECT COALESCE(MAX(seq), 0) AS rev FROM board_ops WHERE board_id = ?",
    [id]
  );
  return Number(row?.rev ?? 0);
}

export async function createBoard(title = "Board senza titolo", id = nanoid()): Promise<BoardDetail> {
  const now = Date.now();
  const db = await getDbDriver();
  await db.run(
    "INSERT INTO boards (id, title, viewport, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
    [id, title, JSON.stringify({ x: 0, y: 0, scale: 1 }), now, now]
  );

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

export async function boardExists(id: string): Promise<boolean> {
  const db = await getDbDriver();
  const row = await db.get<DbRow>("SELECT 1 AS ok FROM boards WHERE id = ?", [id]);
  return Boolean(row);
}

export async function saveBoard(
  id: string,
  payload: {
    title?: string;
    viewport?: { x: number; y: number; scale: number };
    elements?: CanvasElement[];
  }
): Promise<{ updatedAt: number; event: BoardEvent | null } | null> {
  const driver = await getDbDriver();
  return driver.transaction(async (db) => {
    await lockBoard(db, id);
    const exists = await db.get<DbRow>("SELECT 1 AS ok FROM boards WHERE id = ?", [id]);
    if (!exists) return null;

    const now = Date.now();
    if (typeof payload.title === "string") {
      await db.run("UPDATE boards SET title = ? WHERE id = ?", [payload.title, id]);
    }
    if (payload.viewport) {
      await db.run("UPDATE boards SET viewport = ? WHERE id = ?", [
        JSON.stringify(payload.viewport),
        id,
      ]);
    }
    if (Array.isArray(payload.elements)) {
      // l'endpoint legacy è riservato all'admin, ma non deve rubare gli
      // elementi degli ospiti già presenti: conserva il proprietario originale
      const previousOwners = new Map<string, string>();
      const existingRows = await db.all<DbRow>("SELECT id, data FROM elements WHERE board_id = ?", [
        id,
      ]);
      for (const row of existingRows) {
        try {
          const existing = JSON.parse(String(row.data)) as CanvasElement;
          previousOwners.set(String(row.id), elementOwnerId(existing));
        } catch {
          /* elemento corrotto: verrà sostituito */
        }
      }

      await db.run("DELETE FROM elements WHERE board_id = ?", [id]);
      const replacementIds = new Set(payload.elements.map((element) => element.id));
      for (const row of existingRows) {
        const previousId = String(row.id);
        if (replacementIds.has(previousId)) continue;
        await db.run(
          `INSERT INTO element_tombstones (board_id, id, deleted_at) VALUES (?, ?, ?)
           ON CONFLICT (board_id, id) DO UPDATE SET deleted_at = excluded.deleted_at`,
          [id, previousId, now]
        );
      }

      for (let index = 0; index < payload.elements.length; index++) {
        const el = payload.elements[index];
        const ownerId = previousOwners.get(el.id) ?? ADMIN_OWNER_ID;
        const element = { ...el, ownerId } as CanvasElement;
        // L'admin può ripristinare esplicitamente un id; non tocca gli altri tombstone.
        await db.run("DELETE FROM element_tombstones WHERE board_id = ? AND id = ?", [
          id,
          el.id,
        ]);
        await db.run(
          "INSERT INTO elements (board_id, id, type, data, z) VALUES (?, ?, ?, ?, ?)",
          [id, element.id, element.type, JSON.stringify(element), index]
        );
      }
    }
    await db.run("UPDATE boards SET updated_at = ? WHERE id = ?", [now, id]);
    // La viewport rimane locale: una sua modifica non produce un evento.
    if (typeof payload.title !== "string" && !Array.isArray(payload.elements)) {
      return { updatedAt: now, event: null };
    }

    const snapshot = await readBoard(db, id);
    if (!snapshot) throw new Error("Impossibile leggere la board sostituita");
    const op: BoardEventOp = {
      kind: "reset",
      elements: snapshot.elements,
      order: snapshot.elements.map((element) => element.id),
      title: snapshot.title,
      timer: snapshot.timer,
      comments: snapshot.comments,
    };
    const clientId = "__server__";
    const inserted = await db.get<DbRow>(
      "INSERT INTO board_ops (board_id, client_id, op, created_at) VALUES (?, ?, ?, ?) RETURNING seq",
      [id, clientId, JSON.stringify(op), now]
    );
    if (!inserted) throw new Error("Impossibile registrare il salvataggio legacy");
    return { updatedAt: now, event: { seq: Number(inserted.seq), clientId, op } };
  });
}

export async function deleteBoard(id: string): Promise<boolean> {
  const driver = await getDbDriver();
  return driver.transaction(async (db) => {
    await lockBoard(db, id);
    const result = await db.run("DELETE FROM boards WHERE id = ?", [id]);
    return result.changes > 0;
  });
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

function templateDetailFromRow(row: DbRow): TemplateDetail {
  return {
    id: String(row.id),
    title: String(row.title),
    elements: parseTemplateElements(row.elements),
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };
}

export async function listTemplates(): Promise<TemplateSummary[]> {
  const db = await getDbDriver();
  const rows = await db.all<DbRow>(
    "SELECT id, title, elements, created_at, updated_at FROM templates ORDER BY updated_at DESC"
  );

  return rows.map((r) => ({
    id: String(r.id),
    title: String(r.title),
    elementCount: parseTemplateElements(r.elements).length,
    createdAt: Number(r.created_at),
    updatedAt: Number(r.updated_at),
  }));
}

export async function getTemplate(id: string): Promise<TemplateDetail | null> {
  const db = await getDbDriver();
  const row = await db.get<DbRow>(
    "SELECT id, title, elements, created_at, updated_at FROM templates WHERE id = ?",
    [id]
  );
  return row ? templateDetailFromRow(row) : null;
}

export async function createTemplate(
  title = "Template senza titolo",
  elements: CanvasElement[] = [],
  id = nanoid()
): Promise<TemplateDetail> {
  const now = Date.now();
  const finalTitle = title.trim() || "Template senza titolo";
  const db = await getDbDriver();
  await db.run(
    "INSERT INTO templates (id, title, elements, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
    [id, finalTitle, JSON.stringify(elements), now, now]
  );

  return { id, title: finalTitle, elements, createdAt: now, updatedAt: now };
}

export async function renameTemplate(id: string, title: string): Promise<TemplateDetail | null> {
  const finalTitle = title.trim();
  if (!finalTitle) return null;

  const db = await getDbDriver();
  const row = await db.get<DbRow>(
    `UPDATE templates
     SET title = ?, updated_at = ?
     WHERE id = ?
     RETURNING id, title, elements, created_at, updated_at`,
    [finalTitle, Date.now(), id]
  );
  return row ? templateDetailFromRow(row) : null;
}

export async function deleteTemplate(id: string): Promise<boolean> {
  const db = await getDbDriver();
  const result = await db.run("DELETE FROM templates WHERE id = ?", [id]);
  return result.changes > 0;
}

/**
 * Crea una board copiando il contenuto di un template. Gli elementi vengono
 * riposizionati vicino all'origine, così la nuova board si apre sul contenuto
 * anche senza una viewport salvata.
 */
export async function createBoardFromTemplate(
  templateId: string,
  title?: string,
  id = nanoid()
): Promise<BoardDetail | null> {
  const driver = await getDbDriver();
  const created = await driver.transaction(async (db) => {
    const templateRow = await db.get<DbRow>(
      "SELECT id, title, elements FROM templates WHERE id = ?",
      [templateId]
    );
    if (!templateRow) return false;

    const elements = instantiateTemplateAt(
      parseTemplateElements(templateRow.elements),
      { x: 80, y: 80 }
    ).map((el) => ({ ...el, ownerId: ADMIN_OWNER_ID }) as CanvasElement);
    const boardTitle = title?.trim() || String(templateRow.title);
    const now = Date.now();

    await db.run(
      "INSERT INTO boards (id, title, viewport, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
      [id, boardTitle, JSON.stringify({ x: 0, y: 0, scale: 1 }), now, now]
    );

    for (let index = 0; index < elements.length; index++) {
      const el = elements[index];
      await db.run("INSERT INTO elements (board_id, id, type, data, z) VALUES (?, ?, ?, ?, ?)", [
        id,
        el.id,
        el.type,
        JSON.stringify(el),
        index,
      ]);
    }

    return true;
  });

  return created ? getBoard(id) : null;
}

/* ------------------------------ op log ------------------------------- */

/** Errore interno usato per annullare un batch con operazioni non autorizzate. */
class ForbiddenOpError extends Error {}

/** Errore interno usato quando la board sparisce durante una transazione. */
class BoardNotFoundError extends Error {}

type AppliedOp = {
  op: Exclude<BoardOp, { kind: "history" }>;
  /** L'upsert è stato scartato perché l'id è tombstonato. */
  ignored: boolean;
};

async function readElementRow(
  db: DbExecutor,
  boardId: string,
  id: string
): Promise<CanvasElement | null> {
  const row = await db.get<DbRow>(
    "SELECT data FROM elements WHERE board_id = ? AND id = ?",
    [boardId, id]
  );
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

async function readCommentRow(
  db: DbExecutor,
  boardId: string,
  id: string
): Promise<BoardComment | null> {
  const row = await db.get<DbRow>(
    "SELECT data FROM comments WHERE board_id = ? AND id = ?",
    [boardId, id]
  );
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
async function applyOpToDb(
  db: DbExecutor,
  boardId: string,
  op: Exclude<BoardOp, { kind: "history" }>,
  principal: BoardPrincipal
): Promise<AppliedOp> {
  switch (op.kind) {
    case "upsert": {
      const incoming = op.element;
      // un id cancellato non può essere resuscitato da un upsert in ritardo
      const tombstone = await db.get<DbRow>(
        "SELECT 1 AS ok FROM element_tombstones WHERE board_id = ? AND id = ?",
        [boardId, incoming.id]
      );
      if (tombstone) return { op, ignored: true };

      const existing = await readElementRow(db, boardId, incoming.id);
      if (existing) {
        if (!canModifyElement(principal, existing)) throw new ForbiddenOpError();
        // il proprietario non cambia: l'admin può modificare gli elementi
        // degli ospiti senza impossessarsene
        const element = { ...incoming, ownerId: elementOwnerId(existing) } as CanvasElement;
        await db.run("UPDATE elements SET type = ?, data = ? WHERE board_id = ? AND id = ?", [
          element.type,
          JSON.stringify(element),
          boardId,
          element.id,
        ]);
        return { op: { kind: "upsert", element }, ignored: false };
      }

      const element = { ...incoming, ownerId: principal.ownerId } as CanvasElement;
      const row = await db.get<DbRow>(
        "SELECT COALESCE(MAX(z), -1) + 1 AS next FROM elements WHERE board_id = ?",
        [boardId]
      );
      await db.run("INSERT INTO elements (board_id, id, type, data, z) VALUES (?, ?, ?, ?, ?)", [
        boardId,
        element.id,
        element.type,
        JSON.stringify(element),
        Number(row?.next ?? 0),
      ]);
      return { op: { kind: "upsert", element }, ignored: false };
    }
    case "delete": {
      const existing = await readElementRow(db, boardId, op.id);
      if (existing && !canModifyElement(principal, existing)) throw new ForbiddenOpError();

      await db.run("DELETE FROM elements WHERE board_id = ? AND id = ?", [boardId, op.id]);
      await db.run(
        `INSERT INTO element_tombstones (board_id, id, deleted_at) VALUES (?, ?, ?)
         ON CONFLICT (board_id, id) DO UPDATE SET deleted_at = excluded.deleted_at`,
        [boardId, op.id, Date.now()]
      );
      // scollega le linee che puntavano all'elemento rimosso: i client fanno
      // la stessa pulizia applicando l'evento di delete, quindi restano allineati
      {
        const lines = await db.all<DbRow>(
          "SELECT id, data FROM elements WHERE board_id = ? AND type = 'line'",
          [boardId]
        );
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
              await db.run("UPDATE elements SET data = ? WHERE board_id = ? AND id = ?", [
                JSON.stringify(line),
                boardId,
                String(row.id),
              ]);
            }
          } catch {
            /* linea corrotta: si ignora */
          }
        }
      }
      return { op, ignored: false };
    }
    case "order": {
      for (let index = 0; index < op.order.length; index++) {
        await db.run("UPDATE elements SET z = ? WHERE board_id = ? AND id = ?", [
          index,
          boardId,
          op.order[index],
        ]);
      }
      return { op, ignored: false };
    }
    case "move": {
      const existing = await readElementRow(db, boardId, op.id);
      if (existing && !canModifyElement(principal, existing)) throw new ForbiddenOpError();
      const rows = await db.all<DbRow>(
        "SELECT id, z FROM elements WHERE board_id = ? ORDER BY z ASC, id ASC",
        [boardId]
      );
      const order = rows.map((row) => String(row.id));
      const next = moveLayer(order, op);
      if (next !== order) {
        const oldPositions = new Map(rows.map((row) => [String(row.id), Number(row.z)]));
        const changed = next.flatMap((id, index) =>
          oldPositions.get(id) === index ? [] : [{ id, index }]
        );
        // Mantiene basso il numero dei parametri e riduce i round trip su PostgreSQL.
        for (let i = 0; i < changed.length; i += 200) {
          const chunk = changed.slice(i, i + 200);
          await db.run(
            `UPDATE elements SET z = CASE id ${chunk.map(() => "WHEN ? THEN CAST(? AS INTEGER)").join(" ")} END
             WHERE board_id = ? AND id IN (${chunk.map(() => "?").join(", ")})`,
            [...chunk.flatMap(({ id, index }) => [id, index]), boardId, ...chunk.map(({ id }) => id)]
          );
        }
      }
      // Il log e SSE restano compatibili: tutti ricevono l'ordine canonico.
      return { op: { kind: "order", order: next }, ignored: false };
    }
    case "timer":
      // il timer condiviso è una prerogativa dell'amministratore
      if (principal.kind !== "admin") throw new ForbiddenOpError();
      await db.run("UPDATE boards SET timer = ? WHERE id = ?", [
        op.timer ? JSON.stringify(op.timer) : null,
        boardId,
      ]);
      return { op, ignored: false };
    case "comment_upsert": {
      const incoming = op.comment;
      const tombstone = await db.get<DbRow>(
        "SELECT 1 AS ok FROM comment_tombstones WHERE board_id = ? AND id = ?",
        [boardId, incoming.id]
      );
      // un commento eliminato non può essere resuscitato da un upsert in ritardo
      if (tombstone) return { op, ignored: true };

      const existing = await readCommentRow(db, boardId, incoming.id);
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
        await db.run("UPDATE comments SET data = ? WHERE board_id = ? AND id = ?", [
          JSON.stringify(comment),
          boardId,
          comment.id,
        ]);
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
      await db.run("INSERT INTO comments (board_id, id, data, created_at) VALUES (?, ?, ?, ?)", [
        boardId,
        comment.id,
        JSON.stringify(comment),
        createdAt,
      ]);
      return { op: { kind: "comment_upsert", comment }, ignored: false };
    }
    case "comment_delete": {
      const existing = await readCommentRow(db, boardId, op.id);
      if (existing && !ownsComment(principal, existing.author.id)) throw new ForbiddenOpError();
      await db.run("DELETE FROM comments WHERE board_id = ? AND id = ?", [boardId, op.id]);
      await db.run(
        `INSERT INTO comment_tombstones (board_id, id, deleted_at) VALUES (?, ?, ?)
         ON CONFLICT (board_id, id) DO UPDATE SET deleted_at = excluded.deleted_at`,
        [boardId, op.id, Date.now()]
      );
      return { op, ignored: false };
    }
    case "title":
      // solo l'amministratore può rinominare la board
      if (principal.kind !== "admin") throw new ForbiddenOpError();
      await db.run("UPDATE boards SET title = ? WHERE id = ?", [op.title, boardId]);
      return { op, ignored: false };
  }
}

/**
 * Il controllo e la scrittura avvengono sotto lo stesso lock della board:
 * eventuali modifiche non ancora ricevute via SSE non vengono sovrascritte.
 */
async function resolveHistoryOp(
  db: DbExecutor,
  boardId: string,
  op: Extract<BoardOp, { kind: "history" }>,
  principal: BoardPrincipal
): Promise<Extract<BoardOp, { kind: "upsert" | "delete" }> | null> {
  const { before, after } = op;
  if (!before) {
    if (!after || after.type !== "sticky" || (await readElementRow(db, boardId, after.id))) return null;
    return { kind: "upsert", element: after };
  }

  const current = await readElementRow(db, boardId, before.id);
  if (!current) return null;
  if (!canModifyElement(principal, current)) throw new ForbiddenOpError();
  if (after) {
    const next = resolveHistoryUpdate(current, before, after);
    if (!next) return null;
    if (next.type === "line" && current.type === "line") {
      if (next.startId && next.startId !== current.startId && !(await readElementRow(db, boardId, next.startId))) return null;
      if (next.endId && next.endId !== current.endId && !(await readElementRow(db, boardId, next.endId))) return null;
    }
    return { kind: "upsert", element: next };
  }

  if (current.type !== "sticky" || !sameHistoryValue(current, before)) return null;
  // Non scollegare con l'undo connettori aggiunti nel frattempo.
  const lines = await db.all<DbRow>(
    "SELECT data FROM elements WHERE board_id = ? AND type = 'line'",
    [boardId]
  );
  for (const row of lines) {
    const line = JSON.parse(String(row.data)) as { startId?: string; endId?: string };
    if (line.startId === current.id || line.endId === current.id) return null;
  }
  return { kind: "delete", id: current.id };
}

export type ApplyBoardOpsResult =
  | { status: "ok"; events: BoardEvent[]; historyResults: HistoryResult[] }
  | { status: "not-found" }
  | { status: "forbidden" };

/**
 * Registra un batch di operazioni nell'op log e le applica agli elementi.
 * Restituisce gli eventi con il `seq` assegnato, da pubblicare via SSE.
 *
 * Se una singola operazione non è autorizzata l'intera transazione viene
 * annullata: l'op log non deve contenere modifiche parziali.
 */
export async function applyBoardOps(
  boardId: string,
  clientId: string,
  ops: BoardOp[],
  principal: BoardPrincipal
): Promise<ApplyBoardOpsResult> {
  const driver = await getDbDriver();

  try {
    const result = await driver.transaction(async (db) => {
      await lockBoard(db, boardId);
      const exists = await db.get<DbRow>("SELECT 1 AS ok FROM boards WHERE id = ?", [boardId]);
      if (!exists) throw new BoardNotFoundError();

      const now = Date.now();
      const events: BoardEvent[] = [];
      const historyResults: HistoryResult[] = [];
      for (const requested of ops) {
        const historyClientId = requested.kind === "history"
          ? HISTORY_CLIENT_PREFIX + createHash("sha256")
              .update(JSON.stringify([principal.kind, principal.ownerId, clientId, requested.requestId]))
              .digest("base64url")
          : null;
        if (historyClientId && requested.kind === "history") {
          // Un retry dopo la perdita della risposta deve restituire la ricevuta
          // originaria, non riapplicare l'azione o pubblicarla una seconda volta.
          const receipt = await db.get<DbRow>(
            "SELECT seq, op FROM board_ops WHERE board_id = ? AND client_id = ? ORDER BY seq DESC LIMIT 1",
            [boardId, historyClientId]
          );
          if (receipt) {
            historyResults.push({ requestId: requested.requestId, event: {
              seq: Number(receipt.seq), clientId: historyClientId,
              op: JSON.parse(String(receipt.op)) as BoardEventOp,
            } });
            continue;
          }
        }
        const op = requested.kind === "history"
          ? await resolveHistoryOp(db, boardId, requested, principal)
          : requested;
        if (!op) {
          if (requested.kind === "history") historyResults.push({ requestId: requested.requestId, event: null });
          continue;
        }
        const applied = await applyOpToDb(db, boardId, op, principal);
        if (requested.kind === "history" && applied.ignored) {
          historyResults.push({ requestId: requested.requestId, event: null });
          continue;
        }
        // se l'upsert riguarda un id cancellato, il server lo rispedisce come
        // delete: anche il client che l'ha inviato deve rimuoverlo dallo stato
        const effectiveOp: BoardEventOp =
          applied.ignored && op.kind === "upsert"
            ? { kind: "delete", id: op.element.id }
            : applied.ignored && op.kind === "comment_upsert"
              ? { kind: "comment_delete", id: op.comment.id }
              : applied.op;
        const effectiveClientId = applied.ignored ? "__server__" : historyClientId ?? clientId;
        const inserted = await db.get<DbRow>(
          "INSERT INTO board_ops (board_id, client_id, op, created_at) VALUES (?, ?, ?, ?) RETURNING seq",
          [boardId, effectiveClientId, JSON.stringify(effectiveOp), now]
        );
        if (!inserted) throw new Error("Impossibile registrare l'operazione");
        const event = { seq: Number(inserted.seq), clientId: effectiveClientId, op: effectiveOp };
        events.push(event);
        if (requested.kind === "history") historyResults.push({ requestId: requested.requestId, event });
      }
      if (events.length) await db.run("UPDATE boards SET updated_at = ? WHERE id = ?", [now, boardId]);
      return { events, historyResults };
    });

    return { status: "ok", ...result };
  } catch (error) {
    if (error instanceof ForbiddenOpError) return { status: "forbidden" };
    if (error instanceof BoardNotFoundError) return { status: "not-found" };
    throw error;
  }
}

/**
 * Operazioni successive a `since`, in ordine di `seq`.
 *
 * `limit` evita di caricare in memoria un op log arbitrariamente lungo:
 * quando viene passato, il chiamante riceve al massimo quel numero di righe.
 */
export async function listBoardOps(
  boardId: string,
  since: number,
  limit?: number
): Promise<BoardEvent[]> {
  const db = await getDbDriver();
  const query =
    "SELECT seq, client_id, op FROM board_ops WHERE board_id = ? AND seq > ? ORDER BY seq ASC";
  const rows = await db.all<DbRow>(
    typeof limit === "number" ? `${query} LIMIT ?` : query,
    typeof limit === "number" ? [boardId, since, limit] : [boardId, since]
  );

  const events: BoardEvent[] = [];
  for (const row of rows) {
    try {
      events.push({
        seq: Number(row.seq),
        clientId: String(row.client_id),
        op: JSON.parse(String(row.op)) as BoardEventOp,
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
export async function createGuest(): Promise<GuestIdentity> {
  const id = nanoid();
  const token = createSessionToken();
  const db = await getDbDriver();
  await db.run("INSERT INTO guests (id, token_hash, created_at) VALUES (?, ?, ?)", [
    id,
    hashSessionToken(token),
    Date.now(),
  ]);
  return { id, token };
}

/** Restituisce l'id dell'ospite se il token corrisponde, altrimenti `null`. */
export async function guestIdForToken(token: string): Promise<string | null> {
  if (!token) return null;
  const db = await getDbDriver();
  const row = await db.get<DbRow>("SELECT id FROM guests WHERE token_hash = ?", [
    hashSessionToken(token),
  ]);
  return row ? String(row.id) : null;
}

/* ------------------------------- uploads ------------------------------ */

export interface StoredUpload {
  data: Uint8Array;
  contentType: string;
}

/** Salva (o conferma) un'immagine nel database; l'id include l'estensione. */
export async function saveUpload(
  id: string,
  contentType: string,
  data: Uint8Array
): Promise<void> {
  const db = await getDbDriver();
  await db.run(
    `INSERT INTO uploads (id, content_type, data, created_at) VALUES (?, ?, ?, ?)
     ON CONFLICT (id) DO NOTHING`,
    [id, contentType, data, Date.now()]
  );
}

/** Legge un'immagine salvata nel database. */
export async function getUpload(id: string): Promise<StoredUpload | null> {
  const db = await getDbDriver();
  const row = await db.get<DbRow>("SELECT content_type, data FROM uploads WHERE id = ?", [id]);
  if (!row) return null;

  const raw = row.data;
  let data: Uint8Array;
  if (raw instanceof Uint8Array) {
    data = raw;
  } else if (raw instanceof ArrayBuffer) {
    data = new Uint8Array(raw);
  } else if (ArrayBuffer.isView(raw)) {
    data = new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength);
  } else {
    return null;
  }

  return { data, contentType: String(row.content_type) };
}

/* ------------------------------ sessions ------------------------------ */

const SESSION_TTL_MS = 60_000;
const SESSION_COLORS = ["#2563eb", "#16a34a", "#db2777", "#ea580c", "#7c3aed", "#0891b2"];

export async function createSession(boardId: string, name: string, avatar = ""): Promise<CreatedSession> {
  const db = await getDbDriver();
  const id = nanoid();
  const token = createSessionToken();
  const now = Date.now();
  const color = SESSION_COLORS[Math.floor(Math.random() * SESSION_COLORS.length)];
  const finalName = name.trim();

  await db.run(
    "INSERT INTO sessions (id, board_id, name, avatar, color, token_hash, created_at, last_seen_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    [id, boardId, finalName, avatar, color, hashSessionToken(token), now, now]
  );

  return {
    session: { id, boardId, name: finalName, avatar, color, lastSeenAt: now },
    token,
  };
}

/**
 * Aggiorna una sessione solo se il token corrisponde a quello consegnato alla
 * creazione. Id e token mancanti o non validi restituiscono `null`.
 */
export async function touchSession(
  id: string,
  token: string,
  updates: { name?: string; avatar?: string } = {}
): Promise<SessionInfo | null> {
  const driver = await getDbDriver();

  return driver.transaction(async (db) => {
    const owned = await db.get<DbRow>("SELECT token_hash FROM sessions WHERE id = ?", [id]);
    if (!owned || !sessionTokenMatches(String(owned.token_hash), token)) return null;

    const now = Date.now();

    const sets = ["last_seen_at = ?"];
    const values: SqlParam[] = [now];
    if (updates.name !== undefined) {
      sets.push("name = ?");
      values.push(updates.name);
    }
    if (updates.avatar !== undefined) {
      sets.push("avatar = ?");
      values.push(updates.avatar);
    }
    values.push(id);

    const result = await db.run(`UPDATE sessions SET ${sets.join(", ")} WHERE id = ?`, values);
    if (result.changes === 0) return null;

    const row = await db.get<DbRow>(
      "SELECT id, board_id, name, avatar, color, last_seen_at FROM sessions WHERE id = ?",
      [id]
    );
    if (!row) return null;
    return {
      id: String(row.id),
      boardId: String(row.board_id),
      name: String(row.name),
      avatar: String(row.avatar),
      color: String(row.color),
      lastSeenAt: Number(row.last_seen_at),
    };
  });
}

/** Legge la presenza autenticata senza estendere il suo heartbeat. */
export async function getOwnedActiveSession(
  boardId: string, id: string, token: string
): Promise<(Pick<SessionInfo, "id" | "boardId" | "name" | "color"> & { expiresAt: number }) | null> {
  const db = await getDbDriver();
  const row = await db.get<DbRow>(
    "SELECT id, board_id, name, color, token_hash, last_seen_at FROM sessions WHERE id = ? AND board_id = ? AND last_seen_at >= ?",
    [id, boardId, Date.now() - SESSION_TTL_MS]
  );
  if (!row || !sessionTokenMatches(String(row.token_hash), token)) return null;
  return {
    id: String(row.id), boardId: String(row.board_id), name: String(row.name), color: String(row.color),
    expiresAt: Number(row.last_seen_at) + SESSION_TTL_MS,
  };
}

export async function listActiveSessions(boardId: string, ttlMs = SESSION_TTL_MS): Promise<SessionInfo[]> {
  const driver = await getDbDriver();
  const threshold = Date.now() - ttlMs;

  return driver.transaction(async (db) => {
    await db.run("DELETE FROM sessions WHERE board_id = ? AND last_seen_at < ?", [
      boardId,
      threshold,
    ]);

    const rows = await db.all<DbRow>(
      "SELECT id, board_id, name, avatar, color, last_seen_at FROM sessions WHERE board_id = ? ORDER BY created_at ASC",
      [boardId]
    );

    return rows.map((r) => ({
      id: String(r.id),
      boardId: String(r.board_id),
      name: String(r.name),
      avatar: String(r.avatar),
      color: String(r.color),
      lastSeenAt: Number(r.last_seen_at),
    }));
  });
}

/** Elimina una sessione solo se il token corrisponde a quello del proprietario. */
export async function deleteSession(id: string, token: string): Promise<string | null> {
  const driver = await getDbDriver();

  return driver.transaction(async (db) => {
    const owned = await db.get<DbRow>("SELECT token_hash, board_id FROM sessions WHERE id = ?", [id]);
    if (!owned || !sessionTokenMatches(String(owned.token_hash), token)) return null;

    const result = await db.run("DELETE FROM sessions WHERE id = ?", [id]);
    return result.changes > 0 ? String(owned.board_id) : null;
  });
}
