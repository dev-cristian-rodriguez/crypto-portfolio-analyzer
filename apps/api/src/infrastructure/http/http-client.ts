import type { z } from 'zod';

export class HttpError extends Error {
  constructor(
    message: string,
    readonly status: number | null,
    readonly url: string,
  ) {
    super(message);
    this.name = 'HttpError';
  }
}

export interface RequestOptions {
  method?: 'GET' | 'POST';
  headers?: Record<string, string>;
  body?: unknown;
  timeoutMs?: number;
  retries?: number;
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

const RETRYABLE = new Set([408, 425, 429, 500, 502, 503, 504]);

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Redacts query strings from URLs before they reach logs or error messages. */
const safeUrl = (url: string) => url.split('?')[0] ?? url;

/**
 * JSON over HTTP with a timeout, retries with backoff on 429/5xx, and schema validation.
 * Every external response is parsed with zod before the rest of the app sees it.
 */
export class HttpClient {
  constructor(
    private readonly fetchImpl: FetchLike = (input, init) => fetch(input, init),
    private readonly baseDelayMs = 500,
  ) {}

  async json<S extends z.ZodType>(
    url: string,
    schema: S,
    options: RequestOptions = {},
  ): Promise<z.infer<S>> {
    const retries = options.retries ?? 2;
    let lastError: unknown;
    for (let attempt = 0; attempt <= retries; attempt++) {
      try {
        const response = await this.fetchImpl(url, {
          method: options.method ?? 'GET',
          headers: {
            accept: 'application/json',
            'user-agent': 'crypto-portfolio-analyzer',
            ...(options.body !== undefined ? { 'content-type': 'application/json' } : {}),
            ...options.headers,
          },
          body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
          signal: AbortSignal.timeout(options.timeoutMs ?? 20_000),
        });
        if (!response.ok) {
          const error = new HttpError(
            `${response.status} ${response.statusText} from ${safeUrl(url)}`,
            response.status,
            safeUrl(url),
          );
          if (!RETRYABLE.has(response.status) || attempt === retries) throw error;
          lastError = error;
          const retryAfter = Number(response.headers.get('retry-after'));
          await sleep(
            Number.isFinite(retryAfter) && retryAfter > 0
              ? Math.min(retryAfter * 1000, 10_000)
              : this.baseDelayMs * 2 ** attempt,
          );
          continue;
        }
        const payload: unknown = await response.json();
        const parsed = schema.safeParse(payload);
        if (!parsed.success) {
          const first = parsed.error.issues[0];
          throw new HttpError(
            `Unexpected response shape from ${safeUrl(url)}: ${first?.path.join('.') ?? ''} ${first?.message ?? ''}`.trim(),
            response.status,
            safeUrl(url),
          );
        }
        return parsed.data;
      } catch (error) {
        if (error instanceof HttpError) throw error;
        lastError = error;
        if (attempt === retries) break;
        await sleep(this.baseDelayMs * 2 ** attempt);
      }
    }
    const reason = lastError instanceof Error ? lastError.message : String(lastError);
    throw new HttpError(`Request to ${safeUrl(url)} failed: ${reason}`, null, safeUrl(url));
  }
}

/** Runs `fn` over `items` with at most `limit` calls in flight. */
export async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array<R>(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await fn(items[index]!);
    }
  });
  await Promise.all(workers);
  return results;
}

export const HTTP_CLIENT = Symbol('HTTP_CLIENT');
