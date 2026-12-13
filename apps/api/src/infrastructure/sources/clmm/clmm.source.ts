import type { WalletChain } from '@cpa/shared';
import { type Address, parseAbi, type PublicClient, zeroAddress } from 'viem';
import type { PositionObservation, Wallet } from '../../../domain/model';
import type { PositionSource, PriceOracle } from '../../../domain/ports';
import type { EvmClients } from '../../evm/evm-chains';
import { type ClmmDeployment, CLMM_DEPLOYMENTS, mapClmmPosition, priceIdOf, type TokenMeta } from './clmm.mapper';
import { uncollectedFees } from './clmm.math';

const NPM_ABI = parseAbi([
  'function balanceOf(address owner) view returns (uint256)',
  'function tokenOfOwnerByIndex(address owner, uint256 index) view returns (uint256)',
  'function factory() view returns (address)',
  'function positions(uint256 tokenId) view returns (uint96 nonce, address operator, address token0, address token1, uint24 fee, int24 tickLower, int24 tickUpper, uint128 liquidity, uint256 feeGrowthInside0LastX128, uint256 feeGrowthInside1LastX128, uint128 tokensOwed0, uint128 tokensOwed1)',
]);
const MASTERCHEF_ABI = parseAbi([
  'function balanceOf(address owner) view returns (uint256)',
  'function tokenOfOwnerByIndex(address owner, uint256 index) view returns (uint256)',
  'function pendingCake(uint256 tokenId) view returns (uint256)',
]);
const FACTORY_ABI = parseAbi(['function getPool(address tokenA, address tokenB, uint24 fee) view returns (address)']);
// Only the leading fields are decoded: Uniswap and PancakeSwap differ further down these structs.
const POOL_ABI = parseAbi([
  'function slot0() view returns (uint160 sqrtPriceX96, int24 tick)',
  'function feeGrowthGlobal0X128() view returns (uint256)',
  'function feeGrowthGlobal1X128() view returns (uint256)',
  'function ticks(int24 tick) view returns (uint128 liquidityGross, int128 liquidityNet, uint256 feeGrowthOutside0X128, uint256 feeGrowthOutside1X128)',
]);
const ERC20_ABI = parseAbi(['function symbol() view returns (string)', 'function decimals() view returns (uint8)']);

const CAKE = { symbol: 'CAKE', tokenId: 'coingecko:pancakeswap-token' };
const MAX_POSITIONS_PER_MANAGER = 200;

/**
 * Uniswap v3 and PancakeSwap v3 liquidity positions, read straight from the chain (no key).
 * Covers NFTs in the wallet and PancakeSwap NFTs staked in its farm.
 */
export class ClmmSource implements PositionSource {
  readonly id = 'clmm' as const;
  readonly chains: readonly WalletChain[] = ['evm'];
  private readonly factories = new Map<string, Address>();
  private readonly tokenMeta = new Map<string, TokenMeta>();

  constructor(
    private readonly clients: EvmClients,
    private readonly prices: PriceOracle,
    private readonly enabled: boolean,
    private readonly deployments: readonly ClmmDeployment[] = CLMM_DEPLOYMENTS,
  ) {}

  status() {
    return this.enabled
      ? { enabled: true, message: null }
      : { enabled: false, message: 'Disabled with CLMM_ENABLED=false.' };
  }

  async fetchPositions(wallet: Wallet): Promise<PositionObservation[]> {
    // Any failure throws: a partial answer would wrongly close the positions it missed.
    const perDeployment = await Promise.all(this.deployments.map((d) => this.fromDeployment(d, wallet.address as Address)));
    return perDeployment.flat();
  }

  private async ownedIds(client: PublicClient, contract: Address, abi: typeof NPM_ABI | typeof MASTERCHEF_ABI, owner: Address) {
    const count = Number(await client.readContract({ address: contract, abi, functionName: 'balanceOf', args: [owner] }));
    const n = Math.min(count, MAX_POSITIONS_PER_MANAGER);
    return Promise.all(
      Array.from({ length: n }, (_, i) =>
        client.readContract({ address: contract, abi, functionName: 'tokenOfOwnerByIndex', args: [owner, BigInt(i)] }),
      ),
    );
  }

  private async fromDeployment(d: ClmmDeployment, owner: Address): Promise<PositionObservation[]> {
    const client = this.clients.get(d.chain);
    const npm = d.positionManager;
    const [held, staked] = await Promise.all([
      this.ownedIds(client, npm, NPM_ABI, owner),
      d.masterChef ? this.ownedIds(client, d.masterChef, MASTERCHEF_ABI, owner) : Promise.resolve([] as bigint[]),
    ]);
    const ids = [...held.map((id) => ({ id, staked: false })), ...staked.map((id) => ({ id, staked: true }))];
    if (ids.length === 0) return [];

    const raw = await Promise.all(
      ids.map(async ({ id, staked }) => {
        const p = await client.readContract({ address: npm, abi: NPM_ABI, functionName: 'positions', args: [id] });
        return { id, staked, token0: p[2], token1: p[3], fee: p[4], tickLower: p[5], tickUpper: p[6], liquidity: p[7], last0: p[8], last1: p[9], owed0: p[10], owed1: p[11] };
      }),
    );
    // Closed positions keep their NFT with zero liquidity; skip them unless fees are left to collect.
    const open = raw.filter((p) => p.liquidity > 0n || p.owed0 > 0n || p.owed1 > 0n);
    if (open.length === 0) return [];

    const factory = await this.factoryOf(client, d);
    const result = await Promise.all(
      open.map(async (p) => {
        const pool = await client.readContract({ address: factory, abi: FACTORY_ABI, functionName: 'getPool', args: [p.token0, p.token1, p.fee] });
        if (pool === zeroAddress) return null;
        const [slot0, global0, global1, lower, upper, meta0, meta1, cake] = await Promise.all([
          client.readContract({ address: pool, abi: POOL_ABI, functionName: 'slot0' }),
          client.readContract({ address: pool, abi: POOL_ABI, functionName: 'feeGrowthGlobal0X128' }),
          client.readContract({ address: pool, abi: POOL_ABI, functionName: 'feeGrowthGlobal1X128' }),
          client.readContract({ address: pool, abi: POOL_ABI, functionName: 'ticks', args: [p.tickLower] }),
          client.readContract({ address: pool, abi: POOL_ABI, functionName: 'ticks', args: [p.tickUpper] }),
          this.meta(client, d.chain, p.token0),
          this.meta(client, d.chain, p.token1),
          p.staked && d.masterChef
            ? client.readContract({ address: d.masterChef, abi: MASTERCHEF_ABI, functionName: 'pendingCake', args: [p.id] })
            : Promise.resolve(0n),
        ]);
        const fees = uncollectedFees({
          liquidity: p.liquidity,
          tickCurrent: slot0[1],
          tickLower: p.tickLower,
          tickUpper: p.tickUpper,
          feeGrowthGlobal0X128: global0,
          feeGrowthGlobal1X128: global1,
          lower: { feeGrowthOutside0X128: lower[2], feeGrowthOutside1X128: lower[3] },
          upper: { feeGrowthOutside0X128: upper[2], feeGrowthOutside1X128: upper[3] },
          feeGrowthInside0LastX128: p.last0,
          feeGrowthInside1LastX128: p.last1,
          tokensOwed0: p.owed0,
          tokensOwed1: p.owed1,
        });
        return { p, slot0, meta0, meta1, fees, cake };
      }),
    );
    const rows = result.filter((r) => r !== null);

    const priceIds = new Set<string>([CAKE.tokenId]);
    for (const r of rows) {
      priceIds.add(priceIdOf(d.chain, r.meta0.address));
      priceIds.add(priceIdOf(d.chain, r.meta1.address));
    }
    const prices = await this.prices.current([...priceIds]).catch(() => new Map<string, number>());

    return rows.flatMap((r) => {
      const observation = mapClmmPosition({
        deployment: d,
        wallet: owner,
        tokenId: r.p.id,
        staked: r.p.staked,
        fee: r.p.fee,
        tickLower: r.p.tickLower,
        tickUpper: r.p.tickUpper,
        liquidity: r.p.liquidity,
        sqrtPriceX96: r.slot0[0],
        tickCurrent: r.slot0[1],
        token0: r.meta0,
        token1: r.meta1,
        fees0: r.fees.fees0,
        fees1: r.fees.fees1,
        farmReward: r.cake > 0n ? { ...CAKE, amount: Number(r.cake) / 1e18 } : null,
        prices,
      });
      return observation ? [observation] : [];
    });
  }

  private async factoryOf(client: PublicClient, d: ClmmDeployment): Promise<Address> {
    const hit = this.factories.get(d.id);
    if (hit) return hit;
    const factory = await client.readContract({ address: d.positionManager, abi: NPM_ABI, functionName: 'factory' });
    this.factories.set(d.id, factory);
    return factory;
  }

  private async meta(client: PublicClient, chain: string, address: Address): Promise<TokenMeta> {
    const key = priceIdOf(chain, address);
    const hit = this.tokenMeta.get(key);
    if (hit) return hit;
    const [symbol, decimals] = await Promise.all([
      // A few old tokens return bytes32 instead of a string; fall back to the address.
      client.readContract({ address, abi: ERC20_ABI, functionName: 'symbol' }).catch(() => `${address.slice(0, 6)}…`),
      client.readContract({ address, abi: ERC20_ABI, functionName: 'decimals' }),
    ]);
    const meta = { address, symbol, decimals };
    this.tokenMeta.set(key, meta);
    return meta;
  }
}
