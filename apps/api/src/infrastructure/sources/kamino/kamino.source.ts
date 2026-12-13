import type { WalletChain } from '@cpa/shared';
import { z } from 'zod';
import type { PositionObservation, Wallet } from '../../../domain/model';
import type { PositionSource } from '../../../domain/ports';
import { mapWithConcurrency, type HttpClient } from '../../http/http-client';
import {
  historyItemSchema,
  historyPageSchema,
  type KaminoHistoryItem,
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
const HISTORY_PAGE_SIZE = 500;
const HISTORY_MAX_PAGES = 20;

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

  /** Every lending transaction of the wallet, grouped by obligation; null when unavailable. */
  private async history(wallet: string): Promise<Map<string, KaminoHistoryItem[]> | null> {
    try {
      const byObligation = new Map<string, KaminoHistoryItem[]>();
      let token: string | null | undefined;
      for (let page = 0; page < HISTORY_MAX_PAGES; page++) {
        const query = new URLSearchParams({ env: 'mainnet-beta', limit: String(HISTORY_PAGE_SIZE) });
        if (token) query.set('paginationToken', token);
        const data = await this.http.json(
          `${this.baseUrl}/v3/kamino-market/users/${wallet}/transaction-history?${query}`,
          historyPageSchema,
        );
        for (const raw of data.transactions) {
          const item = historyItemSchema.safeParse(raw);
          if (!item.success || item.data.kind !== 'obligation' || !item.data.obligation) continue;
          const list = byObligation.get(item.data.obligation) ?? [];
          list.push(item.data);
          byObligation.set(item.data.obligation, list);
        }
        token = data.paginationToken;
        if (!token || data.transactions.length === 0) return byObligation;
      }
      return null; // too long to replay in full: fall back to Kamino's invested figure
    } catch {
      return null;
    }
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

    const history = await this.history(wallet.address);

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
          history: history?.get(obligation.obligationAddress) ?? null,
        });
      });
    });
    return perMarket.flat();
  }
}
