import type { PortfolioSummaryDto, PositionDto } from '@cpa/shared';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PositionsTable } from './PositionsTable';
import { SummaryTiles } from './SummaryTiles';

const summary: PortfolioSummaryDto = {
  investedUsd: 14_500,
  currentValueUsd: 17_600,
  netResultUsd: 1_100,
  pendingFeesUsd: 100,
  debtUsd: 3_000,
  roi: 0.0759,
  monthlyReturn: 0.0123,
  annualReturn: 0.158,
  annualMethod: 'xirr',
  capitalWeightedAnnualReturn: 0.15,
  positionsCount: 3,
  needsEntryDataCount: 1,
  lowestHealthFactor: 1.25,
  byKind: [],
};

const position = (over: Partial<PositionDto>): PositionDto => ({
  id: 'id',
  key: 'k',
  source: 'kamino',
  protocol: 'Kamino Lend',
  chain: 'solana',
  kind: 'lending',
  name: 'SOL → USDC',
  walletAddress: null,
  status: 'open',
  entryDate: '2026-09-01',
  entryStatus: 'auto',
  investedUsd: 5_800,
  assetsUsd: 10_000,
  debtUsd: 4_000,
  netValueUsd: 6_000,
  pendingFeesUsd: 0,
  claimedUsd: 0,
  netResultUsd: 200,
  hodlValueUsd: null,
  vsHodlUsd: null,
  returns: {
    daysHeld: 103,
    roi: 0.0345,
    monthlyReturn: 0.0099,
    monthlyReturnSimple: 0.01,
    annualReturn: 0.127,
    annualReturnSimple: 0.122,
    xirr: 0.127,
    annualizedReliable: true,
  },
  lending: { healthFactor: 1.9, ltv: 0.4, liquidationLtv: 0.8, liquidationBuffer: 0.5, supplyApy: 0.06, borrowApy: 0.09, netApy: 0.04, leverage: 1.67 },
  supplied: [],
  borrowed: [],
  rewards: [],
  meta: { inRange: null, expiry: null, url: null, notes: [] },
  updatedAt: '2026-12-13T00:00:00.000Z',
  stale: false,
  ...over,
});

describe('SummaryTiles', () => {
  it('shows the headline figures, with signs and the return method', () => {
    render(<SummaryTiles summary={summary} />);
    expect(screen.getByText('$14,500.00')).toBeInTheDocument();
    expect(screen.getByText('+$1,100.00')).toBeInTheDocument();
    expect(screen.getByText('+15.80 %')).toBeInTheDocument();
    expect(screen.getByText('Money-weighted (XIRR)')).toBeInTheDocument();
    expect(screen.getByText(/1 position without entry data not counted/)).toBeInTheDocument();
    // Health is a word and an icon, not only a color.
    expect(screen.getByText('At risk')).toBeInTheDocument();
  });
});

describe('PositionsTable', () => {
  it('lists open positions, flags missing entry data and opens a row', async () => {
    const onSelect = vi.fn();
    render(
      <PositionsTable
        positions={[
          position({ id: 'a' }),
          position({
            id: 'b',
            source: 'debank',
            protocol: 'Aerodrome',
            chain: 'base',
            kind: 'liquidity_pool',
            name: 'Liquidity Pool: ETH / USDC',
            entryStatus: 'needs_entry_data',
            entryDate: null,
            investedUsd: null,
            netResultUsd: null,
            lending: null,
            returns: { ...position({}).returns, roi: null, daysHeld: null, annualReturn: null, monthlyReturn: null },
          }),
          position({ id: 'c', status: 'closed', name: 'Old one' }),
        ]}
        onSelect={onSelect}
      />,
    );
    const rows = screen.getAllByRole('row').slice(1);
    expect(rows).toHaveLength(2);
    expect(within(rows[0]!).getByText('HF 1.90')).toBeInTheDocument();
    expect(within(rows[1]!).getByText('Add entry data')).toBeInTheDocument();
    expect(within(rows[1]!).getByText('via DeBank')).toBeInTheDocument();
    expect(screen.getByText('1 closed position')).toBeInTheDocument();

    await userEvent.click(rows[1]!);
    expect(onSelect).toHaveBeenCalledWith('b');

    await userEvent.click(screen.getByRole('tab', { name: /Lending/ }));
    expect(screen.getAllByRole('row').slice(1)).toHaveLength(1);
  });
});
