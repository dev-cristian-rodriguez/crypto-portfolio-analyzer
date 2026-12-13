import type { PositionDetailDto, TokenAmountDto } from '@cpa/shared';
import { useMutation } from '@tanstack/react-query';
import { ExternalLink, Pencil } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useInvalidateAll, usePosition } from '../hooks/queries';
import { api, ApiError } from '../lib/api';
import { axisUsd, chainLabel, dateTime, days, KIND_LABEL, num, pct, shortAddress, shortDate, SOURCE_LABEL, tokenAmount, usd } from '../lib/format';
import { CashflowEditor, cashflowErrors, type CashflowDraft, emptyCashflow, toCashflowInputs } from './CashflowEditor';
import { Badge, Button, cx, Dialog, healthSeverity, Signed, Spinner, StatusChip } from './ui';

export function PositionDrawer({ id, onClose }: { id: string | null; onClose: () => void }) {
  const { data, isLoading, error } = usePosition(id);
  return (
    <Dialog
      open={id !== null}
      onClose={onClose}
      side
      title={
        data ? (
          <div>
            <h2 className="truncate text-base font-semibold">{data.name}</h2>
            <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-ink-2">
              <span>{data.protocol}</span>
              <Badge>{chainLabel(data.chain)}</Badge>
              <Badge>{KIND_LABEL[data.kind]}</Badge>
              <Badge>{SOURCE_LABEL[data.source]}</Badge>
              {data.status === 'closed' && <Badge tone="warning">Closed</Badge>}
              {data.walletAddress && <span className="tabular">{shortAddress(data.walletAddress)}</span>}
            </div>
          </div>
        ) : (
          'Position'
        )
      }
    >
      {isLoading && <div className="flex justify-center py-20"><Spinner /></div>}
      {error && <p className="text-sm text-critical-text">{error.message}</p>}
      {data && <Detail position={data} onDeleted={onClose} />}
    </Dialog>
  );
}

function Detail({ position: p, onDeleted }: { position: PositionDetailDto; onDeleted: () => void }) {
  const [editing, setEditing] = useState(p.entryStatus === 'needs_entry_data');
  const invalidate = useInvalidateAll();
  const remove = useMutation({
    mutationFn: () => api.deletePosition(p.id),
    onSuccess: () => {
      void invalidate();
      onDeleted();
    },
  });
  const r = p.returns;

  return (
    <div className="flex flex-col gap-6">
      <section className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <Metric label="Invested">{usd(p.investedUsd)}</Metric>
        <Metric label="Net value">{usd(p.netValueUsd)}</Metric>
        <Metric label="Net result">
          <Signed value={p.netResultUsd}>{usd(p.netResultUsd, { signed: true })}</Signed>
        </Metric>
        <Metric label="Pending fees">{usd(p.pendingFeesUsd)}</Metric>
        <Metric label="Claimed fees">{usd(p.claimedUsd)}</Metric>
        <Metric label="ROI">
          <Signed value={r.roi}>{pct(r.roi, { signed: true })}</Signed>
        </Metric>
        <Metric label="Monthly" muted={!r.annualizedReliable}>{pct(r.monthlyReturn, { signed: true })}</Metric>
        <Metric label="APY (compounded)" muted={!r.annualizedReliable}>{pct(r.annualReturn, { signed: true })}</Metric>
        <Metric label="XIRR" muted={!r.annualizedReliable}>{pct(r.xirr, { signed: true })}</Metric>
        <Metric label="Entry date">{shortDate(p.entryDate)}</Metric>
        <Metric label="Held">{days(r.daysHeld)}</Metric>
        <Metric label="vs. holding the tokens">
          {p.vsHodlUsd === null ? <span className="text-ink-3">needs token amounts</span> : <Signed value={p.vsHodlUsd}>{usd(p.vsHodlUsd, { signed: true })}</Signed>}
        </Metric>
      </section>
      {!r.annualizedReliable && r.daysHeld !== null && (
        <p className="-mt-4 text-xs text-ink-3">Held under 7 days: monthly and annual figures will settle as time passes.</p>
      )}

      {p.lending && <LendingSection lending={p.lending} assets={p.assetsUsd} debt={p.debtUsd} />}

      <section className="grid gap-4 sm:grid-cols-2">
        <TokenList title="Supplied / holding" tokens={p.supplied} />
        {p.borrowed.length > 0 && <TokenList title="Borrowed" tokens={p.borrowed} />}
        {p.rewards.length > 0 && <TokenList title="Pending rewards" tokens={p.rewards} />}
      </section>

      <HistoryChart history={p.history} />

      <section>
        <div className="mb-2 flex items-center justify-between">
          <h3 className="text-sm font-semibold">Entry data</h3>
          {!editing && (
            <Button size="sm" onClick={() => setEditing(true)}>
              <Pencil className="size-3.5" /> {p.entryStatus === 'complete' ? 'Edit' : 'Enter manually'}
            </Button>
          )}
        </div>
        <EntryNotice status={p.entryStatus} />
        {editing ? (
          <EntryEditor position={p} onDone={() => setEditing(false)} />
        ) : (
          <CashflowTable position={p} />
        )}
      </section>

      {(p.meta.notes.length > 0 || p.meta.url || p.meta.expiry) && (
        <section className="rounded-lg bg-surface-2 p-3 text-xs text-ink-2">
          {p.meta.expiry && <p>Maturity: {shortDate(p.meta.expiry)}</p>}
          {p.meta.notes.map((n) => (
            <p key={n} className="break-words">{n}</p>
          ))}
          {p.meta.url && (
            <a href={p.meta.url} target="_blank" rel="noreferrer" className="mt-1 inline-flex items-center gap-1 font-medium text-accent hover:underline">
              Open in {p.protocol} <ExternalLink className="size-3" />
            </a>
          )}
        </section>
      )}

      <footer className="flex items-center justify-between border-t border-border pt-3 text-xs text-ink-3">
        <span className="min-w-0">
          {p.updatedAt ? `Updated ${dateTime(p.updatedAt)}` : ''}
          {p.stale && ' · last sync failed, figures may be outdated'}
          <span className="block break-all" title="Use this key under `entries:` in positions.yaml">
            Key: <code className="select-all">{p.key}</code>
          </span>
        </span>
        {p.source === 'manual' && (
          <Button variant="danger" size="sm" loading={remove.isPending} onClick={() => confirm('Delete this manual position?') && remove.mutate()}>
            Delete position
          </Button>
        )}
      </footer>
      {remove.error && <p className="text-xs text-critical-text">{remove.error.message}</p>}
    </div>
  );
}

function Metric({ label, children, muted }: { label: string; children: ReactNode; muted?: boolean }) {
  return (
    <div className="min-w-0">
      <div className="text-xs text-ink-2">{label}</div>
      <div className={cx('tabular mt-0.5 truncate text-sm font-semibold', muted ? 'text-ink-3' : 'text-ink')}>{children}</div>
    </div>
  );
}

function LendingSection({ lending, assets, debt }: { lending: NonNullable<PositionDetailDto['lending']>; assets: number; debt: number }) {
  const severity = healthSeverity(lending.healthFactor);
  const ltvShare = lending.ltv !== null && lending.liquidationLtv ? Math.min(lending.ltv / lending.liquidationLtv, 1) : null;
  const meterColor = severity ? `var(--${severity})` : 'var(--seq)';
  return (
    <section className="rounded-lg border border-border p-3">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">Lending health</h3>
        {severity ? (
          <span className="flex items-center gap-2 text-sm">
            <span className="tabular font-semibold">HF {lending.healthFactor!.toFixed(2)}</span>
            <StatusChip severity={severity} />
          </span>
        ) : (
          <span className="text-xs text-ink-2">No debt: no liquidation risk</span>
        )}
      </div>
      {ltvShare !== null && debt > 0 && (
        <div className="mb-3" role="meter" aria-label="Loan-to-value against the liquidation threshold" aria-valuenow={Math.round(ltvShare * 100)} aria-valuemin={0} aria-valuemax={100}>
          <div className="mb-1 flex justify-between text-xs text-ink-2">
            <span>LTV {pct(lending.ltv)}</span>
            <span>Liquidation at {pct(lending.liquidationLtv)}</span>
          </div>
          <div className="h-2 rounded-full" style={{ background: `color-mix(in oklab, ${meterColor} 22%, var(--surface-2))` }}>
            <div className="h-2 rounded-full" style={{ width: `${ltvShare * 100}%`, background: meterColor }} />
          </div>
          {lending.liquidationBuffer !== null && (
            <p className="mt-1 text-xs text-ink-2">
              Collateral can fall about <span className="font-semibold text-ink">{pct(lending.liquidationBuffer)}</span> (at constant debt) before liquidation.
            </p>
          )}
        </div>
      )}
      <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-xs sm:grid-cols-4">
        <Def label="Collateral">{usd(assets)}</Def>
        <Def label="Debt">{usd(debt)}</Def>
        <Def label="Supply APY">{pct(lending.supplyApy)}</Def>
        <Def label="Borrow APY">{pct(lending.borrowApy)}</Def>
        <Def label="Net APY">{pct(lending.netApy, { signed: true })}</Def>
        <Def label="Leverage">{lending.leverage === null ? '—' : `${num(lending.leverage)}×`}</Def>
      </dl>
    </section>
  );
}

function Def({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-ink-2">{label}</dt>
      <dd className="tabular font-medium text-ink">{children}</dd>
    </div>
  );
}

function TokenList({ title, tokens }: { title: string; tokens: TokenAmountDto[] }) {
  return (
    <div>
      <h3 className="mb-1 text-xs font-medium text-ink-2">{title}</h3>
      {tokens.length === 0 ? (
        <p className="text-xs text-ink-3">Not reported by the source.</p>
      ) : (
        <ul className="divide-y divide-border rounded-lg border border-border">
          {tokens.map((t, i) => (
            <li key={`${t.symbol}-${i}`} className="flex items-center justify-between gap-2 px-3 py-1.5 text-sm">
              <span className="truncate font-medium" title={t.tokenId ?? undefined}>{t.symbol}</span>
              <span className="tabular text-right text-xs">
                {t.amount !== null && <span className="text-ink">{tokenAmount(t.amount)} </span>}
                <span className="text-ink-2">{usd(t.valueUsd)}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function HistoryChart({ history }: { history: PositionDetailDto['history'] }) {
  if (history.length < 2) return null;
  const points = history.map((h) => ({ ...h, t: new Date(h.ts).getTime(), total: h.netValueUsd + h.pendingFeesUsd }));
  return (
    <section>
      <h3 className="mb-2 text-sm font-semibold">Value over time</h3>
      <div className="h-40">
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={points} margin={{ top: 4, right: 8, bottom: 0, left: 0 }}>
            <CartesianGrid vertical={false} stroke="var(--grid)" />
            <XAxis dataKey="t" type="number" scale="time" domain={['dataMin', 'dataMax']} tick={{ fill: 'var(--text-secondary)', fontSize: 11 }} tickLine={false} axisLine={{ stroke: 'var(--axis)' }} tickFormatter={(t: number) => new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })} minTickGap={40} />
            <YAxis tick={{ fill: 'var(--text-secondary)', fontSize: 11 }} tickLine={false} axisLine={false} tickFormatter={axisUsd} width={60} domain={['auto', 'auto']} />
            <Tooltip
              cursor={{ stroke: 'var(--axis)' }}
              content={({ active, payload }) => {
                const pt = payload?.[0]?.payload as (typeof points)[number] | undefined;
                if (!active || !pt) return null;
                return (
                  <div className="rounded-lg border border-border bg-surface-1 px-3 py-2 text-xs shadow-lg">
                    <div className="font-medium">{dateTime(pt.ts)}</div>
                    <div className="tabular text-ink-2">Value incl. pending fees: <span className="text-ink">{usd(pt.total)}</span></div>
                  </div>
                );
              }}
            />
            <Area type="monotone" dataKey="total" stroke="var(--series-1)" strokeWidth={2} fill="var(--series-1)" fillOpacity={0.1} isAnimationActive={false} activeDot={{ r: 4, stroke: 'var(--surface-1)', strokeWidth: 2 }} />
          </AreaChart>
        </ResponsiveContainer>
      </div>
    </section>
  );
}

function EntryNotice({ status }: { status: PositionDetailDto['entryStatus'] }) {
  if (status === 'complete') return null;
  return (
    <p className="mb-3 rounded-lg bg-accent-soft px-3 py-2 text-xs text-ink">
      {status === 'auto'
        ? 'Detected from the protocol’s history. Enter it by hand if it is off (e.g. the position was moved from another wallet).'
        : 'No entry date or deposit amounts were found for this position. Add the initial deposit (and any later ones) to see its returns.'}
    </p>
  );
}

const TYPE: Record<string, string> = { deposit: 'Deposit', withdraw: 'Withdraw', borrow: 'Borrow', repay: 'Repay', claim: 'Claim' };

function CashflowTable({ position: p }: { position: PositionDetailDto }) {
  const invalidate = useInvalidateAll();
  const clear = useMutation({ mutationFn: () => api.clearEntry(p.id), onSuccess: () => void invalidate() });
  const entered = p.cashflows.filter((c) => c.origin !== 'auto');
  const shown = entered.length > 0 ? entered : p.cashflows;
  if (shown.length === 0) return null;
  return (
    <div>
      <div className="overflow-x-auto rounded-lg border border-border">
        <table className="w-full text-xs">
          <thead className="bg-surface-2 text-left text-ink-2">
            <tr>
              <th className="px-3 py-1.5 font-medium">Date</th>
              <th className="px-3 py-1.5 font-medium">Type</th>
              <th className="px-3 py-1.5 font-medium">Token</th>
              <th className="px-3 py-1.5 text-right font-medium">Amount</th>
              <th className="px-3 py-1.5 text-right font-medium">USD</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((c) => (
              <tr key={c.id} className="border-t border-border" title={c.note ?? undefined}>
                <td className="tabular px-3 py-1.5">{shortDate(c.date)}</td>
                <td className="px-3 py-1.5">{TYPE[c.type]}</td>
                <td className="px-3 py-1.5" title={c.tokenId ?? undefined}>{c.symbol ?? '—'}</td>
                <td className="tabular px-3 py-1.5 text-right">{tokenAmount(c.amount)}</td>
                <td className="tabular px-3 py-1.5 text-right">{c.usdValue === null ? <span className="text-ink-3">pricing…</span> : usd(c.usdValue)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {entered.some((c) => c.origin === 'manual') && p.source !== 'manual' && (
        <Button variant="ghost" size="sm" className="mt-2" loading={clear.isPending} onClick={() => clear.mutate()}>
          Discard my entry data{p.cashflows.some((c) => c.origin === 'auto') ? ' and use the detected one' : ''}
        </Button>
      )}
      {entered.some((c) => c.origin === 'file') && <p className="mt-2 text-xs text-ink-3">Comes from positions.yaml.</p>}
    </div>
  );
}

function EntryEditor({ position: p, onDone }: { position: PositionDetailDto; onDone: () => void }) {
  const invalidate = useInvalidateAll();
  const entered = p.cashflows.filter((c) => c.origin !== 'auto');
  const [drafts, setDrafts] = useState<CashflowDraft[]>(() =>
    entered.length > 0
      ? entered.map((c) => ({
          ...emptyCashflow(c.type),
          date: c.date.slice(0, 10),
          mode: c.tokenId ? 'token' : 'usd',
          tokenId: c.tokenId ?? '',
          amount: c.amount?.toString() ?? '',
          usdValue: c.usdValue?.toString() ?? '',
          note: c.note ?? '',
        }))
      : [emptyCashflow()],
  );
  const save = useMutation({
    mutationFn: () => api.setEntry(p.id, { cashflows: toCashflowInputs(drafts) }),
    onSuccess: () => {
      void invalidate();
      onDone();
    },
  });
  const issues = save.error instanceof ApiError ? save.error.issues : [];

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate();
      }}
      className="flex flex-col gap-3"
    >
      <p className="text-xs text-ink-2">
        List the money that went in (deposits, repayments) and came out (withdrawals, borrowings, claimed fees). Token amounts are
        priced in USD on each date.
      </p>
      <CashflowEditor value={drafts} onChange={setDrafts} errors={cashflowErrors(issues)} />
      {save.error && issues.length === 0 && <p className="text-xs text-critical-text">{save.error.message}</p>}
      <div className="flex justify-end gap-2">
        {p.entryStatus !== 'needs_entry_data' && (
          <Button variant="ghost" onClick={onDone}>Cancel</Button>
        )}
        <Button type="submit" variant="primary" loading={save.isPending}>Save entry data</Button>
      </div>
    </form>
  );
}
