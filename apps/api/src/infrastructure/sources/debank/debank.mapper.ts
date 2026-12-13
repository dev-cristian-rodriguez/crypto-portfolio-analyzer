import type { PositionKind } from '@cpa/shared';
import { z } from 'zod';
import { emptyLending, type PositionObservation, type TokenAmount } from '../../../domain/model';
import { debankTokenPriceId, llamaChainFromDebank } from '../chains';

const num = z.coerce.number();

const token = z
  .object({
    id: z.string(),
    chain: z.string(),
    symbol: z.string().nullable().optional(),
    optimized_symbol: z.string().nullable().optional(),
    price: num.nullable().optional(),
    amount: num,
  })
  .loose();

const portfolioItem = z
  .object({
    name: z.string(),
    detail_types: z.array(z.string()).default([]),
    stats: z.object({ asset_usd_value: num, debt_usd_value: num, net_usd_value: num }).loose(),
    detail: z
      .object({
        supply_token_list: z.array(token).optional(),
        borrow_token_list: z.array(token).optional(),
        reward_token_list: z.array(token).optional(),
        token_list: z.array(token).optional(),
        health_rate: num.nullable().optional(),
        description: z.string().nullable().optional(),
      })
      .loose()
      .default({}),
    pool: z.object({ id: z.string(), controller: z.string().optional() }).loose().nullable().optional(),
    position_index: z.union([z.string(), z.number()]).nullable().optional(),
  })
  .loose();

export const complexProtocolListSchema = z.array(
  z
    .object({
      id: z.string(),
      chain: z.string(),
      name: z.string(),
      site_url: z.string().nullable().optional(),
      portfolio_item_list: z.array(portfolioItem).default([]),
    })
    .loose(),
);

export type DebankProtocol = z.infer<typeof complexProtocolListSchema>[number];
type DebankItem = z.infer<typeof portfolioItem>;
type DebankToken = z.infer<typeof token>;

/** DeBank's item names and detail types → our position kinds. */
export function kindOf(item: Pick<DebankItem, 'name' | 'detail_types'>): PositionKind {
  const name = item.name.toLowerCase();
  if (item.detail_types.includes('lending') || name.includes('lending')) return 'lending';
  if (name.includes('liquidity pool') || name.includes('liquidity')) return 'liquidity_pool';
  if (name.includes('yield') || name.includes('leveraged farming')) return 'yield';
  if (name.includes('vault') || name.includes('deposit')) return 'vault';
  if (name.includes('stak') || name.includes('farm') || name.includes('locked') || name.includes('vesting')) {
    return 'staking';
  }
  return 'other';
}

function mapToken(t: DebankToken): TokenAmount {
  const price = t.price ?? null;
  return {
    symbol: t.optimized_symbol || t.symbol || t.id.slice(0, 6),
    tokenId: debankTokenPriceId(t.chain, t.id),
    amount: t.amount,
    priceUsd: price,
    valueUsd: price === null ? null : price * t.amount,
  };
}

/**
 * Protocols that have a dedicated adapter, matched on DeBank's protocol id
 * (e.g. `aave3`, `base_aave3`, `pendle2`, `arb_pendle2`).
 */
export interface DedicatedAdapters {
  aave: boolean;
  pendle: boolean;
  /** Uniswap v3 / PancakeSwap v3 positions read on-chain, matched on their position manager. */
  clmmManagers?: ReadonlySet<string>;
}

export function coveredByDedicatedAdapter(protocolId: string, dedicated: DedicatedAdapters) {
  const id = protocolId.toLowerCase();
  if (dedicated.aave && /(^|_)aave3$/.test(id)) return true;
  if (dedicated.pendle && /(^|_)pendle2?$/.test(id)) return true;
  return false;
}

/** A v3 NFT position whose manager the on-chain adapter reads (DeBank's pool id starts with it). */
export function coveredClmmItem(poolId: string | undefined, dedicated: DedicatedAdapters) {
  if (!poolId || !dedicated.clmmManagers?.size) return false;
  const head = poolId.toLowerCase().slice(0, 42);
  return dedicated.clmmManagers.has(head);
}

export function mapDebankProtocols(
  protocols: DebankProtocol[],
  wallet: string,
  dedicated: DedicatedAdapters,
): PositionObservation[] {
  const observations: PositionObservation[] = [];
  for (const protocol of protocols) {
    if (coveredByDedicatedAdapter(protocol.id, dedicated)) continue;
    protocol.portfolio_item_list.forEach((item, index) => {
      if (item.stats.asset_usd_value < 0.01 && item.stats.debt_usd_value < 0.01) return;
      if (coveredClmmItem(item.pool?.id, dedicated)) return;
      const kind = kindOf(item);
      const supplied = (item.detail.supply_token_list ?? item.detail.token_list ?? []).map(mapToken);
      const borrowed = (item.detail.borrow_token_list ?? []).map(mapToken);
      const rewards = (item.detail.reward_token_list ?? []).map(mapToken);
      const pendingFeesUsd = rewards.reduce((acc, t) => acc + (t.valueUsd ?? 0), 0);
      const poolId = item.pool?.id ?? item.name;
      const positionIndex = item.position_index ?? index;
      const symbols = supplied.map((t) => t.symbol).join(' / ');

      const lending =
        kind === 'lending'
          ? {
              ...emptyLending(),
              healthFactor: item.detail.health_rate && item.stats.debt_usd_value > 0 ? item.detail.health_rate : null,
              ltv:
                item.stats.asset_usd_value > 0 ? item.stats.debt_usd_value / item.stats.asset_usd_value : null,
              leverage:
                item.stats.net_usd_value > 0 ? item.stats.asset_usd_value / item.stats.net_usd_value : null,
            }
          : null;

      observations.push({
        source: 'debank',
        externalId: `${protocol.id}:${poolId.toLowerCase()}:${positionIndex}`,
        protocol: protocol.name,
        chain: llamaChainFromDebank(protocol.chain),
        kind,
        name: `${item.name}${symbols ? `: ${symbols}` : ''}${item.detail.description ? ` (${item.detail.description})` : ''}`,
        walletAddress: wallet,
        // DeBank's asset value includes unclaimed rewards; we report them separately.
        assetsUsd: Math.max(item.stats.asset_usd_value - pendingFeesUsd, 0),
        debtUsd: item.stats.debt_usd_value,
        pendingFeesUsd,
        supplied,
        borrowed,
        rewards,
        lending,
        inRange: null,
        expiry: null,
        url: protocol.site_url ?? null,
        notes: kind === 'liquidity_pool' ? ['Entry date and deposit amounts are not reported by DeBank: add them to see returns.'] : [],
        entry: null,
      });
    });
  }
  return observations;
}
