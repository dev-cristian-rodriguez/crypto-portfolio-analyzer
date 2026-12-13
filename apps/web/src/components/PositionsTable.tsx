import type { PositionDto, PositionKind } from '@cpa/shared';
import { AlertCircle, ChevronDown, ChevronRight, Clock } from 'lucide-react';
import { useMemo, useState } from 'react';
import { chainLabel, days, DASH, KIND_LABEL, pct, shortDate, SOURCE_LABEL, usd } from '../lib/format';
import { Badge, Card, cx, healthSeverity, Segmented, Signed, StatusChip } from './ui';

type Filter = 'all' | PositionKind;

const FILTER_ORDER: Filter[] = ['all', 'liquidity_pool', 'lending', 'yield', 'vault', 'staking', 'other'];

export function PositionsTable({ positions, onSelect }: { positions: PositionDto[]; onSelect: (id: string) => void }) {
  const [filter, setFilter] = useState<Filter>('all');
  const [showClosed, setShowClosed] = useState(false);
  const open = positions.filter((p) => p.status === 'open');
  const closed = positions.filter((p) => p.status === 'closed');

  const options = useMemo(
    () =>
      FILTER_ORDER.filter((f) => f === 'all' || open.some((p) => p.kind === f)).map((f) => ({
        value: f,
        label: f === 'all' ? 'All' : (KIND_LABEL[f] ?? f),
        count: f === 'all' ? open.length : open.filter((p) => p.kind === f).length,
      })),
    [open],
  );
  const visible = filter === 'all' ? open : open.filter((p) => p.kind === filter);
  const showLending = visible.some((p) => p.lending);

  return (
    <Card
      title="Positions"
      action={options.length > 2 ? <Segmented label="Filter by type" value={filter} options={options} onChange={setFilter} /> : undefined}
    >
      {open.length === 0 ? (
        <EmptyPositions />
      ) : (
        <div className="-mx-4 overflow-x-auto">
          <table className="w-full min-w-[980px] text-sm">
            <thead>
              <tr className="border-b border-border text-left text-xs text-ink-2">
                <th className="px-4 py-2 font-medium">Position</th>
                <th className="px-3 py-2 font-medium">Entry</th>
                <Num>Invested</Num>
                <Num>Value</Num>
                <Num>Pending fees</Num>
                <Num>Net result</Num>
                <Num>ROI</Num>
                <Num title="ROI compounded to 30 days">Monthly</Num>
                <Num title="ROI compounded to a year">APY</Num>
                {showLending && <th className="px-3 py-2 font-medium">Health</th>}
              </tr>
            </thead>
            <tbody>
              {visible.map((p) => (
                <Row key={p.id} position={p} showLending={showLending} onSelect={onSelect} />
              ))}
            </tbody>
          </table>
        </div>
      )}

      {closed.length > 0 && (
        <div className="mt-3 border-t border-border pt-3">
          <button type="button" onClick={() => setShowClosed((v) => !v)} className="inline-flex items-center gap-1 text-xs font-medium text-ink-2 hover:text-ink">
            {showClosed ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
            {closed.length} closed position{closed.length === 1 ? '' : 's'}
          </button>
          {showClosed && (
            <ul className="mt-2 divide-y divide-border">
              {closed.map((p) => (
                <li key={p.id}>
                  <button type="button" onClick={() => onSelect(p.id)} className="flex w-full items-center justify-between gap-3 px-1 py-2 text-left text-sm hover:bg-surface-2">
                    <span className="min-w-0 truncate">
                      {p.name} <span className="text-ink-3">· {p.protocol}</span>
                    </span>
                    <span className="text-xs text-ink-2">
                      Last value {usd(p.netValueUsd)} · result {usd(p.netResultUsd, { signed: true })}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </Card>
  );
}

function Num({ children, title }: { children: string; title?: string }) {
  return (
    <th className="px-3 py-2 text-right font-medium" title={title}>
      {children}
    </th>
  );
}

function Row({ position: p, showLending, onSelect }: { position: PositionDto; showLending: boolean; onSelect: (id: string) => void }) {
  const severity = healthSeverity(p.lending?.healthFactor ?? null);
  const r = p.returns;
  return (
    <tr
      onClick={() => onSelect(p.id)}
      onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), onSelect(p.id))}
      tabIndex={0}
      className="cursor-pointer border-b border-border last:border-0 hover:bg-surface-2 focus-visible:bg-surface-2 focus-visible:outline-none"
    >
      <td className="max-w-[320px] px-4 py-2.5">
        <div className="truncate font-medium text-ink" title={p.name}>{p.name}</div>
        <div className="mt-0.5 flex flex-wrap items-center gap-1">
          <span className="text-xs text-ink-2">{p.protocol}</span>
          <Badge>{chainLabel(p.chain)}</Badge>
          {(p.source === 'debank' || p.source === 'manual') && <Badge>{p.source === 'debank' ? 'via DeBank' : SOURCE_LABEL[p.source]}</Badge>}
          {p.stale && (
            <Badge tone="warning" title="The last sync could not refresh this position">
              <Clock className="size-3" aria-hidden /> Stale
            </Badge>
          )}
          {p.meta.inRange === false && <Badge tone="warning">Out of range</Badge>}
        </div>
      </td>
      <td className="px-3 py-2.5 whitespace-nowrap">
        {p.entryStatus === 'needs_entry_data' ? (
          <span className="inline-flex items-center gap-1 text-xs font-medium text-accent">
            <AlertCircle className="size-3.5" aria-hidden /> Add entry data
          </span>
        ) : (
          <>
            <div className="tabular text-ink">{shortDate(p.entryDate)}</div>
            <div className="text-xs text-ink-3">
              {days(r.daysHeld)}
              {p.entryStatus === 'auto' && ' · detected'}
            </div>
          </>
        )}
      </td>
      <Cell>{usd(p.investedUsd, { compact: true })}</Cell>
      <Cell>
        {usd(p.netValueUsd, { compact: true })}
        {p.debtUsd > 0 && <div className="text-xs text-ink-3">debt {usd(p.debtUsd, { compact: true })}</div>}
      </Cell>
      <Cell>{p.pendingFeesUsd > 0 ? usd(p.pendingFeesUsd) : DASH}</Cell>
      <Cell>
        <Signed value={p.netResultUsd}>{usd(p.netResultUsd, { signed: true, compact: true })}</Signed>
      </Cell>
      <Cell>
        <Signed value={r.roi}>{pct(r.roi, { signed: true })}</Signed>
      </Cell>
      <Cell muted={!r.annualizedReliable}>{pct(r.monthlyReturn, { signed: true })}</Cell>
      <Cell muted={!r.annualizedReliable} title={r.annualizedReliable ? undefined : 'Held under 7 days: annualized figures are not meaningful yet'}>
        {pct(r.annualReturn, { signed: true })}
      </Cell>
      {showLending && (
        <td className="px-3 py-2.5 whitespace-nowrap">
          {p.lending ? (
            severity ? (
              <div>
                <div className="tabular text-ink">HF {p.lending.healthFactor!.toFixed(2)}</div>
                <StatusChip severity={severity} />
              </div>
            ) : (
              <span className="text-xs text-ink-3">No debt</span>
            )
          ) : null}
        </td>
      )}
    </tr>
  );
}

function Cell({ children, muted, title }: { children: React.ReactNode; muted?: boolean; title?: string }) {
  return (
    <td title={title} className={cx('tabular px-3 py-2.5 text-right whitespace-nowrap', muted ? 'text-ink-3' : 'text-ink')}>
      {children}
    </td>
  );
}

function EmptyPositions() {
  return (
    <div className="py-10 text-center">
      <p className="text-sm font-medium text-ink">No positions yet</p>
      <p className="mx-auto mt-1 max-w-md text-sm text-ink-2">
        Add a wallet to detect Aave, Pendle and Kamino positions automatically (and every EVM protocol with a DeBank key), or add a
        position by hand for anything else.
      </p>
    </div>
  );
}
