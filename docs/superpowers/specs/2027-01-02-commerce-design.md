# Commerce: one plugin family that sells anything

Date: 2027-01-02. Issue: server-node#96 (server-dotnet#121, server-python#101). Status: direction approved by the user on 2027-01-02 with the changes recorded in §15.

## 1. Intent

Qodalis Solutions needs to sell in four places, and each of them would otherwise build its own billing:

| Where | What is sold | Today |
|---|---|---|
| Qodalis Cloud (planned, qodalis-console#106) | Subscriptions to plans that limit instances, storage, users, monthly usage | Nothing built |
| RateBell | Consumer plans (free, plus, premium) through Google Play, App Store, Huawei and a web provider; API plans | Its own billing code (`RateBell.Infrastructure/Billing`); API plans are assigned by an administrator and cannot be bought |
| Plugin store | Paid plugins and themes beside the free ones, as a one-time purchase or through a monthly subscription | No price, purchase or entitlement anywhere |
| Sites built with the site builder | Whatever the site's owner sells: physical goods, downloads, services, subscriptions | Themes spec names "a store plugin" as a future block pack |

The answer is one family of server plugins, **commerce**, in its own repository, that covers everything that can be traded over the internet: physical goods, digital goods, services, subscriptions and plans. Each host installs the parts it needs and the payment providers it uses.

The name is "commerce", never "store": "Store" is the Plugin store and its tab, and "state stores" are a server concept.

## 2. Goals, non-goals, anti-goals

**Goals**
- One data model and one API for one-time sales and subscriptions, of physical and digital things.
- Several payment providers at once behind one interface, app stores included.
- Access is its own layer: a purchase, a subscription or a manual grant becomes an **entitlement**, and hosts ask only "what may this subject use".
- Usage counted against plan limits.
- Other sellers can sell and be paid out (Plugin store publishers, a multi-seller site).
- Node, .NET and Python, with one Console page, terminal commands and MCP tools.
- RateBell can delete its billing code and keep every behaviour it has today.

**Non-goals** (of this design; some get their own later)
- Card data never touches a Qodalis server. Checkout is always the provider's hosted page, its script or the app store's purchase sheet.
- No accounting system: no ledgers for bookkeeping, no tax filing. Commerce produces the numbers an accountant needs.
- No point of sale, no warehouse management beyond stock counts per location.
- Contacts, media library and search are separate plugins that do not exist yet (server-node#114, #115, #116). Commerce keeps its own customers, product images and product search, shaped so those plugins can take over.

**Anti-goals** (it would be a failure even if it works)
- A host that sells only subscriptions has to understand stock and shipping.
- A provider's quirks leak into the core, so adding a provider means changing core tables.
- The three servers compute a different price or tax for the same input.
- Access granted because a client said a purchase happened.

## 3. Constraints found in the code

- **A shared TypeScript engine (the site-engine shape) does not fit.** Money logic must run inside the .NET and Python servers, and RateBell is .NET. The repository therefore holds the plugins themselves for the three platforms.
- **No plugin lives outside the server repositories today.** `qd init --kind server --platform node,python,dotnet` generates the layout this repository follows (Node at the root is replaced here by one folder per platform, see §4). The Console page packaging helpers (`copy-console.js`, `copy_console.py`, `Qd.ConsoleModules.targets`) look only in the server repositories, so this repository brings its own copy step.
- **Storage** goes through the databases plugin: Node and Python on PostgreSQL, SQL Server, MySQL and SQLite with `codeSource` migrations; .NET keeps memory storage in the core package and EF Core storage in a `-EfCore` package (SQLite, PostgreSQL, SQL Server). The `tasks` plugin is the pattern to copy on each platform.
- **RateBell maps Qodalis tables inside its own EF Core context** and creates them with its own migrations (`OwnsSchema = true`). The .NET packages must offer an `ApplyQdCommerce(modelBuilder)` for that.
- **Provider plugins** follow `ai` + `ai-anthropic`: the provider plugin asks for the core service and registers itself, and declares `requires: { commerce: '*' }`.
- **Node's MCP and route types live in the server package**, not in abstractions. Plugins copy them structurally, as `plugins/tasks/mcp.ts` does.
- **Shared test vectors have no check today** (the AI vectors are hand copies). Here the three platforms live in one repository, so each test suite reads the same `vectors/` folder and there are no copies.
- **Messaging exists** (`IQdMessaging`), so receipts and payment-failure emails use it when it is installed. There is no generic webhooks plugin, so commerce has its own verified receiver.
- **The public-api plugin counts requests** and asks a quota resolver for per-day and per-minute limits. Commerce supplies a resolver; it does not count API requests itself.
- **PyPI limits new projects** (about four a day on this account). The family is ten or more packages per platform; the Python release is spread over days or starts with the packages a host needs.

## 4. Approaches

1. **One plugin with everything.** Simple to install. RateBell and Cloud would carry stock, shipping and seller tables and screens they never use, and every change releases everything.
2. **A core plus feature plugins and provider plugins in one repository (chosen).** The pattern of `identity` + `identity-github`. A host installs what it sells. Costs more packages and a dependency order between them.
3. **A shared TypeScript engine with thin server plugins.** Ruled out by the first constraint. Its one good idea is kept: shared vectors.

Chosen by the user on 2027-01-02: approach 2, name "commerce", several providers at once, all kinds of goods.

## 5. The family

Repository `qodalis-solutions/commerce`, public, branches and rulesets as in site-engine and cli-games (`feature/*` into `develop` by rebase, `main` fast-forwards, a push to `main` publishes). One version for every package in the repository, starting at 3.0.0.

```
commerce/
  node/        npm workspace, one package per plugin
  dotnet/      one solution, one project per plugin (+ EfCore projects)
  python/      one project per plugin
  console/     @qodalis/console-module-commerce (React, console-kit, Console API 2)
  vectors/     price, tax, proration, entitlement and provider-event vectors, read by all three test suites
  docs/
```

| Plugin id | Node package | What it holds |
|---|---|---|
| `commerce` | `@qodalis/server-plugin-commerce` | Shops, catalog (plans and plan groups included), prices, tax, discounts, customers, carts, orders, payments and refunds, invoices, digital delivery, entitlements and grants, the provider interface with catalog sync, the webhook receiver |
| `commerce-subscriptions` | `…-commerce-subscriptions` | Subscriptions (buying a plan with a recurring price), trials, renewals and failed payments, usage meters and limits |
| `commerce-goods` | `…-commerce-goods` | Stock, stock locations, reservations, shipping zones and rates, fulfilments, returns |
| `commerce-marketplace` | `…-commerce-marketplace` | Sellers, commissions, seller balances, payouts |
| `commerce-<provider>` | `…-commerce-stripe`, `-paypal`, `-paddle`, `-google-play`, `-app-store`, `-huawei`, `-manual`, `-test` | One payment provider each |

.NET names: `Qodalis.Server.Plugin.Commerce[.Subscriptions|.Goods|.Marketplace|.<Provider>]`, with `.EfCore` beside each plugin that stores data. Python names: `qodalis-server-plugin-commerce[-…]`. Each feature and provider plugin requires `commerce`; `commerce-marketplace` works with or without the other two.

Each plugin depends on `@qodalis/server-abstractions` `^3.8.0` (Python `>=3.8.0`, .NET `Qodalis.Server` 3.8.0) taken from the registry, never from a sibling checkout.

`commerce` requires the `jobs` plugin (retry of provider events, cart and grant expiry, reminders). Optional plugins commerce uses when present: `messaging` (emails), `filesystem` (files of digital products, product images), `reports` (invoice PDF, sales reports), `public-api` (quota resolver, public catalog with API keys), `flows` (steps and triggers), `users` (accounts).

## 6. Core concepts

### 6.1 Shop

A **shop** is the unit everything belongs to: its currency and extra currencies, whether prices are entered with tax, its tax mode, the countries it sells to, its providers and its number sequences. A server has a default shop created on first start, and may have more (one per site built with the site builder). Every table carries `shopId`. Hosts with one shop never see the concept: APIs default to the default shop.

### 6.2 Subjects

Whoever owns a purchase or an entitlement is a **subject**: a string `kind:id`. `user:<id>` is an account of the users plugin; `customer:<id>` a buyer without an account; hosts add their own kinds (`org:<id>` in Cloud, `server:<id>` for a server linked to a Plugin store account). Commerce never interprets a host's kind.

### 6.3 Catalog

- **Product:** name, slug, description (markdown), status (draft, active, archived), images, group memberships, attribute values, tax class, seller (when the marketplace plugin is present), and a **type**:
  - `physical`: shipped; needs `commerce-goods`.
  - `digital`: delivered at once (a file, a licence key, an entitlement).
  - `service`: nothing delivered by the plugin; the host acts on the order event.
  - `plan`: gives access for a time. The core alone can grant a plan (§6.7); buying one with a recurring price needs `commerce-subscriptions`.
- **Visibility:** `public` or `hidden`. A hidden product is active but appears in no catalog or offer; it can only be granted or sold by a direct link (RateBell's plans with `IsPublic = false`).
- **Variant:** every product has at least one. A variant has its own SKU, option values (size: M, colour: blue), prices, images and, for physical goods, weight, dimensions and stock. A product without options has one hidden variant.
- **Price:** belongs to a variant. Currency, amount in minor units, a price list (default `retail`), validity dates, a compare-at amount, and either nothing (a one-time price) or a billing period (`day|week|month|year` and a count). A variant may have both a one-time and a recurring price: the Plugin store sells one plugin either way. **A price is never edited.** A new amount archives the old row and creates a new one; subscriptions and open orders keep the price they were made with.
- **Grants:** what a variant gives its buyer, as a list of entitlement templates `{ key, value, duration }` (§6.7). A plan "plus" grants `bots = 5, channels = 3, ads = false`; a paid plugin grants `license:@scope/name = true`.
- **Deliverables** of a digital variant: a file in the filesystem plugin (downloaded through a signed link that expires), a licence key (generated from a pattern or taken from a pool), or nothing beyond the grants.
- **Groups:** a tree with ordering; a product can be in several. **Attributes:** typed (text, number, boolean, select, multiselect), defined per group. **Facets:** chosen per group from attributes plus price range and availability; the public API answers counts for the current selection.
- Bulk actions, and CSV/JSON import and export with a dry-run preview.

### 6.4 Money, tax, discounts

- **Money** is an integer in the currency's minor unit plus an ISO 4217 code. No floats anywhere. The exponent table is part of the vectors.
- **Tax modes per shop:**
  - `none`.
  - `provider`: a merchant-of-record provider calculates and owes the tax. Commerce shows the shop's prices, stores what the provider reports and never computes tax itself.
  - `own`: tax classes (standard, reduced, zero, exempt) on products; rates per country and region per class with validity dates; the buyer's country decides (EU one-stop shop); reverse charge for a business with a tax id (format check now, a VIES check later as an option); display with or without tax per market.
- **Rates** are decimal strings with up to four decimals, computed with integer arithmetic. Rounding is half away from zero, per line by default, per total as a shop setting.
- **One calculation function** `price(lines, shop, buyer, discounts, at)` returns net, tax and gross per line and in total. It is the only place prices are computed, on every platform, and it is what the vectors cover.
- **Discounts:** a code or none (automatic); percent or amount; the products, variants or groups it applies to; for recurring prices the number of discounted payments or all; start and end; maximum redemptions; new customers only.
  - **One discount per line, never stacked.** The automatic discounts and the code the buyer typed compete in one pool, per line. The one that saves most on that line's first payment wins; on a tie the one with more discounted payments, then the coded one, then the lower id. This is RateBell's rule extended to carts.
  - **New customers only** means the subject has no earlier paid order in the shop (a subscription's start is an order, so this equals RateBell's "no earlier subscription").
  - A provider that supports discounts receives them through catalog sync (§6.6).
- **Rates preset:** the first release ships a dated preset of EU and Moldova rates in `vectors/`-adjacent data that an administrator loads and then owns. Commerce does not promise to keep rates current; a tax-rate provider interface is left for later.

### 6.5 Customers, carts, orders

- **Customer:** a subject, email, name, country, addresses, tax id, the provider's customer references, marketing consent flag. Created at the first checkout or on demand. When the contacts plugin exists, a customer links to a contact.
- **Cart:** lines of variant and quantity, held for a subject or for an anonymous random token. Totals are always recomputed on the server. A cart expires (setting, 30 days).
- **Order:** an immutable snapshot of the lines (names, prices, tax, discounts), the totals, the currency, the customer and the addresses. It has a number from the shop's sequence and three separate states:
  - **order:** `open`, `completed`, `canceled`;
  - **payment:** `unpaid`, `pending`, `paid`, `partly_refunded`, `refunded`, `failed`;
  - **fulfilment:** `none`, `unfulfilled`, `partly_fulfilled`, `fulfilled`, `returned` (only `none` without `commerce-goods`; digital lines are fulfilled when delivered).
- **Every purchase starts as an order,** a plan included: the order has one recurring line, and a paid order for a plan creates the subscription, which keeps the order's id. For an app-store purchase there is no cart: commerce creates the order when the app asks to start the purchase (that is also when the subject is attached) and completes it at verification.
- **Payment:** provider, the provider's reference, amount and currency as the provider reports them, state, and the order it pays or the subscription it renews. A renewal is a payment on the subscription, not a new order. When a provider reports no amount (some app-store notifications), the payment keeps the price's amount and is marked `estimated`. Sales figures are sums of payments. **Refund:** amount, reason, lines, who did it. A refund goes to the provider first and is recorded when the provider confirms.
- **Invoice:** a numbered record per paid order or subscription payment (sequence per shop and year), and credit notes for refunds. With a merchant-of-record provider the invoice is the provider's and commerce stores its link. The PDF is made by the reports plugin when it is installed.
- **Idempotency:** creating an order or a checkout takes an idempotency key; the same key returns the same result.

### 6.6 Providers

A provider plugin registers an `ICommerceProvider` with the core:

```ts
interface ProviderItem { ref: string; quantity: number }         // the provider's own sellable id and how many
interface ICommerceProvider {
    id: string;                       // 'paddle', 'google-play', ...
    capabilities: {
        oneTime: boolean; subscriptions: boolean;
        checkout: 'hosted' | 'script' | 'client' | 'offline';   // redirect, provider script on the page, app-store sheet, bank transfer
        merchantOfRecord: boolean;    // the provider computes and owes tax, issues invoices
        change: 'server' | 'client' | 'none';                   // who can change a subscription's plan
        cancel: boolean; resume: boolean; pause: boolean; refund: boolean;
        customerPortal: boolean; catalogSync: boolean; discounts: boolean;
        payouts: boolean; refetch: boolean;                      // state can be read back from the provider
    };
    channels: string[];               // where it can sell: 'web', 'android', 'ios', 'huawei'
    configured(): boolean;
    createCheckout(intent): Promise<CheckoutStart>;              // a URL, a script payload or client parameters, plus the provider's own id of the checkout when it has one; the intent carries an idempotency key and the expected items
    completeCheckout?(input): Promise<ProviderState>;            // the buyer came back from a hosted checkout (PayPal capture)
    verifyPurchase?(payload, context): Promise<ProviderState>;   // app stores: what the app sends after a purchase; the context has the subject, the order and the expected items
    parseWebhook(request): Promise<ProviderEvent[]>;             // verifies the signature; throws when it fails
    fetchState?(externalId): Promise<ProviderState>;
    refund?(payment, amount, reason, idempotencyKey): Promise<{ externalId }>;
    change?(...); cancel?(...); resume?(...); portalUrl?(...); syncCatalog?(...); payout?(...);
}
```

- The core turns every provider answer into the same `ProviderState` (payment or subscription state, period end, will renew, the subject it belongs to, the provider's timestamp) and the same `ProviderEvent` kinds. No provider-specific column exists in core tables: a provider keeps its own references in a JSON field it owns.
- **Screens and APIs offer only what the capabilities allow.** A Google Play subscription shows "cancel" but no "change plan"; an App Store one shows neither and says where to do it.
- **Several providers at once.** An offer (§8) names the provider for the buyer's channel; a shop orders its providers per channel.
- **The webhook receiver** is `POST /api/qd/commerce/webhooks/{provider}`, public (the servers open no public route under `/api/v1/qd`, so it sits beside the other public routes under `/api/qd/commerce`). Only refused requests (a bad signature, an unknown provider) count toward its rate limit; a verified event is never turned away. Every event is stored before it is handled (`QdCommerceProviderEvents`: provider, event id unique, received, handled, attempts, error), so a repeated event is a no-op and a failed one is retried by a job and can be replayed by an administrator. State older than what is stored (by the provider's timestamp) is ignored. When the provider has `refetch`, the event only triggers a read of the real state.
- **A provider state reports** the subject, the charged amount and currency, the tax the provider computed (merchant of record), the cumulative amount refunded, and the items bought (the provider's own sellable ids). A record's reference for a provider (`providerRefs[<provider>].ref`) is that sellable id.
- **An order is paid only on proof.** A state attaches only to an order of the same shop that was started with that provider. The order is marked paid when the state shows an amount and currency that cover the order's total, or items equal to what the order expects; a state with neither is refused. (Found in review: without this a cheap app-store purchase could pay an expensive order, since app stores often report no price.)
- **A successful payment is final** except through refunds: a later failed or pending report never undoes it. A second successful payment for an already paid order is kept, flagged as a duplicate, and refunding it does not refund the order.
- **A checkout can be started again** while the order is unpaid (the buyer closed the page); each attempt has its own idempotency key, and a late success of an abandoned attempt still pays the order.
- **Refunds:** the core's refund id is the provider's idempotency key; pending refunds are reconciled against the cumulative amount the provider reports; an administrator can resolve one by hand; refund tax is allocated cumulatively so a fully refunded order nets to exactly zero against its invoice.
- **A purchase is never trusted from a client.** The app sends what the store gave it, the provider plugin verifies with the store, and the subject comes from the value the purchase carries (Google `obfuscatedAccountId`, Apple `appAccountToken`, Huawei `developerPayload`, Paddle custom data), set by commerce when the purchase started. A purchase that belongs to another subject is refused.
- **An event whose owner is not known yet** (a store notification that arrives before the app's verification call) is parked as `waiting-owner`, not failed; it is handled when the owner arrives and given up after a set time (7 days). `ProviderState.subject` may therefore be empty.
- **One purchase replacing another** (Google's `linkedPurchaseToken` on an upgrade): `ProviderState.supersedes` names the provider id it replaces, and the core ends the replaced subscription.
- **Catalog sync:** a provider with `catalogSync` receives products, prices and discounts when they change (Paddle products and prices, Google Play subscriptions and offers). Each variant and price keeps the provider's ids and the last sync error, shown in the Console. Providers without it (App Store, Huawei) have their product ids typed in by an administrator.
- `commerce-test` is a provider that succeeds, fails or delays on request, for tests and demos. `commerce-manual` is bank transfer and cash on delivery: an administrator marks the payment received.

### 6.7 Entitlements

- **Entitlement definition:** a key, a type (`flag`, `limit`, `text`) and how several values merge (`any`, `max`, `sum`, `latest`). Defined by the host or by a plugin, and shown in the Console when editing a product's grants.
- **Entitlement:** subject, key, value, source (`order-line`, `subscription`, `grant`), start, end, state. Rows are written by commerce only: when a payment is confirmed, when a subscription's state changes, when an administrator or the host grants one, and removed or ended on refund, expiry or revocation.
- **Grants:** `grants.give(subject, variant or keys, { until, reason, mode })`. `mode: 'now'` (default) starts at once; `mode: 'queue'` starts when the subject's last grant of the same plan ends (RateBell's referral rewards). `mode: 'override'` pins the subject's current plan in that group until the grant ends, whatever else the subject holds: this is the administrator's "set plan", which can also move someone to a lower plan or to the default.
- **A limit's value may be `null`, meaning unlimited;** unlimited wins every `max` and `sum` merge.
- **Plan groups:** plans that replace one another (free, plus, premium) sit in a group with a rank. A subject's **current plan** in a group is an override grant's plan if one is active, otherwise the highest-ranked plan it has access to; ties go to the later end date. Only that plan's grants count for the group.
- **Reading:** `entitlements.of(subject)` returns the merged map; `has(subject, key)`, `limit(subject, key)`, `plan(subject, group)`. Results are cached and the event `commerce:entitlements-changed` carries the subject. **Enforcement stays in the host:** commerce says what a subject may use; RateBell still pauses bots over the limit.
- A default plan per group (RateBell's "free") applies to a subject with nothing else.
- **Plan notices come from the core, whatever the source:** `commerce:plan-ending` a set number of days (3) before a subject's current plan in a group ends without a renewal, and `commerce:plan-changed` when the current plan in a group changes. They cover plans held through grants as well as subscriptions.
- **Who the caller is:** the host may supply a subject resolver, `subjects(caller) → { default, allowed[] }`. Without one a signed-in account is `user:<id>` and nothing else. The account API and checkout act for the default subject, or for `?subject=` when it is in `allowed` (a Cloud member with the billing role acting for `org:<id>`).

## 7. Subscriptions and usage (`commerce-subscriptions`)

### 7.1 Subscription

Fields: subject, customer, plan variant and price, provider, the provider's id, state, current period end, will renew, what it renews as (a plan change that waits for renewal), access until, the provider's timestamp, discount, trial end.

States: `pending`, `trialing`, `active`, `past_due`, `grace`, `on_hold`, `paused`, `canceled`, `expired`. Access lasts until `accessUntil`: the period end plus the shop's renewal grace (3 days by default) while the subscription renews; the period end once canceled.

A subject may hold several subscriptions, also from different providers; entitlements merge them (§6.7).

### 7.2 Lifecycle

- **Start:** checkout through a provider (§6.6), or a trial.
- **Trial without a card:** a setting per plan (days). Commerce creates a `trialing` subscription with no provider. At the end the shop's policy applies: fall back to the default plan, or `on_hold` (the host suspends what the plan covered). One trial per subject and plan group.
- **Change:** where the provider allows it from the server, with a preview first (what is charged now, what becomes credit); proration is the provider's, and for providers without it commerce's own day-based rule (covered by vectors). Where the change happens in the client (app stores), commerce records the result when the provider reports it.
- **Cancel** at the period end, **resume** before it, **pause** where supported.
- **Failed payment:** the provider's retries are followed (`past_due`, then `grace`, then `on_hold`, then `expired`). For `commerce-manual` and other providers without retries, a schedule in the shop's settings does the same.
- **Jobs:** refresh subscriptions that are due (hourly), reminders before a plan ends, expiry, retry of failed provider events. Every step publishes an event (§10) and, when messaging is installed, sends the matching email template (trial ending, payment failed, plan ended, receipt).
- **Account deletion:** `subscriptions.cancelAll(subject)`.

### 7.3 Usage

- **Meter:** a key, how values combine (`sum`, `max`, `last`) and its window (`day`, `month`, `billing-period`, `none`).
- `usage.record(subject, meter, quantity, idempotencyKey)`, `usage.of(subject, meter)`, and `usage.check(subject, meter, quantity)` which compares with the entitlement limit of the same key and answers `ok`, `soft` (warn) or `hard` (refuse), with the limit and what is left. `hard` is at the limit; `soft` starts at the meter's `warnAt` percent (80 by default).
- Usage can be reported over HTTP by a trusted caller (an API token with `commerce:usage`): this is how a Cloud instance reports to the control plane.
- **Public API quotas:** an adapter implements the public-api plugin's quota resolver from the entitlements `api.requestsPerDay` and `api.requestsPerMinute`. The public-api plugin keeps counting requests. This replaces RateBell's `ApiPlanQuotaResolver`, and an API plan becomes a product of type `plan` that can be bought or granted.
- Usage-based billing (charging per unit) is not in the first release; the meter and the provider interface leave room for it.

## 8. Surfaces

**Admin API** `/api/v1/qd/commerce` (signed-in, by permission): shops, products, variants, prices, groups, attributes, discounts, tax classes and rates, customers, orders, payments, refunds, invoices, entitlements and grants, provider events, settings; plus `/subscriptions`, `/plans`, `/usage`; `/stock`, `/shipping`, `/fulfilments`; `/sellers`, `/payouts` from the feature plugins. **Every list is paginated** (`page`, `size`, answer `{ items, total }`).

**Account API** `/api/v1/qd/commerce/me` (the signed-in subject): orders, invoices, subscriptions with the actions its provider allows, entitlements, usage, payment method or customer portal link.

**Storefront API** `/api/qd/commerce/public` (no sign-in; rate limited; cached where it is read-only):
- catalog: products with filters, facet counts and sorting; a product by slug; the group tree;
- **offers:** `GET /offers?channel=web|android|ios|huawei&group=&code=` returns the plans or products a buyer can get now, with the price after the best discount and the provider to use on that channel;
- cart: create, change lines, apply a code; price for a country and currency;
- checkout: start (returns what the provider needs), and `verify` for app-store purchases;
- order status by order number and a secret the buyer received.

**Console** `@qodalis/console-module-commerce`, one module whose pages appear according to the installed plugins and the person's permissions: Overview (sales, open orders, failed payments, provider events that need attention), Orders, Products, Customers, Discounts, Tax, Subscriptions and Plans, Usage, Stock and Shipping, Sellers and Payouts, Settings (shops, providers with their state and missing settings, number sequences, email templates). Forms use the shared form components; Save is disabled while a form is invalid. Texts in the Console's eleven languages.

**Commands** (`commerce ...`, with `--json` and `--yes`): `products`, `prices`, `orders`, `customers`, `discounts`, `tax`, `subs`, `grants`, `usage`, `providers`, `events` (list, show, replay), `stock`, `sellers`, `payouts`. Read commands are marked `readOnly`; refund, cancel and delete are marked `destructive`.

**MCP tools** for the same actions, classed read, change or destructive, so the AI assistant asks before a change and always before a refund.

**Flows:** triggers on commerce events and steps (create order, grant entitlement, refund) through `flowSteps`.

## 9. Permissions

`commerce:read`, `commerce:catalog` (products, groups, stock), `commerce:pricing` (prices, discounts, tax), `commerce:orders`, `commerce:refund`, `commerce:customers`, `commerce:subscriptions`, `commerce:grants`, `commerce:usage`, `commerce:sellers`, `commerce:payouts`, `commerce:admin` (shops, providers, settings, import, delete, replay). Every change is audited; price, tax, grant and refund changes with before and after.

## 10. Events

`commerce:plan-ending`, `-plan-changed`, `commerce:order-created`, `-payment-needs-attention` (a duplicate payment, an amount or items mismatch, a late payment, a stuck or conflicting refund), `-order-paid`, `-order-canceled`, `-order-refunded`, `-payment-failed`, `-fulfilment-changed`, `-subscription-started`, `-subscription-changed`, `-subscription-past-due`, `-subscription-on-hold`, `-subscription-ended`, `-trial-ending`, `-entitlements-changed`, `-usage-limit-reached`, `-stock-low`, `-payout-created`, `-provider-event-failed`. State changes and their event are written in one transaction through the outbox.

## 11. Storage

Tables `QdCommerce*`, migration sources `qd-commerce`, `qd-commerce-subscriptions`, `qd-commerce-goods`, `qd-commerce-marketplace`, through the databases plugin. Node and Python: PostgreSQL, SQL Server, MySQL, SQLite. .NET: memory in the plugin, EF Core in the `.EfCore` packages, and `ApplyQdCommerce*` model methods for hosts that own the schema. Money columns are 64-bit integers; amounts never pass through a float column. Provider secrets live in the secrets vault; files through the filesystem plugin.

## 12. Goods (`commerce-goods`), in outline

Stock per variant and location with a low-stock threshold; a reservation when a checkout starts, released when it fails or expires; shipping zones, methods and rates (flat, by weight, by order value, free above an amount); fulfilments with carrier and tracking, partial fulfilment; returns that restock. It adds the shipping step to checkout and the fulfilment states to orders. Its own detailed design is written before it is built.

## 13. Marketplace (`commerce-marketplace`), in outline

A **seller** belongs to a subject, has a state (pending, active, suspended) and payout details. A product has a seller; an order line records it. **Commission rules** by seller, group or product (percent, fixed, or both). Every paid line writes entries to the seller's **balance** (sale, commission, refund, adjustment, payout) with a holding period before an amount can be paid out. **Payouts** are a list to pay by bank transfer at first (export, then mark paid), and automatic where a provider has `payouts`. Who is the legal seller towards the buyer, and the tax papers for paying publishers, are business decisions (§16), not code. Its own detailed design is written before it is built.

## 14. How each host uses it

- **RateBell (.NET):** (RateBell maps the entitlement `api.bankRates` to its permission `banks:read` itself.) `commerce`, `commerce-subscriptions`, `.EfCore`, providers Google Play, App Store, Huawei and a web provider. Plans become products of type `plan` in the group `consumer` with ranks; limits become entitlement keys (`bots`, `channels`, `cooldownMinutes`, `ads`, `widgetCurrencies`, `sparkline`); API plans become the group `api` with `api.requestsPerDay`, `api.requestsPerMinute`, `api.bankRates`. `PlanEnforcement` reads entitlements and reacts to `commerce:entitlements-changed`. The endpoints the apps call keep their shape through a thin layer in RateBell until the clients move to the account and storefront APIs. Existing `Subscriptions`, `Plans`, `PlanPrices`, `Discounts` and `PlanGrants` rows are migrated by a RateBell migration. Its own plan is written in the RateBell repository.
- **Plugin store (Node):** `commerce`, `commerce-subscriptions`, `commerce-marketplace`. A plugin or theme may have a one-time price, be part of a subscription plan, or both; free items need nothing. A purchase grants `license:<package>` to the buyer's account. The store gains a private upload and a download endpoint that checks the entitlement; a server linked to a store account sends that account's token. Designed in its own spec together with the Console's Plugins page rework and account linking.
- **Site builder:** a block pack from `commerce` (product grid, product page, cart button, cart, checkout, order status) using the storefront API, a `site.sources:commerce` data source with a money field type, and one shop per site. Designed in its own spec with `commerce-goods`.
- **Qodalis Cloud:** the portal installs `commerce` and `commerce-subscriptions`; the subject is `org:<id>`; plan limits are entitlements; instances report usage; `commerce:subscription-on-hold` suspends instances. Part of the Cloud epic.

### One Qodalis account for the Plugin store and Cloud

Decided by the user on 2027-01-02: a person has one account for the Plugin store and for Qodalis Cloud. Proposed shape (designed with step 3, since the store comes first): the Plugin store's accounts become the Qodalis account, and Cloud signs people in through it with an identity provider plugin (`identity-qodalis`, built on the existing identity plugin's provider contract), exactly as the store signs people in with GitHub today. Each service keeps its own commerce data; the subject is the same account id on both (`user:<account id>`), so a Cloud organisation's servers can be linked to the owner's store purchases without a second sign-in. Nothing in step 1 depends on this beyond subjects being opaque strings (§6.2).

## 15. Order of work

Each step is released on its own. Node is written first and fixes the vectors; .NET and Python are ported from it and must pass the same vectors before a release. Changed by the user on 2027-01-02: real payment providers are part of the first step, and the Plugin store and Cloud integrations are a second step kept in the backlog.

1. **Repository, core and providers (release 3.0.0):**
   - the repository, CI and release tooling;
   - `commerce` (everything in §6 except physical fulfilment) and `commerce-subscriptions`;
   - providers on the three platforms: `commerce-stripe`, `commerce-paypal`, `commerce-paddle` (web checkout), `commerce-manual` and `commerce-test`;
   - app-store providers `commerce-google-play`, `commerce-app-store`, `commerce-huawei`, ported from RateBell's clients: .NET first, since RateBell is their first user, then Node and Python;
   - the Console module, where the whole of commerce is managed (§8);
   - the `commerce ...` commands and the MCP tools.
2. **Backlog, in this order** (each with its own design):
   - RateBell's migration to commerce (plan in the RateBell repository);
   - Plugin store: paid items, account linking, the Console's Plugins page (plugins-store and qodalis-console issues);
   - `commerce-goods` and the site builder blocks;
   - `commerce-marketplace` and payouts, then other publishers' paid items in the Plugin store;
   - Qodalis Cloud (qodalis-console#106), with the shared Qodalis account.

## 16. Open business questions (not blocking step 1)

- **No web payment provider has accepted the account** (Paddle and FastSpring declined; Dodo Payments and 2Checkout have not answered, ratebell#158). The provider plugins are built and tested against the providers' sandboxes; which one a host turns on depends on the account it gets. Stripe and PayPal are not merchants of record, so a shop using them runs tax mode `own`.
- Paying out other publishers: who the legal seller is, the commission, the holding period, the minimum payout.
- What the Plugin store's monthly subscription includes (the user decides later).
- Licence scope of a paid plugin: per account with a number of servers (proposed default: unlimited servers of the same account for a one-time purchase) or per server.

## 17. Testing

- Vectors in `vectors/` for price and tax (rounding, with and without tax, dated rates, reverse charge, discounts), proration, entitlement merging and plan rank, usage windows, and provider events (every event twice and out of order). All three test suites read the same files.
- Provider plugins: recorded webhook and verification payloads per provider; signature failures; a purchase owned by another subject.
- Storage tests on SQLite in every run; PostgreSQL, SQL Server and MySQL in the heavy suite before a release.
- The Console module: component tests, and a size budget as the other modules have.

## 18. Left to the builder

File and class layout inside each plugin; table columns beyond the fields named here; the exact JSON of each endpoint (consistent with the other plugins' style); cache lifetimes; the Console pages' layout within the Console's existing patterns; command flags.
