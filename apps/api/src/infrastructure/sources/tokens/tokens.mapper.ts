import type { PositionKind } from '@cpa/shared';
import { z } from 'zod';
import type { Cashflow, PositionObservation } from '../../../domain/model';

/**
 * Tokens that are themselves a position: vault shares and liquid-staking tokens whose price
 * grows with the yield. Held in the wallet, so no protocol API lists them. Each address was
 * checked against DefiLlama's price API (Dec 2026).
 */
export interface YieldToken {
  chain: string;
  address: string;
  symbol: string;
  decimals: number;
  protocol: string;
  kind: PositionKind;
  description: string;
  url: string | null;
}

const evm = (chain: string, address: string, symbol: string, decimals: number, protocol: string, kind: PositionKind, description: string, url: string | null = null): YieldToken => ({
  chain,
  address,
  symbol,
  decimals,
  protocol,
  kind,
  description,
  url,
});
const lst = (mint: string, symbol: string, protocol: string, url: string): YieldToken => ({
  chain: 'solana',
  address: mint,
  symbol,
  decimals: 9,
  protocol,
  kind: 'staking',
  description: 'Liquid-staked SOL: the price grows against SOL with staking rewards',
  url,
});

export const YIELD_TOKENS: readonly YieldToken[] = [
  evm('ethereum', '0xf689555121e529Ff0463e191F9Bd9d1E496164a7', 'sUSD3', 6, '3Jane', 'vault', 'Staked USD3 (junior tranche of 3Jane credit lending, over USDC)', 'https://app.3jane.xyz'),
  evm('ethereum', '0x056b269eb1f75477a8666ae8c7fe01b64dd55ecc', 'USD3', 6, '3Jane', 'vault', 'USD3: 3Jane credit-lending vault over USDC', 'https://app.3jane.xyz'),
  evm('ethereum', '0x9D39A5DE30e57443BfF2A8307A4256c8797A3497', 'sUSDe', 18, 'Ethena', 'yield', 'Staked USDe', 'https://app.ethena.fi'),
  evm('ethereum', '0x83F20F44975D03b1b09e64809B757c47f942BEeA', 'sDAI', 18, 'Sky', 'yield', 'Savings DAI', 'https://app.sky.money'),
  evm('ethereum', '0xa3931d71877C0E7a3148CB7Eb4463524FEc27fbD', 'sUSDS', 18, 'Sky', 'yield', 'Savings USDS', 'https://app.sky.money'),
  evm('ethereum', '0x80ac24aA929eaF5013f6436cdA2a7ba190f5Cc0b', 'syrupUSDC', 6, 'Maple', 'vault', 'Maple syrup USDC lending pool', 'https://app.maple.finance'),
  evm('ethereum', '0x7f39C581F595B53c5cb19bD0b3f8dA6c935E2Ca0', 'wstETH', 18, 'Lido', 'staking', 'Wrapped staked ETH', 'https://stake.lido.fi'),
  evm('ethereum', '0xae7ab96520DE3A18E5e111B5EaAb095312D7fE84', 'stETH', 18, 'Lido', 'staking', 'Staked ETH (rebasing)', 'https://stake.lido.fi'),
  evm('ethereum', '0xae78736Cd615f374D3085123A210448E74Fc6393', 'rETH', 18, 'Rocket Pool', 'staking', 'Rocket Pool staked ETH', 'https://stake.rocketpool.net'),
  evm('ethereum', '0xCd5fE23C85820F7B72D0926FC9b05b43E359b7ee', 'weETH', 18, 'ether.fi', 'staking', 'Wrapped eETH (restaked ETH)', 'https://app.ether.fi'),
  evm('ethereum', '0xBe9895146f7AF43049ca1c1AE358B0541Ea49704', 'cbETH', 18, 'Coinbase', 'staking', 'Coinbase staked ETH'),
  evm('base', '0xc1CBa3fCea344f92D9239c08C0568f6F2F0ee452', 'wstETH', 18, 'Lido', 'staking', 'Wrapped staked ETH (bridged)', 'https://stake.lido.fi'),
  evm('base', '0x2Ae3F1Ec7F1F5012CFEab0185bfc7aa3cf0DEc22', 'cbETH', 18, 'Coinbase', 'staking', 'Coinbase staked ETH'),
  evm('arbitrum', '0x5979D7b546E38E414F7E9822514be443A4800529', 'wstETH', 18, 'Lido', 'staking', 'Wrapped staked ETH (bridged)', 'https://stake.lido.fi'),
  evm('bsc', '0xB0b84D294e0C75A6abe60171b70edEb2EFd14A1B', 'slisBNB', 18, 'Lista DAO', 'staking', 'Liquid-staked BNB', 'https://lista.org'),
  lst('jupSoLaHXQiZZTSfEWMTRRgpnyFm8f6sZdosWBjx93v', 'JupSOL', 'Jupiter', 'https://jup.ag'),
  lst('mSoLzYCxHdYgdzU16g5QSh3i5K3z3KZK7ytfqcJm7So', 'mSOL', 'Marinade', 'https://marinade.finance'),
  lst('J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn', 'JitoSOL', 'Jito', 'https://www.jito.network'),
  lst('5oVNBeEEQvYi1cX3ir8Dx5n1P7pdxydbGF2X4TxVusJm', 'INF', 'Sanctum', 'https://app.sanctum.so'),
  lst('bSo13r4TkiE4KumL71LsHTPpL2euBYLFx6h9HP3piy1', 'bSOL', 'SolBlaze', 'https://stake.solblaze.org'),
];

export const priceIdOfToken = (t: YieldToken) =>
  t.chain === 'solana' ? `solana:${t.address}` : `${t.chain}:${t.address.toLowerCase()}`;

/** Solana `getTokenAccountsByOwner` (jsonParsed). */
export const solanaTokenAccountsSchema = z
  .object({
    result: z.object({
      value: z.array(
        z
          .object({
            account: z
              .object({
                data: z
                  .object({
                    parsed: z
                      .object({
                        info: z
                          .object({ mint: z.string(), tokenAmount: z.object({ uiAmountString: z.string() }).loose() })
                          .loose(),
                      })
                      .loose(),
                  })
                  .loose(),
              })
              .loose(),
          })
          .loose(),
      ),
    }),
  })
  .loose();

/** Blockscout `/api/v2/addresses/{a}/token-transfers` page. */
export const blockscoutTransfersSchema = z
  .object({
    items: z.array(
      z
        .object({
          timestamp: z.string(),
          from: z.object({ hash: z.string() }).loose(),
          to: z.object({ hash: z.string() }).loose(),
          total: z.object({ value: z.string(), decimals: z.coerce.number().nullish() }).loose(),
          token: z.object({ address_hash: z.string().optional(), address: z.string().optional() }).loose(),
        })
        .loose(),
    ),
    next_page_params: z.record(z.string(), z.unknown()).nullish(),
  })
  .loose();

export type BlockscoutTransfer = z.infer<typeof blockscoutTransfersSchema>['items'][number];

/**
 * Incoming transfers become deposits and outgoing ones withdrawals, in token units. Returns null
 * when they do not add up to the balance held (within 1 %): a rebasing token or a transfer the
 * explorer missed would make the cost basis wrong, and asking the user is better.
 */
export function transfersToCashflows(
  transfers: BlockscoutTransfer[],
  wallet: string,
  token: YieldToken,
  balance: number,
): Omit<Cashflow, 'origin'>[] | null {
  const me = wallet.toLowerCase();
  const flows: Omit<Cashflow, 'origin'>[] = [];
  let net = 0;
  for (const t of [...transfers].sort((a, b) => a.timestamp.localeCompare(b.timestamp))) {
    const incoming = t.to.hash.toLowerCase() === me;
    const outgoing = t.from.hash.toLowerCase() === me;
    if (incoming === outgoing) continue; // self-transfer
    const amount = Number(t.total.value) / 10 ** (t.total.decimals ?? token.decimals);
    if (!Number.isFinite(amount) || amount <= 0) continue;
    net += incoming ? amount : -amount;
    flows.push({
      date: t.timestamp,
      type: incoming ? 'deposit' : 'withdraw',
      tokenId: null,
      symbol: token.symbol,
      amount,
      usdValue: null,
      note: null,
    });
  }
  if (flows.length === 0) return null;
  if (Math.abs(net - balance) > Math.max(balance * 0.01, 10 ** -token.decimals * 10)) return null;
  return flows;
}

export function mapYieldToken(input: {
  token: YieldToken;
  wallet: string;
  amount: number;
  price: number | null;
  cashflows: Omit<Cashflow, 'origin'>[] | null;
}): PositionObservation {
  const { token, amount, price } = input;
  return {
    source: 'tokens',
    externalId: token.address.toLowerCase(),
    protocol: token.protocol,
    chain: token.chain,
    kind: token.kind,
    name: token.symbol,
    walletAddress: input.wallet,
    assetsUsd: price === null ? 0 : amount * price,
    debtUsd: 0,
    pendingFeesUsd: 0,
    supplied: [
      { symbol: token.symbol, tokenId: priceIdOfToken(token), amount, priceUsd: price, valueUsd: price === null ? null : amount * price },
    ],
    borrowed: [],
    rewards: [],
    lending: null,
    inRange: null,
    expiry: null,
    url: token.url,
    notes: [
      `${token.description}. Held in the wallet; the yield shows up as the token's price rising.`,
      ...(price === null ? ['No price for this token yet: value shows as 0'] : []),
    ],
    entry: input.cashflows ? { cashflows: input.cashflows } : null,
  };
}
