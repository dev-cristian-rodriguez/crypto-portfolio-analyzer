import { Inject, Injectable, Logger } from '@nestjs/common';
import type { CashflowInput, TokenHoldingInput } from '@cpa/shared';
import type { Cashflow, TokenAmount } from '../domain/model';
import { PRICE_ORACLE, type PriceOracle } from '../domain/ports';
import type { CashflowRepository, ManualDetails } from '../infrastructure/db/repositories';
import { normalizeTokenId } from '../infrastructure/prices/defillama-price-oracle';
import { CASHFLOWS } from './tokens';

const KNOWN_SYMBOLS: Record<string, string> = {
  solana: 'SOL',
  ethereum: 'ETH',
  bitcoin: 'BTC',
  'usd-coin': 'USDC',
  tether: 'USDT',
  'jupiter-exchange-solana': 'JUP',
  'jito-staked-sol': 'JitoSOL',
  msol: 'mSOL',
  'ethena-usde': 'USDe',
  'wrapped-steth': 'wstETH',
  binancecoin: 'BNB',
  pendle: 'PENDLE',
  aave: 'AAVE',
};

/** `coingecko:solana` → `SOL`, `base:0xabc…` → `0xabc…`: a readable symbol for a price id. */
export function symbolFromTokenId(tokenId: string): string {
  const [source, rest] = tokenId.split(':');
  if (!rest) return tokenId;
  if (source === 'coingecko' && KNOWN_SYMBOLS[rest]) return KNOWN_SYMBOLS[rest];
  return rest.startsWith('0x') ? `${rest.slice(0, 6)}…` : rest.toUpperCase().slice(0, 12);
}

/** Prices cashflows and manual holdings through the price oracle. */
@Injectable()
export class ValuationService {
  private readonly logger = new Logger(ValuationService.name);

  constructor(
    @Inject(PRICE_ORACLE) private readonly oracle: PriceOracle,
    @Inject(CASHFLOWS) private readonly cashflows: CashflowRepository,
  ) {}

  /** Turns user input into cashflows, pricing `tokenId + amount` on the cashflow's date. */
  async priceCashflows(inputs: CashflowInput[]): Promise<Omit<Cashflow, 'origin'>[]> {
    const result: Omit<Cashflow, 'origin'>[] = [];
    for (const input of inputs) {
      const tokenId = input.tokenId ? normalizeTokenId(input.tokenId) : null;
      let usdValue = input.usdValue ?? null;
      if (usdValue === null && tokenId && input.amount !== undefined) {
        usdValue = await this.historicalValue(tokenId, input.amount, input.date.slice(0, 10));
      }
      result.push({
        date: input.date,
        type: input.type,
        tokenId,
        symbol: tokenId ? symbolFromTokenId(tokenId) : null,
        amount: input.amount ?? null,
        usdValue,
        note: input.note ?? null,
      });
    }
    return result;
  }

  private async historicalValue(tokenId: string, amount: number, date: string) {
    try {
      const price = (await this.oracle.historical([tokenId], date)).get(tokenId);
      return price === undefined ? null : price * amount;
    } catch (error) {
      this.logger.warn(`No price for ${tokenId} on ${date}: ${String(error)}`);
      return null;
    }
  }

  /** Retries cashflows whose USD value could not be priced when they were entered. */
  async priceMissing(): Promise<number> {
    let priced = 0;
    for (const c of this.cashflows.unpriced()) {
      const usd = await this.historicalValue(c.tokenId!, c.amount!, c.date.slice(0, 10));
      if (usd !== null) {
        this.cashflows.setUsdValue(c.id, usd);
        priced++;
      }
    }
    return priced;
  }

  async currentPrices(tokenIds: string[]): Promise<Map<string, number>> {
    if (tokenIds.length === 0) return new Map();
    try {
      return await this.oracle.current(tokenIds);
    } catch (error) {
      this.logger.warn(`Current prices unavailable: ${String(error)}`);
      return new Map();
    }
  }

  /** Values a manual position from the token amounts the user reported. */
  async valueManual(manual: ManualDetails) {
    const all = [...manual.holdings, ...manual.borrowed, ...manual.pendingFees].map((h) =>
      normalizeTokenId(h.tokenId),
    );
    const prices = await this.currentPrices(all);
    const toTokens = (list: TokenHoldingInput[]): TokenAmount[] =>
      list.map((h) => {
        const id = normalizeTokenId(h.tokenId);
        const price = prices.get(id) ?? null;
        return {
          symbol: symbolFromTokenId(id),
          tokenId: id,
          amount: h.amount,
          priceUsd: price,
          valueUsd: price === null ? null : price * h.amount,
        };
      });
    const supplied = toTokens(manual.holdings);
    const borrowed = toTokens(manual.borrowed);
    const rewards = toTokens(manual.pendingFees);
    const sum = (list: TokenAmount[]) => list.reduce((acc, t) => acc + (t.valueUsd ?? 0), 0);
    const unpriced = [...supplied, ...borrowed, ...rewards].filter((t) => t.valueUsd === null);
    return {
      supplied,
      borrowed,
      rewards,
      assetsUsd: sum(supplied),
      debtUsd: sum(borrowed),
      pendingFeesUsd: manual.pendingFeesUsd ?? sum(rewards),
      notes: unpriced.length
        ? [`No current price for ${unpriced.map((t) => t.tokenId).join(', ')}: valued at 0.`]
        : [],
    };
  }
}
