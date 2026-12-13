/** Return math. Rates are fractions (0.1 = 10 %). Pure functions, no I/O. */

export const DAY_MS = 86_400_000;

/** Below this holding period, annualized figures are flagged as unreliable. */
export const MIN_DAYS_FOR_ANNUALIZING = 7;

export interface DatedAmount {
  /** Instant of the flow. */
  at: Date;
  /** Investor's point of view: money put in is negative, money received is positive. */
  amount: number;
}

export function daysBetween(from: Date, to: Date): number {
  return (to.getTime() - from.getTime()) / DAY_MS;
}

/** Compounds a return earned over `days` to a `periodDays` horizon. Null when undefined. */
export function compound(roi: number, days: number, periodDays: number): number | null {
  if (!Number.isFinite(roi) || days <= 0) return null;
  const growth = 1 + roi;
  if (growth <= 0) return -1;
  const value = Math.pow(growth, periodDays / days) - 1;
  return Number.isFinite(value) ? value : null;
}

/** Scales a return earned over `days` linearly to a `periodDays` horizon. */
export function scaleSimple(roi: number, days: number, periodDays: number): number | null {
  if (!Number.isFinite(roi) || days <= 0) return null;
  return (roi * periodDays) / days;
}

function npv(rate: number, flows: DatedAmount[], t0: number): number {
  return flows.reduce(
    (acc, f) => acc + f.amount / Math.pow(1 + rate, (f.at.getTime() - t0) / DAY_MS / 365),
    0,
  );
}

function dNpv(rate: number, flows: DatedAmount[], t0: number): number {
  return flows.reduce((acc, f) => {
    const years = (f.at.getTime() - t0) / DAY_MS / 365;
    return acc - (years * f.amount) / Math.pow(1 + rate, years + 1);
  }, 0);
}

/**
 * Annualized money-weighted return (XIRR) of irregular cashflows.
 * Returns null when there is no sign change or the flows span less than a day.
 */
export function xirr(flows: DatedAmount[]): number | null {
  const valid = flows.filter((f) => Number.isFinite(f.amount) && f.amount !== 0);
  if (valid.length < 2) return null;
  if (!valid.some((f) => f.amount < 0) || !valid.some((f) => f.amount > 0)) return null;

  const sorted = [...valid].sort((a, b) => a.at.getTime() - b.at.getTime());
  const t0 = sorted[0]!.at.getTime();
  const span = (sorted[sorted.length - 1]!.at.getTime() - t0) / DAY_MS;
  if (span < 1) return null;

  // Newton-Raphson from a few starting points.
  for (const guess of [0.1, 0, 1, -0.5]) {
    let rate = guess;
    for (let i = 0; i < 100; i++) {
      const value = npv(rate, sorted, t0);
      const derivative = dNpv(rate, sorted, t0);
      if (!Number.isFinite(value) || !Number.isFinite(derivative) || derivative === 0) break;
      const next = rate - value / derivative;
      if (next <= -1) break;
      if (Math.abs(next - rate) < 1e-10) return next;
      rate = next;
    }
  }

  // Bisection fallback on (-0.9999, 1e6).
  let lo = -0.9999;
  let hi = 1e6;
  let fLo = npv(lo, sorted, t0);
  const fHi = npv(hi, sorted, t0);
  if (!Number.isFinite(fLo) || !Number.isFinite(fHi) || fLo * fHi > 0) return null;
  for (let i = 0; i < 300; i++) {
    const mid = (lo + hi) / 2;
    const fMid = npv(mid, sorted, t0);
    if (Math.abs(fMid) < 1e-9 || hi - lo < 1e-12) return mid;
    if (fLo * fMid < 0) {
      hi = mid;
    } else {
      lo = mid;
      fLo = fMid;
    }
  }
  return (lo + hi) / 2;
}
