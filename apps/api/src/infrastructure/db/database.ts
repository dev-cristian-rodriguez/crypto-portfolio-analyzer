import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';

/** Ordered schema migrations. Append only: never edit one that has shipped. */
const MIGRATIONS: string[] = [
  `
  CREATE TABLE wallets (
    id TEXT PRIMARY KEY,
    chain TEXT NOT NULL,
    address TEXT NOT NULL,
    label TEXT,
    origin TEXT NOT NULL,
    created_at TEXT NOT NULL,
    UNIQUE (chain, address)
  );

  CREATE TABLE positions (
    id TEXT PRIMARY KEY,
    key TEXT NOT NULL UNIQUE,
    source TEXT NOT NULL,
    origin TEXT NOT NULL,
    protocol TEXT NOT NULL,
    chain TEXT NOT NULL,
    kind TEXT NOT NULL,
    name TEXT NOT NULL,
    wallet_address TEXT,
    status TEXT NOT NULL DEFAULT 'open',
    assets_usd REAL NOT NULL DEFAULT 0,
    debt_usd REAL NOT NULL DEFAULT 0,
    pending_fees_usd REAL NOT NULL DEFAULT 0,
    details_json TEXT NOT NULL DEFAULT '{}',
    manual_json TEXT,
    stale INTEGER NOT NULL DEFAULT 0,
    first_seen_at TEXT NOT NULL,
    last_seen_at TEXT NOT NULL,
    closed_at TEXT,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE cashflows (
    id TEXT PRIMARY KEY,
    position_key TEXT NOT NULL,
    date TEXT NOT NULL,
    type TEXT NOT NULL,
    token_id TEXT,
    symbol TEXT,
    amount REAL,
    usd_value REAL,
    origin TEXT NOT NULL,
    note TEXT,
    created_at TEXT NOT NULL
  );
  CREATE INDEX cashflows_position ON cashflows (position_key);

  CREATE TABLE sync_runs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    started_at TEXT NOT NULL,
    finished_at TEXT,
    ok INTEGER,
    sources_json TEXT NOT NULL DEFAULT '[]'
  );

  CREATE TABLE snapshots (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    run_id INTEGER NOT NULL,
    position_key TEXT NOT NULL,
    ts TEXT NOT NULL,
    assets_usd REAL NOT NULL,
    debt_usd REAL NOT NULL,
    pending_fees_usd REAL NOT NULL
  );
  CREATE INDEX snapshots_position_ts ON snapshots (position_key, ts);
  CREATE INDEX snapshots_run ON snapshots (run_id);

  CREATE TABLE price_history (
    token_id TEXT NOT NULL,
    date TEXT NOT NULL,
    price REAL NOT NULL,
    PRIMARY KEY (token_id, date)
  );

  CREATE TABLE kv (
    key TEXT PRIMARY KEY,
    value_json TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  `,
];

export type Row = Record<string, SQLInputValue>;
export type Params = Record<string, SQLInputValue>;

/** Thin wrapper over node:sqlite (no native dependency). Synchronous by design: one process, one file. */
export class Database {
  readonly raw: DatabaseSync;

  constructor(path: string) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    this.raw = new DatabaseSync(path);
    this.raw.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
    this.migrate();
  }

  private migrate() {
    this.raw.exec('CREATE TABLE IF NOT EXISTS schema_version (version INTEGER NOT NULL)');
    const row = this.raw.prepare('SELECT MAX(version) AS v FROM schema_version').get() as
      | { v: number | null }
      | undefined;
    const current = row?.v ?? 0;
    MIGRATIONS.slice(current).forEach((sql, index) => {
      this.transaction(() => {
        this.raw.exec(sql);
        this.raw.prepare('INSERT INTO schema_version (version) VALUES (?)').run(current + index + 1);
      });
    });
  }

  all<T>(sql: string, params: Params = {}): T[] {
    return this.raw.prepare(sql).all(params) as T[];
  }

  get<T>(sql: string, params: Params = {}): T | undefined {
    return this.raw.prepare(sql).get(params) as T | undefined;
  }

  run(sql: string, params: Params = {}) {
    return this.raw.prepare(sql).run(params);
  }

  transaction<T>(fn: () => T): T {
    this.raw.exec('BEGIN');
    try {
      const result = fn();
      this.raw.exec('COMMIT');
      return result;
    } catch (error) {
      this.raw.exec('ROLLBACK');
      throw error;
    }
  }

  close() {
    this.raw.close();
  }
}

export const DATABASE = Symbol('DATABASE');
