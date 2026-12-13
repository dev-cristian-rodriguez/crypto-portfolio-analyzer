import type { WalletChain } from '@cpa/shared';
import { z } from 'zod';
import type { PositionObservation, Wallet } from '../../../domain/model';
import type { PositionSource } from '../../../domain/ports';
import { mapWithConcurrency, type HttpClient } from '../../http/http-client';
import {
  type KaminoReserve,
  mapKaminoObligation,
  marketsSchema,
  obligationSchema,
  pnlSchema,
  reservesSchema,
  touchedObligations,
  userTransactionsSchema,
} from './kamino.mapper';

const MARKETS_TTL_MS = 6 * 3_600_000;
const RESERVES_TTL_MS = 10 * 60_000;

/** Kamino Lend and Multiply obligations, from Kamino's public API (no key needed). */
export class KaminoSource implements PositionSource {
  readonly id = 'kamino' as const;
  readonly chains: readonly WalletChain[] = ['solana'];
  private markets: { at: number; byAddress: Map<string, string> } | null = null;
  private readonly reserves = new Map<string, { at: number; byReserve: Map<string, KaminoReserve> }>();

  constructor(
    private readonly http: HttpClient,
    private readonly baseUrl: string,
    private readonly enabled: boolean,
    /** Obligations below this deposit value are dust, left behind by closed positions. */
    private readonly dustUsd = 0.5,
  ) {}

  status() {
    return this.enabled
      ? { enabled: true, message: null }
      : { enabled: false, message: 'Disabled with KAMINO_ENABLED=false.' };
  }

  private async marketNames() {
    if (this.markets && Date.now() - this.markets.at < MARKETS_TTL_MS) return this.markets.byAddress;
    const list = await this.http.json(`${this.baseUrl}/v2/kamino-market`, marketsSchema);
    const byAddress = new Map(list.map((m) => [m.lendingMarket, m.name]));
    this.markets = { at: Date.now(), byAddress };
    return byAddress;
  }

  private async reserveMap(market: string) {
    const hit = this.reserves.get(market);
    if (hit && Date.now() - hit.at < RESERVES_TTL_MS) return hit.byReserve;
    const list = await this.http.json(
      `${this.baseUrl}/kamino-market/${market}/reserves/metrics`,
      reservesSchema,
    );
    const byReserve = new Map(list.map((r) => [r.reserve, r]));
    this.reserves.set(market, { at: Date.now(), byReserve });
    return byReserve;
  }

  async fetchPositions(wallet: Wallet): Promise<PositionObservation[]> {
    const names = await this.marketNames();
    // The wallet's transaction history says which markets to look at and when each obligation
    // was opened. If it is unavailable, every market is scanned (slower, no entry dates).
    let touched: Map<string, Map<string, string>>;
    try {
      touched = touchedObligations(
        await this.http.json(
          `${this.baseUrl}/v3/kamino-market/users/${wallet.address}/transactions`,
          userTransactionsSchema,
        ),
      );
    } catch {
      touched = new Map([...names.keys()].map((m) => [m, new Map<string, string>()]));
    }

    const perMarket = await mapWithConcurrency([...touched.entries()], 3, async ([market, firstTx]) => {
      const raw = await this.http.json(
        `${this.baseUrl}/kamino-market/${market}/users/${wallet.address}/obligations`,
        z.array(z.unknown()),
      );
      const obligations = raw
        .map((item) => obligationSchema.safeParse(item))
        .flatMap((r) => (r.success ? [r.data] : []))
        .filter((o) => o.refreshedStats.userTotalDeposit >= this.dustUsd);
      if (obligations.length === 0) return [];
      const reserves = await this.reserveMap(market).catch(() => new Map<string, KaminoReserve>());
      return mapWithConcurrency(obligations, 3, async (obligation) => {
        const pnl = await this.http
          .json(
            `${this.baseUrl}/v2/kamino-market/${market}/obligations/${obligation.obligationAddress}/pnl`,
            pnlSchema,
          )
          .catch(() => null);
        return mapKaminoObligation({
          obligation,
          marketAddress: market,
          marketName: names.get(market) ?? market,
          reserves,
          wallet: wallet.address,
          firstTxAt: firstTx.get(obligation.obligationAddress) ?? null,
          pnl,
        });
      });
    });
    return perMarket.flat();
  }
}
