import fs from "node:fs";
import path from "node:path";
import type { DbDriver, DbExecutor, DbRow, SqlParam } from "@/lib/db-driver";

const DB_PATH = process.env.MURAZO_DB ?? path.join(process.cwd(), "data", "murazo.db");

interface SqliteResult {
  changes: number | bigint;
  lastInsertRowid: number | bigint;
}

interface SqliteStatement {
  all(...params: SqlParam[]): unknown[];
  get(...params: SqlParam[]): unknown;
  run(...params: SqlParam[]): SqliteResult;
}

interface SqliteDatabase {
  exec(sql: string): void;
  prepare(sql: string): SqliteStatement;
  close(): void;
}

function ensureSchema(db: SqliteDatabase) {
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

    CREATE TABLE IF NOT EXISTS uploads (
      id           TEXT PRIMARY KEY,
      content_type TEXT NOT NULL,
      data         BLOB NOT NULL,
      created_at   INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_elements_board ON elements(board_id, z);
    CREATE INDEX IF NOT EXISTS idx_sessions_board ON sessions(board_id, last_seen_at);
    CREATE INDEX IF NOT EXISTS idx_board_ops_board ON board_ops(board_id, seq);
    CREATE INDEX IF NOT EXISTS idx_board_ops_receipt ON board_ops(board_id, client_id, seq);
    CREATE INDEX IF NOT EXISTS idx_comments_board ON comments(board_id, created_at);
  `);

  // migrazione per i database creati prima dell'introduzione del timer
  const boardColumns = db.prepare("PRAGMA table_info(boards)").all() as DbRow[];
  if (!boardColumns.some((column) => String(column.name) === "google_only")) {
    db.exec("ALTER TABLE boards ADD COLUMN google_only INTEGER NOT NULL DEFAULT 0");
  }
  if (!boardColumns.some((column) => String(column.name) === "timer")) {
    db.exec("ALTER TABLE boards ADD COLUMN timer TEXT");
  }

  // migrazione per i database creati prima dell'introduzione degli avatar
  const sessionColumns = db.prepare("PRAGMA table_info(sessions)").all() as DbRow[];
  if (!sessionColumns.some((column) => String(column.name) === "avatar")) {
    db.exec("ALTER TABLE sessions ADD COLUMN avatar TEXT NOT NULL DEFAULT ''");
  }
  // migrazione per le sessioni create prima dell'introduzione del token privato:
  // restano valide per la presenza ma non possono più essere modificate.
  if (!sessionColumns.some((column) => String(column.name) === "token_hash")) {
    db.exec("ALTER TABLE sessions ADD COLUMN token_hash TEXT NOT NULL DEFAULT ''");
  }
}

function normalizeParams(params?: SqlParam[]): SqlParam[] {
  return (params ?? []).map((value) => (value === undefined ? null : value));
}

/**
 * Serializza gli accessi alla connessione SQLite.
 *
 * Le API del driver sono asincrone per uniformarsi a PostgreSQL, ma `node:sqlite`
 * è sincrono e usa una sola connessione: senza questo lucchetto un'altra
 * richiesta potrebbe intromettersi tra due `await` dentro una transazione.
 */
function createMutex() {
  let chain: Promise<unknown> = Promise.resolve();
  return function withLock<T>(fn: () => Promise<T> | T): Promise<T> {
    const run = chain.then(fn, fn);
    chain = run.then(
      () => undefined,
      () => undefined
    );
    return run;
  };
}

export async function createSqliteDriver(): Promise<DbDriver> {
  if (DB_PATH !== ":memory:") {
    fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
  }

  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(DB_PATH) as unknown as SqliteDatabase;
  db.exec("PRAGMA journal_mode = WAL");
  db.exec("PRAGMA foreign_keys = ON");
  ensureSchema(db);

  const withLock = createMutex();

  // executor diretto: usato solo dentro una transazione già serializzata
  const direct: DbExecutor = {
    dialect: "sqlite",
    all: async <T = DbRow>(sql: string, params?: SqlParam[]) =>
      db.prepare(sql).all(...normalizeParams(params)) as T[],
    get: async <T = DbRow>(sql: string, params?: SqlParam[]) =>
      db.prepare(sql).get(...normalizeParams(params)) as T | undefined,
    run: async (sql: string, params?: SqlParam[]) => {
      const result = db.prepare(sql).run(...normalizeParams(params));
      return { changes: Number(result.changes) };
    },
  };

  return {
    dialect: "sqlite",
    all: (sql, params) => withLock(() => direct.all(sql, params)),
    get: (sql, params) => withLock(() => direct.get(sql, params)),
    run: (sql, params) => withLock(() => direct.run(sql, params)),
    async transaction<T>(fn: (tx: DbExecutor) => Promise<T>): Promise<T> {
      return withLock(async () => {
        db.exec("BEGIN IMMEDIATE");
        try {
          const result = await fn(direct);
          db.exec("COMMIT");
          return result;
        } catch (error) {
          try {
            db.exec("ROLLBACK");
          } catch {
            /* transazione già chiusa */
          }
          throw error;
        }
      });
    },
    async read<T>(fn: (tx: DbExecutor) => Promise<T>): Promise<T> {
      return withLock(async () => {
        db.exec("BEGIN");
        try {
          const result = await fn(direct);
          db.exec("COMMIT");
          return result;
        } catch (error) {
          try {
            db.exec("ROLLBACK");
          } catch {
            /* transazione già chiusa */
          }
          throw error;
        }
      });
    },
    async close() {
      await withLock(() => db.close());
    },
  };
}
