import type { WalletChain } from '@cpa/shared';
import type { PositionObservation, Wallet } from '../../../domain/model';
import type { PositionSource } from '../../../domain/ports';
import type { HttpClient } from '../../http/http-client';
import { complexProtocolListSchema, type DedicatedAdapters, mapDebankProtocols } from './debank.mapper';

/**
 * Every EVM DeFi position DeBank indexes (LPs, lending, staking, vaults…), through the paid
 * DeBank Cloud OpenAPI. Aave v3 and Pendle are skipped while their dedicated adapters are on,
 * so positions are not counted twice.
 */
export class DebankSource implements PositionSource {
  readonly id = 'debank' as const;
  readonly chains: readonly WalletChain[] = ['evm'];

  constructor(
    private readonly http: HttpClient,
    private readonly baseUrl: string,
    private readonly accessKey: string | null,
    private readonly dedicated: DedicatedAdapters,
  ) {}

  status() {
    return this.accessKey
      ? { enabled: true, message: null }
      : {
          enabled: false,
          message: 'Set DEBANK_ACCESS_KEY to read EVM liquidity pools and other protocols.',
        };
  }

  async fetchPositions(wallet: Wallet): Promise<PositionObservation[]> {
    if (!this.accessKey) return [];
    const protocols = await this.http.json(
      `${this.baseUrl}/v1/user/all_complex_protocol_list?id=${wallet.address.toLowerCase()}`,
      complexProtocolListSchema,
      { headers: { AccessKey: this.accessKey } },
    );
    return mapDebankProtocols(protocols, wallet.address, this.dedicated);
  }
}
