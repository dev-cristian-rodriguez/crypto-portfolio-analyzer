import { randomBytes } from 'node:crypto';
import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { CashflowOrigin, WalletChain } from '@cpa/shared';
import { CLOCK, type Clock } from '../domain/ports';
import {
  type CashflowRepository,
  emptyDetails,
  type PositionRecord,
  type PositionRepository,
  type RecordOrigin,
  type WalletRepository,
} from '../infrastructure/db/repositories';
import type { ManualPositionParsed } from './input-schemas';
import type { cashflowInputSchema } from './input-schemas';
import { PortfolioEvents } from './portfolio-events';
import { CASHFLOWS, POSITIONS, WALLETS } from './tokens';
import { ValuationService } from './valuation.service';
import type { z } from 'zod';

type CashflowParsed = z.infer<typeof cashflowInputSchema>;

const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40) || 'position';

/** Manual positions, entry data and wallets: everything the user enters by hand. */
@Injectable()
export class PositionsService {
  constructor(
    @Inject(POSITIONS) private readonly positions: PositionRepository,
    @Inject(CASHFLOWS) private readonly cashflows: CashflowRepository,
    @Inject(WALLETS) private readonly wallets: WalletRepository,
    @Inject(CLOCK) private readonly clock: Clock,
    private readonly valuation: ValuationService,
    private readonly events: PortfolioEvents,
  ) {}

  /** Creates or replaces a manual position. `key` is given by positions.yaml; the form gets a random one. */
  async saveManual(input: ManualPositionParsed, origin: RecordOrigin, key?: string): Promise<PositionRecord> {
    const fullKey = key ? `manual:${key}` : `manual:${slug(input.name)}-${randomBytes(3).toString('hex')}`;
    const existing = this.positions.byKey(fullKey);
    if (existing && existing.source !== 'manual') throw new BadRequestException('Key already used');
    const manual = {
      holdings: input.holdings,
      borrowed: input.borrowed,
      pendingFees: input.pendingFees,
      pendingFeesUsd: input.pendingFeesUsd ?? null,
    };
    const value = await this.valuation.valueManual(manual);
    const now = this.clock.now().toISOString();
    const record = this.positions.save({
      key: fullKey,
      source: 'manual',
      origin,
      protocol: input.protocol,
      chain: input.chain.toLowerCase(),
      kind: input.kind,
      name: input.name,
      walletAddress: input.walletAddress ?? null,
      status: 'open',
      assetsUsd: value.assetsUsd,
      debtUsd: value.debtUsd,
      pendingFeesUsd: value.pendingFeesUsd,
      details: {
        ...emptyDetails(),
        supplied: value.supplied,
        borrowed: value.borrowed,
        rewards: value.rewards,
        notes: value.notes,
      },
      manual,
      lastSeenAt: now,
    });
    const cashflowOrigin: CashflowOrigin = origin === 'file' ? 'file' : 'manual';
    this.cashflows.replace(fullKey, cashflowOrigin, await this.valuation.priceCashflows(input.cashflows));
    this.events.emit({ type: 'portfolio.updated', at: now });
    return record;
  }

  /** Sets the entry data of any position (replaces what was detected automatically). */
  async setEntry(id: string, cashflows: CashflowParsed[]) {
    const position = this.require(id);
    this.cashflows.replace(position.key, 'manual', await this.valuation.priceCashflows(cashflows));
    this.events.emit({ type: 'portfolio.updated', at: this.clock.now().toISOString() });
  }

  /** Removes entered entry data, falling back to the detected one. */
  clearEntry(id: string) {
    const position = this.require(id);
    this.cashflows.replace(position.key, 'manual', []);
    this.events.emit({ type: 'portfolio.updated', at: this.clock.now().toISOString() });
  }

  deleteManual(id: string) {
    const position = this.require(id);
    if (position.source !== 'manual') {
      throw new BadRequestException('Only manual positions can be deleted; synced ones close on their own.');
    }
    if (position.origin === 'file') {
      throw new BadRequestException('This position comes from positions.yaml: remove it there.');
    }
    this.positions.delete(position.key);
    this.events.emit({ type: 'portfolio.updated', at: this.clock.now().toISOString() });
  }

  require(id: string): PositionRecord {
    const position = this.positions.byId(id);
    if (!position) throw new NotFoundException('Position not found');
    return position;
  }

  addWallet(input: { chain: WalletChain; address: string; label?: string }, origin: RecordOrigin) {
    return this.wallets.upsert({ chain: input.chain, address: input.address, label: input.label ?? null, origin });
  }

  /** Removing a wallet removes the positions synced from it; manual positions stay. */
  removeWallet(id: string) {
    const wallet = this.wallets.list().find((w) => w.id === id);
    if (!wallet) throw new NotFoundException('Wallet not found');
    for (const p of this.positions.list()) {
      if (p.source !== 'manual' && p.walletAddress === wallet.address) this.positions.delete(p.key);
    }
    this.wallets.delete(id);
    this.events.emit({ type: 'portfolio.updated', at: this.clock.now().toISOString() });
  }
}
