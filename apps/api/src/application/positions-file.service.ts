import { existsSync, readFileSync, unwatchFile, watchFile } from 'node:fs';
import { resolve } from 'node:path';
import { Inject, Injectable, Logger, type OnApplicationShutdown, type OnModuleInit } from '@nestjs/common';
import type { PositionsFileStatusDto } from '@cpa/shared';
import { parse } from 'yaml';
import { APP_CONFIG, type AppConfig } from '../config/app-config';
import type { CashflowRepository, PositionRepository, WalletRepository } from '../infrastructure/db/repositories';
import { positionsFileSchema } from './input-schemas';
import { PositionsService } from './positions.service';
import { CASHFLOWS, POSITIONS, WALLETS } from './tokens';
import { ValuationService } from './valuation.service';

/**
 * Imports positions.yaml (wallets, manual positions, entry data) at boot and whenever the file
 * changes. The file is the source of truth for everything marked `file`; entries made in the UI
 * are kept apart and never overwritten.
 */
@Injectable()
export class PositionsFileService implements OnModuleInit, OnApplicationShutdown {
  private readonly logger = new Logger(PositionsFileService.name);
  private readonly path: string;
  private state: PositionsFileStatusDto;
  private listeners: (() => void)[] = [];
  private watching = false;

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(WALLETS) private readonly wallets: WalletRepository,
    @Inject(POSITIONS) private readonly positions: PositionRepository,
    @Inject(CASHFLOWS) private readonly cashflows: CashflowRepository,
    private readonly positionsService: PositionsService,
    private readonly valuation: ValuationService,
  ) {
    this.path = resolve(config.POSITIONS_FILE);
    this.state = { path: this.path, found: false, loadedAt: null, error: null };
  }

  async onModuleInit() {
    await this.load();
    if (this.config.SCHEDULER_ENABLED) {
      watchFile(this.path, { interval: 2000 }, () => {
        void this.load().then((ok) => ok && this.listeners.forEach((l) => l()));
      });
      this.watching = true;
    }
  }

  onApplicationShutdown() {
    if (this.watching) unwatchFile(this.path);
  }

  onChange(listener: () => void) {
    this.listeners.push(listener);
  }

  status(): PositionsFileStatusDto {
    return this.state;
  }

  /** Returns true when the file was applied. */
  async load(): Promise<boolean> {
    if (!existsSync(this.path)) {
      this.state = { ...this.state, found: false, error: null };
      return false;
    }
    let content: string;
    try {
      content = readFileSync(this.path, 'utf8');
    } catch (error) {
      return this.fail(`Cannot read file: ${String(error)}`);
    }
    let data: unknown;
    try {
      data = parse(content) ?? {};
    } catch (error) {
      return this.fail(`Invalid YAML: ${error instanceof Error ? error.message : String(error)}`);
    }
    const parsed = positionsFileSchema.safeParse(data);
    if (!parsed.success) {
      const issues = parsed.error.issues.slice(0, 5).map((i) => `${i.path.join('.')}: ${i.message}`);
      return this.fail(issues.join('; '));
    }
    const file = parsed.data;

    // Wallets
    for (const w of file.wallets) this.positionsService.addWallet(w, 'file');
    const keepWallets = file.wallets.map((w) => ({ chain: w.chain, address: w.address }));
    for (const w of this.wallets.list()) {
      if (w.origin === 'file' && !keepWallets.some((k) => k.chain === w.chain && k.address === w.address)) {
        this.positionsService.removeWallet(w.id);
      }
    }

    // Manual positions
    const fileKeys = new Set<string>();
    for (const p of file.positions) {
      const record = await this.positionsService.saveManual(p, 'file', p.key);
      fileKeys.add(record.key);
    }
    for (const p of this.positions.list()) {
      if (p.source === 'manual' && p.origin === 'file' && !fileKeys.has(p.key)) this.positions.delete(p.key);
    }

    // Entry data for synced positions
    const entryKeys = new Set<string>();
    for (const e of file.entries) {
      this.cashflows.replace(e.position, 'file', await this.valuation.priceCashflows(e.cashflows));
      entryKeys.add(e.position);
    }
    for (const key of this.cashflows.keysWithOrigin('file')) {
      if (!entryKeys.has(key) && !fileKeys.has(key)) this.cashflows.replace(key, 'file', []);
    }

    this.state = { path: this.path, found: true, loadedAt: new Date().toISOString(), error: null };
    this.logger.log(
      `Loaded ${this.path}: ${file.wallets.length} wallets, ${file.positions.length} positions, ${file.entries.length} entries`,
    );
    return true;
  }

  private fail(error: string): false {
    this.logger.warn(`positions file not applied (${this.path}): ${error}`);
    this.state = { ...this.state, found: true, error };
    return false;
  }
}
