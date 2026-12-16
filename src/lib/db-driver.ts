/**
 * Interfaccia minima condivisa dai driver SQLite e PostgreSQL.
 *
 * Le query sono scritte con i segnaposto `?`; il driver PostgreSQL li
 * converte in `$1`, `$2`, ... prima di inviarle al server. In questo modo la
 * logica applicativa (transazioni, lock, op log) resta unica.
 */

export type SqlParam = string | number | bigint | boolean | null | Uint8Array;
export type DbRow = Record<string, unknown>;

export interface DbExecutor {
  readonly dialect: "sqlite" | "postgres";
  all<T = DbRow>(sql: string, params?: SqlParam[]): Promise<T[]>;
  get<T = DbRow>(sql: string, params?: SqlParam[]): Promise<T | undefined>;
  run(sql: string, params?: SqlParam[]): Promise<{ changes: number }>;
}

export interface DbDriver extends DbExecutor {
  /** Transazione in scrittura; il callback deve usare solo `tx`. */
  transaction<T>(fn: (tx: DbExecutor) => Promise<T>): Promise<T>;
  /** Snapshot di sola lettura, per leggere più tabelle in modo coerente. */
  read<T>(fn: (tx: DbExecutor) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}
