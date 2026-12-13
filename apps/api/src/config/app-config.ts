import { z } from 'zod';

const bool = (fallback: boolean) =>
  z
    .enum(['true', 'false', '1', '0'])
    .optional()
    .transform((v) => (v === undefined ? fallback : v === 'true' || v === '1'));

const optionalString = z
  .string()
  .optional()
  .transform((v) => (v && v.trim() !== '' ? v.trim() : null));

/** `a=1,b=2` → { a: '1', b: '2' } */
function keyValueList(value: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const pair of value.split(',')) {
    const at = pair.indexOf('=');
    if (at > 0) out[pair.slice(0, at).trim()] = pair.slice(at + 1).trim();
  }
  return out;
}

const schema = z
  .object({
    PORT: z.coerce.number().int().positive().default(3000),
    /** 127.0.0.1 by default: the dashboard is personal; set 0.0.0.0 only behind auth. */
    HOST: z.string().default('127.0.0.1'),
    DATABASE_PATH: z.string().default('./data/portfolio.db'),
    POSITIONS_FILE: z.string().default('./positions.yaml'),
    /** Built web app to serve; skipped when the folder does not exist (e.g. in dev, where Vite serves it). */
    WEB_DIST: z.string().default('apps/web/dist'),

    SYNC_INTERVAL_MINUTES: z.coerce.number().positive().default(10),
    PRICE_CACHE_SECONDS: z.coerce.number().positive().default(60),
    FEAR_GREED_CACHE_MINUTES: z.coerce.number().positive().default(60),
    SYNC_ON_START: bool(true),
    /** Turns off every interval job (tests, one-off scripts). */
    SCHEDULER_ENABLED: bool(true),

    DEBANK_ACCESS_KEY: optionalString,
    DEBANK_BASE_URL: z.string().url().default('https://pro-openapi.debank.com'),
    AAVE_ENABLED: bool(true),
    AAVE_API_URL: z.string().url().default('https://api.v3.aave.com/graphql'),
    /** Chains where Aave markets are scanned. */
    AAVE_CHAIN_IDS: z
      .string()
      .default('1,8453,42161,10,137,43114,56,100,324,59144,534352,146')
      .transform((v) =>
        v
          .split(',')
          .map((s) => Number(s.trim()))
          .filter((n) => Number.isInteger(n) && n > 0),
      ),
    PENDLE_ENABLED: bool(true),
    PENDLE_API_URL: z.string().url().default('https://api-v2.pendle.finance/core'),
    KAMINO_ENABLED: bool(true),
    KAMINO_API_URL: z.string().url().default('https://api.kamino.finance'),
    /** On-chain reads of Uniswap v3 and PancakeSwap v3 positions (no key; public RPCs by default). */
    CLMM_ENABLED: bool(true),
    /** Yield-bearing and liquid-staking tokens held in the wallet (sUSDe, wstETH, JupSOL…). */
    TOKENS_ENABLED: bool(true),
    /** RPC endpoints per chain, overriding the public defaults: `bsc=https://…,base=https://…`. */
    EVM_RPC_URLS: z.string().default('').transform(keyValueList),
    SOLANA_RPC_URL: z.string().url().default('https://api.mainnet-beta.solana.com'),
    /** Blockscout explorers used to date token deposits, per chain. */
    BLOCKSCOUT_URLS: z.string().default('ethereum=https://eth.blockscout.com').transform(keyValueList),
    DEFILLAMA_COINS_URL: z.string().url().default('https://coins.llama.fi'),
    FEAR_GREED_URL: z.string().url().default('https://api.alternative.me/fng/'),

    /** Optional HTTP basic auth for the whole app (API, stream and static web). */
    DASHBOARD_USER: optionalString,
    DASHBOARD_PASSWORD: optionalString,
  })
  .superRefine((env, ctx) => {
    if (Boolean(env.DASHBOARD_USER) !== Boolean(env.DASHBOARD_PASSWORD)) {
      ctx.addIssue({
        code: 'custom',
        message: 'Set both DASHBOARD_USER and DASHBOARD_PASSWORD, or neither.',
        path: ['DASHBOARD_PASSWORD'],
      });
    }
  });

export type AppConfig = z.infer<typeof schema>;

export const APP_CONFIG = Symbol('APP_CONFIG');

/** Parses the environment once at boot; a bad value stops the app with a clear message. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((i) => `  - ${i.path.join('.') || '(env)'}: ${i.message}`)
      .join('\n');
    throw new Error(`Invalid configuration:\n${issues}`);
  }
  return parsed.data;
}
