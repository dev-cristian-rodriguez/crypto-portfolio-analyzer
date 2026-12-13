/** Pure parts of the on-chain adapters: v3 position math, the position mapper, token cashflows. */
import { CLMM_DEPLOYMENTS, CLMM_MANAGER_ADDRESSES, mapClmmPosition, type ClmmPositionInput } from './clmm/clmm.mapper';
import { amountsForLiquidity, priceAtTick, uncollectedFees } from './clmm/clmm.math';
import { coveredClmmItem } from './debank/debank.mapper';
import { mapYieldToken, transfersToCashflows, YIELD_TOKENS } from './tokens/tokens.mapper';

const Q96 = 1n << 96n;
const Q128 = 1n << 128n;
const WALLET = '0x1111111111111111111111111111111111111111';

describe('v3 position math', () => {
  it('splits liquidity evenly in a symmetric range around the price', () => {
    const { amount0, amount1 } = amountsForLiquidity(10n ** 18n, Q96, -60, 60);
    const expected = 1e18 * (1 - Math.pow(1.0001, -30));
    expect(amount0).toBeCloseTo(expected, -6);
    expect(amount1).toBeCloseTo(expected, -6);
  });

  it('holds only token0 below the range and only token1 above it', () => {
    const below = amountsForLiquidity(10n ** 18n, Q96, 600, 1200); // price under the range
    expect(below.amount1).toBe(0);
    expect(below.amount0).toBeGreaterThan(0);
    const above = amountsForLiquidity(10n ** 18n, Q96, -1200, -600);
    expect(above.amount0).toBe(0);
    expect(above.amount1).toBeGreaterThan(0);
  });

  const feeInput = {
    liquidity: 100n,
    tickCurrent: 0,
    tickLower: -60,
    tickUpper: 60,
    feeGrowthGlobal0X128: 10n * Q128,
    feeGrowthGlobal1X128: 10n * Q128,
    lower: { feeGrowthOutside0X128: 2n * Q128, feeGrowthOutside1X128: 2n * Q128 },
    upper: { feeGrowthOutside0X128: 3n * Q128, feeGrowthOutside1X128: 3n * Q128 },
    feeGrowthInside0LastX128: 1n * Q128,
    feeGrowthInside1LastX128: 1n * Q128,
    tokensOwed0: 7n,
    tokensOwed1: 0n,
  };

  it('computes uncollected fees inside the range, plus what is already owed', () => {
    // inside = 10 − 2 − 3 = 5; earned since last touch = (5 − 1) × liquidity 100 = 400
    expect(uncollectedFees(feeInput)).toEqual({ fees0: 407n, fees1: 400n });
  });

  it('handles fee-growth counters that wrapped around 2^256', () => {
    const wrapped = { ...feeInput, feeGrowthInside0LastX128: (1n << 256n) - Q128 }; // "−1"
    expect(uncollectedFees(wrapped).fees0).toBe(7n + 600n);
  });

  it('earns nothing while the price sits outside the range', () => {
    // Above the range the upper tick's "outside" side is below it: inside = 10 − 2 − (10 − 3) = 1.
    const above = { ...feeInput, tickCurrent: 100, feeGrowthInside0LastX128: Q128, feeGrowthInside1LastX128: Q128 };
    expect(uncollectedFees(above)).toEqual({ fees0: 7n, fees1: 0n });
  });

  it('prices token0 in token1 with decimals', () => {
    expect(priceAtTick(0, 18, 6)).toBeCloseTo(1e12);
    expect(priceAtTick(6932, 18, 18)).toBeCloseTo(2, 3); // 1.0001^6932 ≈ 2
  });
});

describe('v3 position mapper', () => {
  const deployment = CLMM_DEPLOYMENTS.find((d) => d.id === 'pancakeswap-v3-bsc')!;
  const input: ClmmPositionInput = {
    deployment,
    wallet: WALLET,
    tokenId: 42n,
    staked: false,
    fee: 500,
    tickLower: -60,
    tickUpper: 60,
    liquidity: 10n ** 21n,
    sqrtPriceX96: Q96,
    tickCurrent: 0,
    token0: { address: '0xAAAA000000000000000000000000000000000001', symbol: 'XRP', decimals: 18 },
    token1: { address: '0xBBBB000000000000000000000000000000000002', symbol: 'BTCB', decimals: 18 },
    fees0: 10n ** 16n,
    fees1: 0n,
    farmReward: null,
    prices: new Map([
      ['bsc:0xaaaa000000000000000000000000000000000001', 2],
      ['bsc:0xbbbb000000000000000000000000000000000002', 3],
    ]),
  };

  it('values both sides and the uncollected fees', () => {
    const p = mapClmmPosition(input)!;
    const side = 1000 * (1 - Math.pow(1.0001, -30)); // ≈ 3 whole tokens per side
    expect(p).toMatchObject({
      source: 'clmm',
      externalId: 'pancakeswap-v3-bsc:42',
      protocol: 'PancakeSwap v3',
      chain: 'bsc',
      kind: 'liquidity_pool',
      name: 'XRP/BTCB 0.05%',
      inRange: true,
      debtUsd: 0,
      entry: null,
      url: 'https://pancakeswap.finance/liquidity/42?chain=bsc',
    });
    expect(p.assetsUsd).toBeCloseTo(side * 2 + side * 3, 9);
    expect(p.pendingFeesUsd).toBeCloseTo(0.01 * 2, 9);
    expect(p.rewards.map((r) => r.symbol)).toEqual(['XRP']);
  });

  it('flags out-of-range positions and drops dust', () => {
    expect(mapClmmPosition({ ...input, tickCurrent: 60 })!.inRange).toBe(false);
    expect(mapClmmPosition({ ...input, liquidity: 1000n, fees0: 0n })).toBeNull();
  });

  it('lets DeBank skip the positions this adapter reads', () => {
    expect(CLMM_MANAGER_ADDRESSES.has('0x46a15b0b27311cedf172ab29e4f4766fbe7f4364')).toBe(true);
    const dedicated = { aave: true, pendle: true, clmmManagers: CLMM_MANAGER_ADDRESSES };
    expect(coveredClmmItem('0x46A15B0b27311cedF172AB29E4f4766fbE7F4364:7825476', dedicated)).toBe(true);
    expect(coveredClmmItem('0x1234567890123456789012345678901234567890', dedicated)).toBe(false);
    expect(coveredClmmItem('0x46a15b0b27311cedf172ab29e4f4766fbe7f4364', { aave: true, pendle: true })).toBe(false);
  });
});

describe('yield tokens', () => {
  const susd3 = YIELD_TOKENS.find((t) => t.symbol === 'sUSD3')!;
  const transfer = (timestamp: string, from: string, to: string, value: string) => ({
    timestamp,
    from: { hash: from },
    to: { hash: to },
    total: { value, decimals: 6 },
    token: {},
  });
  const OTHER = '0x2222222222222222222222222222222222222222';

  it('turns transfers in and out into dated deposits and withdrawals', () => {
    const flows = transfersToCashflows(
      [
        transfer('2026-10-02T00:00:00Z', WALLET, OTHER, '30000000'),
        transfer('2026-09-01T00:00:00Z', OTHER, WALLET.toUpperCase().replace('0X', '0x'), '100000000'),
        transfer('2026-09-05T00:00:00Z', WALLET, WALLET, '5000000'), // self-transfer: ignored
      ],
      WALLET,
      susd3,
      70,
    );
    expect(flows?.map((f) => [f.date.slice(0, 10), f.type, f.amount])).toEqual([
      ['2026-09-01', 'deposit', 100],
      ['2026-10-02', 'withdraw', 30],
    ]);
  });

  it('gives up when transfers do not explain the balance (rebasing or missed transfers)', () => {
    expect(transfersToCashflows([transfer('2026-09-01T00:00:00Z', OTHER, WALLET, '100000000')], WALLET, susd3, 50)).toBeNull();
  });

  it('maps a holding to a priced position', () => {
    const p = mapYieldToken({ token: susd3, wallet: WALLET, amount: 915.25, price: 1.3354, cashflows: null });
    expect(p).toMatchObject({ source: 'tokens', protocol: '3Jane', kind: 'vault', name: 'sUSD3', chain: 'ethereum', entry: null });
    expect(p.assetsUsd).toBeCloseTo(1222.22, 2);
    expect(p.externalId).toBe(susd3.address.toLowerCase());
  });
});
