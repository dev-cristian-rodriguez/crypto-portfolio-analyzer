import type { StreamEventDto } from '@cpa/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { api } from '../lib/api';

export const keys = {
  portfolio: ['portfolio'] as const,
  history: (days: number) => ['history', days] as const,
  position: (id: string) => ['position', id] as const,
  wallets: ['wallets'] as const,
};

/** Fallback polling in case the event stream drops (proxies, sleep). */
const POLL_MS = 60_000;

export function usePortfolio() {
  return useQuery({ queryKey: keys.portfolio, queryFn: api.portfolio, refetchInterval: POLL_MS });
}

export function useHistory(days: number) {
  return useQuery({ queryKey: keys.history(days), queryFn: () => api.history(days), refetchInterval: POLL_MS });
}

export function usePosition(id: string | null) {
  return useQuery({
    queryKey: keys.position(id ?? ''),
    queryFn: () => api.position(id!),
    enabled: id !== null,
  });
}

export function useWallets() {
  return useQuery({ queryKey: keys.wallets, queryFn: api.wallets });
}

/** Invalidates everything after a write; the server also pushes portfolio.updated. */
export function useInvalidateAll() {
  const client = useQueryClient();
  return () => client.invalidateQueries();
}

export function useSyncNow() {
  const invalidate = useInvalidateAll();
  return useMutation({ mutationFn: api.sync, onSuccess: () => void invalidate() });
}

/**
 * Subscribes to the server's event stream. Returns whether a sync is running and whether
 * the stream is connected (the UI says "live" only when it is).
 */
export function useLiveUpdates() {
  const client = useQueryClient();
  const [syncing, setSyncing] = useState(false);
  const [connected, setConnected] = useState(false);

  useEffect(() => {
    const source = new EventSource('/api/stream');
    source.onopen = () => setConnected(true);
    source.onerror = () => setConnected(false);
    source.onmessage = (message: MessageEvent<string>) => {
      let event: StreamEventDto;
      try {
        event = JSON.parse(message.data) as StreamEventDto;
      } catch {
        return;
      }
      if (event.type === 'sync.started') setSyncing(true);
      if (event.type === 'portfolio.updated') {
        setSyncing(false);
        void client.invalidateQueries();
      }
      if (event.type === 'sync.failed') setSyncing(false);
    };
    return () => source.close();
  }, [client]);

  return { syncing, connected };
}
