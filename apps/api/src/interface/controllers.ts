import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Sse,
  type MessageEvent,
} from '@nestjs/common';
import type {
  FearGreedDto,
  PortfolioHistoryPointDto,
  PortfolioResponseDto,
  PositionDetailDto,
  SyncStatusDto,
  WalletDto,
} from '@cpa/shared';
import { interval, map, merge, type Observable } from 'rxjs';
import { FearGreedService } from '../application/fear-greed.service';
import {
  entryDataInputSchema,
  manualPositionInputSchema,
  type ManualPositionParsed,
  walletInputSchema,
} from '../application/input-schemas';
import { PortfolioEvents } from '../application/portfolio-events';
import { PortfolioService } from '../application/portfolio.service';
import { PositionsService } from '../application/positions.service';
import { SyncService } from '../application/sync.service';
import { WALLETS } from '../application/tokens';
import type { WalletRepository } from '../infrastructure/db/repositories';
import { ZodValidationPipe } from './zod-validation.pipe';
import type { z } from 'zod';

const clampDays = (value: string | undefined, fallback: number) => {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.min(Math.floor(n), 3650) : fallback;
};

@Controller('portfolio')
export class PortfolioController {
  constructor(private readonly portfolio: PortfolioService) {}

  @Get()
  get(): Promise<PortfolioResponseDto> {
    return this.portfolio.portfolio();
  }

  @Get('history')
  history(@Query('days') days?: string): PortfolioHistoryPointDto[] {
    return this.portfolio.history(clampDays(days, 30));
  }
}

@Controller('positions')
export class PositionsController {
  constructor(
    private readonly portfolio: PortfolioService,
    private readonly positions: PositionsService,
  ) {}

  @Get(':id')
  get(@Param('id', ParseUUIDPipe) id: string, @Query('days') days?: string): Promise<PositionDetailDto> {
    return this.portfolio.position(id, clampDays(days, 90));
  }

  @Post()
  async create(
    @Body(new ZodValidationPipe(manualPositionInputSchema)) body: ManualPositionParsed,
  ): Promise<PositionDetailDto> {
    const record = await this.positions.saveManual(body, 'manual');
    return this.portfolio.position(record.id);
  }

  @Put(':id/entry')
  async setEntry(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(entryDataInputSchema)) body: z.infer<typeof entryDataInputSchema>,
  ): Promise<PositionDetailDto> {
    await this.positions.setEntry(id, body.cashflows);
    return this.portfolio.position(id);
  }

  @Delete(':id/entry')
  async clearEntry(@Param('id', ParseUUIDPipe) id: string): Promise<PositionDetailDto> {
    this.positions.clearEntry(id);
    return this.portfolio.position(id);
  }

  @Delete(':id')
  @HttpCode(204)
  delete(@Param('id', ParseUUIDPipe) id: string) {
    this.positions.deleteManual(id);
  }
}

@Controller('wallets')
export class WalletsController {
  constructor(
    @Inject(WALLETS) private readonly wallets: WalletRepository,
    private readonly positions: PositionsService,
    private readonly sync: SyncService,
  ) {}

  @Get()
  list(): WalletDto[] {
    return this.wallets.list().map(({ origin: _origin, ...w }) => w);
  }

  @Post()
  add(@Body(new ZodValidationPipe(walletInputSchema)) body: z.infer<typeof walletInputSchema>): WalletDto[] {
    this.positions.addWallet(body, 'manual');
    void this.sync.run();
    return this.list();
  }

  @Delete(':id')
  @HttpCode(204)
  remove(@Param('id', ParseUUIDPipe) id: string) {
    this.positions.removeWallet(id);
  }
}

@Controller('sync')
export class SyncController {
  constructor(private readonly sync: SyncService) {}

  @Get()
  status(): SyncStatusDto {
    return this.sync.status();
  }

  /** Starts a sync and returns immediately; progress arrives on the event stream. */
  @Post()
  @HttpCode(202)
  trigger(): SyncStatusDto {
    void this.sync.run();
    return this.sync.status();
  }
}

@Controller('market')
export class MarketController {
  constructor(private readonly fearGreed: FearGreedService) {}

  @Get('fear-greed')
  get(): Promise<FearGreedDto | null> {
    return this.fearGreed.get();
  }
}

@Controller()
export class StreamController {
  constructor(private readonly events: PortfolioEvents) {}

  /** Server-sent events: the dashboard refetches on `portfolio.updated`. */
  @Sse('stream')
  stream(): Observable<MessageEvent> {
    const ping = interval(25_000).pipe(map(() => ({ type: 'ping' as const, at: new Date().toISOString() })));
    return merge(this.events.events$, ping).pipe(map((data) => ({ data })));
  }

  @Get('health')
  health() {
    return { status: 'ok' };
  }
}
