import { Inject, Injectable, Logger } from '@nestjs/common';
import type { FearGreedDto } from '@cpa/shared';
import { APP_CONFIG, type AppConfig } from '../config/app-config';
import { CLOCK, type Clock, FEAR_GREED_SOURCE, type FearGreedSource } from '../domain/ports';
import type { KvRepository } from '../infrastructure/db/repositories';
import { KV } from './tokens';

const KEY = 'fear-greed';

/**
 * Cached Fear & Greed Index. Reads never wait on the network once a value is stored:
 * a stale value is served while a refresh runs in the background.
 */
@Injectable()
export class FearGreedService {
  private readonly logger = new Logger(FearGreedService.name);
  private refreshing: Promise<FearGreedDto | null> | null = null;

  constructor(
    @Inject(FEAR_GREED_SOURCE) private readonly source: FearGreedSource,
    @Inject(KV) private readonly kv: KvRepository,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  async get(): Promise<FearGreedDto | null> {
    const cached = this.kv.get<FearGreedDto>(KEY);
    if (!cached) return this.refresh();
    const ageMs = this.clock.now().getTime() - new Date(cached.updatedAt).getTime();
    if (ageMs > this.config.FEAR_GREED_CACHE_MINUTES * 60_000) void this.refresh();
    return cached.value;
  }

  refresh(): Promise<FearGreedDto | null> {
    this.refreshing ??= this.source
      .fetch()
      .then((value) => {
        this.kv.set(KEY, value);
        return value;
      })
      .catch((error: unknown) => {
        this.logger.warn(`Fear & Greed refresh failed: ${String(error)}`);
        return this.kv.get<FearGreedDto>(KEY)?.value ?? null;
      })
      .finally(() => {
        this.refreshing = null;
      });
    return this.refreshing;
  }
}
