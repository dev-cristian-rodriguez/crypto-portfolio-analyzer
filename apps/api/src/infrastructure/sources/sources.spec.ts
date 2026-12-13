/**
 * Mapper tests over fixtures shaped like the real responses (captured Dec 2026, trimmed,
 * addresses replaced). They pin how each protocol's numbers become positions.
 */
import { groupByMarket, mapAaveHistory, mapAaveMarket, positionsSchema, prettyMarketName } from './aave/aave.mapper';
import { coveredByDedicatedAdapter, complexProtocolListSchema, kindOf, mapDebankProtocols } from './debank/debank.mapper';
import { historyItemSchema, mapKaminoObligation, obligationsSchema, pnlSchema, replayObligation, touchedObligations, userTransactionsSchema } from './kamino/kamino.mapper';
import { dashboardSchema, firstTradeAt, mapPendleHolding, openHoldings, transactionsSchema } from './pendle/pendle.mapper';

const WALLET = '0x1111111111111111111111111111111111111111';
const SOL_WALLET = 'So1Wa11et1111111111111111111111111111111111';
const EMPTY = '11111111111111111111111111111111';

describe('Aave mapper', () => {
  const market = { name: 'AaveV3Base', address: '0xA238Dd80C259a72e81d7e4664a9801593F98d1c5', chain: { chainId: 8453 } };
  const data = positionsSchema.parse({
    data: {
      userSupplies: [
        {
          market,
          currency: { symbol: 'WETH', address: '0x4200000000000000000000000000000000000006' },
          balance: { amount: { value: '2.5' }, usd: '7500' },
          apy: { value: '0.02' },
          isCollateral: true,
        },
        {
          market,
          currency: { symbol: 'USDC', address: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913' },
          balance: { amount: { value: '0.001' }, usd: '0.001' }, // dust: ignored
          apy: { value: '0.04' },
          isCollateral: false,
        },
      ],
      userBorrows: [
        {
          market,
          currency: { symbol: 'USDC', address: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913' },
          debt: { amount: { value: '3000' }, usd: '3000' },
          apy: { value: '0.06' },
        },
      ],
    },
  }).data;

  it('groups supplies and borrows into one lending position per market', () => {
    const [group] = groupByMarket(data);
    const position = mapAaveMarket(
      group!,
      {
        healthFactor: 2.1,
        totalCollateralBase: 7500,
        totalDebtBase: 3000,
        netAPY: { value: 0.0033 },
        currentLiquidationThreshold: { value: 0.83 },
      },
      WALLET,
      [],
    );
    expect(groupByMarket(data)).toHaveLength(1);
    expect(position).toMatchObject({
      source: 'aave',
      externalId: '8453:0xa238dd80c259a72e81d7e4664a9801593f98d1c5',
      chain: 'base',
      kind: 'lending',
      name: 'Base: WETH → USDC',
      assetsUsd: 7500,
      debtUsd: 3000,
      entry: null,
    });
    expect(position.supplied[0]).toMatchObject({ tokenId: 'base:0x4200000000000000000000000000000000000006', priceUsd: 3000 });
    expect(position.lending).toMatchObject({ healthFactor: 2.1, ltv: 0.4, liquidationLtv: 0.83, supplyApy: 0.02, borrowApy: 0.06, netApy: 0.0033 });
    expect(position.lending!.leverage).toBeCloseTo(7500 / 4500, 10);
  });

  it('maps wallet-facing history and skips internal moves', () => {
    const reserve = { underlyingToken: { symbol: 'USDC', address: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48' } };
    const flows = mapAaveHistory(
      [
        { __typename: 'UserUsageAsCollateralTransaction' },
        { __typename: 'UserSupplyTransaction', timestamp: '2024-05-04T16:09:47Z', txHash: '0xabc', amount: { amount: { value: 1000 }, usd: 1000.5 }, reserve },
        { __typename: 'UserBorrowTransaction', timestamp: '2024-05-05T10:00:00Z', amount: { amount: { value: 200 }, usd: 200 }, reserve },
        { __typename: 'UserLiquidationCallTransaction', timestamp: '2024-06-01T00:00:00Z' },
      ],
      'ethereum',
    );
    expect(flows).toEqual([
      expect.objectContaining({ type: 'deposit', usdValue: 1000.5, amount: 1000, tokenId: 'ethereum:0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48', note: 'tx 0xabc' }),
      expect.objectContaining({ type: 'borrow', usdValue: 200 }),
    ]);
  });

  it('names markets readably', () => {
    expect(prettyMarketName('AaveV3EthereumLido')).toBe('Ethereum Lido');
  });
});

describe('Kamino mapper', () => {
  const obligation = obligationsSchema.parse([
    {
      obligationAddress: 'Ob1igation1111111111111111111111111111111111',
      humanTag: 'Multiply',
      state: {
        deposits: [
          { depositReserve: 'ReserveJLP', marketValueSf: '3000000000000000000' },
          { depositReserve: EMPTY, marketValueSf: '0' },
        ],
        borrows: [
          { borrowReserve: 'ReserveUSDC', marketValueSf: '2000000000000000000' },
          { borrowReserve: EMPTY, marketValueSf: '0' },
        ],
      },
      refreshedStats: {
        userTotalDeposit: '3000',
        userTotalBorrow: '1800',
        borrowLiquidationLimit: '2700',
        liquidationLtv: '0.9',
        loanToValue: '0.6',
        leverage: '2.5',
        netAccountValue: '1200',
      },
    },
  ])[0]!;
  const reserves = new Map([
    ['ReserveJLP', { reserve: 'ReserveJLP', liquidityToken: 'JLP', liquidityTokenMint: 'JLPmint', supplyApy: 0.1, borrowApy: 0.2 }],
    ['ReserveUSDC', { reserve: 'ReserveUSDC', liquidityToken: 'USDC', liquidityTokenMint: 'USDCmint', supplyApy: 0.05, borrowApy: 0.08 }],
  ]);

  it('maps an obligation with Kamino-reported invested capital', () => {
    const position = mapKaminoObligation({
      obligation,
      marketAddress: 'Market1',
      marketName: 'JLP Market',
      reserves,
      wallet: SOL_WALLET,
      firstTxAt: '2025-05-24T13:48:35.000Z',
      pnl: pnlSchema.parse({ usd: '85.5', invested: { usd: '1100' }, status: 'complete' }),
    });
    expect(position).toMatchObject({
      source: 'kamino',
      protocol: 'Kamino Multiply',
      chain: 'solana',
      kind: 'lending',
      name: 'JLP → USDC',
      assetsUsd: 3000,
      debtUsd: 1800,
    });
    expect(position.supplied).toEqual([{ symbol: 'JLP', tokenId: 'solana:JLPmint', amount: null, priceUsd: null, valueUsd: 3000 }]);
    expect(position.lending).toMatchObject({ healthFactor: 1.5, ltv: 0.6, liquidationLtv: 0.9, supplyApy: 0.1, borrowApy: 0.08, leverage: 2.5 });
    expect(position.lending!.netApy).toBeCloseTo((0.1 * 3000 - 0.08 * 1800) / 1200, 10);
    expect(position.entry!.cashflows).toEqual([
      expect.objectContaining({ date: '2025-05-24T13:48:35.000Z', type: 'deposit', usdValue: 1100 }),
    ]);
    expect(position.notes).toContain('Kamino-reported PnL: 85.50 USD');
  });

  it('reads "NaN" ratios as unknown instead of failing', () => {
    const [noDebt] = obligationsSchema.parse([
      {
        obligationAddress: 'ObNoDebt',
        state: { deposits: [{ depositReserve: 'ReserveJLP', marketValueSf: '1' }], borrows: [] },
        refreshedStats: {
          userTotalDeposit: '0.3',
          userTotalBorrow: '0',
          borrowLiquidationLimit: '0',
          liquidationLtv: '0',
          loanToValue: 'NaN',
          leverage: '1',
        },
      },
    ]);
    const position = mapKaminoObligation({
      obligation: noDebt!,
      marketAddress: 'Market1',
      marketName: 'Main',
      reserves,
      wallet: SOL_WALLET,
      firstTxAt: null,
      pnl: null,
    });
    expect(position.lending).toMatchObject({ healthFactor: null, ltv: 0, liquidationLtv: null, leverage: 1 });
  });

  it('leaves entry data empty without a first transaction', () => {
    const position = mapKaminoObligation({
      obligation,
      marketAddress: 'Market1',
      marketName: 'JLP Market',
      reserves,
      wallet: SOL_WALLET,
      firstTxAt: null,
      pnl: null,
    });
    expect(position.entry).toBeNull();
  });

  it('finds markets, obligations and their first transaction', () => {
    const touched = touchedObligations(
      userTransactionsSchema.parse([
        {
          market: 'Market1',
          obligations: {
            ObA: [
              { createdOn: '2025-06-01T00:00:00.000Z', transactionDisplayName: 'deposit' },
              { createdOn: '2025-05-24T13:48:35.000Z', transactionDisplayName: 'create' },
            ],
          },
          withdrawQueueTransactions: [],
        },
      ]),
    );
    expect(touched.get('Market1')?.get('ObA')).toBe('2025-05-24T13:48:35.000Z');
  });
});

describe('Pendle mapper', () => {
  const dashboard = dashboardSchema.parse({
    positions: [
      {
        chainId: 1,
        totalOpen: 1,
        openPositions: [
          {
            marketId: '1-0xMARKET',
            pt: { valuation: 5230.4, balance: '5300000000000000000000' },
            yt: { valuation: 0, balance: '0' },
            lp: { valuation: 0.004, balance: '1' },
            crossPtPositions: [],
          },
        ],
        closedPositions: [],
      },
    ],
  });

  it('keeps only sides with value', () => {
    expect(openHoldings(dashboard)).toEqual([{ chainId: 1, market: '0xmarket', side: 'pt', valueUsd: 5230.4 }]);
  });

  it('maps a PT holding with its cost basis and maturity', () => {
    const txs = transactionsSchema.parse({
      total: 2,
      results: [
        { timestamp: '2026-10-01T00:00:00.000Z', ptData: { unit: 0, spent_v2: { usd: 0 } }, lpData: { unit: 3, spent_v2: { usd: 3 } } },
        { timestamp: '2026-09-15T12:00:00.000Z', ptData: { unit: 5300, spent_v2: { usd: 5000 } } },
      ],
    }).results;
    const [holding] = openHoldings(dashboard);
    const position = mapPendleHolding({
      holding: holding!,
      market: { address: '0xmarket', expiry: '2099-03-26T00:00:00.000Z', pt: { simpleName: 'PT sUSDe', protocol: 'Ethena' } },
      data: { impliedApy: 0.112 },
      pnl: { market: '0xmarket', chainId: 1, ptData: { unit: 5300, spent_v2: { usd: 5000 } } },
      firstTradeAt: firstTradeAt(txs, 'pt'),
      wallet: WALLET,
    });
    expect(position).toMatchObject({
      externalId: '1:0xmarket:pt',
      chain: 'ethereum',
      kind: 'yield',
      name: 'PT sUSDe · 2099-03-26',
      assetsUsd: 5230.4,
      expiry: '2099-03-26T00:00:00.000Z',
    });
    expect(position.entry!.cashflows[0]).toMatchObject({ date: '2026-09-15T12:00:00.000Z', usdValue: 5000 });
    expect(position.notes[0]).toContain('11.20 %');
  });
});

describe('DeBank mapper', () => {
  const protocols = complexProtocolListSchema.parse([
    {
      id: 'base_aerodrome',
      chain: 'base',
      name: 'Aerodrome',
      site_url: 'https://aerodrome.finance',
      portfolio_item_list: [
        {
          name: 'Liquidity Pool',
          detail_types: ['common'],
          stats: { asset_usd_value: 2050, debt_usd_value: 0, net_usd_value: 2050 },
          detail: {
            supply_token_list: [
              { id: 'base', chain: 'base', symbol: 'ETH', price: 3000, amount: 0.333 },
              { id: '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913', chain: 'base', symbol: 'USDC', price: 1, amount: 1000 },
            ],
            reward_token_list: [{ id: '0x940181a94a35a4569e4529a3cdfb74e38fd98631', chain: 'base', symbol: 'AERO', price: 1, amount: 51 }],
          },
          pool: { id: '0xPOOL' },
        },
      ],
    },
    {
      id: 'base_aave3',
      chain: 'base',
      name: 'Aave V3',
      portfolio_item_list: [
        { name: 'Lending', detail_types: ['lending'], stats: { asset_usd_value: 100, debt_usd_value: 0, net_usd_value: 100 }, detail: {} },
      ],
    },
  ]);

  it('maps an LP and separates pending rewards from the position value', () => {
    const [lp, ...rest] = mapDebankProtocols(protocols, WALLET, { aave: true, pendle: true });
    expect(rest).toHaveLength(0); // Aave is left to the dedicated adapter
    expect(lp).toMatchObject({
      source: 'debank',
      externalId: 'base_aerodrome:0xpool:0',
      chain: 'base',
      kind: 'liquidity_pool',
      name: 'Liquidity Pool: ETH / USDC',
      assetsUsd: 1999,
      pendingFeesUsd: 51,
      entry: null,
    });
    expect(lp!.supplied[0]!.tokenId).toBe('coingecko:ethereum');
    expect(lp!.supplied[1]!.tokenId).toBe('base:0x833589fcd6edb6e08f4c7c32d4f71b54bda02913');
  });

  it('keeps Aave from DeBank when the dedicated adapter is off', () => {
    expect(mapDebankProtocols(protocols, WALLET, { aave: false, pendle: true })).toHaveLength(2);
    expect(coveredByDedicatedAdapter('arb_pendle2', { aave: true, pendle: true })).toBe(true);
    expect(coveredByDedicatedAdapter('aave2', { aave: true, pendle: true })).toBe(false);
  });

  it('classifies item kinds', () => {
    expect(kindOf({ name: 'Lending', detail_types: ['lending'] })).toBe('lending');
    expect(kindOf({ name: 'Staked', detail_types: ['common'] })).toBe('staking');
    expect(kindOf({ name: 'Yield', detail_types: ['common'] })).toBe('yield');
    expect(kindOf({ name: 'Rewards', detail_types: ['reward'] })).toBe('other');
  });
});

describe('Kamino history replay', () => {
  const leg = (createdOn: string, transactionDisplayName: string, usd: number, extra: Record<string, unknown> = {}) =>
    historyItemSchema.parse({
      kind: 'obligation',
      obligation: 'Ob1',
      createdOn,
      transactionDisplayName,
      transactionSignature: `sig-${createdOn}`,
      liquidityToken: transactionDisplayName === 'borrow' || transactionDisplayName === 'repay' ? 'USDC' : 'cbBTC',
      liquidityTokenMint: 'Mint1',
      liquidityTokenAmount: '1.5',
      liquidityUsdValue: String(usd),
      ...extra,
    });
  const history = [
    leg('2026-04-06T00:00:00Z', 'deposit', 400),
    leg('2026-04-02T00:00:00Z', 'create', 0),
    leg('2026-04-02T00:01:00Z', 'deposit', 100),
    leg('2026-05-01T00:00:00Z', 'borrow', 250),
    leg('2026-06-01T00:00:00Z', 'repay', 50),
  ];

  it('dates every leg and skips account creation', () => {
    const replay = replayObligation(history, 300);
    expect(replay?.cashflows.map((c) => [c.date.slice(0, 10), c.type, c.usdValue])).toEqual([
      ['2026-04-02', 'deposit', 100],
      ['2026-04-06', 'deposit', 400],
      ['2026-05-01', 'borrow', 250],
      ['2026-06-01', 'repay', 50],
    ]);
    expect(replay?.cashflows[0]).toMatchObject({ tokenId: 'solana:Mint1', amount: 1.5, symbol: 'cbBTC' });
  });

  it("falls back when the legs disagree with Kamino's invested capital (Multiply loops)", () => {
    expect(replayObligation(history, 900)).toBeNull();
    expect(replayObligation(history, 305)).not.toBeNull(); // within 2 %
  });

  it('falls back on a leg kind it does not know', () => {
    expect(replayObligation([...history, leg('2026-07-01T00:00:00Z', 'flashBorrow', 10)], null)).toBeNull();
  });

  it('leaves both legs of a liquidation out and reports the day', () => {
    const liquidation = [
      leg('2026-08-01T00:00:00Z', 'withdraw', 120, { isLiquidationWithdrawal: true, transactionSignature: 'liq' }),
      leg('2026-08-01T00:00:00Z', 'repay', 110, { transactionSignature: 'liq' }),
    ];
    const replay = replayObligation([...history, ...liquidation], 300);
    expect(replay?.cashflows).toHaveLength(4);
    expect(replay?.liquidations).toEqual(['2026-08-01']);
  });
});
