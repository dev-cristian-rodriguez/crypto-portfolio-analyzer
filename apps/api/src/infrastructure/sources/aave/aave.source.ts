import type { WalletChain } from '@cpa/shared';
import type { z } from 'zod';
import type { Cashflow, PositionObservation, Wallet } from '../../../domain/model';
import type { PositionSource } from '../../../domain/ports';
import { mapWithConcurrency, type HttpClient } from '../../http/http-client';
import { llamaChainFromId } from '../chains';
import { graphql } from '../graphql';
import {
  groupByMarket,
  HISTORY_QUERY,
  historySchema,
  mapAaveHistory,
  mapAaveMarket,
  MARKET_STATE_QUERY,
  marketStateSchema,
  MARKETS_QUERY,
  marketsSchema,
  POSITIONS_QUERY,
  positionsSchema,
} from './aave.mapper';

const MARKETS_TTL_MS = 6 * 3_600_000;
const MAX_HISTORY_PAGES = 20;

/** Aave v3 supply and borrow positions, health factor and history, from Aave's public GraphQL API. */
export class AaveSource implements PositionSource {
  readonly id = 'aave' as const;
  readonly chains: readonly WalletChain[] = ['evm'];
  private markets: { at: number; list: { address: string; chainId: number }[] } | null = null;

  constructor(
    private readonly http: HttpClient,
    private readonly url: string,
    private readonly chainIds: number[],
    private readonly enabled: boolean,
  ) {}

  status() {
    return this.enabled
      ? { enabled: true, message: null }
      : { enabled: false, message: 'Disabled with AAVE_ENABLED=false.' };
  }

  private async marketList() {
    if (this.markets && Date.now() - this.markets.at < MARKETS_TTL_MS) return this.markets.list;
    const data = await graphql(this.http, this.url, MARKETS_QUERY, { chainIds: this.chainIds }, marketsSchema);
    const list = data.data.markets.map((m) => ({ address: m.address, chainId: m.chain.chainId }));
    this.markets = { at: Date.now(), list };
    return list;
  }

  async fetchPositions(wallet: Wallet): Promise<PositionObservation[]> {
    const markets = await this.marketList();
    if (markets.length === 0) return [];
    const positions = await graphql(
      this.http,
      this.url,
      POSITIONS_QUERY,
      { user: wallet.address, markets },
      positionsSchema,
    );
    const groups = groupByMarket(positions.data);
    return mapWithConcurrency(groups, 3, async (group) => {
      const vars = { user: wallet.address, market: group.marketAddress, chainId: group.chainId };
      const [state, history] = await Promise.all([
        graphql(this.http, this.url, MARKET_STATE_QUERY, vars, marketStateSchema)
          .then((r) => r.data.userMarketState)
          .catch(() => null),
        this.history(vars, llamaChainFromId(group.chainId)).catch(() => []),
      ]);
      return mapAaveMarket(group, state, wallet.address, history);
    });
  }

  private async history(
    vars: { user: string; market: string; chainId: number },
    chain: string,
  ): Promise<Omit<Cashflow, 'origin'>[]> {
    const flows: Omit<Cashflow, 'origin'>[] = [];
    let cursor: string | null = null;
    for (let page = 0; page < MAX_HISTORY_PAGES; page++) {
      const data: z.infer<typeof historySchema> = await graphql(
        this.http,
        this.url,
        HISTORY_QUERY,
        { ...vars, cursor },
        historySchema,
      );
      const result = data.data.userTransactionHistory;
      flows.push(...mapAaveHistory(result.items, chain));
      cursor = result.pageInfo.next;
      if (!cursor) break;
    }
    return flows;
  }
}
