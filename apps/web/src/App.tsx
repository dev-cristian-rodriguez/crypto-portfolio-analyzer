import { AlertCircle } from 'lucide-react';
import { useState } from 'react';
import { AddPositionDialog } from './components/AddPositionDialog';
import { AllocationChart, ResultByPositionChart, ValueHistoryChart } from './components/Charts';
import { FearGreedCard } from './components/FearGreedCard';
import { Header } from './components/Header';
import { PositionDrawer } from './components/PositionDrawer';
import { PositionsTable } from './components/PositionsTable';
import { SummaryTiles } from './components/SummaryTiles';
import { Button, Spinner } from './components/ui';
import { WalletsDialog } from './components/WalletsDialog';
import { useLiveUpdates, usePortfolio, useSyncNow } from './hooks/queries';

export function App() {
  const { data, isLoading, error, refetch } = usePortfolio();
  const live = useLiveUpdates();
  const syncNow = useSyncNow();
  const [selected, setSelected] = useState<string | null>(null);
  const [walletsOpen, setWalletsOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);

  const needsEntry = data?.positions.filter((p) => p.status === 'open' && p.entryStatus === 'needs_entry_data') ?? [];

  return (
    <div className="min-h-dvh">
      <Header
        sync={data?.sync}
        syncing={live.syncing || syncNow.isPending}
        connected={live.connected}
        onSync={() => syncNow.mutate()}
        onWallets={() => setWalletsOpen(true)}
        onAdd={() => setAddOpen(true)}
      />

      <main className="mx-auto flex max-w-7xl flex-col gap-4 px-4 py-5">
        {isLoading && (
          <div className="flex justify-center py-24"><Spinner className="size-6" /></div>
        )}
        {error && (
          <div className="rounded-xl border border-border bg-surface-1 p-6 text-center">
            <p className="font-medium">Cannot reach the API</p>
            <p className="mt-1 text-sm text-ink-2">{error.message}</p>
            <Button className="mt-3" onClick={() => void refetch()}>Retry</Button>
          </div>
        )}

        {data && (
          <>
            <div className="grid gap-4 lg:grid-cols-[minmax(280px,1fr)_2.2fr]">
              <FearGreedCard data={data.fearGreed} />
              <SummaryTiles summary={data.summary} />
            </div>

            {needsEntry.length > 0 && (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-border bg-accent-soft px-4 py-3 text-sm">
                <AlertCircle className="size-4 shrink-0 text-accent" aria-hidden />
                <span className="font-medium">
                  {needsEntry.length} position{needsEntry.length === 1 ? ' needs' : 's need'} an entry date and deposit:
                </span>
                {needsEntry.slice(0, 4).map((p) => (
                  <button key={p.id} type="button" onClick={() => setSelected(p.id)} className="font-medium text-accent underline-offset-2 hover:underline">
                    {p.name}
                  </button>
                ))}
                {needsEntry.length > 4 && <span className="text-ink-2">and {needsEntry.length - 4} more</span>}
              </div>
            )}

            {data.positions.length === 0 && data.sync.lastRunAt === null && (
              <div className="rounded-xl border border-border bg-surface-1 p-6">
                <h2 className="font-semibold">Get started</h2>
                <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm text-ink-2">
                  <li>Add your public EVM and/or Solana wallet addresses.</li>
                  <li>Aave, Pendle and Kamino positions appear on the next sync, with entry date and cost basis.</li>
                  <li>For Uniswap, Aerodrome and other EVM pools, set DEBANK_ACCESS_KEY; for Meteora, Orca or Raydium, add the position by hand.</li>
                </ol>
                <Button variant="primary" className="mt-4" onClick={() => setWalletsOpen(true)}>Add a wallet</Button>
              </div>
            )}

            <div className="grid gap-4 lg:grid-cols-3">
              <ValueHistoryChart />
              <AllocationChart byKind={data.summary.byKind} />
            </div>

            <PositionsTable positions={data.positions} onSelect={setSelected} />
            <ResultByPositionChart positions={data.positions} onSelect={setSelected} />

            <p className="pb-6 text-center text-xs text-ink-3">
              Prices from DefiLlama · Fear & Greed from alternative.me · Returns are estimates from reported values; verify before acting.
            </p>
          </>
        )}
      </main>

      <PositionDrawer id={selected} onClose={() => setSelected(null)} />
      <WalletsDialog open={walletsOpen} onClose={() => setWalletsOpen(false)} sync={data?.sync} />
      <AddPositionDialog
        open={addOpen}
        onClose={() => setAddOpen(false)}
        onCreated={(id) => {
          setAddOpen(false);
          setSelected(id);
        }}
      />
    </div>
  );
}
