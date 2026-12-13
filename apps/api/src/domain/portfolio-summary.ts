import type { KindBreakdownDto, PortfolioSummaryDto, PositionKind } from '@cpa/shared';
import type { PositionMetrics } from './position-metrics';
import { compound, type DatedAmount, xirr } from './returns';

export interface SummaryInput {
  kind: PositionKind;
  debtUsd: number;
  pendingFeesUsd: number;
  healthFactor: number | null;
  metrics: PositionMetrics;
}

/**
 * Portfolio totals over open positions.
 * Invested capital, net result and returns only count positions with entry data;
 * current value counts every open position.
 */
export function summarizePortfolio(positions: SummaryInput[], asOf: Date): PortfolioSummaryDto {
  const withEntry = positions.filter((p) => p.metrics.investedUsd !== null);

  const investedUsd = withEntry.reduce((acc, p) => acc + (p.metrics.investedUsd ?? 0), 0);
  const netResultUsd = withEntry.reduce((acc, p) => acc + (p.metrics.netResultUsd ?? 0), 0);
  const currentValueUsd = positions.reduce((acc, p) => acc + p.metrics.equityUsd, 0);

  // Money-weighted: every position's flows plus the combined terminal value.
  const flows: DatedAmount[] = withEntry.flatMap((p) => p.metrics.flows);
  const terminal = withEntry.reduce((acc, p) => acc + p.metrics.equityUsd, 0);
  const portfolioIrr = withEntry.length > 0 ? xirr([...flows, { at: asOf, amount: terminal }]) : null;

  // Fallback: capital-weighted average of position APYs that are meaningful.
  const reliable = withEntry.filter(
    (p) =>
      p.metrics.returns.annualizedReliable &&
      p.metrics.returns.annualReturn !== null &&
      (p.metrics.investedUsd ?? 0) > 0,
  );
  const weight = reliable.reduce((acc, p) => acc + (p.metrics.investedUsd ?? 0), 0);
  const capitalWeighted =
    weight > 0
      ? reliable.reduce(
          (acc, p) => acc + (p.metrics.investedUsd ?? 0) * (p.metrics.returns.annualReturn ?? 0),
          0,
        ) / weight
      : null;

  const oldestDays = withEntry.reduce(
    (max, p) => Math.max(max, p.metrics.returns.daysHeld ?? 0),
    0,
  );
  const useIrr = portfolioIrr !== null && oldestDays >= 7;
  const annualReturn = useIrr ? portfolioIrr : capitalWeighted;
  const annualMethod = useIrr ? 'xirr' : capitalWeighted !== null ? 'capital_weighted' : null;

  const byKind = new Map<PositionKind, KindBreakdownDto>();
  for (const p of positions) {
    const row = byKind.get(p.kind) ?? {
      kind: p.kind,
      count: 0,
      investedUsd: 0,
      netValueUsd: 0,
      netResultUsd: 0,
    };
    row.count += 1;
    row.investedUsd += p.metrics.investedUsd ?? 0;
    row.netValueUsd += p.metrics.equityUsd;
    row.netResultUsd += p.metrics.netResultUsd ?? 0;
    byKind.set(p.kind, row);
  }

  const healthFactors = positions
    .map((p) => p.healthFactor)
    .filter((h): h is number => h !== null && Number.isFinite(h) && h > 0);

  return {
    investedUsd,
    currentValueUsd,
    netResultUsd,
    pendingFeesUsd: positions.reduce((acc, p) => acc + p.pendingFeesUsd, 0),
    debtUsd: positions.reduce((acc, p) => acc + p.debtUsd, 0),
    roi: investedUsd > 0 ? netResultUsd / investedUsd : null,
    monthlyReturn: annualReturn === null ? null : compound(annualReturn, 365, 30),
    annualReturn,
    annualMethod,
    capitalWeightedAnnualReturn: capitalWeighted,
    positionsCount: positions.length,
    needsEntryDataCount: positions.filter((p) => p.metrics.entryStatus === 'needs_entry_data')
      .length,
    lowestHealthFactor: healthFactors.length > 0 ? Math.min(...healthFactors) : null,
    byKind: [...byKind.values()].sort((a, b) => b.netValueUsd - a.netValueUsd),
  };
}
