import { z } from 'zod';
import type { PositionObservation } from '../../../domain/model';
import { llamaChainFromId } from '../chains';

const num = z.coerce.number();
const side = z.object({ valuation: num, balance: z.string().optional() }).loose();

export const dashboardSchema = z.object({
  positions: z.array(
    z
      .object({
        chainId: z.number(),
        openPositions: z.array(
          z
            .object({ marketId: z.string(), pt: side.optional(), yt: side.optional(), lp: side.optional() })
            .loose(),
        ),
      })
      .loose(),
  ),
});

const token = z
  .object({
    symbol: z.string().optional(),
    simpleName: z.string().optional(),
    proSymbol: z.string().optional(),
    protocol: z.string().optional(),
  })
  .loose();

export const marketSchema = z
  .object({
    address: z.string(),
    expiry: z.string().optional(),
    pt: token.optional(),
    protocol: z.string().optional(),
  })
  .loose();

export const marketDataSchema = z
  .object({
    impliedApy: num.optional(),
    aggregatedApy: num.optional(),
    ytFloatingApy: num.optional(),
  })
  .loose();

const spent = z.object({ unit: num, spent_v2: z.object({ usd: num }).loose() }).loose();

export const pnlPositionsSchema = z.object({
  positions: z.array(
    z
      .object({
        market: z.string(),
        chainId: z.number(),
        ptData: spent.optional(),
        ytData: spent.optional(),
        lpData: spent.optional(),
      })
      .loose(),
  ),
});

export const transactionsSchema = z.object({
  results: z.array(
    z
      .object({
        timestamp: z.string(),
        ptData: spent.optional(),
        ytData: spent.optional(),
        lpData: spent.optional(),
      })
      .loose(),
  ),
});

export type PendleSide = 'pt' | 'yt' | 'lp';
export type PendleMarket = z.infer<typeof marketSchema>;
export type PendleMarketData = z.infer<typeof marketDataSchema>;
export type PendlePnlPosition = z.infer<typeof pnlPositionsSchema>['positions'][number];
export type PendleTransactions = z.infer<typeof transactionsSchema>['results'];

export interface PendleHolding {
  chainId: number;
  market: string;
  side: PendleSide;
  valueUsd: number;
}

/** Open PT, YT and LP holdings worth at least a cent, one entry per market and side. */
export function openHoldings(data: z.infer<typeof dashboardSchema>): PendleHolding[] {
  const holdings: PendleHolding[] = [];
  for (const chain of data.positions) {
    for (const p of chain.openPositions) {
      const market = p.marketId.includes('-') ? p.marketId.split('-')[1]! : p.marketId;
      for (const s of ['pt', 'yt', 'lp'] as const) {
        const value = p[s]?.valuation ?? 0;
        if (value >= 0.01) holdings.push({ chainId: chain.chainId, market: market.toLowerCase(), side: s, valueUsd: value });
      }
    }
  }
  return holdings;
}

const SIDE_DATA = { pt: 'ptData', yt: 'ytData', lp: 'lpData' } as const;

/** First transaction that moved units of this side of the market. */
export function firstTradeAt(txs: PendleTransactions, s: PendleSide): string | null {
  const field = SIDE_DATA[s];
  const touching = txs.filter((t) => (t[field]?.unit ?? 0) !== 0).map((t) => t.timestamp);
  const all = touching.length > 0 ? touching : txs.map((t) => t.timestamp);
  return all.sort()[0] ?? null;
}

function underlyingName(market: PendleMarket | null): string {
  const raw = market?.pt?.simpleName ?? market?.pt?.proSymbol ?? market?.pt?.symbol ?? 'Pendle market';
  return raw.replace(/^PT[\s-]/, '').trim();
}

export function mapPendleHolding(input: {
  holding: PendleHolding;
  market: PendleMarket | null;
  data: PendleMarketData | null;
  pnl: PendlePnlPosition | null;
  firstTradeAt: string | null;
  wallet: string;
}): PositionObservation {
  const { holding, market, data } = input;
  const label = { pt: 'PT', yt: 'YT', lp: 'LP' }[holding.side];
  const expiry = market?.expiry ?? null;
  const matured = expiry !== null && new Date(expiry).getTime() < Date.now();

  const notes: string[] = [];
  if (holding.side === 'pt' && data?.impliedApy !== undefined) {
    notes.push(`Fixed APY if held to maturity (implied): ${(data.impliedApy * 100).toFixed(2)} %`);
  }
  if (holding.side === 'lp' && data?.aggregatedApy !== undefined) {
    notes.push(`LP APY (aggregated): ${(data.aggregatedApy * 100).toFixed(2)} %`);
  }
  if (holding.side === 'yt' && data?.ytFloatingApy !== undefined) {
    notes.push(`YT floating APY: ${(data.ytFloatingApy * 100).toFixed(2)} %`);
  }
  if (matured) notes.push('Matured: redeem PT/YT or withdraw LP.');
  const protocol = market?.pt?.protocol ?? market?.protocol;
  if (protocol) notes.push(`Underlying protocol: ${protocol}`);
  notes.push('Pending PENDLE rewards and YT interest are not included; claim them on Pendle.');

  const spentUsd = input.pnl?.[SIDE_DATA[holding.side]]?.spent_v2.usd;
  return {
    source: 'pendle',
    externalId: `${holding.chainId}:${holding.market}:${holding.side}`,
    protocol: 'Pendle',
    chain: llamaChainFromId(holding.chainId),
    kind: 'yield',
    name: `${label} ${underlyingName(market)}${expiry ? ` · ${expiry.slice(0, 10)}` : ''}`,
    walletAddress: input.wallet,
    assetsUsd: holding.valueUsd,
    debtUsd: 0,
    pendingFeesUsd: 0,
    supplied: [{ symbol: `${label} ${underlyingName(market)}`, tokenId: null, amount: null, priceUsd: null, valueUsd: holding.valueUsd }],
    borrowed: [],
    rewards: [],
    lending: null,
    inRange: null,
    expiry,
    url: `https://app.pendle.finance/trade/markets/${holding.market}?chain=${llamaChainFromId(holding.chainId)}`,
    notes,
    // Pendle's PnL API reports the USD cost of the units still held.
    entry:
      input.firstTradeAt && spentUsd !== undefined && spentUsd > 0
        ? {
            cashflows: [
              {
                date: input.firstTradeAt,
                type: 'deposit',
                tokenId: null,
                symbol: null,
                amount: null,
                usdValue: spentUsd,
                note: 'Cost basis of current units, reported by Pendle',
              },
            ],
          }
        : null,
  };
}
