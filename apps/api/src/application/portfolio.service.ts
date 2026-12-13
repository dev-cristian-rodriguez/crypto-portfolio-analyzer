import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import type {
  CashflowDto,
  PortfolioHistoryPointDto,
  PortfolioResponseDto,
  PositionDetailDto,
  PositionDto,
} from '@cpa/shared';
import { CLOCK, type Clock } from '../domain/ports';
import { summarizePortfolio } from '../domain/portfolio-summary';
import {
  computePositionMetrics,
  effectiveCashflows,
  parseFlowDate,
  type PositionMetrics,
} from '../domain/position-metrics';
import type {
  CashflowRepository,
  PositionRecord,
  PositionRepository,
  SnapshotRepository,
  StoredCashflow,
} from '../infrastructure/db/repositories';
import { FearGreedService } from './fear-greed.service';
import { SyncService } from './sync.service';
import { CASHFLOWS, POSITIONS, SNAPSHOTS } from './tokens';
import { ValuationService } from './valuation.service';

const KIND_ORDER = ['liquidity_pool', 'lending', 'yield', 'vault', 'staking', 'other'];

/** Read side: turns stored positions and cashflows into the dashboard's figures. */
@Injectable()
export class PortfolioService {
  constructor(
    @Inject(POSITIONS) private readonly positions: PositionRepository,
    @Inject(CASHFLOWS) private readonly cashflows: CashflowRepository,
    @Inject(SNAPSHOTS) private readonly snapshots: SnapshotRepository,
    @Inject(CLOCK) private readonly clock: Clock,
    private readonly valuation: ValuationService,
    private readonly fearGreed: FearGreedService,
    private readonly sync: SyncService,
  ) {}

  private async evaluate(records: PositionRecord[], byKey: Map<string, StoredCashflow[]>) {
    // Current prices of deposited tokens, for the "vs. HODL" comparison.
    const ids = new Set<string>();
    for (const r of records) {
      for (const c of effectiveCashflows(byKey.get(r.key) ?? [])) if (c.tokenId) ids.add(c.tokenId);
    }
    const prices = await this.valuation.currentPrices([...ids]);
    const now = this.clock.now();
    return records.map((record) => {
      const metrics = computePositionMetrics({
        valuation: { ...record, lending: record.details.lending },
        cashflows: byKey.get(record.key) ?? [],
        asOf: record.closedAt ? new Date(record.closedAt) : now,
        currentPrice: (id) => prices.get(id) ?? null,
      });
      return { record, metrics };
    });
  }

  private toDto(record: PositionRecord, metrics: PositionMetrics): PositionDto {
    const notes = [...record.details.notes];
    if (metrics.unpricedCashflows > 0) {
      notes.push(`${metrics.unpricedCashflows} cashflow(s) have no USD price yet and are left out.`);
    }
    return {
      id: record.id,
      key: record.key,
      source: record.source,
      protocol: record.protocol,
      chain: record.chain,
      kind: record.kind,
      name: record.name,
      walletAddress: record.walletAddress,
      status: record.status,
      entryDate: metrics.entryDate,
      entryStatus: metrics.entryStatus,
      investedUsd: metrics.investedUsd,
      assetsUsd: record.assetsUsd,
      debtUsd: record.debtUsd,
      netValueUsd: metrics.netValueUsd,
      pendingFeesUsd: record.pendingFeesUsd,
      claimedUsd: metrics.claimedUsd,
      netResultUsd: metrics.netResultUsd,
      hodlValueUsd: metrics.hodlValueUsd,
      vsHodlUsd: metrics.vsHodlUsd,
      returns: metrics.returns,
      lending: record.details.lending
        ? { ...record.details.lending, liquidationBuffer: metrics.liquidationBuffer }
        : null,
      supplied: record.details.supplied,
      borrowed: record.details.borrowed,
      rewards: record.details.rewards,
      meta: {
        inRange: record.details.inRange,
        expiry: record.details.expiry,
        url: record.details.url,
        notes,
      },
      updatedAt: record.lastSeenAt,
      stale: record.stale,
    };
  }

  private groupCashflows() {
    const byKey = new Map<string, StoredCashflow[]>();
    for (const c of this.cashflows.all()) {
      const list = byKey.get(c.positionKey) ?? [];
      list.push(c);
      byKey.set(c.positionKey, list);
    }
    return byKey;
  }

  async portfolio(): Promise<PortfolioResponseDto> {
    const byKey = this.groupCashflows();
    const evaluated = await this.evaluate(this.positions.list(), byKey);
    const open = evaluated.filter((e) => e.record.status === 'open');
    const summary = summarizePortfolio(
      open.map((e) => ({
        kind: e.record.kind,
        debtUsd: e.record.debtUsd,
        pendingFeesUsd: e.record.pendingFeesUsd,
        healthFactor: e.record.details.lending?.healthFactor ?? null,
        metrics: e.metrics,
      })),
      this.clock.now(),
    );
    const positions = evaluated
      .map((e) => this.toDto(e.record, e.metrics))
      .sort(
        (a, b) =>
          (a.status === b.status ? 0 : a.status === 'open' ? -1 : 1) ||
          KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) ||
          b.netValueUsd + b.pendingFeesUsd - (a.netValueUsd + a.pendingFeesUsd),
      );
    return {
      generatedAt: this.clock.now().toISOString(),
      summary,
      positions,
      fearGreed: await this.fearGreed.get(),
      sync: this.sync.status(),
    };
  }

  async position(id: string, historyDays = 90): Promise<PositionDetailDto> {
    const record = this.positions.byId(id);
    if (!record) throw new NotFoundException('Position not found');
    const cashflows = this.cashflows.forPosition(record.key);
    const [evaluated] = await this.evaluate([record], new Map([[record.key, cashflows]]));
    const since = new Date(this.clock.now().getTime() - historyDays * 86_400_000).toISOString();
    return {
      ...this.toDto(record, evaluated!.metrics),
      cashflows: cashflows.map(
        (c): CashflowDto => ({
          id: c.id,
          positionId: record.id,
          date: c.date,
          type: c.type,
          tokenId: c.tokenId,
          symbol: c.symbol,
          amount: c.amount,
          usdValue: c.usdValue,
          origin: c.origin,
          note: c.note,
        }),
      ),
      history: this.snapshots.forPosition(record.key, since).map((s) => ({
        ts: s.ts,
        netValueUsd: s.assets_usd - s.debt_usd,
        pendingFeesUsd: s.pending_fees_usd,
      })),
    };
  }

  /** Portfolio value per sync run, with the capital invested at that moment. */
  history(days = 30): PortfolioHistoryPointDto[] {
    const since = new Date(this.clock.now().getTime() - days * 86_400_000).toISOString();
    const effective = new Map<string, StoredCashflow[]>();
    for (const [key, list] of this.groupCashflows()) {
      effective.set(key, effectiveCashflows(list) as StoredCashflow[]);
    }
    const runs = new Map<number, { ts: string; value: number; keys: Set<string> }>();
    for (const s of this.snapshots.since(since)) {
      const run = runs.get(s.run_id) ?? { ts: s.ts, value: 0, keys: new Set<string>() };
      run.value += s.assets_usd - s.debt_usd + s.pending_fees_usd;
      run.keys.add(s.position_key);
      if (s.ts < run.ts) run.ts = s.ts;
      runs.set(s.run_id, run);
    }
    return [...runs.values()]
      .sort((a, b) => a.ts.localeCompare(b.ts))
      .map((run) => {
        const at = new Date(run.ts);
        let invested = 0;
        for (const key of run.keys) {
          for (const c of effective.get(key) ?? []) {
            if (c.usdValue === null || parseFlowDate(c.date) > at) continue;
            if (c.type === 'deposit' || c.type === 'repay') invested += c.usdValue;
            if (c.type === 'withdraw' || c.type === 'borrow') invested -= c.usdValue;
          }
        }
        return { ts: run.ts, currentValueUsd: run.value, investedUsd: invested };
      });
  }
}
