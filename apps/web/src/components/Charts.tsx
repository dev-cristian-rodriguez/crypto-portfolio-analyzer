import type { KindBreakdownDto, PortfolioHistoryPointDto, PositionDto } from '@cpa/shared';
import { useState } from 'react';
import {
  Area,
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
  LabelList,
  Line,
  Rectangle,
  type RectangleProps,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useHistory } from '../hooks/queries';
import { axisUsd, dateTime, KIND_LABEL, usd } from '../lib/format';
import { Card, Segmented, Spinner } from './ui';

const tick = { fill: 'var(--text-secondary)', fontSize: 11 };

function TooltipBox({ title, rows }: { title: string; rows: { key: string; color?: string; label: string; value: string }[] }) {
  return (
    <div className="min-w-44 rounded-lg border border-border bg-surface-1 px-3 py-2 text-xs shadow-lg">
      <div className="mb-1 font-medium text-ink">{title}</div>
      {rows.map((r) => (
        <div key={r.key} className="flex items-center justify-between gap-4 py-0.5">
          <span className="flex items-center gap-1.5 text-ink-2">
            {r.color && <span className="inline-block h-0.5 w-3 rounded-full" style={{ background: r.color }} />}
            {r.label}
          </span>
          <span className="tabular font-medium text-ink">{r.value}</span>
        </div>
      ))}
    </div>
  );
}

function LegendKey({ color, label, dashed }: { color: string; label: string; dashed?: boolean }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-ink-2">
      <svg width="14" height="4" aria-hidden>
        <line x1="1" y1="2" x2="13" y2="2" stroke={color} strokeWidth="2" strokeLinecap="round" strokeDasharray={dashed ? '3 3' : undefined} />
      </svg>
      {label}
    </span>
  );
}

const RANGES = [
  { value: '7', label: '7D' },
  { value: '30', label: '30D' },
  { value: '90', label: '90D' },
  { value: '365', label: '1Y' },
] as const;

/** Portfolio value against the capital invested, one point per sync. */
export function ValueHistoryChart() {
  const [range, setRange] = useState<(typeof RANGES)[number]['value']>('30');
  const { data, isLoading } = useHistory(Number(range));
  const points = (data ?? []).map((p) => ({ ...p, t: new Date(p.ts).getTime() }));
  const last = points.at(-1);

  return (
    <Card
      title="Value vs. invested capital"
      action={<Segmented label="Time range" value={range} options={[...RANGES]} onChange={setRange} />}
      className="lg:col-span-2"
    >
      <div className="mb-2 flex flex-wrap gap-4">
        <LegendKey color="var(--series-1)" label="Current value" />
        <LegendKey color="var(--series-2)" label="Invested capital" />
      </div>
      <div className="h-64">
        {isLoading ? (
          <div className="flex h-full items-center justify-center"><Spinner /></div>
        ) : points.length < 2 ? (
          <div className="flex h-full items-center justify-center text-center text-sm text-ink-2">
            The chart fills in as syncs run (every few minutes).
          </div>
        ) : (
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={points} margin={{ top: 8, right: 96, bottom: 0, left: 0 }}>
              <CartesianGrid vertical={false} stroke="var(--grid)" />
              <XAxis
                dataKey="t"
                type="number"
                scale="time"
                domain={['dataMin', 'dataMax']}
                tick={tick}
                tickLine={false}
                axisLine={{ stroke: 'var(--axis)' }}
                tickFormatter={(t: number) => new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}
                minTickGap={40}
              />
              <YAxis tick={tick} tickLine={false} axisLine={false} tickFormatter={axisUsd} width={64} domain={['auto', 'auto']} />
              <Tooltip
                cursor={{ stroke: 'var(--axis)', strokeWidth: 1 }}
                content={({ active, payload }) => {
                  const p = payload?.[0]?.payload as (PortfolioHistoryPointDto & { t: number }) | undefined;
                  if (!active || !p) return null;
                  return (
                    <TooltipBox
                      title={dateTime(p.ts)}
                      rows={[
                        { key: 'v', color: 'var(--series-1)', label: 'Current value', value: usd(p.currentValueUsd) },
                        { key: 'i', color: 'var(--series-2)', label: 'Invested', value: usd(p.investedUsd) },
                        { key: 'r', label: 'Difference', value: usd(p.currentValueUsd - p.investedUsd, { signed: true }) },
                      ]}
                    />
                  );
                }}
              />
              <Area type="monotone" dataKey="currentValueUsd" stroke="none" fill="var(--series-1)" fillOpacity={0.1} isAnimationActive={false} />
              <Line
                type="stepAfter"
                dataKey="investedUsd"
                stroke="var(--series-2)"
                strokeWidth={2}
                dot={false}
                activeDot={{ r: 4, stroke: 'var(--surface-1)', strokeWidth: 2 }}
                isAnimationActive={false}
              >
                <LabelList
                  dataKey="investedUsd"
                  content={(props) => endLabel(props, points.length, 'Invested', last?.investedUsd)}
                />
              </Line>
              <Line
                type="monotone"
                dataKey="currentValueUsd"
                stroke="var(--series-1)"
                strokeWidth={2}
                dot={false}
                activeDot={{ r: 4, stroke: 'var(--surface-1)', strokeWidth: 2 }}
                isAnimationActive={false}
              >
                <LabelList
                  dataKey="currentValueUsd"
                  content={(props) => endLabel(props, points.length, 'Value', last?.currentValueUsd)}
                />
              </Line>
            </ComposedChart>
          </ResponsiveContainer>
        )}
      </div>
    </Card>
  );
}

/** Direct label at a line's last point: name and value, in text ink. */
function endLabel(
  props: { index?: number; x?: number | string; y?: number | string },
  count: number,
  name: string,
  value: number | undefined,
) {
  if (props.index !== count - 1 || value === undefined) return null;
  const x = Number(props.x);
  const y = Number(props.y);
  return (
    <g>
      <circle cx={x} cy={y} r={4} fill={name === 'Value' ? 'var(--series-1)' : 'var(--series-2)'} stroke="var(--surface-1)" strokeWidth={2} />
      <text x={x + 10} y={y} dy={4} fontSize={11} fill="var(--text-primary)">
        <tspan fontWeight={600}>{axisUsd(value)}</tspan>
        <tspan fill="var(--text-secondary)"> {name}</tspan>
      </text>
    </g>
  );
}

/** Net result per position: a diverging bar around zero, gains one pole, losses the other. */
export function ResultByPositionChart({ positions, onSelect }: { positions: PositionDto[]; onSelect: (id: string) => void }) {
  const rows = positions
    .filter((p) => p.status === 'open' && p.netResultUsd !== null)
    .sort((a, b) => Math.abs(b.netResultUsd!) - Math.abs(a.netResultUsd!))
    .slice(0, 8)
    .sort((a, b) => b.netResultUsd! - a.netResultUsd!)
    .map((p) => ({ id: p.id, name: p.name, protocol: p.protocol, value: p.netResultUsd!, roi: p.returns.roi }));
  const hidden = positions.filter((p) => p.status === 'open' && p.netResultUsd !== null).length - rows.length;

  return (
    <Card title="Net result by position" action={hidden > 0 ? <span className="text-xs text-ink-3">Top 8 by size · {hidden} more in the table</span> : undefined}>
      {rows.length === 0 ? (
        <p className="py-10 text-center text-sm text-ink-2">Add entry data to a position to see its result.</p>
      ) : (
        <div style={{ height: Math.max(rows.length * 36 + 24, 120) }}>
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={rows} layout="vertical" margin={{ top: 0, right: 72, bottom: 0, left: 0 }} barCategoryGap={8}>
              <CartesianGrid horizontal={false} stroke="var(--grid)" />
              <XAxis type="number" tick={tick} tickLine={false} axisLine={false} tickFormatter={axisUsd} />
              <YAxis
                type="category"
                dataKey="name"
                tickLine={false}
                axisLine={false}
                width={196}
                tick={({ x, y, payload }: { x: number | string; y: number | string; payload: { value: string } }) => (
                  // One line, truncated: Recharts would otherwise wrap long names into broken lines.
                  <text x={Number(x) - 8} y={Number(y)} dy={4} textAnchor="end" fontSize={11} fill="var(--text-secondary)">
                    <title>{payload.value}</title>
                    {truncate(payload.value, 28)}
                  </text>
                )}
              />
              <ReferenceLine x={0} stroke="var(--axis)" />
              <Tooltip
                cursor={{ fill: 'var(--surface-2)' }}
                content={({ active, payload }) => {
                  const r = payload?.[0]?.payload as (typeof rows)[number] | undefined;
                  if (!active || !r) return null;
                  return (
                    <TooltipBox
                      title={r.name}
                      rows={[
                        { key: 'p', label: 'Protocol', value: r.protocol },
                        { key: 'v', label: 'Net result', value: usd(r.value, { signed: true }) },
                        { key: 'r', label: 'ROI', value: r.roi === null ? '—' : `${(r.roi * 100).toFixed(2)} %` },
                      ]}
                    />
                  );
                }}
              />
              <Bar
                dataKey="value"
                barSize={18}
                isAnimationActive={false}
                className="cursor-pointer"
                onClick={(d: { payload?: { id: string } }) => d.payload && onSelect(d.payload.id)}
                shape={(props: RectangleProps & { payload?: { value: number } }) => {
                  const gain = (props.payload?.value ?? 0) >= 0;
                  // Rounded at the data end, square at the zero baseline.
                  return <Rectangle {...props} fill={gain ? 'var(--div-pos)' : 'var(--div-neg)'} radius={gain ? [0, 4, 4, 0] : [4, 0, 0, 4]} />;
                }}
              >
                <LabelList
                  dataKey="value"
                  content={(props) => {
                    const value = Number(props.value);
                    const x = Number(props.x) + Number(props.width);
                    const y = Number(props.y) + Number(props.height) / 2;
                    return (
                      <text x={value >= 0 ? x + 6 : Number(props.x) + Number(props.width) - 6} y={y} dy={4} fontSize={11} fill="var(--text-primary)" textAnchor={value >= 0 ? 'start' : 'end'}>
                        {usd(value, { signed: true, compact: true })}
                      </text>
                    );
                  }}
                />
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
    </Card>
  );
}

/** Where the money sits, by position type. One series: one hue, no legend. */
export function AllocationChart({ byKind }: { byKind: KindBreakdownDto[] }) {
  const total = byKind.reduce((acc, k) => acc + Math.max(k.netValueUsd, 0), 0);
  const rows = byKind
    .filter((k) => k.netValueUsd > 0)
    .map((k) => ({ ...k, label: KIND_LABEL[k.kind] ?? k.kind, share: total > 0 ? k.netValueUsd / total : 0 }));

  return (
    <Card title="Allocation by type">
      {rows.length === 0 ? (
        <p className="py-10 text-center text-sm text-ink-2">No open positions yet.</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {rows.map((r) => (
            <li key={r.kind} className="group" title={`${r.label}: ${usd(r.netValueUsd)} · ${r.count} position${r.count === 1 ? '' : 's'}`}>
              <div className="mb-1 flex items-baseline justify-between gap-2 text-xs">
                <span className="text-ink">
                  {r.label} <span className="text-ink-3">· {r.count}</span>
                </span>
                <span className="tabular text-ink">
                  {usd(r.netValueUsd, { compact: true })} <span className="text-ink-3">{(r.share * 100).toFixed(1)} %</span>
                </span>
              </div>
              <div className="h-2 rounded-full bg-surface-2">
                <div className="h-2 rounded-full transition-[width] group-hover:opacity-80" style={{ width: `${Math.max(r.share * 100, 1)}%`, background: 'var(--seq)' }} />
              </div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function truncate(s: string, n: number) {
  return s.length > n ? `${s.slice(0, n - 1)}…` : s;
}
