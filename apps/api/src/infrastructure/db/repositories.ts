import { randomUUID } from 'node:crypto';
import type {
  CashflowOrigin,
  CashflowType,
  PositionKind,
  SourceId,
  SourceStatusDto,
  TokenHoldingInput,
  WalletChain,
} from '@cpa/shared';
import type { Cashflow, LendingStats, TokenAmount, Wallet } from '../../domain/model';
import type { Database } from './database';

export type RecordOrigin = 'auto' | 'manual' | 'file';

export interface PositionDetails {
  supplied: TokenAmount[];
  borrowed: TokenAmount[];
  rewards: TokenAmount[];
  lending: LendingStats | null;
  inRange: boolean | null;
  expiry: string | null;
  url: string | null;
  notes: string[];
}

/** What the user reported for a position no adapter can read. */
export interface ManualDetails {
  holdings: TokenHoldingInput[];
  borrowed: TokenHoldingInput[];
  pendingFees: TokenHoldingInput[];
  pendingFeesUsd: number | null;
}

export interface PositionRecord {
  id: string;
  key: string;
  source: SourceId;
  origin: RecordOrigin;
  protocol: string;
  chain: string;
  kind: PositionKind;
  name: string;
  walletAddress: string | null;
  status: 'open' | 'closed';
  assetsUsd: number;
  debtUsd: number;
  pendingFeesUsd: number;
  details: PositionDetails;
  manual: ManualDetails | null;
  stale: boolean;
  firstSeenAt: string;
  lastSeenAt: string;
  closedAt: string | null;
  updatedAt: string;
}

export interface StoredCashflow extends Cashflow {
  id: string;
  positionKey: string;
}

export const emptyDetails = (): PositionDetails => ({
  supplied: [],
  borrowed: [],
  rewards: [],
  lending: null,
  inRange: null,
  expiry: null,
  url: null,
  notes: [],
});

interface PositionRow {
  id: string;
  key: string;
  source: string;
  origin: string;
  protocol: string;
  chain: string;
  kind: string;
  name: string;
  wallet_address: string | null;
  status: string;
  assets_usd: number;
  debt_usd: number;
  pending_fees_usd: number;
  details_json: string;
  manual_json: string | null;
  stale: number;
  first_seen_at: string;
  last_seen_at: string;
  closed_at: string | null;
  updated_at: string;
}

const toPosition = (r: PositionRow): PositionRecord => ({
  id: r.id,
  key: r.key,
  source: r.source as SourceId,
  origin: r.origin as RecordOrigin,
  protocol: r.protocol,
  chain: r.chain,
  kind: r.kind as PositionKind,
  name: r.name,
  walletAddress: r.wallet_address,
  status: r.status as 'open' | 'closed',
  assetsUsd: r.assets_usd,
  debtUsd: r.debt_usd,
  pendingFeesUsd: r.pending_fees_usd,
  details: { ...emptyDetails(), ...(JSON.parse(r.details_json) as Partial<PositionDetails>) },
  manual: r.manual_json ? (JSON.parse(r.manual_json) as ManualDetails) : null,
  stale: r.stale === 1,
  firstSeenAt: r.first_seen_at,
  lastSeenAt: r.last_seen_at,
  closedAt: r.closed_at,
  updatedAt: r.updated_at,
});

export class WalletRepository {
  constructor(private readonly db: Database) {}

  list(): (Wallet & { origin: RecordOrigin })[] {
    return this.db
      .all<{
        id: string;
        chain: string;
        address: string;
        label: string | null;
        origin: string;
      }>('SELECT id, chain, address, label, origin FROM wallets ORDER BY created_at')
      .map((r) => ({
        id: r.id,
        chain: r.chain as WalletChain,
        address: r.address,
        label: r.label,
        origin: r.origin as RecordOrigin,
      }));
  }

  /** Inserts or relabels a wallet. Returns its id. */
  upsert(input: { chain: WalletChain; address: string; label: string | null; origin: RecordOrigin }) {
    const existing = this.db.get<{ id: string }>(
      'SELECT id FROM wallets WHERE chain = $chain AND address = $address',
      { chain: input.chain, address: input.address },
    );
    if (existing) {
      this.db.run('UPDATE wallets SET label = $label WHERE id = $id', {
        id: existing.id,
        label: input.label,
      });
      return existing.id;
    }
    const id = randomUUID();
    this.db.run(
      `INSERT INTO wallets (id, chain, address, label, origin, created_at)
       VALUES ($id, $chain, $address, $label, $origin, $now)`,
      { id, ...input, now: new Date().toISOString() },
    );
    return id;
  }

  delete(id: string): boolean {
    return Number(this.db.run('DELETE FROM wallets WHERE id = $id', { id }).changes) > 0;
  }

  deleteFileWalletsExcept(keep: { chain: string; address: string }[]) {
    for (const w of this.list().filter((w) => w.origin === 'file')) {
      if (!keep.some((k) => k.chain === w.chain && k.address === w.address)) this.delete(w.id);
    }
  }
}

export class PositionRepository {
  constructor(private readonly db: Database) {}

  list(filter: { status?: 'open' | 'closed' } = {}): PositionRecord[] {
    const rows = filter.status
      ? this.db.all<PositionRow>('SELECT * FROM positions WHERE status = $status', {
          status: filter.status,
        })
      : this.db.all<PositionRow>('SELECT * FROM positions');
    return rows.map(toPosition);
  }

  byId(id: string): PositionRecord | undefined {
    const row = this.db.get<PositionRow>('SELECT * FROM positions WHERE id = $id', { id });
    return row ? toPosition(row) : undefined;
  }

  byKey(key: string): PositionRecord | undefined {
    const row = this.db.get<PositionRow>('SELECT * FROM positions WHERE key = $key', { key });
    return row ? toPosition(row) : undefined;
  }

  /** Inserts or updates by key. Returns the stored record. */
  save(
    input: Omit<PositionRecord, 'id' | 'firstSeenAt' | 'updatedAt' | 'closedAt' | 'stale'> & {
      closedAt?: string | null;
      stale?: boolean;
    },
  ): PositionRecord {
    const now = new Date().toISOString();
    const existing = this.byKey(input.key);
    const params = {
      key: input.key,
      source: input.source,
      origin: input.origin,
      protocol: input.protocol,
      chain: input.chain,
      kind: input.kind,
      name: input.name,
      wallet: input.walletAddress,
      status: input.status,
      assets: input.assetsUsd,
      debt: input.debtUsd,
      pending: input.pendingFeesUsd,
      details: JSON.stringify(input.details),
      manual: input.manual ? JSON.stringify(input.manual) : null,
      stale: input.stale ? 1 : 0,
      lastSeen: input.lastSeenAt,
      closedAt: input.closedAt ?? null,
      now,
    };
    if (existing) {
      this.db.run(
        `UPDATE positions SET source = $source, origin = $origin, protocol = $protocol, chain = $chain,
           kind = $kind, name = $name, wallet_address = $wallet, status = $status, assets_usd = $assets,
           debt_usd = $debt, pending_fees_usd = $pending, details_json = $details, manual_json = $manual,
           stale = $stale, last_seen_at = $lastSeen, closed_at = $closedAt, updated_at = $now
         WHERE key = $key`,
        params,
      );
    } else {
      this.db.run(
        `INSERT INTO positions (id, key, source, origin, protocol, chain, kind, name, wallet_address,
           status, assets_usd, debt_usd, pending_fees_usd, details_json, manual_json, stale,
           first_seen_at, last_seen_at, closed_at, updated_at)
         VALUES ($id, $key, $source, $origin, $protocol, $chain, $kind, $name, $wallet, $status, $assets,
           $debt, $pending, $details, $manual, $stale, $now, $lastSeen, $closedAt, $now)`,
        { ...params, id: randomUUID() },
      );
    }
    return this.byKey(input.key)!;
  }

  markClosed(key: string, at: string) {
    this.db.run(
      `UPDATE positions SET status = 'closed', closed_at = $at, stale = 0, updated_at = $at
       WHERE key = $key AND status = 'open'`,
      { key, at },
    );
  }

  markStale(keys: string[]) {
    for (const key of keys) {
      this.db.run('UPDATE positions SET stale = 1 WHERE key = $key', { key });
    }
  }

  delete(key: string) {
    this.db.transaction(() => {
      this.db.run('DELETE FROM positions WHERE key = $key', { key });
      this.db.run('DELETE FROM cashflows WHERE position_key = $key', { key });
      this.db.run('DELETE FROM snapshots WHERE position_key = $key', { key });
    });
  }
}

interface CashflowRow {
  id: string;
  position_key: string;
  date: string;
  type: string;
  token_id: string | null;
  symbol: string | null;
  amount: number | null;
  usd_value: number | null;
  origin: string;
  note: string | null;
}

const toCashflow = (r: CashflowRow): StoredCashflow => ({
  id: r.id,
  positionKey: r.position_key,
  date: r.date,
  type: r.type as CashflowType,
  tokenId: r.token_id,
  symbol: r.symbol,
  amount: r.amount,
  usdValue: r.usd_value,
  origin: r.origin as CashflowOrigin,
  note: r.note,
});

export class CashflowRepository {
  constructor(private readonly db: Database) {}

  all(): StoredCashflow[] {
    return this.db.all<CashflowRow>('SELECT * FROM cashflows ORDER BY date, created_at').map(toCashflow);
  }

  forPosition(key: string): StoredCashflow[] {
    return this.db
      .all<CashflowRow>(
        'SELECT * FROM cashflows WHERE position_key = $key ORDER BY date, created_at',
        { key },
      )
      .map(toCashflow);
  }

  /** Replaces every cashflow of one origin for a position. */
  replace(key: string, origin: CashflowOrigin, cashflows: Omit<Cashflow, 'origin'>[]) {
    this.db.transaction(() => {
      this.db.run('DELETE FROM cashflows WHERE position_key = $key AND origin = $origin', {
        key,
        origin,
      });
      const now = new Date().toISOString();
      for (const c of cashflows) {
        this.db.run(
          `INSERT INTO cashflows (id, position_key, date, type, token_id, symbol, amount, usd_value,
             origin, note, created_at)
           VALUES ($id, $key, $date, $type, $tokenId, $symbol, $amount, $usd, $origin, $note, $now)`,
          {
            id: randomUUID(),
            key,
            date: c.date,
            type: c.type,
            tokenId: c.tokenId,
            symbol: c.symbol,
            amount: c.amount,
            usd: c.usdValue,
            origin,
            note: c.note,
            now,
          },
        );
      }
    });
  }

  /** Position keys that have cashflows of an origin (used to clean up removed file entries). */
  keysWithOrigin(origin: CashflowOrigin): string[] {
    return this.db
      .all<{ position_key: string }>(
        'SELECT DISTINCT position_key FROM cashflows WHERE origin = $origin',
        { origin },
      )
      .map((r) => r.position_key);
  }

  unpriced(): StoredCashflow[] {
    return this.db
      .all<CashflowRow>(
        `SELECT * FROM cashflows WHERE usd_value IS NULL AND token_id IS NOT NULL AND amount IS NOT NULL`,
      )
      .map(toCashflow);
  }

  setUsdValue(id: string, usd: number) {
    this.db.run('UPDATE cashflows SET usd_value = $usd WHERE id = $id', { id, usd });
  }
}

export interface SnapshotRow {
  run_id: number;
  position_key: string;
  ts: string;
  assets_usd: number;
  debt_usd: number;
  pending_fees_usd: number;
}

export class SnapshotRepository {
  constructor(private readonly db: Database) {}

  insert(runId: number, ts: string, p: Pick<PositionRecord, 'key' | 'assetsUsd' | 'debtUsd' | 'pendingFeesUsd'>) {
    this.db.run(
      `INSERT INTO snapshots (run_id, position_key, ts, assets_usd, debt_usd, pending_fees_usd)
       VALUES ($run, $key, $ts, $assets, $debt, $pending)`,
      {
        run: runId,
        key: p.key,
        ts,
        assets: p.assetsUsd,
        debt: p.debtUsd,
        pending: p.pendingFeesUsd,
      },
    );
  }

  forPosition(key: string, since: string): SnapshotRow[] {
    return this.db.all<SnapshotRow>(
      'SELECT * FROM snapshots WHERE position_key = $key AND ts >= $since ORDER BY ts',
      { key, since },
    );
  }

  since(since: string): SnapshotRow[] {
    return this.db.all<SnapshotRow>('SELECT * FROM snapshots WHERE ts >= $since ORDER BY ts', {
      since,
    });
  }
}

export interface SyncRunRecord {
  id: number;
  startedAt: string;
  finishedAt: string | null;
  ok: boolean | null;
  sources: SourceStatusDto[];
}

export class SyncRunRepository {
  constructor(private readonly db: Database) {}

  start(at: string): number {
    return Number(
      this.db.run('INSERT INTO sync_runs (started_at) VALUES ($at)', { at }).lastInsertRowid,
    );
  }

  finish(id: number, at: string, ok: boolean, sources: SourceStatusDto[]) {
    this.db.run(
      'UPDATE sync_runs SET finished_at = $at, ok = $ok, sources_json = $sources WHERE id = $id',
      { id, at, ok: ok ? 1 : 0, sources: JSON.stringify(sources) },
    );
  }

  latest(onlyOk = false): SyncRunRecord | undefined {
    const row = this.db.get<{
      id: number;
      started_at: string;
      finished_at: string | null;
      ok: number | null;
      sources_json: string;
    }>(
      `SELECT * FROM sync_runs WHERE finished_at IS NOT NULL ${onlyOk ? 'AND ok = 1' : ''}
       ORDER BY id DESC LIMIT 1`,
    );
    if (!row) return undefined;
    return {
      id: row.id,
      startedAt: row.started_at,
      finishedAt: row.finished_at,
      ok: row.ok === null ? null : row.ok === 1,
      sources: JSON.parse(row.sources_json) as SourceStatusDto[],
    };
  }
}

export class PriceHistoryRepository {
  constructor(private readonly db: Database) {}

  get(tokenId: string, date: string): number | undefined {
    return this.db.get<{ price: number }>(
      'SELECT price FROM price_history WHERE token_id = $tokenId AND date = $date',
      { tokenId, date },
    )?.price;
  }

  put(tokenId: string, date: string, price: number) {
    this.db.run(
      `INSERT INTO price_history (token_id, date, price) VALUES ($tokenId, $date, $price)
       ON CONFLICT (token_id, date) DO UPDATE SET price = excluded.price`,
      { tokenId, date, price },
    );
  }
}

export class KvRepository {
  constructor(private readonly db: Database) {}

  get<T>(key: string): { value: T; updatedAt: string } | undefined {
    const row = this.db.get<{ value_json: string; updated_at: string }>(
      'SELECT value_json, updated_at FROM kv WHERE key = $key',
      { key },
    );
    return row ? { value: JSON.parse(row.value_json) as T, updatedAt: row.updated_at } : undefined;
  }

  set(key: string, value: unknown) {
    this.db.run(
      `INSERT INTO kv (key, value_json, updated_at) VALUES ($key, $value, $now)
       ON CONFLICT (key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`,
      { key, value: JSON.stringify(value), now: new Date().toISOString() },
    );
  }
}
