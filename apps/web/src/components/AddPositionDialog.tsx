import type { PositionKind } from '@cpa/shared';
import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { useInvalidateAll } from '../hooks/queries';
import { api, ApiError } from '../lib/api';
import { KIND_LABEL } from '../lib/format';
import {
  CashflowEditor,
  cashflowErrors,
  type CashflowDraft,
  emptyCashflow,
  emptyHolding,
  type HoldingDraft,
  HoldingsEditor,
  toCashflowInputs,
  toHoldingInputs,
} from './CashflowEditor';
import { Button, Dialog, Field, Input, Select } from './ui';

const CHAINS = ['solana', 'ethereum', 'base', 'arbitrum', 'optimism', 'polygon', 'bsc', 'avax', 'sonic', 'hyperliquid', 'sui'];

/** For positions no adapter can read: Meteora, Orca, Raydium, Jupiter LP, CEX earn… */
export function AddPositionDialog({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: (id: string) => void }) {
  const invalidate = useInvalidateAll();
  const [protocol, setProtocol] = useState('');
  const [name, setName] = useState('');
  const [chain, setChain] = useState('solana');
  const [kind, setKind] = useState<PositionKind>('liquidity_pool');
  const [cashflows, setCashflows] = useState<CashflowDraft[]>([emptyCashflow()]);
  const [holdings, setHoldings] = useState<HoldingDraft[]>([emptyHolding()]);
  const [borrowed, setBorrowed] = useState<HoldingDraft[]>([]);
  const [pendingFeesUsd, setPendingFeesUsd] = useState('');

  const reset = () => {
    setProtocol('');
    setName('');
    setCashflows([emptyCashflow()]);
    setHoldings([emptyHolding()]);
    setBorrowed([]);
    setPendingFeesUsd('');
  };

  const create = useMutation({
    mutationFn: () =>
      api.createPosition({
        protocol,
        name,
        chain,
        kind,
        cashflows: toCashflowInputs(cashflows),
        holdings: toHoldingInputs(holdings),
        borrowed: toHoldingInputs(borrowed),
        ...(pendingFeesUsd.trim() ? { pendingFeesUsd: Number(pendingFeesUsd) } : {}),
      }),
    onSuccess: (position) => {
      void invalidate();
      reset();
      onCreated(position.id);
    },
  });
  const issues = create.error instanceof ApiError ? create.error.issues : [];
  const fieldError = (path: string) => issues.find((i) => i.path === path)?.message;

  return (
    <Dialog
      open={open}
      onClose={onClose}
      wide
      title={
        <div>
          <h2 className="text-base font-semibold">Add a position</h2>
          <p className="mt-0.5 text-xs text-ink-2">
            For pools no adapter reads (Meteora, Orca, Raydium…). It is valued from the token amounts you enter, at live prices.
          </p>
        </div>
      }
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button variant="primary" type="submit" form="add-position" loading={create.isPending}>Add position</Button>
        </>
      }
    >
      <form
        id="add-position"
        onSubmit={(e) => {
          e.preventDefault();
          create.mutate();
        }}
        className="flex flex-col gap-5"
      >
        <div className="grid grid-cols-2 gap-3">
          <Field label="Protocol" error={fieldError('protocol')}>
            <Input value={protocol} onChange={(e) => setProtocol(e.target.value)} placeholder="Meteora DLMM" required />
          </Field>
          <Field label="Name" error={fieldError('name')}>
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="SOL-USDC" required />
          </Field>
          <Field label="Chain">
            <Select value={chain} onChange={(e) => setChain(e.target.value)}>
              {CHAINS.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </Select>
          </Field>
          <Field label="Type">
            <Select value={kind} onChange={(e) => setKind(e.target.value as PositionKind)}>
              {Object.entries(KIND_LABEL).map(([value, label]) => (
                <option key={value} value={value}>{label}</option>
              ))}
            </Select>
          </Field>
        </div>

        <fieldset>
          <legend className="mb-2 text-sm font-semibold">Entry: money in and out</legend>
          <CashflowEditor value={cashflows} onChange={setCashflows} errors={cashflowErrors(issues)} />
        </fieldset>

        <fieldset>
          <legend className="mb-1 text-sm font-semibold">What the position holds now</legend>
          <p className="mb-2 text-xs text-ink-2">Copy the current amounts from the protocol’s UI. Update them when they change.</p>
          <HoldingsEditor value={holdings} onChange={setHoldings} addLabel="Add token" />
        </fieldset>

        {kind === 'lending' && (
          <fieldset>
            <legend className="mb-2 text-sm font-semibold">Current debt</legend>
            <HoldingsEditor value={borrowed} onChange={setBorrowed} addLabel="Add borrowed token" />
          </fieldset>
        )}

        <Field label="Pending (unclaimed) fees in USD" hint="Optional">
          <Input type="number" step="any" min="0" value={pendingFeesUsd} onChange={(e) => setPendingFeesUsd(e.target.value)} className="max-w-48" />
        </Field>

        {create.error && issues.length === 0 && <p className="text-sm text-critical-text">{create.error.message}</p>}
        {issues.length > 0 && !Object.keys(cashflowErrors(issues)).length && (
          <ul className="text-xs text-critical-text">
            {issues.map((i) => (
              <li key={i.path + i.message}>{i.path}: {i.message}</li>
            ))}
          </ul>
        )}
      </form>
    </Dialog>
  );
}
