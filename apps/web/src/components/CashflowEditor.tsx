import type { CashflowInput, CashflowType, TokenHoldingInput } from '@cpa/shared';
import { Plus, Trash2 } from 'lucide-react';
import { Button, Field, Input, Select } from './ui';

export interface CashflowDraft {
  key: string;
  date: string;
  type: CashflowType;
  mode: 'token' | 'usd';
  tokenId: string;
  amount: string;
  usdValue: string;
  note: string;
}

export interface HoldingDraft {
  key: string;
  tokenId: string;
  amount: string;
}

const today = () => new Date().toISOString().slice(0, 10);
const newKey = () => Math.random().toString(36).slice(2);

export const emptyCashflow = (type: CashflowType = 'deposit'): CashflowDraft => ({
  key: newKey(),
  date: today(),
  type,
  mode: 'token',
  tokenId: '',
  amount: '',
  usdValue: '',
  note: '',
});

export const emptyHolding = (): HoldingDraft => ({ key: newKey(), tokenId: '', amount: '' });

const TYPE_LABEL: Record<CashflowType, string> = {
  deposit: 'Deposit',
  withdraw: 'Withdraw',
  borrow: 'Borrow',
  repay: 'Repay',
  claim: 'Claim fees/rewards',
};

/** Common DefiLlama price ids. Any `coingecko:<id>` or `<chain>:<address>` works. */
export const COMMON_TOKENS = [
  'coingecko:solana',
  'coingecko:ethereum',
  'coingecko:bitcoin',
  'coingecko:usd-coin',
  'coingecko:tether',
  'coingecko:jupiter-exchange-solana',
  'coingecko:jito-staked-sol',
  'coingecko:msol',
  'coingecko:ethena-usde',
  'coingecko:wrapped-steth',
  'coingecko:pendle',
  'coingecko:aave',
  'coingecko:binancecoin',
];

export function TokenDatalist() {
  return (
    <datalist id="token-ids">
      {COMMON_TOKENS.map((t) => (
        <option key={t} value={t} />
      ))}
    </datalist>
  );
}

export function toCashflowInputs(drafts: CashflowDraft[]): CashflowInput[] {
  return drafts.map((d) => {
    const base: CashflowInput = { date: d.date, type: d.type, ...(d.note.trim() ? { note: d.note.trim() } : {}) };
    if (d.mode === 'usd') return { ...base, usdValue: Number(d.usdValue) };
    return {
      ...base,
      tokenId: d.tokenId.trim(),
      amount: Number(d.amount),
      ...(d.usdValue.trim() ? { usdValue: Number(d.usdValue) } : {}),
    };
  });
}

export function toHoldingInputs(drafts: HoldingDraft[]): TokenHoldingInput[] {
  return drafts.filter((d) => d.tokenId.trim() && d.amount.trim()).map((d) => ({ tokenId: d.tokenId.trim(), amount: Number(d.amount) }));
}

export function CashflowEditor({ value, onChange, errors = {} }: {
  value: CashflowDraft[];
  onChange: (next: CashflowDraft[]) => void;
  /** Server validation messages keyed by row index. */
  errors?: Record<number, string>;
}) {
  const update = (key: string, patch: Partial<CashflowDraft>) =>
    onChange(value.map((d) => (d.key === key ? { ...d, ...patch } : d)));

  return (
    <div className="flex flex-col gap-3">
      <TokenDatalist />
      {value.map((d, index) => (
        <div key={d.key} className="rounded-lg border border-border p-3">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-[9rem_10rem_1fr]">
            <Field label="Date">
              <Input type="date" value={d.date} max={today()} onChange={(e) => update(d.key, { date: e.target.value })} required />
            </Field>
            <Field label="Type">
              <Select value={d.type} onChange={(e) => update(d.key, { type: e.target.value as CashflowType })}>
                {Object.entries(TYPE_LABEL).map(([v, label]) => (
                  <option key={v} value={v}>{label}</option>
                ))}
              </Select>
            </Field>
            <Field label="Amount in">
              <Select value={d.mode} onChange={(e) => update(d.key, { mode: e.target.value as 'token' | 'usd' })}>
                <option value="token">Token amount (priced on that date)</option>
                <option value="usd">USD value</option>
              </Select>
            </Field>
          </div>
          <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-[1fr_9rem_9rem_auto] sm:items-end">
            {d.mode === 'token' ? (
              <>
                <Field label="Token price id" hint="e.g. coingecko:solana or base:0x…">
                  <Input list="token-ids" value={d.tokenId} placeholder="coingecko:solana" onChange={(e) => update(d.key, { tokenId: e.target.value })} required />
                </Field>
                <Field label="Amount">
                  <Input inputMode="decimal" type="number" step="any" min="0" value={d.amount} onChange={(e) => update(d.key, { amount: e.target.value })} required />
                </Field>
                <Field label="USD (optional)" hint="Overrides the price">
                  <Input inputMode="decimal" type="number" step="any" min="0" value={d.usdValue} onChange={(e) => update(d.key, { usdValue: e.target.value })} />
                </Field>
              </>
            ) : (
              <>
                <Field label="Note (optional)">
                  <Input value={d.note} onChange={(e) => update(d.key, { note: e.target.value })} />
                </Field>
                <Field label="USD value">
                  <Input inputMode="decimal" type="number" step="any" min="0" value={d.usdValue} onChange={(e) => update(d.key, { usdValue: e.target.value })} required />
                </Field>
                <span className="hidden sm:block" />
              </>
            )}
            <Button
              variant="ghost"
              size="sm"
              aria-label="Remove row"
              onClick={() => onChange(value.filter((x) => x.key !== d.key))}
              disabled={value.length === 1}
              className="h-9"
            >
              <Trash2 className="size-4" />
            </Button>
          </div>
          {errors[index] && <p className="mt-2 text-xs text-critical-text">{errors[index]}</p>}
        </div>
      ))}
      <div>
        <Button size="sm" onClick={() => onChange([...value, emptyCashflow(value.at(-1)?.type ?? 'deposit')])}>
          <Plus className="size-4" /> Add cashflow
        </Button>
      </div>
    </div>
  );
}

export function HoldingsEditor({ value, onChange, addLabel }: { value: HoldingDraft[]; onChange: (next: HoldingDraft[]) => void; addLabel: string }) {
  const update = (key: string, patch: Partial<HoldingDraft>) => onChange(value.map((d) => (d.key === key ? { ...d, ...patch } : d)));
  return (
    <div className="flex flex-col gap-2">
      {value.map((d) => (
        <div key={d.key} className="grid grid-cols-[1fr_8rem_auto] items-end gap-2">
          <Field label="Token price id">
            <Input list="token-ids" value={d.tokenId} placeholder="coingecko:usd-coin" onChange={(e) => update(d.key, { tokenId: e.target.value })} />
          </Field>
          <Field label="Amount">
            <Input type="number" step="any" min="0" value={d.amount} onChange={(e) => update(d.key, { amount: e.target.value })} />
          </Field>
          <Button variant="ghost" size="sm" className="h-9" aria-label="Remove" onClick={() => onChange(value.filter((x) => x.key !== d.key))}>
            <Trash2 className="size-4" />
          </Button>
        </div>
      ))}
      <div>
        <Button size="sm" onClick={() => onChange([...value, emptyHolding()])}>
          <Plus className="size-4" /> {addLabel}
        </Button>
      </div>
    </div>
  );
}

/** Maps API issue paths like `cashflows.1.date` to row messages. */
export function cashflowErrors(issues: { path: string; message: string }[]): Record<number, string> {
  const out: Record<number, string> = {};
  for (const i of issues) {
    const match = /^cashflows\.(\d+)/.exec(i.path);
    if (match) {
      const index = Number(match[1]);
      out[index] = out[index] ? `${out[index]}; ${i.message}` : i.message;
    }
  }
  return out;
}
