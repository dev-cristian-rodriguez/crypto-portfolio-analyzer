import { type Chain, createPublicClient, http, type PublicClient } from 'viem';
import { arbitrum, base, bsc, linea, mainnet, optimism, polygon } from 'viem/chains';

/** EVM chains read on-chain, keyed by DefiLlama chain name so price ids line up. */
export interface EvmChain {
  llama: string;
  chain: Chain;
  /** Free public endpoint (PublicNode); override with EVM_RPC_URLS for reliability. */
  defaultRpc: string;
  explorer: string;
}

export const EVM_CHAINS: readonly EvmChain[] = [
  { llama: 'ethereum', chain: mainnet, defaultRpc: 'https://ethereum-rpc.publicnode.com', explorer: 'https://etherscan.io' },
  { llama: 'base', chain: base, defaultRpc: 'https://base-rpc.publicnode.com', explorer: 'https://basescan.org' },
  { llama: 'arbitrum', chain: arbitrum, defaultRpc: 'https://arbitrum-one-rpc.publicnode.com', explorer: 'https://arbiscan.io' },
  { llama: 'optimism', chain: optimism, defaultRpc: 'https://optimism-rpc.publicnode.com', explorer: 'https://optimistic.etherscan.io' },
  { llama: 'polygon', chain: polygon, defaultRpc: 'https://polygon-bor-rpc.publicnode.com', explorer: 'https://polygonscan.com' },
  { llama: 'bsc', chain: bsc, defaultRpc: 'https://bsc-rpc.publicnode.com', explorer: 'https://bscscan.com' },
  { llama: 'linea', chain: linea, defaultRpc: 'https://linea-rpc.publicnode.com', explorer: 'https://lineascan.build' },
];

/** One viem client per chain; calls made in the same tick are batched into multicalls. */
export class EvmClients {
  private readonly clients = new Map<string, PublicClient>();

  constructor(private readonly rpcOverrides: Record<string, string> = {}) {}

  get(llama: string): PublicClient {
    const hit = this.clients.get(llama);
    if (hit) return hit;
    const def = EVM_CHAINS.find((c) => c.llama === llama);
    if (!def) throw new Error(`Unsupported EVM chain: ${llama}`);
    const client = createPublicClient({
      chain: def.chain,
      transport: http(this.rpcOverrides[llama] ?? def.defaultRpc, { timeout: 20_000, retryCount: 2 }),
      batch: { multicall: { wait: 0 } },
    }) as PublicClient;
    this.clients.set(llama, client);
    return client;
  }
}

export const EVM_CLIENTS = Symbol('EVM_CLIENTS');
