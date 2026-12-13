import { axisUsd, pct, relativeTime, usd } from './format';

describe('usd', () => {
  it('formats and signs', () => {
    expect(usd(1234.5)).toBe('$1,234.50');
    expect(usd(-20)).toBe('-$20.00');
    expect(usd(20, { signed: true })).toBe('+$20.00');
    expect(usd(1_250_000, { compact: true })).toBe('$1.3M');
    expect(usd(0.001)).toBe('<$0.01');
    expect(usd(null)).toBe('—');
  });
});

describe('pct', () => {
  it('reads fractions as percentages', () => {
    expect(pct(0.1234)).toBe('12.34 %');
    expect(pct(-0.05, { signed: true })).toBe('-5.00 %');
    expect(pct(12.5)).toBe('1250 %');
    expect(pct(Number.NaN)).toBe('—');
  });
});

describe('axisUsd', () => {
  it('is full under 10K and compact above', () => {
    expect(axisUsd(2500)).toBe('$2,500');
    expect(axisUsd(20_000)).toBe('$20K');
    expect(axisUsd(-600)).toBe('-$600');
    expect(axisUsd(1.25)).toBe('$1.25');
  });
});

describe('relativeTime', () => {
  const now = Date.parse('2026-12-13T12:00:00Z');
  it('describes past and future', () => {
    expect(relativeTime('2026-12-13T11:55:00Z', now)).toBe('5 min ago');
    expect(relativeTime('2026-12-13T12:10:00Z', now)).toBe('in 10 min');
    expect(relativeTime(null, now)).toBe('never');
  });
});
