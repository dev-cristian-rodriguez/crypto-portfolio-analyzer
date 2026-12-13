import type { Cashflow } from './model';
import { computePositionMetrics } from './position-metrics';
import { summarizePortfolio } from './portfolio-summary';

const asOf = new Date('2026-07-01T00:00:00Z');

const position = (input: {
  kind?: 'liquidity_pool' | 'lending';
  assets: number;
  debt?: number;
  pending?: number;
  health?: number | null;
  flows: Partial<Cashflow>[];
}) => {
  const valuation = {
    assetsUsd: input.assets,
    debtUsd: input.debt ?? 0,
    pendingFeesUsd: input.pending ?? 0,
    lending: null,
  };
  return {
    kind: input.kind ?? 'liquidity_pool',
    debtUsd: valuation.debtUsd,
    pendingFeesUsd: valuation.pendingFeesUsd,
    healthFactor: input.health ?? null,
    metrics: computePositionMetrics({
      valuation,
      cashflows: input.flows.map((f) => ({
        date: '2026-01-01',
        type: 'deposit',
        tokenId: null,
        symbol: null,
        amount: null,
        usdValue: null,
        origin: 'manual',
        note: null,
        ...f,
      })),
      asOf,
      currentPrice: () => null,
    }),
  };
};

describe('summarizePortfolio', () => {
  it('adds up capital, value and result across positions', () => {
    const summary = summarizePortfolio(
      [
        position({ assets: 10_500, pending: 100, flows: [{ usdValue: 10_000 }] }),
        position({
          kind: 'lending',
          assets: 8_000,
          debt: 3_000,
          health: 1.8,
          flows: [{ usdValue: 7_500 }, { type: 'borrow', usdValue: 3_000 }],
        }),
        // No entry data: counted in value, not in invested or result.
        position({ assets: 2_000, flows: [] }),
      ],
      asOf,
    );
    expect(summary.investedUsd).toBe(14_500);
    expect(summary.currentValueUsd).toBe(10_600 + 5_000 + 2_000);
    expect(summary.netResultUsd).toBeCloseTo(600 + 500, 8);
    expect(summary.roi).toBeCloseTo(1_100 / 14_500, 10);
    expect(summary.debtUsd).toBe(3_000);
    expect(summary.pendingFeesUsd).toBe(100);
    expect(summary.needsEntryDataCount).toBe(1);
    expect(summary.lowestHealthFactor).toBe(1.8);
    expect(summary.annualMethod).toBe('xirr');
    expect(summary.annualReturn).not.toBeNull();
    expect(summary.monthlyReturn).toBeCloseTo(Math.pow(1 + summary.annualReturn!, 30 / 365) - 1, 10);
    expect(summary.byKind.map((k) => k.kind).sort()).toEqual(['lending', 'liquidity_pool']);
  });

  it('matches the single-position APY when there is one position', () => {
    const p = position({ assets: 11_000, flows: [{ usdValue: 10_000 }] });
    const summary = summarizePortfolio([p], asOf);
    expect(summary.annualReturn!).toBeCloseTo(p.metrics.returns.annualReturn!, 4);
  });

  it('is empty without positions', () => {
    const summary = summarizePortfolio([], asOf);
    expect(summary.investedUsd).toBe(0);
    expect(summary.roi).toBeNull();
    expect(summary.annualReturn).toBeNull();
    expect(summary.annualMethod).toBeNull();
    expect(summary.lowestHealthFactor).toBeNull();
  });
});
