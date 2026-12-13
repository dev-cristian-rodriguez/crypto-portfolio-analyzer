import type { FearGreedDto, SourceId, WalletChain } from '@cpa/shared';
import type { PositionObservation, Wallet } from './model';

/** A protocol or aggregator that can list a wallet's positions. */
export interface PositionSource {
  readonly id: SourceId;
  /** Wallet chains this source can read. */
  readonly chains: readonly WalletChain[];
  /** Whether the source is configured; the message explains why not. */
  status(): { enabled: boolean; message: string | null };
  fetchPositions(wallet: Wallet): Promise<PositionObservation[]>;
}

export const POSITION_SOURCES = Symbol('POSITION_SOURCES');

/** USD prices by DefiLlama price id (`coingecko:solana`, `ethereum:0x…`, `solana:<mint>`). */
export interface PriceOracle {
  current(tokenIds: string[]): Promise<Map<string, number>>;
  /** Price on a calendar day (YYYY-MM-DD), for valuing past deposits. */
  historical(tokenIds: string[], date: string): Promise<Map<string, number>>;
}

export const PRICE_ORACLE = Symbol('PRICE_ORACLE');

export interface FearGreedSource {
  fetch(): Promise<FearGreedDto>;
}

export const FEAR_GREED_SOURCE = Symbol('FEAR_GREED_SOURCE');

export interface Clock {
  now(): Date;
}

export const CLOCK = Symbol('CLOCK');

export const systemClock: Clock = { now: () => new Date() };
