/** Display formatting. Rates arrive as fractions (0.12 = 12 %). */

const usdFull = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  maximumFractionDigits: 2,
  minimumFractionDigits: 2,
});

const usdCompact = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  notation: 'compact',
  maximumFractionDigits: 1,
});

export const DASH = '—';

export function usd(value: number | null | undefined, opts: { compact?: boolean; signed?: boolean } = {}): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return DASH;
  const abs = Math.abs(value);
  // Below one cent, show "< $0.01" rather than a misleading $0.00.
  if (abs > 0 && abs < 0.005) return `${value < 0 ? '-' : opts.signed ? '+' : ''}<$0.01`;
  const text = opts.compact && abs >= 100_000 ? usdCompact.format(abs) : usdFull.format(abs);
  const sign = value < 0 ? '-' : opts.signed && value > 0 ? '+' : '';
  return `${sign}${text}`;
}

export function pct(value: number | null | undefined, opts: { signed?: boolean; digits?: number } = {}): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return DASH;
  const digits = opts.digits ?? (Math.abs(value) >= 10 ? 0 : 2);
  const text = `${(Math.abs(value) * 100).toFixed(digits)} %`;
  const sign = value < 0 ? '-' : opts.signed && value > 0 ? '+' : '';
  return `${sign}${text}`;
}

export function num(value: number | null | undefined, digits = 2): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return DASH;
  return value.toLocaleString('en-US', { maximumFractionDigits: digits });
}

export function tokenAmount(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return DASH;
  const abs = Math.abs(value);
  const digits = abs >= 1000 ? 2 : abs >= 1 ? 4 : 6;
  return value.toLocaleString('en-US', { maximumFractionDigits: digits });
}

/** Axis ticks: in full under 10 000, compact above. */
export function axisUsd(value: number): string {
  const abs = Math.abs(value);
  const sign = value < 0 ? '-' : '';
  if (abs >= 10_000) return sign + usdCompact.format(abs).replace('.0', '');
  if (abs < 10) return `${sign}$${abs.toFixed(2)}`;
  return `${sign}$${Math.round(abs).toLocaleString('en-US')}`;
}

export function shortDate(iso: string | null): string {
  if (!iso) return DASH;
  const d = new Date(iso.length === 10 ? `${iso}T00:00:00Z` : iso);
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
}

export function dateTime(iso: string): string {
  return new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export function relativeTime(iso: string | null, now = Date.now()): string {
  if (!iso) return 'never';
  const seconds = Math.round((now - new Date(iso).getTime()) / 1000);
  if (seconds < 0) {
    const ahead = -seconds;
    if (ahead < 60) return 'in a few seconds';
    if (ahead < 3600) return `in ${Math.round(ahead / 60)} min`;
    return `in ${Math.round(ahead / 3600)} h`;
  }
  if (seconds < 45) return 'just now';
  if (seconds < 3600) return `${Math.round(seconds / 60)} min ago`;
  if (seconds < 86_400) return `${Math.round(seconds / 3600)} h ago`;
  return `${Math.round(seconds / 86_400)} d ago`;
}

export function days(value: number | null): string {
  if (value === null) return DASH;
  if (value < 1) return '< 1 day';
  const d = Math.floor(value);
  return `${d} day${d === 1 ? '' : 's'}`;
}

export function shortAddress(address: string | null): string {
  if (!address) return DASH;
  return `${address.slice(0, 4)}…${address.slice(-4)}`;
}

export const KIND_LABEL: Record<string, string> = {
  liquidity_pool: 'Liquidity pool',
  lending: 'Lending',
  yield: 'Yield (Pendle)',
  vault: 'Vault',
  staking: 'Staking',
  other: 'Other',
};

export const SOURCE_LABEL: Record<string, string> = {
  debank: 'DeBank',
  aave: 'Aave',
  pendle: 'Pendle',
  kamino: 'Kamino',
  clmm: 'On-chain pools',
  tokens: 'Yield tokens',
  manual: 'Manual',
};

export function chainLabel(chain: string): string {
  const special: Record<string, string> = { xdai: 'Gnosis', era: 'zkSync', bsc: 'BNB', avax: 'Avalanche' };
  return special[chain] ?? chain.charAt(0).toUpperCase() + chain.slice(1);
}
