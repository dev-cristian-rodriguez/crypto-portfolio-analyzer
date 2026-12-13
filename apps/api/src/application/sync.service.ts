import { Inject, Injectable, Logger, type OnApplicationBootstrap, type OnApplicationShutdown } from '@nestjs/common';
import { SchedulerRegistry } from '@nestjs/schedule';
import type { SourceStatusDto, SyncStatusDto } from '@cpa/shared';
import { APP_CONFIG, type AppConfig } from '../config/app-config';
import { type PositionObservation, positionKey } from '../domain/model';
import { CLOCK, type Clock, POSITION_SOURCES, type PositionSource } from '../domain/ports';
import type {
  CashflowRepository,
  PositionRecord,
  PositionRepository,
  SnapshotRepository,
  SyncRunRepository,
  WalletRepository,
} from '../infrastructure/db/repositories';
import { FearGreedService } from './fear-greed.service';
import { PortfolioEvents } from './portfolio-events';
import { PositionsFileService } from './positions-file.service';
import { CASHFLOWS, POSITIONS, SNAPSHOTS, SYNC_RUNS, WALLETS } from './tokens';
import { ValuationService } from './valuation.service';

const shortAddress = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;

/**
 * Pulls every source for every wallet, stores the positions and a snapshot of each, closes
 * positions a source stopped reporting, and revalues manual positions at current prices.
 */
@Injectable()
export class SyncService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(SyncService.name);
  private running: Promise<void> | null = null;
  private queued: Promise<void> | null = null;
  private nextRunAt: Date | null = null;
  private revaluing = false;

  constructor(
    @Inject(POSITION_SOURCES) private readonly sources: PositionSource[],
    @Inject(WALLETS) private readonly wallets: WalletRepository,
    @Inject(POSITIONS) private readonly positions: PositionRepository,
    @Inject(CASHFLOWS) private readonly cashflows: CashflowRepository,
    @Inject(SNAPSHOTS) private readonly snapshots: SnapshotRepository,
    @Inject(SYNC_RUNS) private readonly runs: SyncRunRepository,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(CLOCK) private readonly clock: Clock,
    private readonly valuation: ValuationService,
    private readonly events: PortfolioEvents,
    private readonly file: PositionsFileService,
    private readonly fearGreed: FearGreedService,
    private readonly scheduler: SchedulerRegistry,
  ) {}

  onApplicationBootstrap() {
    if (!this.config.SCHEDULER_ENABLED) return;
    const syncMs = this.config.SYNC_INTERVAL_MINUTES * 60_000;
    this.scheduler.addInterval(
      'sync',
      setInterval(() => void this.run(), syncMs),
    );
    this.scheduler.addInterval(
      'revalue',
      setInterval(() => void this.revalueManual(), this.config.PRICE_CACHE_SECONDS * 1000),
    );
    this.scheduler.addInterval(
      'fear-greed',
      setInterval(() => void this.fearGreed.refresh(), this.config.FEAR_GREED_CACHE_MINUTES * 60_000),
    );
    this.nextRunAt = new Date(this.clock.now().getTime() + syncMs);
    this.file.onChange(() => void this.run());
    if (this.config.SYNC_ON_START) setTimeout(() => void this.run(), 500);
  }

  onApplicationShutdown() {
    for (const name of this.scheduler.getIntervals()) this.scheduler.deleteInterval(name);
  }

  /**
   * Starts a sync. If one is already running, schedules a single follow-up run (shared by every
   * caller in the meantime), so a change made mid-sync, such as a new wallet, is never missed.
   * The promise resolves when a run that started after the call has finished.
   */
  run(): Promise<void> {
    if (!this.running) {
      this.running = this.execute().finally(() => {
        this.running = null;
      });
      return this.running;
    }
    this.queued ??= this.running.then(() => {
      this.queued = null;
      return this.run();
    });
    return this.queued;
  }

  private async execute() {
    const startedAt = this.clock.now();
    this.events.emit({ type: 'sync.started', at: startedAt.toISOString() });
    const runId = this.runs.start(startedAt.toISOString());
    const statuses: SourceStatusDto[] = [];
    try {
      const wallets = this.wallets.list();
      for (const source of this.sources) {
        statuses.push(await this.syncSource(source, wallets, runId));
      }
      await this.revalueManual(runId);
      await this.valuation.priceMissing();
      const ok = statuses.every((s) => s.ok !== false);
      this.runs.finish(runId, this.clock.now().toISOString(), ok, statuses);
      if (!ok) {
        const message = statuses.filter((s) => s.ok === false).map((s) => `${s.source}: ${s.message}`).join(' | ');
        this.logger.warn(`Sync finished with errors: ${message}`);
        this.events.emit({ type: 'sync.failed', at: this.clock.now().toISOString(), message });
      }
    } catch (error) {
      this.logger.error(`Sync failed: ${String(error)}`);
      this.runs.finish(runId, this.clock.now().toISOString(), false, statuses);
      this.events.emit({ type: 'sync.failed', at: this.clock.now().toISOString(), message: String(error) });
    } finally {
      this.nextRunAt = new Date(this.clock.now().getTime() + this.config.SYNC_INTERVAL_MINUTES * 60_000);
      this.events.emit({ type: 'portfolio.updated', at: this.clock.now().toISOString() });
    }
  }

  private async syncSource(
    source: PositionSource,
    wallets: ReturnType<WalletRepository['list']>,
    runId: number,
  ): Promise<SourceStatusDto> {
    const status = source.status();
    if (!status.enabled) {
      return { source: source.id, enabled: false, message: status.message, ok: null, lastRunAt: null, positions: 0 };
    }
    const relevant = wallets.filter((w) => source.chains.includes(w.chain));
    const errors: string[] = [];
    let count = 0;
    for (const wallet of relevant) {
      const owned = this.positions
        .list({ status: 'open' })
        .filter((p) => p.source === source.id && p.walletAddress === wallet.address);
      try {
        const observations = await source.fetchPositions(wallet);
        const now = this.clock.now().toISOString();
        const seen = new Set<string>();
        for (const observation of observations) {
          const record = this.store(observation, now);
          seen.add(record.key);
          this.snapshots.insert(runId, now, record);
          count++;
        }
        for (const p of owned) if (!seen.has(p.key)) this.positions.markClosed(p.key, now);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        errors.push(`${wallet.label ?? shortAddress(wallet.address)}: ${message}`);
        this.positions.markStale(owned.map((p) => p.key));
      }
    }
    return {
      source: source.id,
      enabled: true,
      message: errors.length ? errors.join('; ') : relevant.length === 0 ? 'No wallet for this chain yet.' : null,
      ok: errors.length === 0,
      lastRunAt: this.clock.now().toISOString(),
      positions: count,
    };
  }

  private store(o: PositionObservation, now: string): PositionRecord {
    const key = positionKey(o);
    const record = this.positions.save({
      key,
      source: o.source,
      origin: 'auto',
      protocol: o.protocol,
      chain: o.chain,
      kind: o.kind,
      name: o.name,
      walletAddress: o.walletAddress,
      status: 'open',
      assetsUsd: o.assetsUsd,
      debtUsd: o.debtUsd,
      pendingFeesUsd: o.pendingFeesUsd,
      details: {
        supplied: o.supplied,
        borrowed: o.borrowed,
        rewards: o.rewards,
        lending: o.lending,
        inRange: o.inRange,
        expiry: o.expiry,
        url: o.url,
        notes: o.notes,
      },
      manual: null,
      lastSeenAt: now,
      closedAt: null,
      stale: false,
    });
    // Detected entry data is refreshed every sync; entered data (manual/file) is never touched.
    if (o.entry) this.cashflows.replace(key, 'auto', o.entry.cashflows);
    return record;
  }

  /** Reprices manual positions. With a run id, also records a snapshot for the history chart. */
  async revalueManual(runId?: number) {
    if (this.revaluing) return;
    this.revaluing = true;
    try {
      const manual = this.positions.list({ status: 'open' }).filter((p) => p.source === 'manual' && p.manual);
      let changed = false;
      for (const p of manual) {
        const value = await this.valuation.valueManual(p.manual!);
        const moved =
          Math.abs(value.assetsUsd - p.assetsUsd) > 0.005 ||
          Math.abs(value.debtUsd - p.debtUsd) > 0.005 ||
          Math.abs(value.pendingFeesUsd - p.pendingFeesUsd) > 0.005;
        changed ||= moved;
        const now = this.clock.now().toISOString();
        const saved = this.positions.save({
          ...p,
          assetsUsd: value.assetsUsd,
          debtUsd: value.debtUsd,
          pendingFeesUsd: value.pendingFeesUsd,
          details: {
            ...p.details,
            supplied: value.supplied,
            borrowed: value.borrowed,
            rewards: value.rewards,
            notes: value.notes,
          },
          lastSeenAt: now,
        });
        if (runId !== undefined) this.snapshots.insert(runId, now, saved);
      }
      if (changed && runId === undefined) {
        this.events.emit({ type: 'portfolio.updated', at: this.clock.now().toISOString() });
      }
    } finally {
      this.revaluing = false;
    }
  }

  status(): SyncStatusDto {
    const last = this.runs.latest();
    const lastOk = this.runs.latest(true);
    const sources: SourceStatusDto[] = this.sources.map((source) => {
      const fromRun = last?.sources.find((s) => s.source === source.id);
      const current = source.status();
      if (!current.enabled) {
        return { source: source.id, enabled: false, message: current.message, ok: null, lastRunAt: null, positions: 0 };
      }
      return fromRun ?? { source: source.id, enabled: true, message: null, ok: null, lastRunAt: null, positions: 0 };
    });
    return {
      running: this.running !== null,
      lastRunAt: last?.finishedAt ?? null,
      lastSuccessAt: lastOk?.finishedAt ?? null,
      nextRunAt: this.nextRunAt?.toISOString() ?? null,
      sources,
      positionsFile: this.file.status(),
    };
  }
}
