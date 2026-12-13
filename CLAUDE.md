# CLAUDE.md

Guidance for Claude Code in this repository. Product overview and formulas: `README.md`.

## Commands

pnpm 11 workspace, Node 24.

```bash
pnpm dev             # API (:3000, watch) + Vite dashboard (:5173, proxies /api)
pnpm verify          # typecheck + lint + test + build — run before declaring done
pnpm test            # api: jest (unit + e2e), web: vitest
pnpm --filter @cpa/api test -- -t "Kamino"      # one API test by name
pnpm --filter @cpa/web test -- format           # one web test file
```

`@cpa/shared` is types only and is built to `dist/` (declarations); the root scripts build it
first. After changing it outside those scripts: `pnpm build:shared`.

## Architecture rules

- `apps/api/src/domain/` stays free of `@nestjs/*` and I/O. All return math lives there and
  is unit-tested; change a formula there, never in a controller or the UI.
- Every external response goes through a zod schema (`.loose()` objects, coerced numbers).
  Upstream APIs send numbers as strings and sometimes `"NaN"`; parse list items one by one
  when one bad item must not hide the rest (see the Kamino source).
- Source mappers are pure functions with fixture tests in `sources.spec.ts`. Sources only fetch.
- `app.module.ts` is the only place naming concrete adapters; tests swap sources, prices,
  Fear & Greed and the clock through `AppModule.forRoot(config, overrides)`.
- Cashflow origins: `auto` (detected) is replaced on every sync; `manual` (UI) and `file`
  (positions.yaml) are never touched by sync and take precedence over `auto`.
- Schema changes: append a migration to `MIGRATIONS` in `database.ts`; never edit a shipped one.
- Money is USD numbers; rates are fractions (0.12 = 12 %) in the API.

## Frontend rules

- Colors come from the tokens in `apps/web/src/styles.css` (a validated data-viz palette with
  separate light and dark steps). Text never uses a series color; status (health factor) always
  ships with an icon and a word.
- Charts: thin marks, 2px lines, hairline grid, a tooltip on every chart, direct end labels.

## Privacy

Wallet addresses, `.env`, `positions.yaml` and `data/` are personal and git-ignored. Do not
put real addresses in fixtures, tests or docs.
