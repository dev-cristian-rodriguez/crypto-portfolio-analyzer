import type { SyncStatusDto, WalletChain } from '@cpa/shared';
import { useMutation } from '@tanstack/react-query';
import { CheckCircle2, CircleSlash, OctagonAlert, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useInvalidateAll, useWallets } from '../hooks/queries';
import { api, ApiError } from '../lib/api';
import { relativeTime, shortAddress, SOURCE_LABEL } from '../lib/format';
import { Button, Dialog, Field, Input, Select, Spinner } from './ui';

const COVERS: Record<string, string> = {
  aave: 'Aave v3 lending on 12 EVM chains',
  pendle: 'Pendle PT, YT and LP on every chain',
  kamino: 'Kamino Lend and Multiply on Solana',
  clmm: 'Uniswap v3 and PancakeSwap v3 pools, read on-chain (farm-staked included)',
  tokens: 'Vault and liquid-staking tokens in the wallet: sUSD3, sUSDe, wstETH, JupSOL…',
  debank: 'Every other EVM protocol: Uniswap, Aerodrome, Morpho, Compound…',
};

export function WalletsDialog({ open, onClose, sync }: { open: boolean; onClose: () => void; sync: SyncStatusDto | undefined }) {
  const { data: wallets, isLoading } = useWallets();
  const invalidate = useInvalidateAll();
  const [chain, setChain] = useState<WalletChain>('evm');
  const [address, setAddress] = useState('');
  const [label, setLabel] = useState('');

  const add = useMutation({
    mutationFn: () => api.addWallet({ chain, address: address.trim(), ...(label.trim() ? { label: label.trim() } : {}) }),
    onSuccess: () => {
      setAddress('');
      setLabel('');
      void invalidate();
    },
  });
  const remove = useMutation({ mutationFn: (id: string) => api.removeWallet(id), onSuccess: () => void invalidate() });
  const addressError = add.error instanceof ApiError ? add.error.issues.find((i) => i.path === 'address')?.message ?? add.error.message : undefined;

  return (
    <Dialog open={open} onClose={onClose} title="Wallets & sources" wide>
      <div className="flex flex-col gap-6">
        <section>
          <p className="mb-3 text-xs text-ink-2">
            Public addresses only: the app only reads. Never paste a seed phrase or private key anywhere.
          </p>
          {isLoading ? (
            <Spinner />
          ) : wallets && wallets.length > 0 ? (
            <ul className="divide-y divide-border rounded-lg border border-border">
              {wallets.map((w) => (
                <li key={w.id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                  <div className="min-w-0">
                    <div className="font-medium">{w.label ?? shortAddress(w.address)}</div>
                    <div className="truncate text-xs text-ink-3 tabular" title={w.address}>
                      {w.chain === 'evm' ? 'EVM' : 'Solana'} · {w.address}
                    </div>
                  </div>
                  <Button variant="ghost" size="sm" aria-label={`Remove ${w.label ?? w.address}`} onClick={() => confirm('Remove this wallet and the positions synced from it?') && remove.mutate(w.id)}>
                    <Trash2 className="size-4" />
                  </Button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-ink-2">No wallets yet.</p>
          )}
        </section>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            add.mutate();
          }}
          className="grid grid-cols-1 gap-2 sm:grid-cols-[7rem_1fr_10rem_auto] sm:items-start"
        >
          <Field label="Chain">
            <Select value={chain} onChange={(e) => setChain(e.target.value as WalletChain)}>
              <option value="evm">EVM</option>
              <option value="solana">Solana</option>
            </Select>
          </Field>
          <Field label="Address" error={addressError}>
            <Input value={address} onChange={(e) => setAddress(e.target.value)} placeholder={chain === 'evm' ? '0x…' : 'Solana address'} required spellCheck={false} />
          </Field>
          <Field label="Label (optional)">
            <Input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Main" />
          </Field>
          <Button type="submit" variant="primary" loading={add.isPending} className="sm:mt-5">Add wallet</Button>
        </form>

        <section>
          <h3 className="mb-2 text-sm font-semibold">Sources</h3>
          <ul className="divide-y divide-border rounded-lg border border-border">
            {(sync?.sources ?? []).map((s) => (
              <li key={s.source} className="flex items-start gap-3 px-3 py-2 text-sm">
                {!s.enabled ? (
                  <CircleSlash className="mt-0.5 size-4 shrink-0 text-ink-3" aria-label="Disabled" />
                ) : s.ok === false ? (
                  <OctagonAlert className="mt-0.5 size-4 shrink-0" style={{ color: 'var(--critical)' }} aria-label="Error" />
                ) : (
                  <CheckCircle2 className="mt-0.5 size-4 shrink-0" style={{ color: 'var(--good)' }} aria-label="OK" />
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <span className="font-medium">{SOURCE_LABEL[s.source]}</span>
                    <span className="text-xs text-ink-3">
                      {s.enabled ? `${s.positions} position${s.positions === 1 ? '' : 's'} · ${relativeTime(s.lastRunAt)}` : 'Off'}
                    </span>
                  </div>
                  <div className="text-xs text-ink-2">{COVERS[s.source]}</div>
                  {s.message && <div className="mt-0.5 break-words text-xs text-ink">{s.message}</div>}
                </div>
              </li>
            ))}
          </ul>
          {sync && (
            <p className="mt-2 text-xs text-ink-3">
              positions.yaml: {sync.positionsFile.found ? (sync.positionsFile.error ? `not applied: ${sync.positionsFile.error}` : `loaded ${relativeTime(sync.positionsFile.loadedAt)}`) : 'not present (optional)'} · {sync.positionsFile.path}
            </p>
          )}
        </section>
      </div>
    </Dialog>
  );
}
