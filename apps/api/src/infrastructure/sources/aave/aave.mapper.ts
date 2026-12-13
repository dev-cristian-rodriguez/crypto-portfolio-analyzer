import { z } from 'zod';
import type { Cashflow, PositionObservation, TokenAmount } from '../../../domain/model';
import { llamaChainFromId } from '../chains';

const num = z.coerce.number();
const nullableNum = z.union([z.coerce.number(), z.null()]).optional();

const currency = z.object({ symbol: z.string(), address: z.string() }).loose();
const marketInfo = z
  .object({ name: z.string(), address: z.string(), chain: z.object({ chainId: z.number() }).loose() })
  .loose();
const tokenAmount = z
  .object({ amount: z.object({ value: num }).loose(), usd: num })
  .loose();
const percent = z.object({ value: num }).loose();

export const marketsSchema = z.object({
  data: z.object({ markets: z.array(marketInfo) }),
});

export const positionsSchema = z.object({
  data: z.object({
    userSupplies: z.array(
      z
        .object({
          market: marketInfo,
          currency,
          balance: tokenAmount,
          apy: percent,
          isCollateral: z.boolean(),
        })
        .loose(),
    ),
    userBorrows: z.array(
      z.object({ market: marketInfo, currency, debt: tokenAmount, apy: percent }).loose(),
    ),
  }),
});

export const marketStateSchema = z.object({
  data: z.object({
    userMarketState: z
      .object({
        healthFactor: nullableNum,
        totalCollateralBase: num,
        totalDebtBase: num,
        netAPY: percent.nullable().optional(),
        currentLiquidationThreshold: percent.nullable().optional(),
      })
      .loose(),
  }),
});

const txItem = z
  .object({
    __typename: z.string(),
    timestamp: z.string().optional(),
    txHash: z.string().optional(),
    amount: tokenAmount.optional(),
    reserve: z.object({ underlyingToken: currency }).loose().optional(),
  })
  .loose();

export const historySchema = z.object({
  data: z.object({
    userTransactionHistory: z.object({
      items: z.array(txItem),
      pageInfo: z.object({ next: z.string().nullable() }).loose(),
    }),
  }),
});

export type AavePositions = z.infer<typeof positionsSchema>['data'];
export type AaveMarketState = z.infer<typeof marketStateSchema>['data']['userMarketState'];
export type AaveHistoryItem = z.infer<typeof txItem>;

export const MARKETS_QUERY = `query Markets($chainIds: [ChainId!]!) {
  markets(request: { chainIds: $chainIds }) { name address chain { chainId } }
}`;

export const POSITIONS_QUERY = `query Positions($user: EvmAddress!, $markets: [MarketInput!]!) {
  userSupplies(request: { user: $user, markets: $markets }) {
    market { name address chain { chainId } }
    currency { symbol address }
    balance { amount { value } usd }
    apy { value }
    isCollateral
  }
  userBorrows(request: { user: $user, markets: $markets }) {
    market { name address chain { chainId } }
    currency { symbol address }
    debt { amount { value } usd }
    apy { value }
  }
}`;

export const MARKET_STATE_QUERY = `query State($user: EvmAddress!, $market: EvmAddress!, $chainId: ChainId!) {
  userMarketState(request: { user: $user, market: $market, chainId: $chainId }) {
    healthFactor totalCollateralBase totalDebtBase
    netAPY { value } currentLiquidationThreshold { value }
  }
}`;

const TX_FIELDS = 'timestamp txHash amount { amount { value } usd } reserve { underlyingToken { symbol address } }';

export const HISTORY_QUERY = `query History($user: EvmAddress!, $market: EvmAddress!, $chainId: ChainId!, $cursor: Cursor) {
  userTransactionHistory(request: { user: $user, market: $market, chainId: $chainId, pageSize: FIFTY, cursor: $cursor, orderBy: { date: ASC } }) {
    items {
      __typename
      ... on UserSupplyTransaction { ${TX_FIELDS} }
      ... on UserWithdrawTransaction { ${TX_FIELDS} }
      ... on UserBorrowTransaction { ${TX_FIELDS} }
      ... on UserRepayTransaction { ${TX_FIELDS} }
    }
    pageInfo { next }
  }
}`;

/** Only wallet-facing flows count. Liquidations and swaps move value inside the position. */
const CASHFLOW_TYPE: Record<string, Cashflow['type']> = {
  UserSupplyTransaction: 'deposit',
  UserWithdrawTransaction: 'withdraw',
  UserBorrowTransaction: 'borrow',
  UserRepayTransaction: 'repay',
};

export function mapAaveHistory(items: AaveHistoryItem[], chain: string): Omit<Cashflow, 'origin'>[] {
  const flows: Omit<Cashflow, 'origin'>[] = [];
  for (const item of items) {
    const type = CASHFLOW_TYPE[item.__typename];
    if (!type || !item.timestamp || !item.amount) continue;
    const token = item.reserve?.underlyingToken;
    flows.push({
      date: item.timestamp,
      type,
      tokenId: token ? `${chain}:${token.address.toLowerCase()}` : null,
      symbol: token?.symbol ?? null,
      amount: item.amount.amount.value,
      usdValue: item.amount.usd,
      note: item.txHash ? `tx ${item.txHash}` : null,
    });
  }
  return flows;
}

export interface AaveMarketGroup {
  marketName: string;
  marketAddress: string;
  chainId: number;
  supplies: AavePositions['userSupplies'];
  borrows: AavePositions['userBorrows'];
}

/** One lending position per Aave market (a market is one account with one health factor). */
export function groupByMarket(data: AavePositions): AaveMarketGroup[] {
  const groups = new Map<string, AaveMarketGroup>();
  const groupFor = (m: z.infer<typeof marketInfo>) => {
    const key = `${m.chain.chainId}:${m.address.toLowerCase()}`;
    let g = groups.get(key);
    if (!g) {
      g = {
        marketName: m.name,
        marketAddress: m.address,
        chainId: m.chain.chainId,
        supplies: [],
        borrows: [],
      };
      groups.set(key, g);
    }
    return g;
  };
  for (const s of data.userSupplies) if (s.balance.usd > 0.01) groupFor(s.market).supplies.push(s);
  for (const b of data.userBorrows) if (b.debt.usd > 0.01) groupFor(b.market).borrows.push(b);
  return [...groups.values()];
}

/** "AaveV3EthereumLido" → "Ethereum Lido". */
export function prettyMarketName(name: string): string {
  return name
    .replace(/^AaveV\d/, '')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .trim();
}

function weightedApy(rows: { usd: number; apy: number }[]): number | null {
  const total = rows.reduce((acc, r) => acc + r.usd, 0);
  return total > 0 ? rows.reduce((acc, r) => acc + r.usd * r.apy, 0) / total : null;
}

export function mapAaveMarket(
  group: AaveMarketGroup,
  state: AaveMarketState | null,
  wallet: string,
  history: Omit<Cashflow, 'origin'>[],
): PositionObservation {
  const chain = llamaChainFromId(group.chainId);
  const token = (
    c: z.infer<typeof currency>,
    amount: z.infer<typeof tokenAmount>,
  ): TokenAmount => ({
    symbol: c.symbol,
    tokenId: `${chain}:${c.address.toLowerCase()}`,
    amount: amount.amount.value,
    priceUsd: amount.amount.value > 0 ? amount.usd / amount.amount.value : null,
    valueUsd: amount.usd,
  });

  const supplied = group.supplies.map((s) => token(s.currency, s.balance));
  const borrowed = group.borrows.map((b) => token(b.currency, b.debt));
  const assetsUsd = supplied.reduce((acc, t) => acc + (t.valueUsd ?? 0), 0);
  const debtUsd = borrowed.reduce((acc, t) => acc + (t.valueUsd ?? 0), 0);

  const collateral = state?.totalCollateralBase ?? 0;
  const ltv = collateral > 0 ? (state?.totalDebtBase ?? 0) / collateral : null;
  const equity = assetsUsd - debtUsd;
  const symbols = (list: TokenAmount[]) => list.map((t) => t.symbol).join(' + ');

  return {
    source: 'aave',
    externalId: `${group.chainId}:${group.marketAddress.toLowerCase()}`,
    protocol: 'Aave v3',
    chain,
    kind: 'lending',
    name: `${prettyMarketName(group.marketName)}: ${symbols(supplied) || '—'}${borrowed.length ? ` → ${symbols(borrowed)}` : ''}`,
    walletAddress: wallet,
    assetsUsd,
    debtUsd,
    pendingFeesUsd: 0,
    supplied,
    borrowed,
    rewards: [],
    lending: {
      // Aave reports no health factor without debt; null means "no liquidation risk".
      healthFactor: debtUsd > 0 ? (state?.healthFactor ?? null) : null,
      ltv: debtUsd > 0 ? ltv : 0,
      liquidationLtv: state?.currentLiquidationThreshold?.value ?? null,
      supplyApy: weightedApy(group.supplies.map((s) => ({ usd: s.balance.usd, apy: s.apy.value }))),
      borrowApy: weightedApy(group.borrows.map((b) => ({ usd: b.debt.usd, apy: b.apy.value }))),
      netApy: state?.netAPY?.value ?? null,
      leverage: equity > 0 ? assetsUsd / equity : null,
    },
    inRange: null,
    expiry: null,
    url: 'https://app.aave.com/',
    notes: [],
    entry: history.length > 0 ? { cashflows: history } : null,
  };
}
