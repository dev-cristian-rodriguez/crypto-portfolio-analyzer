import type { PortfolioSummaryDto } from '@cpa/shared';
import type { ReactNode } from 'react';
import { pct, usd } from '../lib/format';
import { healthSeverity, severityLabel, Signed, StatusChip } from './ui';

function Tile({ label, value, sub, hint }: { label: string; value: ReactNode; sub?: ReactNode; hint?: string }) {
  return (
    <div className="flex min-w-0 flex-col rounded-xl border border-border bg-surface-1 p-4" title={hint}>
      <div className="text-xs font-medium text-ink-2">{label}</div>
      <div className="mt-1.5 truncate text-2xl font-semibold text-ink">{value}</div>
      {sub && <div className="mt-1 text-xs text-ink-2">{sub}</div>}
    </div>
  );
}

const METHOD: Record<string, string> = {
  xirr: 'Money-weighted (XIRR)',
  capital_weighted: 'Capital-weighted average',
};

export function SummaryTiles({ summary }: { summary: PortfolioSummaryDto }) {
  const severity = healthSeverity(summary.lowestHealthFactor);
  return (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
      <Tile
        label="Capital invested"
        value={usd(summary.investedUsd, { compact: true })}
        sub={
          summary.needsEntryDataCount > 0
            ? `${summary.needsEntryDataCount} position${summary.needsEntryDataCount === 1 ? '' : 's'} without entry data not counted`
            : `${summary.positionsCount} open position${summary.positionsCount === 1 ? '' : 's'}`
        }
        hint="Deposits + repayments − withdrawals − borrowings, valued in USD on each date."
      />
      <Tile
        label="Net result"
        value={<Signed value={summary.netResultUsd}>{usd(summary.netResultUsd, { signed: true, compact: true })}</Signed>}
        sub={<>ROI <Signed value={summary.roi}>{pct(summary.roi, { signed: true })}</Signed></>}
        hint="Current value + pending fees + claimed fees − invested capital."
      />
      <Tile
        label="Current value"
        value={usd(summary.currentValueUsd, { compact: true })}
        sub={summary.debtUsd > 0 ? `After ${usd(summary.debtUsd, { compact: true })} of debt` : 'Including pending fees'}
      />
      <Tile
        label="Monthly return"
        value={<Signed value={summary.monthlyReturn}>{pct(summary.monthlyReturn, { signed: true })}</Signed>}
        sub="Annual return compounded to 30 days"
      />
      <Tile
        label="Annual return"
        value={<Signed value={summary.annualReturn}>{pct(summary.annualReturn, { signed: true })}</Signed>}
        sub={summary.annualMethod ? METHOD[summary.annualMethod] : 'Needs at least a week of history'}
        hint="XIRR weighs each deposit by how long it has been invested."
      />
      <Tile
        label={summary.lowestHealthFactor !== null ? 'Pending fees · Lowest health' : 'Pending fees'}
        value={usd(summary.pendingFeesUsd)}
        sub={
          severity ? (
            <span className="inline-flex items-center gap-1.5">
              <span className="tabular">HF {summary.lowestHealthFactor!.toFixed(2)}</span>
              <StatusChip severity={severity}>{severityLabel(severity)}</StatusChip>
            </span>
          ) : (
            'Unclaimed fees and rewards'
          )
        }
      />
    </div>
  );
}
