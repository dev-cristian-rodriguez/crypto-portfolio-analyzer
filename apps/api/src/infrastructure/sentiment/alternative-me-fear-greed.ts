import type { FearGreedDto } from '@cpa/shared';
import { z } from 'zod';
import type { FearGreedSource } from '../../domain/ports';
import type { HttpClient } from '../http/http-client';

const schema = z.object({
  data: z
    .array(
      z
        .object({
          value: z.coerce.number(),
          value_classification: z.string(),
          timestamp: z.coerce.number(),
          time_until_update: z.coerce.number().optional(),
        })
        .loose(),
    )
    .min(1),
});

/** Crypto Fear & Greed Index from alternative.me (free, updated once a day). */
export class AlternativeMeFearGreed implements FearGreedSource {
  constructor(
    private readonly http: HttpClient,
    private readonly url: string,
  ) {}

  async fetch(): Promise<FearGreedDto> {
    const data = await this.http.json(`${this.url}?limit=30`, schema);
    return mapFearGreed(data);
  }
}

export function mapFearGreed(data: z.infer<typeof schema>): FearGreedDto {
  const [latest] = data.data;
  return {
    value: latest!.value,
    classification: latest!.value_classification,
    updatedAt: new Date(latest!.timestamp * 1000).toISOString(),
    nextUpdateInSeconds: latest!.time_until_update ?? null,
    history: data.data
      .map((d) => ({ date: new Date(d.timestamp * 1000).toISOString().slice(0, 10), value: d.value }))
      .reverse(),
  };
}
