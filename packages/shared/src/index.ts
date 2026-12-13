/**
 * API contract between @cpa/api and @cpa/web.
 *
 * Conventions:
 * - Money is USD as a plain number.
 * - Rates (returns, APYs, LTVs) are fractions: 0.12 means 12 %.
 * - Dates are ISO-8601 strings. `*Date` fields are calendar days (YYYY-MM-DD),
 *   `*At` fields are instants.
 */

export type WalletChain = 'evm' | 'solana';

export type PositionKind = 'liquidity_pool' | 'lending' | 'yield' | 'vault' | 'staking' | 'other';

/** Where a position was discovered. `manual` = entered by hand (form or positions.yaml). */
export type SourceId = 'debank' | 'aave' | 'pendle' | 'kamino' | 'clmm' | 'tokens' | 'manual';

/**
 * Money moving between the wallet and a position.
 * - deposit / repay: money goes into the position (counts as capital in)
 * - withdraw / borrow: money comes out of the position (capital out)
 * - claim: fees or rewards collected (counts as profit)
 */
export type CashflowType = 'deposit' | 'withdraw' | 'borrow' | 'repay' | 'claim';

/** Where a cashflow came from. Manual and file entries replace auto-detected ones. */
export type CashflowOrigin = 'auto' | 'manual' | 'file';

/**
 * - complete: entry data was entered by hand
 * - auto: entry data was detected from the protocol's history
 * - needs_entry_data: no entry date or cost basis found; the user must provide it
 */
export type EntryStatus = 'complete' | 'auto' | 'needs_entry_data';

export interface TokenAmountDto {
  symbol: string;
  /** Price id, e.g. `coingecko:solana` or `ethereum:0xa0b8…`. */
  tokenId: string | null;
  /** Null when the source reports only a USD value. */
  amount: number | null;
  priceUsd: number | null;
  valueUsd: number | null;
}

export interface ReturnsDto {
  daysHeld: number | null;
  /** Net result / invested capital. */
  roi: number | null;
  /** ROI compounded to a 30-day month: (1 + roi)^(30 / days) - 1. */
  monthlyReturn: number | null;
  /** ROI × 30 / days. */
  monthlyReturnSimple: number | null;
  /** ROI compounded to a year (APY). */
  annualReturn: number | null;
  /** ROI × 365 / days (APR). */
  annualReturnSimple: number | null;
  /** Money-weighted annual return over the position's cashflows. */
  xirr: number | null;
  /** False when the holding period is too short for annualized figures to mean much. */
  annualizedReliable: boolean;
}

export interface LendingDto {
  healthFactor: number | null;
  /** Current loan-to-value (debt / collateral). */
  ltv: number | null;
  /** LTV at which the position gets liquidated. */
  liquidationLtv: number | null;
  /** How far collateral value can fall before liquidation: 1 - ltv / liquidationLtv. */
  liquidationBuffer: number | null;
  supplyApy: number | null;
  borrowApy: number | null;
  netApy: number | null;
  leverage: number | null;
}

export interface PositionMetaDto {
  /** Concentrated-liquidity range state, when the source reports it. */
  inRange: boolean | null;
  /** Maturity of fixed-term positions (Pendle PT/YT). */
  expiry: string | null;
  url: string | null;
  /** Extra source-specific details shown in the detail view. */
  notes: string[];
}

export interface PositionDto {
  id: string;
  /** Stable key: `<source>:<chain>:<externalId>` or the manual key. */
  key: string;
  source: SourceId;
  protocol: string;
  chain: string;
  kind: PositionKind;
  name: string;
  walletAddress: string | null;
  status: 'open' | 'closed';
  entryDate: string | null;
  entryStatus: EntryStatus;
  /** Net capital put in: deposits + repays - withdrawals - borrows (excludes claims). */
  investedUsd: number | null;
  assetsUsd: number;
  debtUsd: number;
  /** assets - debt. */
  netValueUsd: number;
  /** Unclaimed fees and rewards. */
  pendingFeesUsd: number;
  /** Fees and rewards already claimed. */
  claimedUsd: number;
  /** net value + pending + claimed + capital taken out - capital put in. */
  netResultUsd: number | null;
  /** What the deposited tokens would be worth today if simply held. */
  hodlValueUsd: number | null;
  /** (net value + pending + claimed) - hodl value. Negative means the position underperformed holding. */
  vsHodlUsd: number | null;
  returns: ReturnsDto;
  lending: LendingDto | null;
  supplied: TokenAmountDto[];
  borrowed: TokenAmountDto[];
  rewards: TokenAmountDto[];
  meta: PositionMetaDto;
  updatedAt: string | null;
  /** The last sync could not refresh this position; figures may be outdated. */
  stale: boolean;
}

export interface CashflowDto {
  id: string;
  positionId: string;
  date: string;
  type: CashflowType;
  tokenId: string | null;
  symbol: string | null;
  amount: number | null;
  usdValue: number | null;
  origin: CashflowOrigin;
  note: string | null;
}

export interface PositionHistoryPointDto {
  ts: string;
  netValueUsd: number;
  pendingFeesUsd: number;
}

export interface PositionDetailDto extends PositionDto {
  cashflows: CashflowDto[];
  history: PositionHistoryPointDto[];
}

export interface KindBreakdownDto {
  kind: PositionKind;
  count: number;
  investedUsd: number;
  netValueUsd: number;
  netResultUsd: number;
}

export interface PortfolioSummaryDto {
  /** Sum of invested capital over positions with entry data. */
  investedUsd: number;
  /** Net value + pending fees over all open positions. */
  currentValueUsd: number;
  netResultUsd: number;
  pendingFeesUsd: number;
  debtUsd: number;
  roi: number | null;
  monthlyReturn: number | null;
  annualReturn: number | null;
  /**
   * How annualReturn was computed: money-weighted (XIRR over all cashflows) when possible,
   * otherwise the capital-weighted average of position APYs.
   */
  annualMethod: 'xirr' | 'capital_weighted' | null;
  capitalWeightedAnnualReturn: number | null;
  positionsCount: number;
  needsEntryDataCount: number;
  /** Lowest health factor across lending positions: the one closest to liquidation. */
  lowestHealthFactor: number | null;
  byKind: KindBreakdownDto[];
}

export interface FearGreedPointDto {
  date: string;
  value: number;
}

export interface FearGreedDto {
  value: number;
  classification: string;
  updatedAt: string;
  nextUpdateInSeconds: number | null;
  history: FearGreedPointDto[];
}

export interface SourceStatusDto {
  source: SourceId;
  enabled: boolean;
  /** Why the source is disabled (e.g. missing API key) or why its last run failed. */
  message: string | null;
  ok: boolean | null;
  lastRunAt: string | null;
  positions: number;
}

export interface PositionsFileStatusDto {
  path: string;
  /** False when the file does not exist (it is optional). */
  found: boolean;
  loadedAt: string | null;
  /** Parse or validation error; the previous valid content stays in effect. */
  error: string | null;
}

export interface SyncStatusDto {
  running: boolean;
  lastRunAt: string | null;
  lastSuccessAt: string | null;
  nextRunAt: string | null;
  sources: SourceStatusDto[];
  positionsFile: PositionsFileStatusDto;
}

export interface PortfolioResponseDto {
  generatedAt: string;
  summary: PortfolioSummaryDto;
  positions: PositionDto[];
  fearGreed: FearGreedDto | null;
  sync: SyncStatusDto;
}

export interface PortfolioHistoryPointDto {
  ts: string;
  currentValueUsd: number;
  investedUsd: number;
}

export interface WalletDto {
  id: string;
  chain: WalletChain;
  address: string;
  label: string | null;
}

export interface WalletInput {
  chain: WalletChain;
  address: string;
  label?: string;
}

export interface CashflowInput {
  date: string;
  type: CashflowType;
  /** Price id (`coingecko:<id>` or `<chain>:<address>`). With `amount`, the USD value is priced on `date`. */
  tokenId?: string;
  amount?: number;
  /** USD value on the date. Overrides the priced value when given. */
  usdValue?: number;
  note?: string;
}

export interface TokenHoldingInput {
  tokenId: string;
  amount: number;
}

/** A position no adapter can read, valued from the token amounts you report. */
export interface ManualPositionInput {
  protocol: string;
  chain: string;
  kind: PositionKind;
  name: string;
  walletAddress?: string;
  cashflows: CashflowInput[];
  /** Current token amounts held in the position. */
  holdings?: TokenHoldingInput[];
  /** Current unclaimed fees, as token amounts… */
  pendingFees?: TokenHoldingInput[];
  /** …or as a USD figure. */
  pendingFeesUsd?: number;
  /** Current debt, for manual lending positions. */
  borrowed?: TokenHoldingInput[];
}

/** Entry data for a position that was detected automatically. Replaces auto-detected cashflows. */
export interface EntryDataInput {
  cashflows: CashflowInput[];
}

/** Server-sent event pushed on GET /api/stream. */
export type StreamEventDto =
  | { type: 'portfolio.updated'; at: string }
  | { type: 'sync.started'; at: string }
  | { type: 'sync.failed'; at: string; message: string }
  | { type: 'ping'; at: string };
