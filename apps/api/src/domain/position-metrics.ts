import type { EntryStatus, ReturnsDto } from '@cpa/shared';
import type { Cashflow, LendingStats } from './model';
import {
  compound,
  type DatedAmount,
  daysBetween,
  MIN_DAYS_FOR_ANNUALIZING,
  scaleSimple,
  xirr,
} from './returns';

export interface PositionValuation {
  assetsUsd: number;
  debtUsd: number;
  pendingFeesUsd: number;
  lending: LendingStats | null;
}

export interface PositionMetrics {
  entryDate: string | null;
  entryStatus: EntryStatus;
  investedUsd: number | null;
  claimedUsd: number;
  netValueUsd: number;
  /** Net value + pending fees: what the position is worth if closed now. */
  equityUsd: number;
  netResultUsd: number | null;
  hodlValueUsd: number | null;
  vsHodlUsd: number | null;
  liquidationBuffer: number | null;
  returns: ReturnsDto;
  /** Investor-side cashflows, without the terminal value. */
  flows: DatedAmount[];
  /** Cashflows that could not be valued in USD and were left out. */
  unpricedCashflows: number;
}

/** Signs from the investor's wallet: money into the position is negative. */
const WALLET_SIGN: Record<Cashflow['type'], number> = {
  deposit: -1,
  repay: -1,
  withdraw: 1,
  borrow: 1,
  claim: 1,
};

export function parseFlowDate(date: string): Date {
  return new Date(date.length === 10 ? `${date}T00:00:00Z` : date);
}

/** Entered entry data (manual or positions.yaml) replaces what was detected automatically. */
export function effectiveCashflows(all: Cashflow[]): Cashflow[] {
  const entered = all.filter((c) => c.origin !== 'auto');
  return entered.length > 0 ? entered : all.filter((c) => c.origin === 'auto');
}

export function entryStatusOf(effective: Cashflow[]): EntryStatus {
  if (effective.length === 0) return 'needs_entry_data';
  return effective.some((c) => c.origin === 'auto') ? 'auto' : 'complete';
}

export const emptyReturns = (): ReturnsDto => ({
  daysHeld: null,
  roi: null,
  monthlyReturn: null,
  monthlyReturnSimple: null,
  annualReturn: null,
  annualReturnSimple: null,
  xirr: null,
  annualizedReliable: false,
});

function liquidationBuffer(lending: LendingStats | null): number | null {
  if (!lending) return null;
  if (lending.ltv !== null && lending.liquidationLtv && lending.liquidationLtv > 0) {
    return 1 - lending.ltv / lending.liquidationLtv;
  }
  if (lending.healthFactor !== null && lending.healthFactor > 0) {
    return 1 - 1 / lending.healthFactor;
  }
  return null;
}

/**
 * Value of the deposited tokens at today's prices (deposits minus withdrawals, by token).
 * Null unless every deposit and withdrawal names a token, an amount and a current price.
 */
function hodlValue(
  cashflows: Cashflow[],
  currentPrice: (tokenId: string) => number | null,
): number | null {
  const capital = cashflows.filter((c) => c.type === 'deposit' || c.type === 'withdraw');
  if (capital.length === 0) return null;
  let total = 0;
  for (const c of capital) {
    if (!c.tokenId || c.amount === null) return null;
    const price = currentPrice(c.tokenId);
    if (price === null) return null;
    total += (c.type === 'deposit' ? 1 : -1) * c.amount * price;
  }
  return total;
}

export function computePositionMetrics(input: {
  valuation: PositionValuation;
  cashflows: Cashflow[];
  asOf: Date;
  currentPrice: (tokenId: string) => number | null;
}): PositionMetrics {
  const { valuation, asOf } = input;
  const effective = effectiveCashflows(input.cashflows);
  const netValueUsd = valuation.assetsUsd - valuation.debtUsd;
  const equityUsd = netValueUsd + valuation.pendingFeesUsd;
  const buffer = liquidationBuffer(valuation.lending);

  const priced = effective.filter((c) => c.usdValue !== null && Number.isFinite(c.usdValue));
  const claimedUsd = priced
    .filter((c) => c.type === 'claim')
    .reduce((acc, c) => acc + (c.usdValue ?? 0), 0);

  const base: PositionMetrics = {
    entryDate: null,
    entryStatus: entryStatusOf(effective),
    investedUsd: null,
    claimedUsd,
    netValueUsd,
    equityUsd,
    netResultUsd: null,
    hodlValueUsd: null,
    vsHodlUsd: null,
    liquidationBuffer: buffer,
    returns: emptyReturns(),
    flows: [],
    unpricedCashflows: effective.length - priced.length,
  };
  if (effective.length === 0) return base;

  const entry = effective
    .map((c) => parseFlowDate(c.date))
    .reduce((min, d) => (d < min ? d : min));
  base.entryDate = entry.toISOString().slice(0, 10);
  if (priced.length === 0) return base;

  let capitalIn = 0;
  let capitalOut = 0;
  for (const c of priced) {
    const usd = c.usdValue ?? 0;
    if (c.type === 'deposit' || c.type === 'repay') capitalIn += usd;
    if (c.type === 'withdraw' || c.type === 'borrow') capitalOut += usd;
  }
  const investedUsd = capitalIn - capitalOut;
  const netResultUsd = equityUsd + claimedUsd - investedUsd;

  // ROI base: net capital still invested; if withdrawals exceed deposits, the gross capital put in.
  const roiBase = investedUsd > 0 ? investedUsd : capitalIn;
  const roi = roiBase > 0 ? netResultUsd / roiBase : null;

  const days = Math.max(daysBetween(entry, asOf), 1 / 24);
  const flows: DatedAmount[] = priced.map((c) => ({
    at: parseFlowDate(c.date),
    amount: WALLET_SIGN[c.type] * (c.usdValue ?? 0),
  }));
  const irr = xirr([...flows, { at: asOf, amount: equityUsd }]);

  const hodl = hodlValue(effective, input.currentPrice);

  return {
    ...base,
    investedUsd,
    netResultUsd,
    hodlValueUsd: hodl,
    vsHodlUsd: hodl === null ? null : equityUsd + claimedUsd - hodl,
    flows,
    returns: {
      daysHeld: days,
      roi,
      monthlyReturn: roi === null ? null : compound(roi, days, 30),
      monthlyReturnSimple: roi === null ? null : scaleSimple(roi, days, 30),
      annualReturn: roi === null ? null : compound(roi, days, 365),
      annualReturnSimple: roi === null ? null : scaleSimple(roi, days, 365),
      xirr: irr,
      annualizedReliable: days >= MIN_DAYS_FOR_ANNUALIZING,
    },
  };
}
