import { emptyLending, type Cashflow } from './model';
import { computePositionMetrics, effectiveCashflows } from './position-metrics';

const flow = (over: Partial<Cashflow>): Cashflow => ({
  date: '2026-01-01',
  type: 'deposit',
  tokenId: null,
  symbol: null,
  amount: null,
  usdValue: null,
  origin: 'manual',
  note: null,
  ...over,
});

const noPrices = () => null;
const asOf = new Date('2026-04-01T00:00:00Z'); // 90 days after 2026-01-01

describe('computePositionMetrics', () => {
  it('computes invested, net result and returns for a liquidity pool', () => {
    const m = computePositionMetrics({
      valuation: { assetsUsd: 10_200, debtUsd: 0, pendingFeesUsd: 150, lending: null },
      cashflows: [
        flow({ usdValue: 10_000 }),
        flow({ date: '2026-02-15', type: 'claim', usdValue: 100 }),
      ],
      asOf,
      currentPrice: noPrices,
    });
    expect(m.entryDate).toBe('2026-01-01');
    expect(m.entryStatus).toBe('complete');
    expect(m.investedUsd).toBe(10_000);
    expect(m.claimedUsd).toBe(100);
    // 10 200 value + 150 pending + 100 claimed - 10 000 invested
    expect(m.netResultUsd).toBeCloseTo(450, 8);
    expect(m.returns.roi).toBeCloseTo(0.045, 10);
    expect(m.returns.daysHeld).toBeCloseTo(90, 8);
    expect(m.returns.monthlyReturn).toBeCloseTo(Math.pow(1.045, 30 / 90) - 1, 10);
    expect(m.returns.annualReturn).toBeCloseTo(Math.pow(1.045, 365 / 90) - 1, 10);
    expect(m.returns.annualReturnSimple).toBeCloseTo((0.045 * 365) / 90, 10);
    expect(m.returns.annualizedReliable).toBe(true);
    expect(m.returns.xirr).not.toBeNull();
  });

  it('nets borrowed capital out of a lending position', () => {
    // Deposit 10k of collateral, borrow 4k and take it out: 6k of own capital is at work.
    const m = computePositionMetrics({
      valuation: {
        assetsUsd: 10_300,
        debtUsd: 4_100,
        pendingFeesUsd: 0,
        lending: { ...emptyLending(), ltv: 4_100 / 10_300, liquidationLtv: 0.8 },
      },
      cashflows: [
        flow({ usdValue: 10_000 }),
        flow({ type: 'borrow', usdValue: 4_000 }),
      ],
      asOf,
      currentPrice: noPrices,
    });
    expect(m.investedUsd).toBe(6_000);
    expect(m.netValueUsd).toBeCloseTo(6_200, 8);
    expect(m.netResultUsd).toBeCloseTo(200, 8);
    expect(m.returns.roi).toBeCloseTo(200 / 6_000, 10);
    expect(m.liquidationBuffer).toBeCloseTo(1 - 4_100 / 10_300 / 0.8, 10);
  });

  it('counts repayments as capital put back in', () => {
    const m = computePositionMetrics({
      valuation: { assetsUsd: 5_000, debtUsd: 0, pendingFeesUsd: 0, lending: null },
      cashflows: [
        flow({ usdValue: 5_000 }),
        flow({ type: 'borrow', usdValue: 1_000 }),
        flow({ date: '2026-03-01', type: 'repay', usdValue: 1_020 }),
      ],
      asOf,
      currentPrice: noPrices,
    });
    expect(m.investedUsd).toBe(5_020);
    expect(m.netResultUsd).toBeCloseTo(-20, 8);
  });

  it('compares against holding the deposited tokens', () => {
    const prices: Record<string, number> = { 'coingecko:solana': 150, 'coingecko:usd-coin': 1 };
    const m = computePositionMetrics({
      valuation: { assetsUsd: 2_900, debtUsd: 0, pendingFeesUsd: 40, lending: null },
      cashflows: [
        flow({ tokenId: 'coingecko:solana', amount: 10, usdValue: 1_400 }),
        flow({ tokenId: 'coingecko:usd-coin', amount: 1_400, usdValue: 1_400 }),
      ],
      asOf,
      currentPrice: (id) => prices[id] ?? null,
    });
    expect(m.hodlValueUsd).toBe(2_900);
    expect(m.vsHodlUsd).toBeCloseTo(40, 8); // the fees are the only edge over holding
  });

  it('leaves HODL empty when a deposit has no token', () => {
    const m = computePositionMetrics({
      valuation: { assetsUsd: 100, debtUsd: 0, pendingFeesUsd: 0, lending: null },
      cashflows: [flow({ usdValue: 100 })],
      asOf,
      currentPrice: () => 1,
    });
    expect(m.hodlValueUsd).toBeNull();
  });

  it('needs entry data without cashflows', () => {
    const m = computePositionMetrics({
      valuation: { assetsUsd: 100, debtUsd: 0, pendingFeesUsd: 5, lending: null },
      cashflows: [],
      asOf,
      currentPrice: noPrices,
    });
    expect(m.entryStatus).toBe('needs_entry_data');
    expect(m.investedUsd).toBeNull();
    expect(m.netResultUsd).toBeNull();
    expect(m.equityUsd).toBe(105);
  });

  it('flags annualized figures on very young positions', () => {
    const m = computePositionMetrics({
      valuation: { assetsUsd: 1_010, debtUsd: 0, pendingFeesUsd: 0, lending: null },
      cashflows: [flow({ date: '2026-03-29', usdValue: 1_000 })],
      asOf,
      currentPrice: noPrices,
    });
    expect(m.returns.daysHeld).toBeCloseTo(3, 8);
    expect(m.returns.annualizedReliable).toBe(false);
  });

  it('leaves out cashflows without a USD value and reports them', () => {
    const m = computePositionMetrics({
      valuation: { assetsUsd: 1_000, debtUsd: 0, pendingFeesUsd: 0, lending: null },
      cashflows: [flow({ usdValue: 900 }), flow({ tokenId: 'coingecko:x', amount: 3 })],
      asOf,
      currentPrice: noPrices,
    });
    expect(m.investedUsd).toBe(900);
    expect(m.unpricedCashflows).toBe(1);
  });
});

describe('effectiveCashflows', () => {
  it('prefers entered data over detected data', () => {
    const auto = flow({ origin: 'auto', usdValue: 1 });
    const manual = flow({ origin: 'manual', usdValue: 2 });
    const file = flow({ origin: 'file', usdValue: 3 });
    expect(effectiveCashflows([auto, manual, file])).toEqual([manual, file]);
    expect(effectiveCashflows([auto])).toEqual([auto]);
  });
});
