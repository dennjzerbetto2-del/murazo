import { Pool, type PoolClient } from "pg";
import type { DbDriver, DbExecutor, DbRow, SqlParam } from "@/lib/db-driver";

/** Converte i segnaposto `?` nella sintassi numerata di PostgreSQL. */
function toPgPlaceholders(sql: string): string {
  let index = 0;
  let result = "";
  let inString = false;
  for (let i = 0; i < sql.length; i++) {
    const char = sql[i];
    if (char === "'") {
      // dentro un letterale SQL '' rappresenta un apice, non la chiusura
      if (inString && sql[i + 1] === "'") {
        result += "''";
        i++;
        continue;
      }
      inString = !inString;
      result += char;
      continue;
    }
    if (char === "?" && !inString) {
      result += `$${++index}`;
      continue;
    }
    result += char;
  }
  return result;
}

function normalizeParams(params?: SqlParam[]): unknown[] {
  return (params ?? []).map((value) => (value === undefined ? null : value));
}

async function ensureSchema(pool: Pool) {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS boards (
      id         TEXT PRIMARY KEY,
      title      TEXT NOT NULL,
      viewport   TEXT NOT NULL DEFAULT '{"x":0,"y":0,"scale":1}',
      timer      TEXT,
      created_at BIGINT NOT NULL,
      updated_at BIGINT NOT NULL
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
      created_at   BIGINT NOT NULL,
      last_seen_at BIGINT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS guests (
      id         TEXT PRIMARY KEY,
      token_hash TEXT NOT NULL UNIQUE,
      created_at BIGINT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS board_ops (
      seq        BIGSERIAL PRIMARY KEY,
      board_id   TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
      client_id  TEXT NOT NULL,
      op         TEXT NOT NULL,
      created_at BIGINT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS element_tombstones (
      board_id   TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
      id         TEXT NOT NULL,
      deleted_at BIGINT NOT NULL,
      PRIMARY KEY (board_id, id)
    );

    CREATE TABLE IF NOT EXISTS comments (
      board_id   TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
      id         TEXT NOT NULL,
      data       TEXT NOT NULL,
      created_at BIGINT NOT NULL,
      PRIMARY KEY (board_id, id)
    );

    CREATE TABLE IF NOT EXISTS comment_tombstones (
      board_id   TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
      id         TEXT NOT NULL,
      deleted_at BIGINT NOT NULL,
      PRIMARY KEY (board_id, id)
    );

    CREATE TABLE IF NOT EXISTS templates (
      id         TEXT PRIMARY KEY,
      title      TEXT NOT NULL,
      elements   TEXT NOT NULL DEFAULT '[]',
      created_at BIGINT NOT NULL,
      updated_at BIGINT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS uploads (
      id           TEXT PRIMARY KEY,
      content_type TEXT NOT NULL,
      data         BYTEA NOT NULL,
      created_at   BIGINT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_elements_board ON elements(board_id, z);
    CREATE INDEX IF NOT EXISTS idx_sessions_board ON sessions(board_id, last_seen_at);
    CREATE INDEX IF NOT EXISTS idx_board_ops_board ON board_ops(board_id, seq);
    CREATE INDEX IF NOT EXISTS idx_board_ops_receipt ON board_ops(board_id, client_id, seq);
    CREATE INDEX IF NOT EXISTS idx_comments_board ON comments(board_id, created_at);

    ALTER TABLE boards ADD COLUMN IF NOT EXISTS google_only INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE boards ADD COLUMN IF NOT EXISTS timer TEXT;
    ALTER TABLE sessions ADD COLUMN IF NOT EXISTS avatar TEXT NOT NULL DEFAULT '';
    ALTER TABLE sessions ADD COLUMN IF NOT EXISTS token_hash TEXT NOT NULL DEFAULT '';
  `);
}

function makeExecutor(client: Pool | PoolClient): DbExecutor {
  return {
    dialect: "postgres",
    all: async <T = DbRow>(sql: string, params?: SqlParam[]) => {
      const result = await client.query(toPgPlaceholders(sql), normalizeParams(params));
      return result.rows as T[];
    },
    get: async <T = DbRow>(sql: string, params?: SqlParam[]) => {
      const result = await client.query(toPgPlaceholders(sql), normalizeParams(params));
      return result.rows[0] as T | undefined;
    },
    run: async (sql: string, params?: SqlParam[]) => {
      const result = await client.query(toPgPlaceholders(sql), normalizeParams(params));
      return { changes: result.rowCount ?? 0 };
    },
  };
}

export async function createPostgresDriver(connectionString: string): Promise<DbDriver> {
  const max = Number(process.env.MURAZO_PG_POOL_MAX ?? "10");
  const pool = new Pool({
    connectionString,
    max: Number.isFinite(max) && max > 0 ? max : 10,
  });

  // senza questo handler un errore di un client inattivo diventa un unhandled
  // rejection e può terminare il processo
  pool.on("error", (error) => {
    console.error("Errore inatteso del pool PostgreSQL", error);
  });

  await ensureSchema(pool);

  const executor = makeExecutor(pool);

  return {
    ...executor,
    async transaction<T>(fn: (tx: DbExecutor) => Promise<T>): Promise<T> {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const result = await fn(makeExecutor(client));
        await client.query("COMMIT");
        return result;
      } catch (error) {
        try {
          await client.query("ROLLBACK");
        } catch {
          /* transazione già chiusa */
        }
        throw error;
      } finally {
        client.release();
      }
    },
    async read<T>(fn: (tx: DbExecutor) => Promise<T>): Promise<T> {
      const client = await pool.connect();
      try {
        await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
        const result = await fn(makeExecutor(client));
        await client.query("COMMIT");
        return result;
      } catch (error) {
        try {
          await client.query("ROLLBACK");
        } catch {
          /* transazione già chiusa */
        }
        throw error;
      } finally {
        client.release();
      }
    },
    async close() {
      await pool.end();
    },
  };
}
