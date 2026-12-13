import type { SyncStatusDto } from '@cpa/shared';
import { Moon, Plus, RefreshCw, Sun, Wallet } from 'lucide-react';
import { useEffect, useState } from 'react';
import { relativeTime } from '../lib/format';
import { Button, cx } from './ui';

type Theme = 'light' | 'dark';

function initialTheme(): Theme {
  const stored = localStorage.getItem('theme');
  if (stored === 'light' || stored === 'dark') return stored;
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export function useTheme() {
  const [theme, setTheme] = useState<Theme>(initialTheme);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);
  return {
    theme,
    toggle: () =>
      setTheme((t) => {
        const next = t === 'dark' ? 'light' : 'dark';
        localStorage.setItem('theme', next);
        return next;
      }),
  };
}

/** Re-renders every 30 s so "x min ago" stays true. */
function useTick() {
  const [, setNow] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(id);
  }, []);
}

export function Header({ sync, syncing, connected, onSync, onWallets, onAdd }: {
  sync: SyncStatusDto | undefined;
  syncing: boolean;
  connected: boolean;
  onSync: () => void;
  onWallets: () => void;
  onAdd: () => void;
}) {
  useTick();
  const { theme, toggle } = useTheme();
  const running = syncing || sync?.running;
  const failing = sync?.sources.some((s) => s.ok === false);

  return (
    <header className="sticky top-0 z-10 border-b border-border bg-page/85 backdrop-blur">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3">
        <div className="flex items-center gap-2.5">
          <img src="/favicon.svg" alt="" className="size-7" />
          <div>
            <h1 className="text-sm font-semibold leading-tight">Crypto Portfolio Analyzer</h1>
            <p className="text-xs text-ink-2" aria-live="polite">
              <span
                className={cx('mr-1.5 inline-block size-1.5 rounded-full align-middle', connected ? 'bg-good' : 'bg-ink-3')}
                aria-hidden
              />
              {running
                ? 'Syncing positions…'
                : `${connected ? 'Live' : 'Offline'} · synced ${relativeTime(sync?.lastRunAt ?? null)}${sync?.nextRunAt ? ` · next ${relativeTime(sync.nextRunAt)}` : ''}`}
              {failing && !running && <span className="ml-1 text-critical-text">· some sources failed</span>}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="ghost" size="sm" onClick={toggle} aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}>
            {theme === 'dark' ? <Sun className="size-4" /> : <Moon className="size-4" />}
          </Button>
          <Button size="sm" onClick={onSync} disabled={running} aria-label="Sync now">
            <RefreshCw className={cx('size-4', running && 'animate-spin')} /> <span className="hidden sm:inline">Sync</span>
          </Button>
          <Button size="sm" onClick={onWallets}>
            <Wallet className="size-4" /> <span className="hidden sm:inline">Wallets</span>
          </Button>
          <Button size="sm" variant="primary" onClick={onAdd}>
            <Plus className="size-4" /> <span className="hidden sm:inline">Add position</span>
          </Button>
        </div>
      </div>
    </header>
  );
}
