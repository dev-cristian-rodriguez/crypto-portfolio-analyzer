import type { WalletChain } from '@cpa/shared';
import type { PositionObservation, Wallet } from '../../../domain/model';
import type { PositionSource } from '../../../domain/ports';
import { mapWithConcurrency, type HttpClient } from '../../http/http-client';
import {
  dashboardSchema,
  firstTradeAt,
  mapPendleHolding,
  marketDataSchema,
  marketSchema,
  openHoldings,
  type PendleMarket,
  type PendleMarketData,
  pnlPositionsSchema,
  transactionsSchema,
} from './pendle.mapper';

const MARKET_TTL_MS = 15 * 60_000;

/** Pendle PT, YT and LP positions on every chain, from Pendle's public API (no key needed). */
export class PendleSource implements PositionSource {
  readonly id = 'pendle' as const;
  readonly chains: readonly WalletChain[] = ['evm'];
  private readonly markets = new Map<
    string,
    { at: number; market: PendleMarket | null; data: PendleMarketData | null }
  >();

  constructor(
    private readonly http: HttpClient,
    private readonly baseUrl: string,
    private readonly enabled: boolean,
  ) {}

  status() {
    return this.enabled
      ? { enabled: true, message: null }
      : { enabled: false, message: 'Disabled with PENDLE_ENABLED=false.' };
  }

  private async marketInfo(chainId: number, address: string) {
    const key = `${chainId}:${address}`;
    const hit = this.markets.get(key);
    if (hit && Date.now() - hit.at < MARKET_TTL_MS) return hit;
    const [market, data] = await Promise.all([
      this.http.json(`${this.baseUrl}/v1/${chainId}/markets/${address}`, marketSchema).catch(() => null),
      this.http
        .json(`${this.baseUrl}/v2/${chainId}/markets/${address}/data`, marketDataSchema)
        .catch(() => null),
    ]);
    const entry = { at: Date.now(), market, data };
    this.markets.set(key, entry);
    return entry;
  }

  async fetchPositions(wallet: Wallet): Promise<PositionObservation[]> {
    const user = wallet.address.toLowerCase();
    const dashboard = await this.http.json(
      `${this.baseUrl}/v1/dashboard/positions/database/${user}`,
      dashboardSchema,
    );
    const holdings = openHoldings(dashboard);
    if (holdings.length === 0) return [];

    const pnl = await this.http
      .json(`${this.baseUrl}/v1/pnl/gained/${user}/positions`, pnlPositionsSchema)
      .then((r) => r.positions)
      .catch(() => []);
    const txCache = new Map<string, Promise<Awaited<ReturnType<PendleSource['transactions']>>>>();

    return mapWithConcurrency(holdings, 3, async (holding) => {
      const key = `${holding.chainId}:${holding.market}`;
      if (!txCache.has(key)) txCache.set(key, this.transactions(user, holding.chainId, holding.market));
      const [info, txs] = await Promise.all([
        this.marketInfo(holding.chainId, holding.market),
        txCache.get(key)!,
      ]);
      return mapPendleHolding({
        holding,
        market: info.market,
        data: info.data,
        pnl:
          pnl.find(
            (p) => p.chainId === holding.chainId && p.market.toLowerCase() === holding.market,
          ) ?? null,
        firstTradeAt: firstTradeAt(txs, holding.side),
        wallet: wallet.address,
      });
    });
  }

  private async transactions(user: string, chainId: number, market: string) {
    const params = new URLSearchParams({ user, market, chainId: String(chainId), limit: '1000', skip: '0' });
    return this.http
      .json(`${this.baseUrl}/v1/pnl/transactions?${params.toString()}`, transactionsSchema)
      .then((r) => r.results)
      .catch(() => []);
  }
}
