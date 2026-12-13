import type { WalletChain } from '@cpa/shared';
import { type Address, erc20Abi } from 'viem';
import type { PositionObservation, Wallet } from '../../../domain/model';
import type { PositionSource, PriceOracle } from '../../../domain/ports';
import type { EvmClients } from '../../evm/evm-chains';
import type { HttpClient } from '../../http/http-client';
import {
  type BlockscoutTransfer,
  blockscoutTransfersSchema,
  mapYieldToken,
  priceIdOfToken,
  solanaTokenAccountsSchema,
  transfersToCashflows,
  YIELD_TOKENS,
  type YieldToken,
} from './tokens.mapper';

const TOKEN_PROGRAMS = ['TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA', 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb'];
const HISTORY_TTL_MS = 6 * 3_600_000;
const MAX_TRANSFER_PAGES = 10;

/** Vault shares and liquid-staking tokens held in the wallet, valued at market price. */
export class TokensSource implements PositionSource {
  readonly id = 'tokens' as const;
  readonly chains: readonly WalletChain[] = ['evm', 'solana'];
  private readonly history = new Map<string, { at: number; transfers: BlockscoutTransfer[] }>();

  constructor(
    private readonly clients: EvmClients,
    private readonly http: HttpClient,
    private readonly prices: PriceOracle,
    private readonly options: {
      enabled: boolean;
      solanaRpcUrl: string;
      blockscout: Record<string, string>;
      dustUsd?: number;
      tokens?: readonly YieldToken[];
    },
  ) {}

  status() {
    return this.options.enabled
      ? { enabled: true, message: null }
      : { enabled: false, message: 'Disabled with TOKENS_ENABLED=false.' };
  }

  private get tokens() {
    return this.options.tokens ?? YIELD_TOKENS;
  }

  async fetchPositions(wallet: Wallet): Promise<PositionObservation[]> {
    const balances = wallet.chain === 'solana' ? await this.solanaBalances(wallet.address) : await this.evmBalances(wallet.address as Address);
    const held = balances.filter((b) => b.amount > 0);
    if (held.length === 0) return [];
    const prices = await this.prices.current(held.map((b) => priceIdOfToken(b.token))).catch(() => new Map<string, number>());

    const result: PositionObservation[] = [];
    for (const { token, amount } of held) {
      const price = prices.get(priceIdOfToken(token)) ?? null;
      if (price !== null && amount * price < (this.options.dustUsd ?? 0.5)) continue;
      const cashflows = await this.entryFromTransfers(wallet.address, token, amount);
      result.push(mapYieldToken({ token, wallet: wallet.address, amount, price, cashflows }));
    }
    return result;
  }

  private async evmBalances(owner: Address) {
    const byChain = new Map<string, YieldToken[]>();
    for (const t of this.tokens.filter((t) => t.chain !== 'solana')) byChain.set(t.chain, [...(byChain.get(t.chain) ?? []), t]);
    const perChain = await Promise.all(
      [...byChain.entries()].map(async ([chain, tokens]) => {
        const client = this.clients.get(chain);
        const raw = await Promise.all(
          tokens.map((t) => client.readContract({ address: t.address as Address, abi: erc20Abi, functionName: 'balanceOf', args: [owner] })),
        );
        return tokens.map((token, i) => ({ token, amount: Number(raw[i]!) / 10 ** token.decimals }));
      }),
    );
    return perChain.flat();
  }

  private async solanaBalances(owner: string) {
    const amounts = new Map<string, number>();
    for (const programId of TOKEN_PROGRAMS) {
      const data = await this.http.json(this.options.solanaRpcUrl, solanaTokenAccountsSchema, {
        method: 'POST',
        body: { jsonrpc: '2.0', id: 1, method: 'getTokenAccountsByOwner', params: [owner, { programId }, { encoding: 'jsonParsed' }] },
      });
      for (const account of data.result.value) {
        const info = account.account.data.parsed.info;
        amounts.set(info.mint, (amounts.get(info.mint) ?? 0) + Number(info.tokenAmount.uiAmountString));
      }
    }
    return this.tokens.filter((t) => t.chain === 'solana').map((token) => ({ token, amount: amounts.get(token.address) ?? 0 }));
  }

  /** Deposits and withdrawals from the explorer, valued at each day's price; null when unknown. */
  private async entryFromTransfers(wallet: string, token: YieldToken, balance: number) {
    const explorer = this.options.blockscout[token.chain];
    if (!explorer) return null;
    try {
      const transfers = await this.transfers(explorer, wallet, token);
      const flows = transfersToCashflows(transfers, wallet, token, balance);
      if (!flows) return null;
      const id = priceIdOfToken(token);
      for (const flow of flows) {
        const price = (await this.prices.historical([id], flow.date.slice(0, 10))).get(id);
        if (price !== undefined) flow.usdValue = flow.amount! * price;
        else flow.tokenId = id; // priced later by the sync's catch-up pass
      }
      return flows;
    } catch {
      return null;
    }
  }

  private async transfers(explorer: string, wallet: string, token: YieldToken) {
    const key = `${token.chain}:${token.address}:${wallet}`.toLowerCase();
    const hit = this.history.get(key);
    if (hit && Date.now() - hit.at < HISTORY_TTL_MS) return hit.transfers;
    const transfers: BlockscoutTransfer[] = [];
    let next: Record<string, unknown> | null | undefined = {};
    for (let page = 0; page < MAX_TRANSFER_PAGES && next; page++) {
      const query = new URLSearchParams({ type: 'ERC-20', token: token.address });
      for (const [k, v] of Object.entries(next)) query.set(k, String(v));
      const data = await this.http.json(`${explorer}/api/v2/addresses/${wallet}/token-transfers?${query}`, blockscoutTransfersSchema);
      transfers.push(...data.items);
      next = data.next_page_params;
    }
    if (next) throw new Error('Transfer history too long');
    this.history.set(key, { at: Date.now(), transfers });
    return transfers;
  }
}
