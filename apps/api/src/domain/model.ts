import type {
  CashflowOrigin,
  CashflowType,
  PositionKind,
  SourceId,
  WalletChain,
} from '@cpa/shared';

export interface Wallet {
  id: string;
  chain: WalletChain;
  address: string;
  label: string | null;
}

export interface TokenAmount {
  symbol: string;
  /** DefiLlama price id (`coingecko:<id>`, `<chain>:<address>`), when known. */
  tokenId: string | null;
  /** Null when the source reports only a USD value. */
  amount: number | null;
  priceUsd: number | null;
  valueUsd: number | null;
}

export interface LendingStats {
  healthFactor: number | null;
  ltv: number | null;
  liquidationLtv: number | null;
  supplyApy: number | null;
  borrowApy: number | null;
  netApy: number | null;
  leverage: number | null;
}

export interface Cashflow {
  date: string;
  type: CashflowType;
  tokenId: string | null;
  symbol: string | null;
  amount: number | null;
  usdValue: number | null;
  origin: CashflowOrigin;
  note: string | null;
}

/** What a source reports about one position on one sync. */
export interface PositionObservation {
  source: SourceId;
  /** Unique within the source and chain. */
  externalId: string;
  protocol: string;
  chain: string;
  kind: PositionKind;
  name: string;
  walletAddress: string;
  assetsUsd: number;
  debtUsd: number;
  pendingFeesUsd: number;
  supplied: TokenAmount[];
  borrowed: TokenAmount[];
  rewards: TokenAmount[];
  lending: LendingStats | null;
  inRange: boolean | null;
  expiry: string | null;
  url: string | null;
  notes: string[];
  /** Entry data found in the protocol's history, if any. */
  entry: { cashflows: Omit<Cashflow, 'origin'>[] } | null;
}

export const positionKey = (o: Pick<PositionObservation, 'source' | 'chain' | 'externalId'>) =>
  `${o.source}:${o.chain}:${o.externalId}`;

export const emptyLending = (): LendingStats => ({
  healthFactor: null,
  ltv: null,
  liquidationLtv: null,
  supplyApy: null,
  borrowApy: null,
  netApy: null,
  leverage: null,
});

export const sumValue = (tokens: TokenAmount[]) =>
  tokens.reduce((acc, t) => acc + (t.valueUsd ?? 0), 0);
