import { z } from 'zod';
import type { LendingStats, PositionObservation, TokenAmount } from '../../../domain/model';

const num = z.coerce.number();
/** Kamino sends "NaN" for ratios that are undefined (e.g. LTV without collateral). */
const ratio = z.union([z.string(), z.number(), z.null()]).transform((v) => {
  const n = v === null ? Number.NaN : Number(v);
  return Number.isFinite(n) ? n : null;
});
const EMPTY_RESERVE = '11111111111111111111111111111111';

export const marketsSchema = z.array(
  z.object({ name: z.string(), lendingMarket: z.string(), isVisibleInUi: z.boolean().optional() }).loose(),
);

export const reservesSchema = z.array(
  z
    .object({
      reserve: z.string(),
      liquidityToken: z.string(),
      liquidityTokenMint: z.string(),
      supplyApy: num,
      borrowApy: num,
    })
    .loose(),
);

const obligationDeposit = z
  .object({ depositReserve: z.string(), marketValueSf: z.string() })
  .loose();
const obligationBorrow = z
  .object({ borrowReserve: z.string(), marketValueSf: z.string() })
  .loose();

export const obligationSchema = z
    .object({
      obligationAddress: z.string(),
      humanTag: z.string().nullable().optional(),
      state: z
        .object({
          deposits: z.array(obligationDeposit),
          borrows: z.array(obligationBorrow),
        })
        .loose(),
      refreshedStats: z
        .object({
          userTotalDeposit: num,
          userTotalBorrow: num,
          borrowLiquidationLimit: ratio,
          liquidationLtv: ratio,
          loanToValue: ratio,
          leverage: ratio,
        })
        .loose(),
    })
    .loose();

/** Items are parsed one by one (see KaminoSource), so one odd obligation cannot hide the rest. */
export const obligationsSchema = z.array(obligationSchema);

const transaction = z
  .object({ createdOn: z.string(), transactionDisplayName: z.string().optional() })
  .loose();

export const userTransactionsSchema = z.array(
  z
    .object({
      market: z.string(),
      obligations: z.record(z.string(), z.array(transaction)).default({}),
    })
    .loose(),
);

export const pnlSchema = z
  .object({
    usd: num.nullable().optional(),
    invested: z.object({ usd: num }).loose().optional(),
    status: z.string().optional(),
  })
  .loose();

/** One page of `/v3/kamino-market/users/{wallet}/transaction-history`; items are parsed one by one. */
export const historyPageSchema = z
  .object({ transactions: z.array(z.unknown()), paginationToken: z.string().nullish() })
  .loose();

export const historyItemSchema = z
  .object({
    kind: z.string(),
    obligation: z.string().optional(),
    createdOn: z.string(),
    transactionDisplayName: z.string(),
    transactionSignature: z.string().optional(),
    liquidityToken: z.string().optional(),
    liquidityTokenMint: z.string().optional(),
    liquidityTokenAmount: num.optional(),
    liquidityUsdValue: num.optional(),
    isLiquidationWithdrawal: z.boolean().optional(),
  })
  .loose();

export type KaminoHistoryItem = z.infer<typeof historyItemSchema>;

const LEG_TYPES: Record<string, 'deposit' | 'withdraw' | 'borrow' | 'repay' | null> = {
  deposit: 'deposit',
  withdraw: 'withdraw',
  borrow: 'borrow',
  repay: 'repay',
  create: null,
};

export interface KaminoReplay {
  cashflows: NonNullable<PositionObservation['entry']>['cashflows'];
  liquidations: string[];
}

/**
 * Turns an obligation's history into dated cashflows, valued in USD at the time by Kamino.
 * Liquidations are left out: the liquidator, not the user, moved that collateral and debt, and
 * the loss already shows in the position's value. Returns null when a leg is of a kind this
 * code does not know, or when the replay disagrees with the invested capital Kamino computes
 * itself (Multiply loops and flash loans make raw legs misleading): then the caller falls back
 * to Kamino's figure as a single deposit.
 */
export function replayObligation(
  items: KaminoHistoryItem[],
  kaminoInvestedUsd: number | null,
): KaminoReplay | null {
  const liquidated = new Set(
    items.filter((i) => i.isLiquidationWithdrawal && i.transactionSignature).map((i) => i.transactionSignature!),
  );
  const cashflows: KaminoReplay['cashflows'] = [];
  const liquidations = new Set<string>();
  for (const item of [...items].sort((a, b) => a.createdOn.localeCompare(b.createdOn))) {
    const name = item.transactionDisplayName.toLowerCase();
    if (!(name in LEG_TYPES)) return null;
    const type = LEG_TYPES[name];
    if (!type) continue;
    if (item.isLiquidationWithdrawal || (item.transactionSignature && liquidated.has(item.transactionSignature))) {
      liquidations.add(item.createdOn.slice(0, 10));
      continue;
    }
    if (item.liquidityUsdValue === undefined) return null;
    cashflows.push({
      date: item.createdOn,
      type,
      tokenId: item.liquidityTokenMint ? `solana:${item.liquidityTokenMint}` : null,
      symbol: item.liquidityToken ?? null,
      amount: item.liquidityTokenAmount ?? null,
      usdValue: item.liquidityUsdValue,
      note: null,
    });
  }
  if (cashflows.length === 0) return null;
  const sign = { deposit: 1, repay: 1, withdraw: -1, borrow: -1, claim: 0 } as const;
  const invested = cashflows.reduce((acc, c) => acc + sign[c.type] * (c.usdValue ?? 0), 0);
  if (kaminoInvestedUsd !== null) {
    const tolerance = Math.max(1, Math.abs(kaminoInvestedUsd) * 0.02);
    if (Math.abs(invested - kaminoInvestedUsd) > tolerance) return null;
  }
  return { cashflows, liquidations: [...liquidations] };
}

export type KaminoObligation = z.infer<typeof obligationSchema>;
export type KaminoReserve = z.infer<typeof reservesSchema>[number];
export type KaminoUserTransactions = z.infer<typeof userTransactionsSchema>;
export type KaminoPnl = z.infer<typeof pnlSchema>;

/** Markets and obligations the wallet has ever touched, with each obligation's first transaction. */
export function touchedObligations(txs: KaminoUserTransactions) {
  const result = new Map<string, Map<string, string>>();
  for (const entry of txs) {
    const byObligation = result.get(entry.market) ?? new Map<string, string>();
    for (const [obligation, list] of Object.entries(entry.obligations)) {
      const first = list.map((t) => t.createdOn).sort()[0];
      if (first) byObligation.set(obligation, first);
    }
    result.set(entry.market, byObligation);
  }
  return result;
}

/**
 * Splits a USD total across slots in proportion to their on-chain market value.
 * Kamino stores values as 60-bit fixed-point ("Sf") numbers; only their ratios matter here.
 */
function splitBySf(slots: { reserve: string; sf: string }[], totalUsd: number) {
  const weights = slots.map((s) => {
    try {
      return Number(BigInt(s.sf) >> 30n);
    } catch {
      return 0;
    }
  });
  const sum = weights.reduce((a, b) => a + b, 0);
  return slots.map((s, i) => ({
    reserve: s.reserve,
    usd: sum > 0 ? (totalUsd * weights[i]!) / sum : totalUsd / slots.length,
  }));
}

function tokens(
  slots: { reserve: string; sf: string }[],
  totalUsd: number,
  reserves: Map<string, KaminoReserve>,
  apyField: 'supplyApy' | 'borrowApy',
): (TokenAmount & { apy: number | null })[] {
  const used = slots.filter((s) => s.reserve !== EMPTY_RESERVE);
  if (used.length === 0 || totalUsd <= 0) return [];
  return splitBySf(used, totalUsd).map(({ reserve, usd }) => {
    const r = reserves.get(reserve);
    return {
      symbol: r?.liquidityToken ?? reserve.slice(0, 4),
      tokenId: r ? `solana:${r.liquidityTokenMint}` : null,
      amount: null,
      priceUsd: null,
      valueUsd: usd,
      apy: r ? r[apyField] : null,
    };
  });
}

function weighted(rows: { usd: number; apy: number | null }[]): number | null {
  const valid = rows.filter((r) => r.apy !== null);
  const total = valid.reduce((acc, r) => acc + r.usd, 0);
  return total > 0 ? valid.reduce((acc, r) => acc + r.usd * (r.apy ?? 0), 0) / total : null;
}

export function mapKaminoObligation(input: {
  obligation: KaminoObligation;
  marketAddress: string;
  marketName: string;
  reserves: Map<string, KaminoReserve>;
  wallet: string;
  firstTxAt: string | null;
  pnl: KaminoPnl | null;
  /** The obligation's own transactions, from the wallet's history (null when unavailable). */
  history?: KaminoHistoryItem[] | null;
}): PositionObservation {
  const { obligation: o, reserves } = input;
  const stats = o.refreshedStats;
  const supplied = tokens(
    o.state.deposits.map((d) => ({ reserve: d.depositReserve, sf: d.marketValueSf })),
    stats.userTotalDeposit,
    reserves,
    'supplyApy',
  );
  const borrowed = tokens(
    o.state.borrows.map((b) => ({ reserve: b.borrowReserve, sf: b.marketValueSf })),
    stats.userTotalBorrow,
    reserves,
    'borrowApy',
  );

  const supplyApy = weighted(supplied.map((t) => ({ usd: t.valueUsd ?? 0, apy: t.apy })));
  const borrowApy = weighted(borrowed.map((t) => ({ usd: t.valueUsd ?? 0, apy: t.apy })));
  const equity = stats.userTotalDeposit - stats.userTotalBorrow;
  const lending: LendingStats = {
    // Liquidation starts when debt reaches the liquidation limit, so limit / debt plays the
    // role of Aave's health factor (1.0 = liquidatable).
    healthFactor:
      stats.userTotalBorrow > 0 && stats.borrowLiquidationLimit !== null
        ? stats.borrowLiquidationLimit / stats.userTotalBorrow
        : null,
    ltv: stats.userTotalBorrow > 0 ? stats.loanToValue : 0,
    liquidationLtv: stats.liquidationLtv || null,
    supplyApy,
    borrowApy,
    netApy:
      equity > 0 && supplyApy !== null
        ? (supplyApy * stats.userTotalDeposit - (borrowApy ?? 0) * stats.userTotalBorrow) / equity
        : null,
    leverage: stats.leverage,
  };

  const tag = o.humanTag && o.humanTag !== 'Vanilla' ? o.humanTag : null;
  const symbols = (list: TokenAmount[]) => list.map((t) => t.symbol).join(' + ');
  const strip = (list: (TokenAmount & { apy: number | null })[]): TokenAmount[] =>
    list.map(({ apy: _apy, ...t }) => t);

  const notes: string[] = [`Market: ${input.marketName}`, `Obligation ${o.obligationAddress}`];
  if (input.pnl?.usd !== null && input.pnl?.usd !== undefined) {
    notes.push(`Kamino-reported PnL: ${input.pnl.usd.toFixed(2)} USD`);
  }

  const invested = input.pnl?.invested?.usd;
  const replay = input.history?.length ? replayObligation(input.history, invested ?? null) : null;
  for (const day of replay?.liquidations ?? []) notes.push(`Partly liquidated on ${day}`);
  return {
    source: 'kamino',
    externalId: o.obligationAddress,
    protocol: tag ? `Kamino ${tag}` : 'Kamino Lend',
    chain: 'solana',
    kind: 'lending',
    name: `${symbols(supplied) || '—'}${borrowed.length ? ` → ${symbols(borrowed)}` : ''}`,
    walletAddress: input.wallet,
    assetsUsd: stats.userTotalDeposit,
    debtUsd: stats.userTotalBorrow,
    pendingFeesUsd: 0,
    supplied: strip(supplied),
    borrowed: strip(borrowed),
    rewards: [],
    lending,
    inRange: null,
    expiry: null,
    url: `https://app.kamino.finance/lending/obligation/${o.obligationAddress}?market=${input.marketAddress}`,
    notes,
    // Each deposit, borrow and repay at its own date, when they add up to the invested capital
    // Kamino computes itself; otherwise Kamino's figure as one deposit at the first transaction
    // (it nets out Multiply loops and flash loans, which raw legs would double count).
    entry: replay
      ? { cashflows: replay.cashflows }
      : input.firstTxAt && invested !== undefined && invested > 0
        ? {
            cashflows: [
              {
                date: input.firstTxAt,
                type: 'deposit',
                tokenId: null,
                symbol: null,
                amount: null,
                usdValue: invested,
                note: 'Invested capital reported by Kamino',
              },
            ],
          }
        : null,
  };
}

