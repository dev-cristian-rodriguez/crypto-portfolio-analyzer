import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { PortfolioResponseDto, PositionDetailDto } from '@cpa/shared';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { PositionsFileService } from '../src/application/positions-file.service';
import { SyncService } from '../src/application/sync.service';
import { loadConfig } from '../src/config/app-config';
import type { PositionObservation, Wallet } from '../src/domain/model';
import type { FearGreedSource, PositionSource, PriceOracle } from '../src/domain/ports';

const SOL_WALLET = 'So1Wa11et1111111111111111111111111111111111';
const EVM_WALLET = '0x2222222222222222222222222222222222222222';

class FakeLendingSource implements PositionSource {
  readonly id = 'kamino' as const;
  readonly chains = ['solana'] as const;
  reporting = true;
  failing = false;

  status() {
    return { enabled: true, message: null };
  }

  fetchPositions(wallet: Wallet): Promise<PositionObservation[]> {
    if (this.failing) return Promise.reject(new Error('upstream down'));
    if (!this.reporting) return Promise.resolve([]);
    return Promise.resolve([
      {
        source: 'kamino',
        externalId: 'ObligationA',
        protocol: 'Kamino Lend',
        chain: 'solana',
        kind: 'lending',
        name: 'SOL → USDC',
        walletAddress: wallet.address,
        assetsUsd: 10_000,
        debtUsd: 4_000,
        pendingFeesUsd: 0,
        supplied: [],
        borrowed: [],
        rewards: [],
        lending: { healthFactor: 1.9, ltv: 0.4, liquidationLtv: 0.8, supplyApy: 0.06, borrowApy: 0.09, netApy: 0.04, leverage: 1.67 },
        inRange: null,
        expiry: null,
        url: null,
        notes: [],
        entry: {
          cashflows: [
            { date: '2026-09-01T10:00:00.000Z', type: 'deposit', tokenId: null, symbol: null, amount: null, usdValue: 5_800, note: null },
          ],
        },
      },
    ]);
  }
}

const prices: PriceOracle = {
  current: (ids) => Promise.resolve(new Map(ids.map((id) => [id, id === 'coingecko:solana' ? 150 : 1]))),
  historical: (ids) => Promise.resolve(new Map(ids.map((id) => [id, id === 'coingecko:solana' ? 120 : 1]))),
};

const fearGreed: FearGreedSource = {
  fetch: () =>
    Promise.resolve({
      value: 23,
      classification: 'Extreme Fear',
      updatedAt: '2026-12-13T00:00:00.000Z',
      nextUpdateInSeconds: 3600,
      history: [{ date: '2026-12-13', value: 23 }],
    }),
};

describe('API (e2e)', () => {
  let app: INestApplication;
  let source: FakeLendingSource;
  let dir: string;
  let positionsFile: string;

  const sync = () => app.get(SyncService).run();
  const portfolio = async () =>
    (await request(app.getHttpServer()).get('/api/portfolio').expect(200)).body as PortfolioResponseDto;

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'cpa-e2e-'));
    positionsFile = join(dir, 'positions.yaml');
    source = new FakeLendingSource();
    const config = loadConfig({
      DATABASE_PATH: ':memory:',
      POSITIONS_FILE: positionsFile,
      SCHEDULER_ENABLED: 'false',
      SYNC_ON_START: 'false',
      WEB_DIST: join(dir, 'no-web'),
    });
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule.forRoot(config, { sources: [source], priceOracle: prices, fearGreed })],
    }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api');
    await app.init();
  });

  afterEach(async () => {
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('syncs a wallet and reports the position with detected entry data', async () => {
    await request(app.getHttpServer())
      .post('/api/wallets')
      .send({ chain: 'solana', address: SOL_WALLET, label: 'Main' })
      .expect(201);
    await sync();

    const body = await portfolio();
    expect(body.fearGreed).toMatchObject({ value: 23, classification: 'Extreme Fear' });
    expect(body.positions).toHaveLength(1);
    const [position] = body.positions;
    expect(position).toMatchObject({
      key: 'kamino:solana:ObligationA',
      entryStatus: 'auto',
      entryDate: '2026-09-01',
      investedUsd: 5_800,
      netValueUsd: 6_000,
      netResultUsd: 200,
    });
    expect(position!.lending).toMatchObject({ healthFactor: 1.9, liquidationBuffer: 0.5 });
    expect(body.summary).toMatchObject({ investedUsd: 5_800, currentValueUsd: 6_000, netResultUsd: 200, lowestHealthFactor: 1.9 });
    expect(body.sync.sources[0]).toMatchObject({ source: 'kamino', ok: true, positions: 1 });
  });

  it('lets entered entry data replace the detected one, and clears it again', async () => {
    await request(app.getHttpServer()).post('/api/wallets').send({ chain: 'solana', address: SOL_WALLET }).expect(201);
    await sync();
    const [position] = (await portfolio()).positions;

    const updated = (
      await request(app.getHttpServer())
        .put(`/api/positions/${position!.id}/entry`)
        .send({
          cashflows: [
            { date: '2026-08-01', type: 'deposit', tokenId: 'coingecko:solana', amount: 50 },
            { date: '2026-08-01', type: 'borrow', usdValue: 1_000 },
          ],
        })
        .expect(200)
    ).body as PositionDetailDto;
    // 50 SOL × 120 (historical price) - 1 000 borrowed
    expect(updated).toMatchObject({ entryStatus: 'complete', entryDate: '2026-08-01', investedUsd: 5_000 });

    // A later sync must not overwrite entered data.
    await sync();
    expect((await portfolio()).positions[0]!.investedUsd).toBe(5_000);

    const cleared = (await request(app.getHttpServer()).delete(`/api/positions/${position!.id}/entry`).expect(200))
      .body as PositionDetailDto;
    expect(cleared).toMatchObject({ entryStatus: 'auto', investedUsd: 5_800 });
  });

  it('creates a manual position valued from holdings at current prices', async () => {
    const created = (
      await request(app.getHttpServer())
        .post('/api/positions')
        .send({
          protocol: 'Meteora DLMM',
          chain: 'solana',
          kind: 'liquidity_pool',
          name: 'SOL-USDC',
          cashflows: [
            { date: '2026-11-01', type: 'deposit', tokenId: 'coingecko:solana', amount: 10 },
            { date: '2026-11-01', type: 'deposit', tokenId: 'coingecko:usd-coin', amount: 1_200 },
          ],
          holdings: [
            { tokenId: 'coingecko:solana', amount: 9 },
            { tokenId: 'coingecko:usd-coin', amount: 1_400 },
          ],
          pendingFeesUsd: 25,
        })
        .expect(201)
    ).body as PositionDetailDto;

    expect(created).toMatchObject({
      source: 'manual',
      entryStatus: 'complete',
      investedUsd: 2_400, // 10 × 120 + 1 200
      assetsUsd: 2_750, // 9 × 150 + 1 400
      pendingFeesUsd: 25,
      netResultUsd: 375,
      hodlValueUsd: 2_700, // 10 × 150 + 1 200
      vsHodlUsd: 75,
    });
    expect(created.cashflows).toHaveLength(2);

    await request(app.getHttpServer()).delete(`/api/positions/${created.id}`).expect(204);
    expect((await portfolio()).positions).toHaveLength(0);
  });

  it('rejects invalid input with the failing fields', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/positions')
      .send({ protocol: 'X', chain: 'solana', kind: 'pool', name: 'Y', cashflows: [{ date: '2026-13-45', type: 'deposit' }] })
      .expect(400);
    const paths = (res.body as { issues: { path: string }[] }).issues.map((i) => i.path);
    expect(paths).toEqual(expect.arrayContaining(['kind', 'cashflows.0.date']));

    await request(app.getHttpServer()).post('/api/wallets').send({ chain: 'evm', address: SOL_WALLET }).expect(400);
  });

  it('closes positions a source stops reporting, and marks them stale when it fails', async () => {
    await request(app.getHttpServer()).post('/api/wallets').send({ chain: 'solana', address: SOL_WALLET }).expect(201);
    await sync();

    source.failing = true;
    await sync();
    let body = await portfolio();
    expect(body.positions[0]).toMatchObject({ status: 'open', stale: true });
    expect(body.sync.sources[0]).toMatchObject({ ok: false });
    expect(body.sync.sources[0]!.message).toContain('upstream down');

    source.failing = false;
    source.reporting = false;
    await sync();
    body = await portfolio();
    expect(body.positions[0]).toMatchObject({ status: 'closed' });
    expect(body.summary.positionsCount).toBe(0);
  });

  it('imports wallets, manual positions and entries from positions.yaml', async () => {
    writeFileSync(
      positionsFile,
      `
wallets:
  - { chain: solana, address: ${SOL_WALLET}, label: Phantom }
  - { chain: evm, address: "${EVM_WALLET}" }
positions:
  - key: orca-sol-usdc
    protocol: Orca
    chain: solana
    kind: liquidity_pool
    name: SOL-USDC
    cashflows:
      - { date: 2026-10-01, type: deposit, usdValue: 1000 }
    holdings:
      - { tokenId: coingecko:usd-coin, amount: 1050 }
entries:
  - position: kamino:solana:ObligationA
    cashflows:
      - { date: 2026-07-01, type: deposit, usdValue: 5000 }
`,
    );
    const loaded = await app.get(PositionsFileService).load();
    expect(loaded).toBe(true);
    await sync();

    const wallets = (await request(app.getHttpServer()).get('/api/wallets').expect(200)).body as unknown[];
    expect(wallets).toHaveLength(2);
    const body = await portfolio();
    const kamino = body.positions.find((p) => p.source === 'kamino');
    const orca = body.positions.find((p) => p.source === 'manual');
    expect(kamino).toMatchObject({ entryStatus: 'complete', investedUsd: 5_000, entryDate: '2026-07-01' });
    expect(orca).toMatchObject({ key: 'manual:orca-sol-usdc', investedUsd: 1_000, netResultUsd: 50 });
    expect(body.sync.positionsFile).toMatchObject({ found: true, error: null });

    // A broken file keeps the last good state and reports the error.
    writeFileSync(positionsFile, 'wallets: [ { chain: evm, address: nope } ]');
    expect(await app.get(PositionsFileService).load()).toBe(false);
    expect((await portfolio()).sync.positionsFile.error).toContain('address');
    expect(((await request(app.getHttpServer()).get('/api/wallets')).body as unknown[]).length).toBe(2);
  });

  it('runs a follow-up sync when one is requested mid-sync', async () => {
    await request(app.getHttpServer()).post('/api/wallets').send({ chain: 'solana', address: SOL_WALLET }).expect(201);
    await sync();
    const calls = jest.spyOn(source, 'fetchPositions');
    const service = app.get(SyncService);
    await Promise.all([service.run(), service.run(), service.run()]);
    // One run in flight plus exactly one queued follow-up, however many callers asked.
    expect(calls).toHaveBeenCalledTimes(2);
  });

  it('records history per sync run', async () => {
    await request(app.getHttpServer()).post('/api/wallets').send({ chain: 'solana', address: SOL_WALLET }).expect(201);
    await sync();
    await sync();
    const history = (await request(app.getHttpServer()).get('/api/portfolio/history?days=7').expect(200))
      .body as { currentValueUsd: number; investedUsd: number }[];
    expect(history.length).toBeGreaterThanOrEqual(2);
    expect(history.at(-1)).toMatchObject({ currentValueUsd: 6_000, investedUsd: 5_800 });
  });
});
