import { z } from 'zod';

const isoDate = z
  .string()
  .trim()
  .refine((v) => /^\d{4}-\d{2}-\d{2}(T.+)?$/.test(v) && !Number.isNaN(new Date(v).getTime()), {
    message: 'Use YYYY-MM-DD or an ISO date-time',
  })
  .refine((v) => new Date(v.length === 10 ? `${v}T00:00:00Z` : v).getTime() <= Date.now() + 86_400_000, {
    message: 'Date is in the future',
  });

const tokenId = z
  .string()
  .trim()
  .regex(/^[a-z0-9-]+:[^\s:]+$/i, 'Use a price id like coingecko:solana or base:0x…');

const positive = z.number().finite().nonnegative();

export const cashflowInputSchema = z
  .object({
    date: isoDate,
    type: z.enum(['deposit', 'withdraw', 'borrow', 'repay', 'claim']),
    tokenId: tokenId.optional(),
    amount: positive.optional(),
    usdValue: positive.optional(),
    note: z.string().max(500).optional(),
  })
  .refine((c) => c.usdValue !== undefined || (c.tokenId !== undefined && c.amount !== undefined), {
    message: 'Give usdValue, or tokenId with amount',
  });

const holding = z.object({ tokenId, amount: positive });

export const evmAddress = /^0x[a-fA-F0-9]{40}$/;
export const solanaAddress = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export const walletInputSchema = z
  .object({
    chain: z.enum(['evm', 'solana']),
    address: z.string().trim(),
    label: z.string().trim().max(60).optional(),
  })
  .refine((w) => (w.chain === 'evm' ? evmAddress : solanaAddress).test(w.address), {
    message: 'Address does not match the chain',
    path: ['address'],
  })
  .transform((w) => ({ ...w, address: w.chain === 'evm' ? w.address.toLowerCase() : w.address }));

export const manualPositionInputSchema = z.object({
  protocol: z.string().trim().min(1).max(80),
  chain: z.string().trim().min(1).max(40),
  kind: z.enum(['liquidity_pool', 'lending', 'yield', 'vault', 'staking', 'other']),
  name: z.string().trim().min(1).max(120),
  walletAddress: z.string().trim().optional(),
  cashflows: z.array(cashflowInputSchema).min(1, 'Add at least the initial deposit'),
  holdings: z.array(holding).default([]),
  pendingFees: z.array(holding).default([]),
  pendingFeesUsd: positive.optional(),
  borrowed: z.array(holding).default([]),
});

export const entryDataInputSchema = z.object({
  cashflows: z.array(cashflowInputSchema).min(1),
});

/** positions.yaml — see positions.example.yaml at the repo root. */
export const positionsFileSchema = z.object({
  wallets: z.array(walletInputSchema).default([]),
  positions: z
    .array(manualPositionInputSchema.extend({ key: z.string().trim().regex(/^[a-z0-9][a-z0-9-_]*$/i) }))
    .default([]),
  entries: z
    .array(z.object({ position: z.string().trim().min(3), cashflows: z.array(cashflowInputSchema).min(1) }))
    .default([]),
});

export type PositionsFile = z.infer<typeof positionsFileSchema>;
export type ManualPositionParsed = z.infer<typeof manualPositionInputSchema>;
