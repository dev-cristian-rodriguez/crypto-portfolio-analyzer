import type { PositionObservation, TokenAmount } from '../../../domain/model';
import { amountsForLiquidity, priceAtTick } from './clmm.math';

/** A Uniswap v3-style NonfungiblePositionManager deployment. */
export interface ClmmDeployment {
  /** Stable id used in position keys. */
  id: string;
  protocol: string;
  chain: string;
  positionManager: `0x${string}`;
  /** PancakeSwap MasterChef v3: farms hold staked NFTs on the owner's behalf and pay CAKE. */
  masterChef?: `0x${string}`;
  url: (tokenId: string) => string;
}

const UNISWAP_V3_NPM = '0xC36442b4a4522E871399CD717aBDD847Ab11FE88';
const PANCAKE_V3_NPM = '0x46A15B0b27311cedF172AB29E4f4766fbE7F4364';
const PANCAKE_MASTERCHEF_V3 = '0x556B9306565093C855AEA9AE92A594704c2Cd59e';

const uniswap = (chain: string, slug: string, npm: `0x${string}`): ClmmDeployment => ({
  id: `uniswap-v3-${chain}`,
  protocol: 'Uniswap v3',
  chain,
  positionManager: npm,
  url: (id) => `https://app.uniswap.org/positions/v3/${slug}/${id}`,
});

const pancake = (chain: string, slug: string, masterChef?: `0x${string}`): ClmmDeployment => ({
  id: `pancakeswap-v3-${chain}`,
  protocol: 'PancakeSwap v3',
  chain,
  positionManager: PANCAKE_V3_NPM,
  masterChef,
  url: (id) => `https://pancakeswap.finance/liquidity/${id}?chain=${slug}`,
});

export const CLMM_DEPLOYMENTS: readonly ClmmDeployment[] = [
  uniswap('ethereum', 'ethereum', UNISWAP_V3_NPM),
  uniswap('arbitrum', 'arbitrum', UNISWAP_V3_NPM),
  uniswap('optimism', 'optimism', UNISWAP_V3_NPM),
  uniswap('polygon', 'polygon', UNISWAP_V3_NPM),
  uniswap('base', 'base', '0x03a520b32C04BF3bEEf7BEb72E919cf822Ed34f1'),
  uniswap('bsc', 'bnb', '0x7b8A01B39D58278b5DE7e48c8449c9f4F5170613'),
  uniswap('linea', 'linea', '0x4615C383F85D0a2BbED973d83ccecf5CB7121463'),
  pancake('bsc', 'bsc', PANCAKE_MASTERCHEF_V3),
  pancake('ethereum', 'eth', PANCAKE_MASTERCHEF_V3),
  pancake('base', 'base'),
  pancake('arbitrum', 'arb'),
];

/** Position-manager addresses, so DeBank's copy of these positions can be skipped. */
export const CLMM_MANAGER_ADDRESSES = new Set(
  CLMM_DEPLOYMENTS.flatMap((d) => [d.positionManager, d.masterChef].filter(Boolean).map((a) => a!.toLowerCase())),
);

export interface TokenMeta {
  address: string;
  symbol: string;
  decimals: number;
}

export interface ClmmPositionInput {
  deployment: ClmmDeployment;
  wallet: string;
  tokenId: bigint;
  staked: boolean;
  fee: number;
  tickLower: number;
  tickUpper: number;
  liquidity: bigint;
  sqrtPriceX96: bigint;
  tickCurrent: number;
  token0: TokenMeta;
  token1: TokenMeta;
  fees0: bigint;
  fees1: bigint;
  /** Pending farm reward (CAKE), in whole tokens. */
  farmReward: { symbol: string; tokenId: string; amount: number } | null;
  prices: Map<string, number>;
}

export const priceIdOf = (chain: string, address: string) => `${chain}:${address.toLowerCase()}`;

const round = (n: number) => (n >= 100 ? n.toFixed(2) : n >= 1 ? n.toFixed(4) : n.toPrecision(4));

/** Turns one position's on-chain state into an observation; null for dust left after closing. */
export function mapClmmPosition(input: ClmmPositionInput, dustUsd = 0.5): PositionObservation | null {
  const { deployment: d, token0, token1, prices } = input;
  const { amount0, amount1 } = amountsForLiquidity(input.liquidity, input.sqrtPriceX96, input.tickLower, input.tickUpper);

  const token = (meta: TokenMeta, raw: number): TokenAmount => {
    const tokenId = priceIdOf(d.chain, meta.address);
    const amount = raw / 10 ** meta.decimals;
    const price = prices.get(tokenId) ?? null;
    return { symbol: meta.symbol, tokenId, amount, priceUsd: price, valueUsd: price === null ? null : amount * price };
  };

  const supplied = [token(token0, amount0), token(token1, amount1)];
  const rewards = [token(token0, Number(input.fees0)), token(token1, Number(input.fees1))].filter(
    (t) => (t.amount ?? 0) > 0,
  );
  if (input.farmReward && input.farmReward.amount > 0) {
    const price = prices.get(input.farmReward.tokenId) ?? null;
    rewards.push({
      symbol: input.farmReward.symbol,
      tokenId: input.farmReward.tokenId,
      amount: input.farmReward.amount,
      priceUsd: price,
      valueUsd: price === null ? null : input.farmReward.amount * price,
    });
  }

  const assetsUsd = supplied.reduce((acc, t) => acc + (t.valueUsd ?? 0), 0);
  const pendingFeesUsd = rewards.reduce((acc, t) => acc + (t.valueUsd ?? 0), 0);
  if (assetsUsd + pendingFeesUsd < dustUsd) return null;

  const inRange = input.tickCurrent >= input.tickLower && input.tickCurrent < input.tickUpper;
  const low = priceAtTick(input.tickLower, token0.decimals, token1.decimals);
  const high = priceAtTick(input.tickUpper, token0.decimals, token1.decimals);
  const now = priceAtTick(input.tickCurrent, token0.decimals, token1.decimals);
  const id = input.tokenId.toString();
  const notes = [
    `Range: ${round(low)} – ${round(high)} ${token1.symbol} per ${token0.symbol} (now ${round(now)})`,
    `Position NFT #${id}`,
  ];
  if (input.staked) notes.push('Staked in the PancakeSwap farm (earns CAKE)');
  if (supplied.some((t) => t.priceUsd === null)) notes.push('Some tokens have no price yet: value is incomplete');

  return {
    source: 'clmm',
    externalId: `${d.id}:${id}`,
    protocol: d.protocol,
    chain: d.chain,
    kind: 'liquidity_pool',
    name: `${token0.symbol}/${token1.symbol} ${(input.fee / 10_000).toString()}%`,
    walletAddress: input.wallet,
    assetsUsd,
    debtUsd: 0,
    pendingFeesUsd,
    supplied,
    borrowed: [],
    rewards,
    lending: null,
    inRange,
    expiry: null,
    url: d.url(id),
    notes,
    // The position manager keeps no deposit history; the dashboard asks for entry data.
    entry: null,
  };
}
