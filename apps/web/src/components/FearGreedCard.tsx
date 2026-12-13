import type { FearGreedDto } from '@cpa/shared';
import { Line, LineChart, ResponsiveContainer, Tooltip, YAxis } from 'recharts';
import { relativeTime, shortDate } from '../lib/format';
import { Card } from './ui';

/** Alternative.me's bands. Fear and greed are opposite poles: a diverging scale, gray in the middle. */
const BANDS = [
  { from: 0, to: 25, range: '0–24', label: 'Extreme fear', color: 'var(--div-neg)' },
  { from: 25, to: 45, range: '25–44', label: 'Fear', color: 'color-mix(in oklab, var(--div-neg) 50%, var(--div-mid))' },
  { from: 45, to: 56, range: '45–55', label: 'Neutral', color: 'var(--div-mid)' },
  { from: 56, to: 76, range: '56–75', label: 'Greed', color: 'color-mix(in oklab, var(--div-pos) 50%, var(--div-mid))' },
  { from: 76, to: 100, range: '76–100', label: 'Extreme greed', color: 'var(--div-pos)' },
];

export function FearGreedCard({ data }: { data: FearGreedDto | null }) {
  if (!data) {
    return (
      <Card title="Fear & Greed Index" className="flex flex-col">
        <p className="text-sm text-ink-2">Unavailable right now. It will appear once alternative.me answers.</p>
      </Card>
    );
  }
  const previous = data.history.at(-2)?.value ?? null;
  const weekAgo = data.history.at(-8)?.value ?? null;

  return (
    <Card
      title="Fear & Greed Index"
      action={<span className="text-xs text-ink-3">alternative.me · {relativeTime(data.updatedAt)}</span>}
      className="flex flex-col"
    >
      <div className="flex items-end justify-between gap-4">
        <div>
          <div className="text-5xl font-semibold leading-none text-ink">{data.value}</div>
          <div className="mt-1.5 text-sm font-medium text-ink">{data.classification}</div>
        </div>
        <dl className="grid grid-cols-2 gap-x-4 gap-y-0.5 text-right text-xs">
          <dt className="text-ink-3">Yesterday</dt>
          <dd className="tabular text-ink-2">{previous ?? '—'}</dd>
          <dt className="text-ink-3">7 days ago</dt>
          <dd className="tabular text-ink-2">{weekAgo ?? '—'}</dd>
        </dl>
      </div>

      <div className="mt-4" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={data.value} aria-valuetext={`${data.value}, ${data.classification}`}>
        <div className="relative">
          <div className="flex h-2 gap-[2px] overflow-hidden rounded-full">
            {BANDS.map((b) => (
              <div key={b.label} style={{ flexGrow: b.to - b.from, background: b.color }} title={`${b.label}: ${b.range}`} />
            ))}
          </div>
          <div
            className="absolute -top-1 size-4 -translate-x-1/2 rounded-full border-2 bg-surface-1"
            style={{ left: `${data.value}%`, borderColor: 'var(--text-primary)' }}
            aria-hidden
          />
        </div>
        <div className="mt-1.5 flex justify-between text-[11px] text-ink-3">
          <span>Extreme fear</span>
          <span>Neutral</span>
          <span>Extreme greed</span>
        </div>
      </div>

      {data.history.length > 2 && (
        <div className="mt-3 h-12" aria-label={`Last ${data.history.length} days`}>
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={data.history} margin={{ top: 4, right: 4, bottom: 4, left: 4 }}>
              <YAxis hide domain={[0, 100]} />
              <Tooltip
                cursor={{ stroke: 'var(--axis)', strokeWidth: 1 }}
                content={({ active, payload }) => {
                  const point = payload?.[0]?.payload as { date: string; value: number } | undefined;
                  if (!active || !point) return null;
                  return (
                    <div className="rounded-md border border-border bg-surface-1 px-2 py-1 text-xs shadow-md">
                      <span className="text-ink-2">{shortDate(point.date)}</span>{' '}
                      <span className="font-semibold text-ink">{point.value}</span>
                    </div>
                  );
                }}
              />
              <Line
                type="monotone"
                dataKey="value"
                stroke="var(--text-muted)"
                strokeWidth={2}
                dot={false}
                activeDot={{ r: 4, fill: 'var(--series-1)', stroke: 'var(--surface-1)', strokeWidth: 2 }}
                isAnimationActive={false}
              />
            </LineChart>
          </ResponsiveContainer>
        </div>
      )}
    </Card>
  );
}
