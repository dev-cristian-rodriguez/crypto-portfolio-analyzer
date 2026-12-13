# Crypto Portfolio Analyzer

A self-hosted dashboard for DeFi positions: **liquidity pools, lending and yield**. For each
position it shows the capital invested, net result, pending fees, ROI, and monthly and annual
returns. Lending positions also get health factor, LTV and liquidation buffer. The Fear &
Greed Index sits at the top.

Monorepo: **NestJS** API (`apps/api`) + **React** dashboard (`apps/web`) + shared API types
(`packages/shared`), managed with pnpm workspaces.

## What it reads

| Source | Covers | Key | Entry date & cost basis |
| --- | --- | --- | --- |
| **Aave v3** (official GraphQL API) | Supplies, borrows, health factor, APYs on 12 EVM chains | none | Detected from your supply/withdraw/borrow/repay history (USD at the time) |
| **Pendle** (official API) | PT, YT and LP on every chain, maturity, implied fixed APY | none | First trade + cost basis of the units you hold |
| **Kamino** (official API) | Kamino Lend and Multiply obligations on Solana | none | Every deposit, borrow and repay at its date (checked against Kamino's invested figure; Multiply falls back to that figure) |
| **On-chain pools** (RPC) | Uniswap v3 (7 chains) and PancakeSwap v3 (BNB, Ethereum, Base, Arbitrum) positions, farm-staked included, with uncollected fees and in-range status | none | Not on-chain: you add it |
| **Yield tokens** (RPC) | Vault and liquid-staking tokens held in the wallet: sUSD3, USD3, sUSDe, sDAI, sUSDS, syrupUSDC, wstETH, rETH, weETH, cbETH, slisBNB, JupSOL, mSOL, JitoSOL, INF, bSOL | none | Ethereum: detected from transfers (Blockscout); elsewhere you add it |
| **DeBank Cloud** | Every other EVM protocol DeBank indexes: Uniswap, Aerodrome, Morpho, Compound… incl. unclaimed rewards | `DEBANK_ACCESS_KEY` (paid) | Not reported: you add it |
| **Manual** (form or `positions.yaml`) | Anything else: Meteora, Orca, Raydium, CEX earn… | — | You enter it |
| DefiLlama coins API | Current and historical token prices | none | — |
| alternative.me | Crypto Fear & Greed Index | none | — |

Aave, Pendle and v3 pool positions are taken from their own adapters and skipped in DeBank's results,
so nothing is counted twice. When a position's entry data can't be found, it is flagged
**"Add entry data"** and the dashboard asks for it. Entry data you enter always takes
precedence over detected data.

> Jupiter's portfolio API is not public, and Meteora's public API no longer lists positions by
> wallet, so Solana LPs (Meteora, Orca, Raydium) are added by hand for now. PancakeSwap Infinity
> and Uniswap v4 positions are not read yet either. On-chain adapters for them are the natural
> next step (see *Extending*).

## How the numbers are computed

All figures are USD. Rates are fractions in the API (0.12 = 12 %).

- **Cashflows**: deposit and repay put money *in*; withdraw and borrow take money *out*; claim
  is fees or rewards collected.
- **Invested** = deposits + repayments − withdrawals − borrowings, each valued in USD on its date.
  A lending position where you deposit $10k and borrow $4k out has $6k invested.
- **Net value** = assets − debt. **Pending fees** = unclaimed fees and rewards.
- **Net result** = net value + pending fees + claimed fees − invested.
- **ROI** = net result / invested.
- **Monthly / annual return** = ROI compounded to 30 / 365 days. The simple (linear) versions
  are in the API too. Positions held under 7 days are flagged: their annualized figures are
  not meaningful yet.
- **XIRR**: money-weighted annual return over a position's actual cashflows.
- **Portfolio annual return**: XIRR over the cashflows of every position, which correctly
  weighs positions opened at different times. The monthly return is that figure compounded to
  30 days. If XIRR can't be computed, the capital-weighted average of position APYs is used,
  and the dashboard labels which method applies.
- **vs. HODL**: value of the deposited tokens at today's prices, against what the position is
  worth (shown when deposits name token amounts).
- **Health factor**: Aave's own; for Kamino, liquidation limit / debt (1.0 = liquidatable).
  **Liquidation buffer** = 1 − LTV / liquidation LTV: how far collateral can fall at constant debt.

## Quick start

Requirements: Node 24 (22.13+ works), pnpm 11.

```bash
pnpm install
cp .env.example .env                    # optional: DeBank key, intervals, auth
cp positions.example.yaml positions.yaml  # optional: wallets and manual positions as text
pnpm dev                                # API on :3000, dashboard on http://localhost:5173
```

Open the dashboard, click **Wallets**, and add your **public** EVM and/or Solana addresses.
Positions appear on the next sync, which runs at start, every 10 minutes, when you click
**Sync**, and whenever `positions.yaml` changes. The dashboard updates live through a
server-sent event stream.

Production, as one process (the API serves the built dashboard):

```bash
pnpm build && pnpm start                # http://127.0.0.1:3000
# or
docker compose up -d --build            # data and positions.yaml live in ./data
```

## Adding a new position

- **Detected positions** (Aave, Pendle, Kamino, DeBank) appear on their own. If entry data is
  missing or wrong, open the position and click **Enter manually**.
- **Anything else**: click **Add position** and enter the protocol, the deposits with their
  date, and what the position holds now.
- **Or as text**: add it to `positions.yaml` (see `positions.example.yaml`). The app reloads
  the file on save. To attach entry data to a detected position, use the key shown at the
  bottom of its detail view under `entries:`.

Token amounts are priced on the cashflow's date through DefiLlama (`coingecko:solana`,
`base:0x…`, `solana:<mint>`), or you can give the USD value directly.

## Security and privacy

- Only public addresses are used. The app never asks for or stores keys or seed phrases.
- It binds to `127.0.0.1` by default. Before exposing it, set `DASHBOARD_USER` and
  `DASHBOARD_PASSWORD`: HTTP basic auth then covers the API, the event stream and the web app.
- API keys stay server-side in `.env` (git-ignored), and the logs leave out query strings.
- Your positions, cashflows and price history are stored in a local SQLite file
  (`data/portfolio.db`, git-ignored).

## Development

```bash
pnpm verify        # typecheck + lint + tests + build, across the workspace
pnpm test          # API: unit + e2e (jest); web: vitest
```

No test needs network access or API keys. The e2e suite boots the real Nest app on an
in-memory database and fakes only the outside world (sources, prices, Fear & Greed).

### Layout

```
apps/api/src
  domain/            pure return math (XIRR, metrics, summary) and ports: no Nest, no I/O
  application/       sync engine, valuation, positions.yaml import, portfolio read model
  infrastructure/    SQLite (node:sqlite), HTTP client, price oracle, sources/<protocol>
  interface/         controllers, SSE stream, validation, basic auth
apps/web/src         React 19 + TanStack Query + Recharts + Tailwind v4
packages/shared      API contract types used by both apps
```

### Extending: a new protocol

1. Add `apps/api/src/infrastructure/sources/<name>/` with a mapper (pure: raw response →
   `PositionObservation`) and a source class implementing `PositionSource`.
2. Validate every response with zod (`.loose()` objects) and cover the mapper with a
   fixture test, as in `sources.spec.ts`.
3. Register it in `app.module.ts` and add its id to `SourceId` in `packages/shared`.

Candidates: Meteora DLMM / Orca / Raydium CLMM through on-chain reads (Helius RPC), Morpho
and Spark through their own APIs, Kamino liquidity vaults (`/kvaults/users/{wallet}/positions`).

## Limits worth knowing

- Values are what each source reports. Cross-check large decisions with the protocol itself.
- Aave history covers the wallet's whole life in a market. If you emptied a market and
  re-entered later, the entry date is the first deposit ever; override it if needed.
- Pendle's pending PENDLE rewards and YT interest are not counted yet.
- Kamino's reserve APYs leave out the native yield of LSTs and yield-bearing stables, so net
  APY can read lower than in Kamino's UI. ROI and net result are unaffected.
- The Fear & Greed Index updates once a day.
