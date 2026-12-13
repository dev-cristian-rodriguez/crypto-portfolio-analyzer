/** Chain naming across sources. Positions use DefiLlama's chain names, so price ids line up. */

const LLAMA_BY_CHAIN_ID: Record<number, string> = {
  1: 'ethereum',
  10: 'optimism',
  56: 'bsc',
  100: 'xdai',
  137: 'polygon',
  146: 'sonic',
  324: 'era',
  5000: 'mantle',
  8453: 'base',
  42161: 'arbitrum',
  43114: 'avax',
  59144: 'linea',
  80094: 'berachain',
  534352: 'scroll',
  999: 'hyperliquid',
};

export function llamaChainFromId(chainId: number): string {
  return LLAMA_BY_CHAIN_ID[chainId] ?? `chain-${chainId}`;
}

/** DeBank chain ids → DefiLlama chain names. */
const LLAMA_BY_DEBANK: Record<string, string> = {
  eth: 'ethereum',
  arb: 'arbitrum',
  op: 'optimism',
  base: 'base',
  bsc: 'bsc',
  matic: 'polygon',
  avax: 'avax',
  xdai: 'xdai',
  era: 'era',
  linea: 'linea',
  scrl: 'scroll',
  mnt: 'mantle',
  sonic: 'sonic',
  bera: 'berachain',
  blast: 'blast',
  ftm: 'fantom',
  hyper: 'hyperliquid',
};

export function llamaChainFromDebank(chain: string): string {
  return LLAMA_BY_DEBANK[chain] ?? chain;
}

/** Native gas tokens, which DeBank identifies by chain name instead of an address. */
const NATIVE_COINGECKO: Record<string, string> = {
  eth: 'ethereum',
  arb: 'ethereum',
  op: 'ethereum',
  base: 'ethereum',
  era: 'ethereum',
  linea: 'ethereum',
  scrl: 'ethereum',
  blast: 'ethereum',
  bsc: 'binancecoin',
  matic: 'polygon-ecosystem-token',
  avax: 'avalanche-2',
  xdai: 'xdai',
  mnt: 'mantle',
  sonic: 'sonic-3',
  bera: 'berachain-bera',
  ftm: 'fantom',
};

/** Price id for a DeBank token: `<llama chain>:<address>` or the native coin's CoinGecko id. */
export function debankTokenPriceId(chain: string, tokenId: string): string | null {
  if (tokenId.startsWith('0x')) return `${llamaChainFromDebank(chain)}:${tokenId.toLowerCase()}`;
  const native = NATIVE_COINGECKO[chain];
  return native ? `coingecko:${native}` : null;
}
