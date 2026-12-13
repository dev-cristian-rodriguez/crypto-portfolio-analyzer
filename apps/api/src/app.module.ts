import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { type DynamicModule, Module, type Provider } from '@nestjs/common';
import { ScheduleModule } from '@nestjs/schedule';
import { ServeStaticModule } from '@nestjs/serve-static';
import { FearGreedService } from './application/fear-greed.service';
import { PortfolioEvents } from './application/portfolio-events';
import { PortfolioService } from './application/portfolio.service';
import { PositionsFileService } from './application/positions-file.service';
import { PositionsService } from './application/positions.service';
import { SyncService } from './application/sync.service';
import { CASHFLOWS, KV, POSITIONS, PRICE_HISTORY, SNAPSHOTS, SYNC_RUNS, WALLETS } from './application/tokens';
import { ValuationService } from './application/valuation.service';
import { APP_CONFIG, type AppConfig } from './config/app-config';
import {
  CLOCK,
  type Clock,
  FEAR_GREED_SOURCE,
  type FearGreedSource,
  POSITION_SOURCES,
  type PositionSource,
  PRICE_ORACLE,
  type PriceOracle,
  systemClock,
} from './domain/ports';
import { Database, DATABASE } from './infrastructure/db/database';
import {
  CashflowRepository,
  KvRepository,
  PositionRepository,
  PriceHistoryRepository,
  SnapshotRepository,
  SyncRunRepository,
  WalletRepository,
} from './infrastructure/db/repositories';
import { HTTP_CLIENT, HttpClient } from './infrastructure/http/http-client';
import { DefiLlamaPriceOracle } from './infrastructure/prices/defillama-price-oracle';
import { AlternativeMeFearGreed } from './infrastructure/sentiment/alternative-me-fear-greed';
import { EVM_CLIENTS, EvmClients } from './infrastructure/evm/evm-chains';
import { AaveSource } from './infrastructure/sources/aave/aave.source';
import { CLMM_MANAGER_ADDRESSES } from './infrastructure/sources/clmm/clmm.mapper';
import { ClmmSource } from './infrastructure/sources/clmm/clmm.source';
import { DebankSource } from './infrastructure/sources/debank/debank.source';
import { KaminoSource } from './infrastructure/sources/kamino/kamino.source';
import { PendleSource } from './infrastructure/sources/pendle/pendle.source';
import { TokensSource } from './infrastructure/sources/tokens/tokens.source';
import {
  MarketController,
  PortfolioController,
  PositionsController,
  StreamController,
  SyncController,
  WalletsController,
} from './interface/controllers';

/** Test seams: replace the outside world without touching the rest of the graph. */
export interface AppOverrides {
  sources?: PositionSource[];
  priceOracle?: PriceOracle;
  fearGreed?: FearGreedSource;
  clock?: Clock;
}

function repository<T>(token: symbol, Repo: new (db: Database) => T): Provider {
  return { provide: token, useFactory: (db: Database) => new Repo(db), inject: [DATABASE] };
}

/** Composition root: the only place that names concrete adapters. */
@Module({})
export class AppModule {
  static forRoot(config: AppConfig, overrides: AppOverrides = {}): DynamicModule {
    const webDist = config.WEB_DIST ? resolve(config.WEB_DIST) : null;
    const serveWeb = webDist !== null && existsSync(webDist);

    return {
      module: AppModule,
      imports: [
        ScheduleModule.forRoot(),
        ...(serveWeb
          ? [ServeStaticModule.forRoot({ rootPath: webDist, exclude: ['/api/{*path}'] })]
          : []),
      ],
      controllers: [
        PortfolioController,
        PositionsController,
        WalletsController,
        SyncController,
        MarketController,
        StreamController,
      ],
      providers: [
        { provide: APP_CONFIG, useValue: config },
        { provide: CLOCK, useValue: overrides.clock ?? systemClock },
        { provide: HTTP_CLIENT, useValue: new HttpClient() },
        { provide: EVM_CLIENTS, useValue: new EvmClients(config.EVM_RPC_URLS) },
        {
          provide: DATABASE,
          useFactory: () => new Database(config.DATABASE_PATH),
        },
        repository(WALLETS, WalletRepository),
        repository(POSITIONS, PositionRepository),
        repository(CASHFLOWS, CashflowRepository),
        repository(SNAPSHOTS, SnapshotRepository),
        repository(SYNC_RUNS, SyncRunRepository),
        repository(PRICE_HISTORY, PriceHistoryRepository),
        repository(KV, KvRepository),
        {
          provide: PRICE_ORACLE,
          useFactory: (http: HttpClient, history: PriceHistoryRepository) =>
            overrides.priceOracle ??
            new DefiLlamaPriceOracle(http, config.DEFILLAMA_COINS_URL, history, config.PRICE_CACHE_SECONDS),
          inject: [HTTP_CLIENT, PRICE_HISTORY],
        },
        {
          provide: FEAR_GREED_SOURCE,
          useFactory: (http: HttpClient) =>
            overrides.fearGreed ?? new AlternativeMeFearGreed(http, config.FEAR_GREED_URL),
          inject: [HTTP_CLIENT],
        },
        {
          provide: POSITION_SOURCES,
          useFactory: (http: HttpClient, evm: EvmClients, prices: PriceOracle): PositionSource[] =>
            overrides.sources ?? [
              new AaveSource(http, config.AAVE_API_URL, config.AAVE_CHAIN_IDS, config.AAVE_ENABLED),
              new PendleSource(http, config.PENDLE_API_URL, config.PENDLE_ENABLED),
              new KaminoSource(http, config.KAMINO_API_URL, config.KAMINO_ENABLED),
              new ClmmSource(evm, prices, config.CLMM_ENABLED),
              new TokensSource(evm, http, prices, {
                enabled: config.TOKENS_ENABLED,
                solanaRpcUrl: config.SOLANA_RPC_URL,
                blockscout: config.BLOCKSCOUT_URLS,
              }),
              new DebankSource(http, config.DEBANK_BASE_URL, config.DEBANK_ACCESS_KEY, {
                aave: config.AAVE_ENABLED,
                pendle: config.PENDLE_ENABLED,
                clmmManagers: config.CLMM_ENABLED ? CLMM_MANAGER_ADDRESSES : undefined,
              }),
            ],
          inject: [HTTP_CLIENT, EVM_CLIENTS, PRICE_ORACLE],
        },
        PortfolioEvents,
        ValuationService,
        FearGreedService,
        PositionsService,
        PositionsFileService,
        SyncService,
        PortfolioService,
      ],
    };
  }
}
