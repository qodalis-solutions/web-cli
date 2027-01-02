# Commerce 1: Repository and Node Core Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Create the `commerce` repository and the Node plugin `@qodalis/server-plugin-commerce`: shops, catalog, prices, tax, discounts, customers, carts, orders, payments, the provider interface and event receiver, entitlements and grants, with its HTTP APIs, commands and MCP tools.

**Architecture:** A server plugin built like `server-node/plugins/tasks` (builder → result with router, permissions, command module, MCP providers; memory store and SQL store behind one store interface), living in its own repository and taking every `@qodalis/*` dependency from npm. Pure functions (money, tax, price, discount choice, entitlement merging, provider-event ordering) are fixed by JSON vectors in `vectors/` that the .NET and Python ports will read later.

**Tech Stack:** TypeScript 5 (CommonJS, ES2022), Express 4 router, `@qodalis/server-abstractions` ^3.8.0, `@qodalis/server-plugin-databases` ^3.8.0, vitest, supertest, better-sqlite3 (tests).

**Spec:** `web-cli/docs/superpowers/specs/2027-01-02-commerce-design.md`. Section numbers below (§) refer to it. Read it before any task.

**Reference code:** `server-node/plugins/tasks` (published as `@qodalis/server-plugin-tasks`) is the pattern for every structural choice the plan does not state: `plugin.ts` (entry, settings), `builder.ts`, `store.ts` / `memory-store.ts` / `sql-store.ts` (migrations with `codeSource`, `qdTableName`), `controller.ts`, `commands.ts`, `mcp.ts`, `events.ts`; its tests are `server-node/src/__tests__/tasks-*.test.ts` (`createQdServer({ allowAnonymousAdmin: true })`, `cli.mountPlugin(result)`, supertest, better-sqlite3).

**Plans that follow this one** (written when reached): 2 `commerce-subscriptions` and usage; 3 web providers (Stripe, PayPal, Paddle, manual, test); 4 the Console module; 5 the .NET port; 6 the Python port; 7 app-store providers.

## Global Constraints

- Repository `qodalis-solutions/commerce`, public. Work happens in the worktree `/Users/nicolaelupei/Documents/Personal/wt-commerce/commerce` on branch `feature/core` (from `develop`). Never commit on `main` or `develop` directly. Linear history: rebase, no merge commits. No attribution lines in commit messages.
- Plugin id `commerce`; npm name `@qodalis/server-plugin-commerce`; version `3.0.0`; load order `70`; `requires: { databases: '*', jobs: '*' }`, `optional: { users: '*', messaging: '*', filesystem: '*', reports: '*', 'public-api': '*', flows: '*' }`; `provides: ['commerce']`.
- `@qodalis/*` dependencies come from npm at `^3.8.0`, never from a sibling checkout or a `file:` path.
- TypeScript: 4-space indentation, single quotes, semicolons, `strict`.
- Money is an integer number of minor units plus an ISO 4217 code. No `number` arithmetic on fractional amounts anywhere; multiplication by a rate uses `BigInt`.
- Tables are named with `qdTableName('Commerce<Name>')` (prefix `Qd`), migration source name `qd-commerce`. Every table has `shopId`.
- Every list endpoint takes `page` (from 1) and `size` (default 25, max 200) and answers `{ items, total }`.
- HTTP prefixes: admin `/api/v1/qd/commerce`, account `/api/v1/qd/commerce/me`, storefront `/api/qd/commerce/public`, webhooks `/api/v1/qd/commerce/webhooks/:provider`.
- Permissions (exact strings): `commerce:read`, `commerce:catalog`, `commerce:pricing`, `commerce:orders`, `commerce:refund`, `commerce:customers`, `commerce:grants`, `commerce:admin`.
- Event names (exact): `commerce:order-created`, `commerce:order-paid`, `commerce:order-canceled`, `commerce:order-refunded`, `commerce:payment-failed`, `commerce:entitlements-changed`, `commerce:plan-ending`, `commerce:plan-changed`, `commerce:provider-event-failed`.
- Never call the product "store" or "dashboard" in text a person reads.
- Process hygiene: run only the focused test files named in a task (`npx vitest run <file>`), never a watch mode; confirm the process exited; never leave a server running.
- Every task ends with `npm run typecheck` clean and a commit whose message starts with `Commerce: `.

## Review Focus

1. A price or tax computed with floats: 999 (tax included, 20%) must give net 833, tax 166, on every path including carts and refunds (Task 3, Task 9).
2. The same provider event delivered twice, or an older event after a newer one, must not change state or grant access twice (Task 11).
3. A client naming another subject: checkout and the account API must refuse a `subject` the resolver does not allow, and a verified purchase owned by another subject must be refused (Task 8, Task 10, Task 16).
4. A price edited in place: changing an amount must archive the old price and open orders must keep their snapshot (Task 7, Task 9).
5. A refund or an expired grant must remove the entitlement it gave and publish `commerce:entitlements-changed` exactly once (Task 12).

---

## File structure

```
commerce/
  README.md  LICENSE  CHANGELOG.md  .editorconfig  .gitignore
  .github/workflows/build.yml  deploy.yml
  tools/release.sh  release-notes.js  check-dist.js        (adapted from site-engine/tools)
  vectors/money.json  price.json  discounts.json  entitlements.json  provider-events.json  README.md
  node/
    package.json            (npm workspace root: "workspaces": ["packages/*"], scripts build/test/typecheck/lint)
    tsconfig.base.json  vitest.config.mts  eslint.config.mjs
    packages/commerce/
      package.json  tsconfig.json  README.md
      src/
        index.ts  plugin.ts  builder.ts  service.ts
        money.ts  tax.ts  pricing.ts  discounts.ts            (pure, vector-tested)
        model.ts  errors.ts  events.ts  permissions.ts  subjects.ts
        store.ts  memory-store.ts  sql-store.ts  migrations.ts
        catalog.ts  customers.ts  carts.ts  orders.ts  invoices.ts
        providers.ts  payments.ts  provider-events.ts
        entitlements.ts  grants.ts  delivery.ts  jobs.ts
        admin-controller.ts  me-controller.ts  public-controller.ts  webhook-controller.ts
        commands.ts  mcp.ts  import-export.ts  tax-presets.ts
      test/   one `<name>.test.ts` per source file it covers, plus `helpers.ts`
```

---

### Task 1: Repository, workspace and CI

**Files:** everything at the repository root and `node/` root from the tree above; `node/packages/commerce/{package.json,tsconfig.json,src/index.ts,test/smoke.test.ts}`.

**Interfaces:**
- Produces: `npm run build`, `npm test`, `npm run typecheck`, `npm run lint` at `node/`; `node tools/check-dist.js`; `npm run release` at the root (runs `tools/release.sh`).

- [ ] **Step 1:** Create the GitHub repository and the local checkout:
  ```bash
  export GH_TOKEN=$(gh auth token -u n1colae-lupei)
  gh repo create qodalis-solutions/commerce --public --description "Commerce plugins for the Qodalis server: sell goods, digital products, subscriptions and plans" --disable-wiki
  ```
  Clone to `/Users/nicolaelupei/Documents/Personal/commerce`, commit `README.md` + `LICENSE` (MIT, copy from `site-engine/LICENSE`) on `main`, create `develop` from it, push both, then `git worktree add ../wt-commerce/commerce -b feature/core origin/develop`.
- [ ] **Step 2:** Write `node/package.json` (private workspace root, version `3.0.0`, scripts `build: npm run build -ws`, `test: vitest run`, `typecheck: tsc -b packages/commerce`, `lint: eslint .`), `tsconfig.base.json` (the compiler options of `server-node/plugins/tasks/tsconfig.json` without `paths`, `rootDir: ./src`, `outDir: ./dist`), `vitest.config.mts` (`include: ['packages/*/test/**/*.test.ts']`, `pool: 'forks'`, `maxWorkers: 2`), `eslint.config.mjs` (trim `site-engine`'s).
- [ ] **Step 3:** Write `node/packages/commerce/package.json` with the name, version, `main: dist/index.js`, `types`, `files: ['dist','console','LICENSE','README.md']`, dependencies `@qodalis/server-abstractions ^3.8.0`, `@qodalis/server-plugin-databases ^3.8.0`, peer `express ^4.18.0`, devDependencies `@qodalis/server-node ^3.8.0`, `@qodalis/server-plugin-jobs ^3.8.0`, `@qodalis/server-plugin-users ^3.8.0`, `better-sqlite3`, `supertest`, `vitest`, `typescript`, and the `qodalis` manifest from Global Constraints (`kind: 'server'`, `plugin: 'commerce'`, `entry: './dist/plugin.js'`, `title: 'Commerce'`, `icon: '🛒'`).
- [ ] **Step 4:** `test/smoke.test.ts`: `expect(require('../package.json').qodalis.plugin).toBe('commerce')`. Run `cd node && npm install && npx vitest run packages/commerce/test/smoke.test.ts`. Expected: 1 passed.
- [ ] **Step 5:** `.github/workflows/build.yml` (PRs into `main`/`develop`, pushes to `develop`; Node 22; `npm ci`, `npm run lint`, `npm run typecheck`, `npm run build`, `npm test`, `node ../tools/check-dist.js`, all in `node/`) and `deploy.yml` (push to `main`: build, `npm publish --access public` of every package whose version is not on npm, tag `v<version>` and the GitHub release from the CHANGELOG section via `tools/release-notes.js`; secret `NPM_TOKEN`). Adapt `tools/release.sh` from `site-engine/tools/release.sh` (version read from `node/package.json`). `CHANGELOG.md` gets `## v3.0.0` with one line "First release".
- [ ] **Step 6:** Commit `Commerce: repository, Node workspace and CI`. Push `feature/core` (no pull request yet).

### Task 2: Money

**Files:** `src/money.ts`, `test/money.test.ts`, `vectors/money.json`, `vectors/README.md`.

**Interfaces:**
- Produces:
  ```ts
  export interface Money { amount: number; currency: string }
  export function currencyExponent(currency: string): number;          // throws CommerceError('unknown_currency')
  export function parseAmount(text: string, currency: string): number; // '12.34','EUR' -> 1234; throws 'invalid_amount'
  export function formatAmount(amount: number, currency: string): string; // 1234,'EUR' -> '12.34'
  export function mulRate(amount: number, rateE4: number): number;      // amount * rate% with half-away-from-zero; rateE4 = percent * 10^4
  export function parseRate(text: string): number;                       // '20' -> 200000, '5.5' -> 55000, '8.875' -> 88750; more than 4 decimals throws 'invalid_rate'
  ```
  `src/errors.ts`: `export class CommerceError extends Error { constructor(public code: string, message?: string, public status = 400) }`.

- [ ] **Step 1:** Write `vectors/money.json`: `{ "exponents": { "EUR": 2, "USD": 2, "MDL": 2, "JPY": 0, "KWD": 3, ... }` (every active ISO 4217 code), `"parse": [ ["12.34","EUR",1234], ["12","JPY",12], ["1.234","KWD",1234], ["0.5","EUR",50] ], "parseErrors": [ ["12.345","EUR"], ["1.5","JPY"], ["abc","EUR"], ["-1","EUR"] ], "mulRate": [ [1000,200000,200], [999,200000,200], [833,200000,167], [1,55000,0], [-999,200000,-200], [9007199254740,88750,799388933834] ] }`. `vectors/README.md` states: these files are the contract all three platforms' tests read; a change here changes every platform.
- [ ] **Step 2:** `test/money.test.ts` loads the vector file (path `../../../../vectors/money.json` from the test) and asserts every row; plus `expect(() => currencyExponent('XXX')).toThrow()`. Run `npx vitest run packages/commerce/test/money.test.ts`. Expected: fails, module not found.
- [ ] **Step 3:** Implement. `mulRate` computes with `BigInt`: `(amount * rateE4 ± 500000) / 1000000` rounding half away from zero.
- [ ] **Step 4:** Run the test. Expected: all pass.
- [ ] **Step 5:** Commit `Commerce: money in minor units, with vectors`.

### Task 3: Tax and the price calculation

**Files:** `src/tax.ts`, `src/pricing.ts`, `test/pricing.test.ts`, `vectors/price.json`.

**Interfaces:**
- Consumes: Task 2.
- Produces:
  ```ts
  export type TaxMode = 'none' | 'provider' | 'own';
  export interface TaxRate { taxClass: string; country: string; region?: string; rate: string; from?: string; to?: string } // dates ISO yyyy-mm-dd, inclusive
  export function findRate(rates: TaxRate[], taxClass: string, country: string, region: string | undefined, at: string): string; // '0' when none; region row beats country row; latest `from` wins
  export interface PriceLineInput { id: string; unitAmount: number; quantity: number; taxClass: string; discountAmount?: number } // discountAmount: per line, in the same tax basis as unitAmount
  export interface PriceInput { currency: string; lines: PriceLineInput[]; taxMode: TaxMode; pricesIncludeTax: boolean; rounding: 'line' | 'total'; rates: TaxRate[];
      seller: { country: string }; buyer: { country: string; region?: string; business?: boolean; taxId?: string }; at: string }
  export interface PriceLineResult { id: string; rate: string; net: number; tax: number; gross: number; discount: number }
  export interface PriceResult { currency: string; lines: PriceLineResult[]; net: number; tax: number; gross: number; reverseCharge: boolean }
  export function price(input: PriceInput): PriceResult;
  ```
  Rules (§6.4): `none` and `provider` give tax 0 and net = gross = the entered amounts. `own`: class `exempt` or no rate gives 0. Reverse charge when `buyer.business && buyer.taxId && buyer.country !== seller.country` and both are in the EU list exported as `EU_COUNTRIES`: rate '0', `reverseCharge: true`, and when prices include tax the tax is removed from the price (net stays the tax-free amount). With `pricesIncludeTax`, `net = gross - tax` where `tax = round(gross * rate / (100 + rate))`. `rounding: 'total'` sums unrounded per-rate bases first and distributes the rounding remainder to the last line of that rate. A discount larger than the line makes the line 0, never negative.

- [ ] **Step 1:** Write `vectors/price.json` as `[{ name, input, expected }]` with at least these cases and their exact numbers: `excl 20%`: 1000 → net 1000, tax 200, gross 1200; `incl 20%`: 1200 → 1000/200/1200; `incl 20% odd`: 999 → 833/166/999; `quantity 3 × 333 incl 20%`; `two rates in one order` (standard 20, reduced 8); `dated rate`: EE standard `22` from `2024-01-01` and `24` from `2025-07-01`, at `2025-06-30` → 22, at `2025-07-01` → 24; `reverse charge`: seller MD? no: seller DE, buyer FR business with taxId → tax 0, `reverseCharge: true`; `same country business` → taxed; `exempt class`; `mode provider` → tax 0; `rounding total vs line` with three lines of 33 at 20% incl (line: 3 × (28/5), total: 83/16/99); `discount bigger than the line` → 0/0/0; `JPY` (exponent 0).
- [ ] **Step 2:** `test/pricing.test.ts`: for each vector `expect(price(v.input)).toEqual(v.expected)`; plus `findRate` picks a region row over a country row. Run; expected fail.
- [ ] **Step 3:** Implement `tax.ts` and `pricing.ts`.
- [ ] **Step 4:** Run; expected all pass. Re-derive three vectors by hand in the commit message body to show the expected values were not produced by the code under test.
- [ ] **Step 5:** Commit `Commerce: one price and tax calculation, with vectors`.

### Task 4: Choosing the discount

**Files:** `src/discounts.ts`, `test/discounts.test.ts`, `vectors/discounts.json`.

**Interfaces:**
- Produces:
  ```ts
  export interface Discount { id: string; code: string | null; percent?: string; amount?: number; currency?: string; payments: number | null /* null: every payment */;
      productIds: string[]; variantIds: string[]; groupIds: string[]; periods: Array<'once'|'day'|'week'|'month'|'year'>;
      startsAt?: string; endsAt?: string; maxRedemptions: number | null; redemptions: number; newCustomersOnly: boolean; enabled: boolean }
  export interface DiscountLine { productId: string; variantId: string; groupIds: string[]; period: 'once'|'day'|'week'|'month'|'year'; unitAmount: number; quantity: number; currency: string }
  export interface DiscountContext { at: string; code?: string; isNewCustomer: boolean }
  export function discountAmount(d: Discount, line: DiscountLine): number;      // saving on the line's first payment, capped at the line total
  export function pickDiscount(line: DiscountLine, all: Discount[], ctx: DiscountContext): { discount: Discount; amount: number } | null;
  ```
  Rule (§6.4): eligible = enabled, in its dates, under `maxRedemptions`, matches the line (empty id lists mean "all"; `periods` empty means all), `newCustomersOnly` only for new customers, an amount discount only in its currency, and a coded discount only when `ctx.code` equals its code (case-insensitive). Winner: largest `amount`; tie → more discounted payments (`null` is the most); tie → the coded one; tie → the lower `id` (string compare).

- [ ] **Step 1:** `vectors/discounts.json`: `[{ name, line, discounts, ctx, expectedId }]` covering: automatic 10% vs code 10% typed → code; 15% automatic vs 10% code typed → automatic; amount 300 vs 20% on 1000 → amount; expired; over `maxRedemptions`; wrong code; code in another case; `newCustomersOnly` for an old customer → null; amount discount in another currency → skipped; equal saving with `payments: 3` vs `null` → `null` one; no candidates → null.
- [ ] **Step 2:** Test asserts `pickDiscount(...)?.discount.id ?? null` equals `expectedId` for each. Run; fail.
- [ ] **Step 3:** Implement.  **Step 4:** Run; pass.  **Step 5:** Commit `Commerce: one discount per line, best saving wins, with vectors`.

### Task 5: Model and the memory store

**Files:** `src/model.ts`, `src/store.ts`, `src/memory-store.ts`, `test/store-contract.ts` (a function `storeContract(name, make: () => Promise<CommerceStore>)` that registers the tests), `test/memory-store.test.ts`.

**Interfaces:**
- Produces in `model.ts` (all ids are strings made with `crypto.randomUUID()`; all times ISO strings; every record has `shopId`, `createdAt`, `updatedAt`):
  - `Shop { id, name, currency, extraCurrencies: string[], pricesIncludeTax, taxMode, rounding, country, sellsTo: string[], renewalGraceDays: 3, cartDays: 30, isDefault }`
  - `Product { id, shopId, type: 'physical'|'digital'|'service'|'plan', name, slug, description, status: 'draft'|'active'|'archived', visibility: 'public'|'hidden', images: string[], groupIds: string[], attributes: Record<string, unknown>, taxClass: string, sellerId: string|null, planGroup: string|null, planRank: number, isDefaultPlan: boolean }`
  - `Variant { id, productId, sku, options: Record<string,string>, grants: GrantTemplate[], deliverable: Deliverable|null, providerRefs: Record<string, unknown>, position }`
  - `GrantTemplate { key: string; value: boolean|number|string|null; durationDays: number|null }`
  - `Price { id, variantId, currency, amount, compareAt: number|null, priceList: string /* 'retail' */, period: { unit: 'day'|'week'|'month'|'year'; count: number }|null, validFrom, validTo, archivedAt: string|null, providerRefs }`
  - `Group { id, parentId, name, slug, position }`, `AttributeDef { id, groupId, key, label, type: 'text'|'number'|'boolean'|'select'|'multiselect', options: string[], facet: boolean, position }`
  - `TaxRateRow extends TaxRate { id }`, `DiscountRow extends Discount { shopId }`
  - `Customer { id, subject, email, name, country, addresses: Address[], taxId: string|null, business: boolean, providerRefs, consent: boolean }`
  - `Cart { id, token: string|null, subject: string|null, lines: { variantId, priceId, quantity }[], code: string|null, currency, expiresAt }`
  - `Order`, `OrderLine`, `Payment`, `Refund`, `Invoice`, `ProviderEventRow`, `EntitlementDef`, `Entitlement` with the fields named in §6.5–§6.7 (their exact shape is fixed in Tasks 9–12, which add to this file).
- Produces in `store.ts`: `export interface CommerceStore` with, per record kind, `get(id)`, `list(query: { shopId: string; page: number; size: number; search?: string; filter?: Record<string, unknown> }): Promise<{ items: T[]; total: number }>`, `insert`, `update`, `remove`, grouped as `store.shops`, `store.products`, `store.variants`, `store.prices`, `store.groups`, `store.attributes`, `store.taxRates`, `store.discounts`, `store.customers`, `store.carts`; plus `store.transaction<T>(fn: (tx: CommerceStore) => Promise<T>): Promise<T>` and `store.nextNumber(shopId: string, sequence: string): Promise<number>` (gap-free, safe under concurrency).

- [ ] **Step 1:** Write `test/store-contract.ts` with tests: insert then get returns an equal record; `list` pages (`page 2, size 2` of 5 gives 2 items and `total 5`); `list` filters by `shopId` (a record of another shop is never returned); slug unique per shop (`insert` of a second product with the same slug in the same shop rejects with `CommerceError` code `slug_taken`, in another shop succeeds); `nextNumber` called 20 times concurrently returns 1..20 with no duplicate; a throwing `transaction` leaves nothing written.
- [ ] **Step 2:** `test/memory-store.test.ts` calls `storeContract('memory', async () => new MemoryCommerceStore())`. Run; fail.
- [ ] **Step 3:** Implement `model.ts`, `store.ts`, `memory-store.ts`.  **Step 4:** Run; pass.
- [ ] **Step 5:** Commit `Commerce: model, store interface and the memory store`.

### Task 6: SQL store and migrations

**Files:** `src/migrations.ts`, `src/sql-store.ts`, `test/sql-store.test.ts`, `test/helpers.ts`.

**Interfaces:**
- Consumes: `CommerceStore` (Task 5); `@qodalis/server-plugin-databases` (`QdDatabases`, `codeSource`, `QdMigration`, `qdTableName`), used as `server-node/plugins/tasks/sql-store.ts` uses them.
- Produces: `export class SqlCommerceStore implements CommerceStore { constructor(databases: QdDatabases, database: string, options?: { tablePrefix?: string }); ready: Promise<void> }`; `export const COMMERCE_SOURCE = 'qd-commerce'`; `test/helpers.ts` exports `sqliteDatabases(): Promise<{ databases: QdDatabases; name: string; close(): void }>` (an in-memory better-sqlite3 database registered with the databases plugin, as `server-node/src/__tests__/tasks-api-helpers.ts` does).

- [ ] **Step 1:** `test/sql-store.test.ts`: `storeContract('sqlite', ...)` with the helper; plus: a second `SqlCommerceStore` on the same database applies no migration twice; amounts above 2^31 (`amount: 5_000_000_000`) round-trip exactly; JSON fields (`options`, `grants`, `providerRefs`) round-trip. Run; fail.
- [ ] **Step 2:** Implement. One migration per table, money columns `BIGINT`, JSON as text, per-dialect SQL only where the four dialects differ (identity, text types). Indexes: `(shopId, slug)` unique on products; `(variantId, archivedAt)` on prices; `(shopId, subject)` on customers; `token` unique on carts.
- [ ] **Step 3:** Run; pass.  **Step 4:** Commit `Commerce: SQL store and migrations (qd-commerce)`.

### Task 7: Catalog service

**Files:** `src/catalog.ts`, `test/catalog.test.ts`.

**Interfaces:**
- Consumes: `CommerceStore`.
- Produces: `export class Catalog { constructor(store: CommerceStore, audit: (e: AuditInput) => void) }` with `createProduct(shopId, input)`, `updateProduct(id, patch)`, `setStatus(ids: string[], status)`, `removeProduct(id)`, `addVariant(productId, input)`, `updateVariant`, `removeVariant`, `setPrice(variantId, input: { currency; amount; period?; priceList?; compareAt?; validFrom?; validTo? }): Promise<Price>`, `prices(variantId, at?)`, `activePrice(variantId, currency, period, priceList, at): Promise<Price | null>`, `groups.*`, `attributes.*`, `browse(shopId, q: { group?; search?; filters?: Record<string, string[]>; priceMin?; priceMax?; sort?: 'name'|'price'|'-price'|'newest'; page; size; currency }): Promise<{ items: CatalogItem[]; total: number; facets: Facet[] }>`, `bulkPrice(ids, change: { percent?: string; amount?: number })`.

- [ ] **Step 1:** Tests:
  - a product created with no variant gets exactly one variant with `options: {}`; `slug` defaults from the name (`'Blue Shirt'` → `'blue-shirt'`), a taken slug gets `-2`;
  - `setPrice` twice for the same variant, currency, period and price list: the first price has `archivedAt` set, the second is returned, both rows exist (`prices(variantId)` length 2), `activePrice` returns the second;
  - a one-time and a monthly price for one variant are both active at once;
  - `browse` never returns `draft`, `archived` or `visibility: 'hidden'` products; facet counts for a `select` attribute match the filtered set; `priceMin/Max` filter on the active price in `currency`;
  - a product of type `plan` requires `planGroup`; two `isDefaultPlan` in one group rejects with `default_plan_exists`;
  - removing a product with an order line referencing it rejects with `product_in_use` (archive instead);
  - every mutation calls `audit` once, and a price change's entry carries `before` and `after`.
  Run; fail.
- [ ] **Step 2:** Implement.  **Step 3:** Run; pass.  **Step 4:** Commit `Commerce: catalog with immutable prices, groups, attributes and facets`.

### Task 8: Subjects, customers and carts

**Files:** `src/subjects.ts`, `src/customers.ts`, `src/carts.ts`, `test/carts.test.ts`, `test/subjects.test.ts`.

**Interfaces:**
- Produces:
  ```ts
  export interface Caller { userId?: string; permissions: string[] }
  export interface SubjectAccess { default: string | null; allowed: string[] }
  export type SubjectResolver = (caller: Caller) => SubjectAccess | Promise<SubjectAccess>;
  export const defaultSubjectResolver: SubjectResolver;  // { default: 'user:<id>', allowed: ['user:<id>'] }, or { default: null, allowed: [] } without userId
  export async function subjectFor(resolver: SubjectResolver, caller: Caller, asked?: string): Promise<string>; // throws CommerceError('subject_not_allowed', …, 403)
  export class Customers { forSubject(shopId, subject, defaults?): Promise<Customer>; update(id, patch); … }
  export class Carts { create(shopId, owner: { subject?: string }): Promise<Cart>; get(idOrToken); setLine(cart, variantId, quantity, period?: 'once'|…); applyCode(cart, code); totals(cart, buyer): Promise<PriceResult & { discounts: Record<string, string> }>; claim(cart, subject); expire(now): Promise<number> }
  ```
  A cart without a subject gets a 32-byte random token (base64url); totals always recompute from current active prices through `pickDiscount` and `price`.

- [ ] **Step 1:** Tests: `subjectFor` returns the default; `asked` in `allowed` is returned; `asked` not in `allowed` throws with status 403; a caller with no user and no asked subject throws `sign_in_required` (401). Cart: quantity 0 removes the line; a line for a `draft` product rejects `not_for_sale`; totals for two lines equal `price()` of the same input; an unknown code leaves totals unchanged and reports `code: 'invalid'`; `expire` removes only carts past `expiresAt`; two tokens of 1000 carts never collide and are at least 43 characters.
- [ ] **Step 2–4:** Run (fail), implement, run (pass).  **Step 5:** Commit `Commerce: subjects, customers and carts`.

### Task 9: Orders and invoices

**Files:** `src/orders.ts`, `src/invoices.ts`, additions to `model.ts`, `store.ts`, both stores, `migrations.ts`; `test/orders.test.ts`.

**Interfaces:**
- Produces in `model.ts`:
  - `Order { id, shopId, number: string /* 'ORD-000001' */, subject, customerId, currency, lines: OrderLine[], net, tax, gross, reverseCharge, state: 'open'|'completed'|'canceled', payment: 'unpaid'|'pending'|'paid'|'partly_refunded'|'refunded'|'failed', fulfilment: 'none'|'unfulfilled'|'partly_fulfilled'|'fulfilled'|'returned', channel: string, provider: string|null, idempotencyKey: string|null, secret: string, billing: Address|null, shipping: Address|null, buyer: { country; region?; business; taxId }, placedAt }`
  - `OrderLine { id, productId, variantId, priceId, name, sku, type, period, quantity, unitAmount, discountId, discount, rate, net, tax, gross, grants: GrantTemplate[], sellerId }`
  - `Invoice { id, shopId, number: string /* 'INV-2027-000001' */, kind: 'invoice'|'credit-note', orderId, paymentId, refundId, externalUrl: string|null, issuedAt, net, tax, gross, currency }`
- Produces: `export class Orders { fromCart(cart, input: { subject: string; channel: string; buyer; billing?; shipping?; idempotencyKey?: string }): Promise<Order>; direct(shopId, input: { subject; channel; lines: { variantId; period; quantity }[]; code?; buyer; idempotencyKey? }): Promise<Order>; get(id); byNumber(number, secret); list(q); cancel(id, who); markPaid(id, paymentId); applyRefund(id, refund) }`; `export class Invoices { issueFor(order, payment): Promise<Invoice>; creditNote(order, refund): Promise<Invoice>; list(q) }`.

- [ ] **Step 1:** Tests:
  - an order's lines are a snapshot: after `setPrice` changes the variant's price, the existing order's `unitAmount`, `net`, `tax`, `gross` are unchanged;
  - the same `idempotencyKey` returns the same order id and creates one row (20 concurrent calls → 1 order);
  - numbers are `ORD-000001`, `ORD-000002` per shop; invoice numbers restart per year (`INV-2027-000001`);
  - order total for the Review Focus case: one line 999 tax included at 20% → `net 833, tax 166, gross 999`;
  - `cancel` of a paid order rejects `order_paid`; `cancel` of an unpaid order sets `state: 'canceled'` and publishes `commerce:order-canceled`;
  - `markPaid` sets `payment: 'paid'`, issues one invoice, publishes `commerce:order-paid` once even when called twice with the same payment;
  - `applyRefund` of part of the total sets `partly_refunded` and issues a credit note with negative amounts; of the rest sets `refunded`;
  - `byNumber` with a wrong secret returns null;
  - an order of only digital/service/plan lines has `fulfilment: 'none'` and becomes `state: 'completed'` when paid.
- [ ] **Step 2–4:** Run (fail), implement (events go through `context.outbox` in the same transaction when a database is used; see `plugins/tasks/events.ts`), run (pass).
- [ ] **Step 5:** Commit `Commerce: orders as immutable snapshots, and invoices`.

### Task 10: Providers, checkout, payments and refunds

**Files:** `src/providers.ts`, `src/payments.ts`, additions to model/stores/migrations; `test/payments.test.ts`, `test/fake-provider.ts`.

**Interfaces:**
- Produces in `providers.ts` (this is the contract every provider plugin and both ports implement; names are final):
  ```ts
  export interface ProviderCapabilities { oneTime: boolean; subscriptions: boolean; checkout: 'hosted'|'script'|'client'|'offline'; merchantOfRecord: boolean;
      change: 'server'|'client'|'none'; cancel: boolean; resume: boolean; pause: boolean; refund: boolean; customerPortal: boolean; catalogSync: boolean; discounts: boolean; payouts: boolean; refetch: boolean }
  export interface CheckoutIntent { order: Order; customer: Customer; subject: string; returnUrl: string; cancelUrl: string; channel: string }
  export type CheckoutStart = { kind: 'redirect'; url: string } | { kind: 'script'; payload: Record<string, unknown> } | { kind: 'client'; params: Record<string, unknown> } | { kind: 'offline'; instructions: string };
  export interface ProviderState { kind: 'payment'|'subscription'; externalId: string; subject: string | null; orderId?: string; status: string /* normalised, see PaymentStatus | SubscriptionStatus */;
      amount?: number; currency?: string; estimated?: boolean; periodEnd?: string; willRenew?: boolean; supersedes?: string; updatedAt: string; invoiceUrl?: string; raw?: unknown }
  export interface ProviderEvent { id: string; type: 'payment.succeeded'|'payment.failed'|'refund.succeeded'|'subscription.updated'|'dispute.opened'; occurredAt: string; state?: ProviderState; externalId: string }
  export interface WebhookRequest { headers: Record<string, string>; rawBody: Buffer; query: Record<string, string> }
  export interface ICommerceProvider { id: string; title: string; capabilities: ProviderCapabilities; channels: string[]; configured(): boolean;
      createCheckout(intent: CheckoutIntent): Promise<CheckoutStart>;
      verifyPurchase?(payload: unknown, expectedSubject: string): Promise<ProviderState>;
      parseWebhook(request: WebhookRequest): Promise<ProviderEvent[]>;      // throws CommerceError('invalid_signature', …, 401)
      fetchState?(externalId: string): Promise<ProviderState>;
      refund?(payment: Payment, amount: number, reason: string): Promise<{ externalId: string }>;
      portalUrl?(customer: Customer, returnUrl: string): Promise<string>;
      syncCatalog?(change: CatalogChange): Promise<Record<string, unknown>>; }
  export class ProviderRegistry { register(p: ICommerceProvider): void; get(id): ICommerceProvider; list(): ICommerceProvider[]; forChannel(shop: Shop, channel: string): ICommerceProvider | null }
  ```
  `forChannel` picks the first configured provider of the shop's ordered list (setting `providers`, a JSON map `channel → provider ids`) that lists the channel.
- Produces in `model.ts`: `Payment { id, shopId, orderId: string|null, subscriptionId: string|null, provider, externalId, amount, currency, estimated: boolean, status: 'pending'|'succeeded'|'failed'|'refunded'|'partly_refunded', refunded: number, providerUpdatedAt, invoiceUrl }`, `Refund { id, paymentId, orderId, amount, reason, lines: string[], externalId: string|null, status: 'pending'|'succeeded'|'failed', by }`.
- Produces: `export class Payments { start(order, input: { returnUrl; cancelUrl; provider?: string }): Promise<CheckoutStart>; verify(providerId, payload, caller subject): Promise<Order>; apply(state: ProviderState): Promise<void>; refund(paymentId, amount, reason, by): Promise<Refund> }`.
- `test/fake-provider.ts`: `fakeProvider(overrides?)` returning an `ICommerceProvider` whose calls are recorded and whose answers the test sets.

- [ ] **Step 1:** Tests: `start` with no configured provider for the channel rejects `no_provider`; `start` returns the provider's `CheckoutStart` and sets the order `payment: 'pending'`; `apply` of a succeeded payment state marks the order paid; `apply` with `updatedAt` older than the stored `providerUpdatedAt` changes nothing; `verify` with a state whose `subject` differs from the caller's rejects `other_account` (403) and writes nothing; `verify` passes the caller's subject to the provider as `expectedSubject`; `refund` on a provider with `capabilities.refund === false` rejects `refund_not_supported`; `refund` larger than `amount - refunded` rejects `refund_too_large`; a provider error during `refund` leaves the refund `failed` and the order unchanged; a state with `estimated: true` and no amount stores the order's total.
- [ ] **Step 2–4:** Run (fail), implement, run (pass).  **Step 5:** Commit `Commerce: provider interface, checkout, payments and refunds`.

### Task 11: The provider event receiver

**Files:** `src/provider-events.ts`, `src/webhook-controller.ts`, additions to model/stores/migrations; `test/provider-events.test.ts`, `vectors/provider-events.json`.

**Interfaces:**
- Produces: `ProviderEventRow { id, shopId, provider, eventId, type, externalId, receivedAt, handledAt: string|null, state: 'received'|'handled'|'failed'|'waiting-owner'|'ignored'|'abandoned', attempts, error: string|null, payload: string }` with a unique index on `(provider, eventId)`;
  `export class ProviderEvents { receive(providerId: string, request: WebhookRequest): Promise<{ accepted: number; duplicates: number }>; handle(row): Promise<void>; retryDue(now): Promise<number>; replay(id, by): Promise<void>; ownerArrived(provider, externalId): Promise<void>; list(q) }`;
  `export function createWebhookRouter(events: ProviderEvents): Router` — `POST /:provider` reads the raw body (no JSON parser before it), answers `200 { ok: true }` when stored, `401` on `invalid_signature`, `404` for an unknown provider, `503` when storing fails (so the provider retries).
- Rules (§6.6): store, then handle. A repeated `(provider, eventId)` is counted as a duplicate and not handled again. When the provider has `refetch`, handling calls `fetchState(externalId)` and ignores the event's own state. A state with `subject: null` and no known owner sets `waiting-owner`; `ownerArrived` (called by `Payments.verify`) handles the parked rows; after 7 days they become `abandoned`. A failure sets `failed` with the error and `attempts + 1`; `retryDue` retries with delays 1 min, 5 min, 30 min, 2 h, 12 h, then stops and publishes `commerce:provider-event-failed`. `supersedes` is passed to a hook `onSuperseded(provider, externalId)` (used by plan 2).

- [ ] **Step 1:** `vectors/provider-events.json`: `[{ name, events: ProviderEvent[] (in delivery order), expected: { paymentStatus, handled: number, ignored: number, duplicates: number } }]`: the same event twice; succeeded then an older failed; failed then succeeded; refund before the payment event; an event with no owner, then the owner; two different events with equal timestamps (the later delivery wins).
- [ ] **Step 2:** Tests: each vector; raw body reaches `parseWebhook` byte-for-byte (a body with a space after a colon keeps it); invalid signature → 401 and nothing stored; unknown provider → 404; `retryDue` respects the delays with a fake clock; `replay` of a handled event handles it again and is audited; a parked event older than 7 days becomes `abandoned`; after five failures `commerce:provider-event-failed` is published once.
- [ ] **Step 3–5:** Run (fail), implement, run (pass).  **Step 6:** Commit `Commerce: provider events stored before handling, idempotent and replayable`.

### Task 12: Entitlements, plan groups and grants

**Files:** `src/entitlements.ts`, `src/grants.ts`, additions to model/stores/migrations; `test/entitlements.test.ts`, `vectors/entitlements.json`.

**Interfaces:**
- Produces:
  ```ts
  export interface EntitlementDef { key: string; type: 'flag'|'limit'|'text'; merge: 'any'|'max'|'sum'|'latest'; label: string }
  export interface Entitlement { id; shopId; subject; key; value: boolean|number|string|null; source: 'order-line'|'subscription'|'grant'; sourceId: string; planGroup: string|null; planProductId: string|null; planRank: number; override: boolean; startsAt: string; endsAt: string|null; state: 'active'|'ended'|'revoked' }
  export function mergeEntitlements(defs: EntitlementDef[], rows: Entitlement[], defaults: Entitlement[], at: string): Record<string, boolean|number|string|null>;
  export function currentPlan(rows: Entitlement[], group: string, at: string): { productId: string; endsAt: string|null } | null;
  export class Entitlements { define(def): void; defs(): EntitlementDef[]; of(subject, shopId?): Promise<Record<string, …>>; has(subject, key); limit(subject, key): Promise<number|null|undefined>; plan(subject, group); grantFromOrder(order): Promise<void>; revokeForRefund(order, refund): Promise<void>; expire(now): Promise<number>; notifyEnding(now): Promise<number> }
  export class Grants { give(subject, what: { variantId?: string; keys?: GrantTemplate[] }, options: { until?: string; reason: string; mode?: 'now'|'queue'|'override'; by: string; shopId?: string }): Promise<Entitlement[]>; revoke(id, by); list(q) }
  ```
  Rules (§6.7): rows count when `state === 'active'` and `startsAt <= at < endsAt` (null end: forever). Within a plan group only the current plan's rows count: an active `override` row's plan if any (latest `startsAt` among overrides), else the highest `planRank`, tie → later `endsAt` (null is latest). Rows with no plan group always count. Merge per key by its definition: `any` → true if any true; `max` → largest number; `sum`; `latest` → value with the latest `startsAt`. A `limit` value `null` means unlimited and wins `max` and `sum`. An unknown key merges as `latest`. With no row in a group, the default plan's grants apply. `mode: 'queue'` sets `startsAt` to the latest `endsAt` of the subject's grants for the same plan product (now if none). `notifyEnding` publishes `commerce:plan-ending` 3 days before a subject's current plan in a group ends with nothing following, once per plan end. Every change to a subject's merged map publishes `commerce:entitlements-changed { subject }` once per operation, and `commerce:plan-changed` when `currentPlan` of a group differs before and after.

- [ ] **Step 1:** `vectors/entitlements.json`: `[{ name, defs, rows, defaults, at, expected, expectedPlans }]`: two plans of one group (rank 1 bots 5, rank 2 bots 20) → 20; an override to rank 1 while rank 2 is active → 5; tie on rank, later end wins; `null` limit vs 100 under `max` → null; `sum` of 10 and 15 → 25; an ended row ignored; a row starting in the future ignored; nothing held → the default plan's values; a non-plan `flag` kept beside a plan.
- [ ] **Step 2:** Tests: each vector; `grantFromOrder` of a paid order writes one row per grant template with `endsAt = startsAt + durationDays` and is a no-op the second time; `revokeForRefund` of a full refund sets those rows `revoked` and publishes `commerce:entitlements-changed` exactly once; two `queue` grants of 30 days give consecutive windows; `expire` ends past rows and publishes once per subject; `notifyEnding` publishes once, not again on the next run; `of()` is served from cache and the cache drops on change.
- [ ] **Step 3–5:** Run (fail), implement, run (pass).  **Step 6:** Commit `Commerce: entitlements, plan groups and grants, with vectors`.

### Task 13: Digital delivery

**Files:** `src/delivery.ts`, `test/delivery.test.ts`.

**Interfaces:**
- Produces: `Deliverable = { kind: 'file'; path: string; filename: string } | { kind: 'license'; pattern?: string; pool?: string[] } | null`; `export class Delivery { constructor(store, files: FilesLike | undefined, secret: () => string); deliver(order): Promise<Delivered[]>; downloadUrl(orderId, lineId, now): string; resolveDownload(token, now): Promise<{ path: string; filename: string }>; }`. The download token is `base64url(orderId.lineId.expires) + '.' + HMAC-SHA256`, valid 24 hours, compared in constant time. A licence from a `pool` is taken once and never given twice; from a `pattern` (`XXXX-XXXX-XXXX`, `X` = random from `A-Z2-9` without `I`, `O`) generated with `crypto.randomInt`.

- [ ] **Step 1:** Tests: a tampered token rejects `invalid_link`; an expired token rejects `link_expired`; a token for a refunded order rejects `not_entitled`; two orders of a pooled licence get different keys and an empty pool rejects `out_of_licenses` and leaves the order line undelivered; a generated key matches `/^[A-HJ-NP-Z2-9]{4}(-[A-HJ-NP-Z2-9]{4}){2}$/`; a `file` deliverable without the filesystem plugin reports the line as `undelivered` with reason `filesystem_missing` and does not throw.
- [ ] **Step 2–4:** Run (fail), implement, run (pass).  **Step 5:** Commit `Commerce: digital delivery with signed links and licence keys`.

### Task 14: The plugin: builder, entry, settings, jobs

**Files:** `src/builder.ts`, `src/service.ts`, `src/plugin.ts`, `src/permissions.ts`, `src/events.ts`, `src/jobs.ts`, `src/index.ts`; `test/plugin.test.ts`; `package.json` (`qodalis.config.entries`).

**Interfaces:**
- Consumes: everything above.
- Produces: `export class CommerceService { shops; catalog; customers; carts; orders; invoices; payments; providers: ProviderRegistry; providerEvents; entitlements; grants; delivery; subjects: { use(resolver: SubjectResolver): void } }` shared as the service `commerce` (`context.provide('commerce', service)`); `export class QdCommerceBuilder { useDatabase(databases, name, options?); useMemory(); setScheduler(s); setAudit(fn); setLogger(l); setSubjectResolver(r); addProvider(p); build(): CommerceResult }`; `plugin.ts` exports `plugin: QdPluginEntryInfo`, `order = 70`, `settings`, `createPlugin(context)`.
- Settings (keys exact): `database` (connection, sql, optional, "None (in memory)"), `providers` (json, default `{}`; map of channel to provider ids), `publicRateLimit` (number, default 120, unit "requests a minute"), `downloadHours` (number, default 24), `planEndingDays` (number, default 3).
- Jobs registered with `jobs.scheduler` (ids exact): `commerce-provider-events` (every minute: `providerEvents.retryDue`), `commerce-expire` (every 10 minutes: `entitlements.expire`, `entitlements.notifyEnding`), `commerce-carts` (daily: `carts.expire`).
- On first start with no shop: creates the default shop `{ name: 'Default', currency: 'EUR', pricesIncludeTax: true, taxMode: 'none', rounding: 'line', country: '', isDefault: true }`.

- [ ] **Step 1:** Tests (real server: `createQdServer({ allowAnonymousAdmin: true })`, jobs and databases plugins mounted, then commerce): the service `commerce` is registered; a default shop exists after start and a second start does not create another; the eight permissions are declared; the nine events are declared; the three jobs are registered with their ids; without a database setting the memory store is used and a warning is logged; `qodalis.config.entries` in `package.json` equals the keys of `settings` (a test that compares them, so the two never drift).
- [ ] **Step 2–4:** Run (fail), implement, run (pass).  **Step 5:** Commit `Commerce: plugin entry, builder, settings and jobs`.

### Task 15: Admin API

**Files:** `src/admin-controller.ts`, `test/admin-api.test.ts`, `test/helpers.ts` (add `commerceServer()` returning `{ app, service, token(permissions: string[]) }`).

**Interfaces:**
- Produces: `createAdminRouter(service): Router` mounted at `/api/v1/qd/commerce`, with `routePermissions` as in `plugins/tasks`. Routes (GET needs `commerce:read` unless stated):
  `shops` (write: `commerce:admin`); `products`, `products/:id`, `products/:id/variants`, `variants/:id`, `groups`, `attributes`, `products/bulk` (write: `commerce:catalog`); `variants/:id/prices`, `discounts`, `tax/rates`, `tax/presets/:id/load` (write: `commerce:pricing`); `customers` (`commerce:customers` to read and write); `orders`, `orders/:id`, `orders/:id/cancel` (`commerce:orders`); `payments/:id/refund` (`commerce:refund`); `invoices`; `entitlements?subject=`, `entitlement-defs`, `grants`, `grants/:id` DELETE (`commerce:grants`); `providers` (id, title, capabilities, channels, configured); `provider-events`, `provider-events/:id/replay` (`commerce:admin`); `overview` (counts: open orders, failed payments, provider events needing attention, sales sum of succeeded payments per currency for the last 30 days).

- [ ] **Step 1:** Tests: every list answers `{ items, total }` and honours `page`/`size` (`size=500` is capped at 200); a token with only `commerce:read` gets 403 on each write group (one assertion per permission in Global Constraints); a validation error answers 400 with `{ error: { code, message } }`; `POST variants/:id/prices` twice leaves two rows and the first archived; refund through the API with the fake provider writes an audit entry with `before` and `after`; `GET overview` sums payments as integers.
- [ ] **Step 2–4:** Run (fail), implement, run (pass).  **Step 5:** Commit `Commerce: admin API`.

### Task 16: Account and storefront APIs

**Files:** `src/me-controller.ts`, `src/public-controller.ts`, `test/me-api.test.ts`, `test/public-api.test.ts`.

**Interfaces:**
- `/api/v1/qd/commerce/me` (signed-in; optional `?subject=` checked with `subjectFor`): `GET orders`, `GET orders/:id`, `GET invoices`, `GET entitlements`, `GET plans/:group`, `GET downloads` (signed links of delivered lines), `GET portal?provider=&returnUrl=`.
- `/api/qd/commerce/public` (no sign-in; in-memory rate limit per IP of `publicRateLimit` a minute, 429 beyond; `Cache-Control: public, max-age=60` on catalog GETs): `GET catalog` (`Catalog.browse` parameters), `GET catalog/:slug`, `GET groups`, `GET offers?channel=&group=&code=&currency=` (per plan or product: variant, price after the best discount, original price, discount id, `provider` for the channel, `checkout` kind), `POST carts`, `GET carts/:token`, `PUT carts/:token/lines`, `POST carts/:token/code`, `POST checkout` (`{ cart? | lines?, channel, buyer, returnUrl, cancelUrl, subject? }` with header `Idempotency-Key`; a signed-in caller's subject comes from `subjectFor`, an anonymous one gets a new `customer:<id>`), `POST checkout/verify` (`{ provider, payload }`, signed-in only), `GET orders/:number?secret=`, `GET downloads/:token`.
- `returnUrl` and `cancelUrl` must be same-origin with the request or listed in the shop's `allowedReturnOrigins` (a new shop field, default `[]`); otherwise 400 `invalid_return_url`.

- [ ] **Step 1:** Tests: `me/orders` returns only the caller's orders; `me/orders?subject=org:1` is 403 with the default resolver and 200 when a resolver allows it; `me/orders/:id` of another subject's order is 404; `public/catalog` hides draft and hidden products; `offers` returns the discounted amount and the provider id of the channel; `checkout` with the same `Idempotency-Key` twice returns the same order; `checkout` with a `returnUrl` on another origin is 400; `checkout/verify` without sign-in is 401; `orders/:number` with a wrong secret is 404; the 121st public request in a minute is 429; `downloads/:token` streams the file with `Content-Disposition: attachment`.
- [ ] **Step 2–4:** Run (fail), implement, run (pass).  **Step 5:** Commit `Commerce: account and storefront APIs`.

### Task 17: Commands

**Files:** `src/commands.ts`, `test/commands.test.ts`.

**Interfaces:**
- One processor `commerce` with sub-processors, built as `plugins/tasks/commands.ts` builds its own; every list supports `--page`, `--size`, `--json`; every change that removes or refunds asks for confirmation unless `--yes`:
  `commerce products list|show <slug>|add <name> --type --price --currency [--period]|edit <slug> …|rm <slug>|import <file> [--dry-run]|export [--format json|csv]`; `commerce prices list <slug>|set <slug> <amount> [--currency] [--period month] [--variant <sku>]`; `commerce orders list [--payment paid]|show <number>|cancel <number>|refund <number> [--amount]`; `commerce customers list|show`; `commerce discounts list|add|rm`; `commerce tax rates|set <country> <class> <rate> [--from]|preset <id>`; `commerce grants give <subject> <slug> [--until] [--mode now|queue|override] --reason|list <subject>|revoke <id>`; `commerce entitlements <subject>`; `commerce providers`; `commerce events list [--state failed]|show <id>|replay <id>`.
- `readOnly: true` on every `list`, `show`, `providers`, `entitlements`, `export`, `rates`; `destructive: true` on `rm`, `refund`, `cancel`, `revoke`.

- [ ] **Step 1:** Tests through `POST /api/v1/qd/execute` (as `server-node/src/__tests__/tasks-commands.test.ts` does): `commerce products add "Pro plan" --type plan --plan-group main --price 9.99 --currency EUR --period month` creates a product with a price of `999`; `commerce prices set pro-plan 12.00 --period month` archives the old price; `commerce orders refund <n>` without `--yes` asks and changes nothing when answered no; `--json` output parses and has `items` and `total`; a caller without `commerce:refund` is refused; `commerce products import x.csv --dry-run` reports what would change and writes nothing.
- [ ] **Step 2–4:** Run (fail), implement, run (pass).  **Step 5:** Commit `Commerce: terminal commands`.

### Task 18: MCP tools

**Files:** `src/mcp.ts`, `test/mcp.test.ts`.

**Interfaces:**
- An `McpToolProvider` (types copied structurally as in `plugins/tasks/mcp.ts`) with tools, each with `requiredPermissions` and a class: read — `commerce_products_list`, `commerce_product_get`, `commerce_orders_list`, `commerce_order_get`, `commerce_customers_list`, `commerce_entitlements_get`, `commerce_overview`, `commerce_provider_events_list`; change — `commerce_product_save`, `commerce_price_set`, `commerce_prices_bulk_change`, `commerce_discount_save`, `commerce_grant_give`, `commerce_provider_event_replay`; destructive — `commerce_product_remove`, `commerce_order_cancel`, `commerce_payment_refund`, `commerce_grant_revoke`.
- `commerce_prices_bulk_change` has a `preview` that lists each product with its old and new amount.

- [ ] **Step 1:** Tests (server with `mcp: true`): `tools/list` contains the eighteen names; each read tool has `readOnlyHint: true`, each destructive one `destructiveHint: true` and `classify()` returning `'destructive'`; `commerce_prices_bulk_change` with `{ percent: '5', group: 'shirts' }` raises 1000 to 1050 and archives the old prices; its preview changes nothing; a caller without `commerce:pricing` gets a permission error.
- [ ] **Step 2–4:** Run (fail), implement, run (pass).  **Step 5:** Commit `Commerce: MCP tools`.

### Task 19: Import, export and tax presets

**Files:** `src/import-export.ts`, `src/tax-presets.ts`, `vectors/tax-rates-eu-md.json`, `test/import-export.test.ts`.

**Interfaces:**
- `exportProducts(shopId, format: 'json'|'csv'): Promise<string>`; `importProducts(shopId, text, format, options: { dryRun: boolean }): Promise<{ created: number; updated: number; errors: { row: number; message: string }[]; changes: Change[] }>` (matched by slug; prices follow the immutable rule; a row with an error stops nothing else, and with any error and `dryRun: false` nothing is written).
- `TAX_PRESETS: { id: 'eu-md'; title; asOf: '2027-01-01'; rates: TaxRate[] }[]` read from the JSON file; `loadPreset(shopId, id)` adds the rows that do not exist yet (same class, country, region, `from`).

- [ ] **Step 1:** `vectors/tax-rates-eu-md.json`: the standard and reduced VAT rates of the 27 EU members and Moldova as of 2027-01-01, each row with its `from` date, and a `sources` list of the official pages used. The implementer looks the rates up (European Commission's VAT rates database); no rate is written from memory.
- [ ] **Step 2:** Tests: export then import into an empty shop reproduces products, variants and active prices; a CSV cell with a comma and a quote round-trips; a dry run writes nothing; one bad row with `dryRun: false` writes nothing and reports the row number; importing a changed amount archives the old price; loading the preset twice adds rows once; every preset row has a rate that `parseRate` accepts.
- [ ] **Step 3–5:** Run (fail), implement, run (pass).  **Step 6:** Commit `Commerce: product import and export, EU and Moldova tax preset`.

### Task 20: Package, documentation and the pull request

**Files:** `node/packages/commerce/README.md`, root `README.md`, `CHANGELOG.md`, `tools/check-dist.js`.

- [ ] **Step 1:** `README.md` of the package: what it is, install, the settings, the HTTP APIs, the permissions, the events, how a provider plugin registers (`services.get('commerce').providers.register(provider)`), how a host reads entitlements and supplies a subject resolver. Root `README.md`: the family table (§5) marking what exists.
- [ ] **Step 2:** `node tools/check-dist.js` after `npm run build`: every `main`, `types` and `qodalis.entry` path exists. Expected: `ok`.
- [ ] **Step 3:** In a clean clone on Node 22 (`git clone` to the scratchpad, `npm ci`, lint, typecheck, build, the full `npm test` once): all pass. Kill any leftover process.
- [ ] **Step 4:** Commit `Commerce: package documentation`, push, open the pull request into `develop` titled `Commerce core for Node` linking server-node#96.
