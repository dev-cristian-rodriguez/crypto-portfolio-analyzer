/**
 * Uniswap v3 position math (also PancakeSwap v3, a fork with the same pool layout).
 * Amounts use floating point: they only feed USD valuations, where 1e-12 relative error is
 * irrelevant. Fee accounting uses exact uint256 arithmetic, as the contracts do.
 */

const Q96 = 2 ** 96;
const Q128 = 1n << 128n;
const MOD = 1n << 256n;

/** Subtraction modulo 2^256: fee growth counters are meant to overflow. */
const sub = (a: bigint, b: bigint) => (((a - b) % MOD) + MOD) % MOD;

export const sqrtPriceAtTick = (tick: number) => Math.pow(1.0001, tick / 2);

/** Raw token amounts (smallest units) held by `liquidity` between two ticks at the current price. */
export function amountsForLiquidity(
  liquidity: bigint,
  sqrtPriceX96: bigint,
  tickLower: number,
  tickUpper: number,
): { amount0: number; amount1: number } {
  const L = Number(liquidity);
  const sp = Number(sqrtPriceX96) / Q96;
  const sa = sqrtPriceAtTick(tickLower);
  const sb = sqrtPriceAtTick(tickUpper);
  if (sp <= sa) return { amount0: (L * (sb - sa)) / (sa * sb), amount1: 0 };
  if (sp >= sb) return { amount0: 0, amount1: L * (sb - sa) };
  return { amount0: (L * (sb - sp)) / (sp * sb), amount1: L * (sp - sa) };
}

export interface TickFees {
  feeGrowthOutside0X128: bigint;
  feeGrowthOutside1X128: bigint;
}

/** Fees earned and not yet collected, in raw units: the same formula the pool runs on collect. */
export function uncollectedFees(input: {
  liquidity: bigint;
  tickCurrent: number;
  tickLower: number;
  tickUpper: number;
  feeGrowthGlobal0X128: bigint;
  feeGrowthGlobal1X128: bigint;
  lower: TickFees;
  upper: TickFees;
  feeGrowthInside0LastX128: bigint;
  feeGrowthInside1LastX128: bigint;
  tokensOwed0: bigint;
  tokensOwed1: bigint;
}): { fees0: bigint; fees1: bigint } {
  const inside = (global: bigint, lowerOut: bigint, upperOut: bigint) => {
    const below = input.tickCurrent >= input.tickLower ? lowerOut : sub(global, lowerOut);
    const above = input.tickCurrent < input.tickUpper ? upperOut : sub(global, upperOut);
    return sub(sub(global, below), above);
  };
  const inside0 = inside(input.feeGrowthGlobal0X128, input.lower.feeGrowthOutside0X128, input.upper.feeGrowthOutside0X128);
  const inside1 = inside(input.feeGrowthGlobal1X128, input.lower.feeGrowthOutside1X128, input.upper.feeGrowthOutside1X128);
  return {
    fees0: input.tokensOwed0 + (input.liquidity * sub(inside0, input.feeGrowthInside0LastX128)) / Q128,
    fees1: input.tokensOwed1 + (input.liquidity * sub(inside1, input.feeGrowthInside1LastX128)) / Q128,
  };
}

/** Price of token0 in token1 at a tick, in whole-token units. */
export const priceAtTick = (tick: number, decimals0: number, decimals1: number) =>
  Math.pow(1.0001, tick) * Math.pow(10, decimals0 - decimals1);
