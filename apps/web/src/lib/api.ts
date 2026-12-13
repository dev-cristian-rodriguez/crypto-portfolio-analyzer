import type {
  EntryDataInput,
  FearGreedDto,
  ManualPositionInput,
  PortfolioHistoryPointDto,
  PortfolioResponseDto,
  PositionDetailDto,
  SyncStatusDto,
  WalletDto,
  WalletInput,
} from '@cpa/shared';

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly issues: { path: string; message: string }[] = [],
  ) {
    super(message);
  }
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`/api${path}`, {
    ...init,
    headers: { 'content-type': 'application/json', ...init?.headers },
  });
  if (!response.ok) {
    let message = `${response.status} ${response.statusText}`;
    let issues: { path: string; message: string }[] = [];
    try {
      const body = (await response.json()) as { message?: string | string[]; issues?: typeof issues };
      if (body.message) message = Array.isArray(body.message) ? body.message.join(', ') : body.message;
      issues = body.issues ?? [];
    } catch {
      /* not JSON */
    }
    throw new ApiError(message, response.status, issues);
  }
  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

const json = (method: string, body?: unknown): RequestInit => ({
  method,
  body: body === undefined ? undefined : JSON.stringify(body),
});

export const api = {
  portfolio: () => call<PortfolioResponseDto>('/portfolio'),
  history: (days: number) => call<PortfolioHistoryPointDto[]>(`/portfolio/history?days=${days}`),
  position: (id: string) => call<PositionDetailDto>(`/positions/${id}`),
  createPosition: (input: ManualPositionInput) => call<PositionDetailDto>('/positions', json('POST', input)),
  setEntry: (id: string, input: EntryDataInput) => call<PositionDetailDto>(`/positions/${id}/entry`, json('PUT', input)),
  clearEntry: (id: string) => call<PositionDetailDto>(`/positions/${id}/entry`, json('DELETE')),
  deletePosition: (id: string) => call<void>(`/positions/${id}`, json('DELETE')),
  wallets: () => call<WalletDto[]>('/wallets'),
  addWallet: (input: WalletInput) => call<WalletDto[]>('/wallets', json('POST', input)),
  removeWallet: (id: string) => call<void>(`/wallets/${id}`, json('DELETE')),
  sync: () => call<SyncStatusDto>('/sync', json('POST')),
  fearGreed: () => call<FearGreedDto | null>('/market/fear-greed'),
};
