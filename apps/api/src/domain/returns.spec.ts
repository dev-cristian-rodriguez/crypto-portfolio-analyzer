import { compound, scaleSimple, xirr } from './returns';

const d = (s: string) => new Date(`${s}T00:00:00Z`);

describe('compound', () => {
  it('scales a 1-year return to a month', () => {
    expect(compound(0.12, 365, 30)).toBeCloseTo(Math.pow(1.12, 30 / 365) - 1, 10);
  });

  it('annualizes a 30-day return', () => {
    expect(compound(0.01, 30, 365)).toBeCloseTo(Math.pow(1.01, 365 / 30) - 1, 10);
  });

  it('returns -100 % when everything was lost', () => {
    expect(compound(-1.2, 30, 365)).toBe(-1);
  });

  it('is undefined for a zero-length period', () => {
    expect(compound(0.1, 0, 365)).toBeNull();
  });
});

describe('scaleSimple', () => {
  it('scales linearly', () => {
    expect(scaleSimple(0.05, 73, 365)).toBeCloseTo(0.25, 10);
  });
});

describe('xirr', () => {
  it('matches the closed form for one deposit and one exit', () => {
    const rate = xirr([
      { at: d('2024-01-01'), amount: -1000 },
      { at: d('2025-01-01'), amount: 1100 },
    ]);
    // 2024 is a leap year: 366 days.
    expect(rate).toBeCloseTo(Math.pow(1.1, 365 / 366) - 1, 6);
  });

  it('weights a later top-up by the time it was invested', () => {
    const rate = xirr([
      { at: d('2025-01-01'), amount: -1000 },
      { at: d('2025-07-02'), amount: -1000 },
      { at: d('2026-01-01'), amount: 2150 },
    ]);
    // Manual check: NPV at the solved rate is ~0.
    expect(rate).not.toBeNull();
    const t0 = d('2025-01-01').getTime();
    const npv = [
      [d('2025-01-01'), -1000],
      [d('2025-07-02'), -1000],
      [d('2026-01-01'), 2150],
    ].reduce(
      (acc, [at, amount]) =>
        acc + (amount as number) / Math.pow(1 + rate!, ((at as Date).getTime() - t0) / 86_400_000 / 365),
      0,
    );
    expect(Math.abs(npv)).toBeLessThan(1e-6);
    expect(rate!).toBeGreaterThan(0.09);
    expect(rate!).toBeLessThan(0.11);
  });

  it('handles losses', () => {
    const rate = xirr([
      { at: d('2025-01-01'), amount: -1000 },
      { at: d('2026-01-01'), amount: 600 },
    ]);
    expect(rate).toBeCloseTo(-0.4, 6);
  });

  it('needs money in and money out', () => {
    expect(xirr([{ at: d('2025-01-01'), amount: -1000 }])).toBeNull();
    expect(
      xirr([
        { at: d('2025-01-01'), amount: 1000 },
        { at: d('2025-06-01'), amount: 1000 },
      ]),
    ).toBeNull();
  });

  it('is null for flows within the same day', () => {
    expect(
      xirr([
        { at: new Date('2025-01-01T00:00:00Z'), amount: -1000 },
        { at: new Date('2025-01-01T06:00:00Z'), amount: 1001 },
      ]),
    ).toBeNull();
  });
});
