import { z } from 'zod';
import type { PriceOracle } from '../../domain/ports';
import type { PriceHistoryRepository } from '../db/repositories';
import type { HttpClient } from '../http/http-client';

const pricesSchema = z.object({
  coins: z.record(
    z.string(),
    z.object({ price: z.number(), timestamp: z.number().optional() }).loose(),
  ),
});

/** EVM addresses are case-insensitive; Solana mints are not. */
export function normalizeTokenId(id: string): string {
  const trimmed = id.trim();
  const [chain, address] = trimmed.split(':');
  if (chain && address?.startsWith('0x')) return `${chain.toLowerCase()}:${address.toLowerCase()}`;
  if (chain && address) return `${chain.toLowerCase()}:${address}`;
  return trimmed;
}

const BATCH = 80;

/**
 * Prices from DefiLlama's free coins API.
 * Current prices are cached in memory for `ttlSeconds`; daily historical prices are stored
 * in SQLite, because a past day's price never changes.
 */
export class DefiLlamaPriceOracle implements PriceOracle {
  private readonly cache = new Map<string, { price: number; at: number }>();

  constructor(
    private readonly http: HttpClient,
    private readonly baseUrl: string,
    private readonly history: PriceHistoryRepository,
    private readonly ttlSeconds: number,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async current(tokenIds: string[]): Promise<Map<string, number>> {
    const ids = [...new Set(tokenIds.map(normalizeTokenId))];
    const result = new Map<string, number>();
    const nowMs = this.now().getTime();
    const missing: string[] = [];
    for (const id of ids) {
      const hit = this.cache.get(id);
      if (hit && nowMs - hit.at < this.ttlSeconds * 1000) result.set(id, hit.price);
      else missing.push(id);
    }
    for (let i = 0; i < missing.length; i += BATCH) {
      const batch = missing.slice(i, i + BATCH);
      const data = await this.http.json(
        `${this.baseUrl}/prices/current/${batch.map(encodeURIComponent).join(',')}`,
        pricesSchema,
      );
      for (const [key, value] of Object.entries(data.coins)) {
        const id = normalizeTokenId(key);
        this.cache.set(id, { price: value.price, at: nowMs });
        result.set(id, value.price);
      }
    }
    return result;
  }

  async historical(tokenIds: string[], date: string): Promise<Map<string, number>> {
    const ids = [...new Set(tokenIds.map(normalizeTokenId))];
    const today = this.now().toISOString().slice(0, 10);
    if (date >= today) return this.current(ids);

    const result = new Map<string, number>();
    const missing: string[] = [];
    for (const id of ids) {
      const stored = this.history.get(id, date);
      if (stored !== undefined) result.set(id, stored);
      else missing.push(id);
    }
    // Midday UTC: the most representative single price for a calendar day.
    const timestamp = Math.floor(new Date(`${date}T12:00:00Z`).getTime() / 1000);
    for (let i = 0; i < missing.length; i += BATCH) {
      const batch = missing.slice(i, i + BATCH);
      const data = await this.http.json(
        `${this.baseUrl}/prices/historical/${timestamp}/${batch.map(encodeURIComponent).join(',')}`,
        pricesSchema,
      );
      for (const [key, value] of Object.entries(data.coins)) {
        const id = normalizeTokenId(key);
        this.history.put(id, date, value.price);
        result.set(id, value.price);
      }
    }
    return result;
  }
}
