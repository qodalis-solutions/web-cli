# Plugin store: publisher accounts, claims and tokens

Status: contract, 2026-12-23. Issue cli-marketplace#14. Builds on the Identity plugin
(`2026-12-23-identity-providers-design.md`); the command-line client is `2026-12-23-qodalis-os-cli-design.md`.

Decisions taken with the owner: sign-in with **GitHub only**; ownership is proven by a **claim code in package.json**;
browsing stays public for guests exactly as today; anonymous submissions stay (review queue, 10 an hour per address).

## 1. Accounts

- The store's server adds the `identity` and `identity-github` plugins: sign-up **on**, `signUpGroups: ["publishers"]`,
  `linkByEmail` off, password sign-in stays on (the moderator signs in with a password), `allowedReturnOrigins` none,
  `publicUrl` from `MARKETPLACE_PUBLIC_URL` (default `https://plugins.qodalis.com`), secret `MARKETPLACE_IDENTITY_SECRET`
  (required when GitHub is configured), GitHub app from `MARKETPLACE_GITHUB_CLIENT_ID` / `MARKETPLACE_GITHUB_CLIENT_SECRET`.
  Without those two the site shows no sign-in and everything works as today.
- Group `publishers` (created on start): permissions `marketplace:publish` and what a user needs to manage their own API
  tokens. **Not** `admin:access`: a publisher never opens the Console, and the Console's sign-in page is not where
  publishers sign in.
- Publishers sign in on the **site**: "Sign in with GitHub" navigates to `/api/v1/qcli/identity/github/start?returnTo=/account`
  (or the page they were on); the site takes `#token=` from the fragment, keeps it in `localStorage`
  (`qodalis-store-session`), removes it from the address bar, and sends it as `Authorization: Bearer` to the account API.
  `identityError` becomes a clear message. Sign out calls the users plugin's sign-out and forgets the token.
- A disabled account (moderator action on the Console's Users page) cannot sign in or use its tokens (users plugin).

## 2. Claims (who owns what)

- Every account has one **claim code**, `qodalis-claim-` + 20 lower-case base32 characters, created on first use, stable,
  not secret (it is published in a package) but unique per account.
- To claim, the author publishes a version of the npm package whose `package.json` has
  `"qodalis": { "publisher": "<claim code>" }` (alongside whatever else the block has), then asks the store to check.
- A claim is for an **owner key**: the npm scope (`@acme`) of a scoped package, since only the scope's members can publish
  in it, or the exact name of an unscoped package. `POST /me/claims { "package": "@acme/cli-kanban" }` reads the **latest**
  version's manifest from npm (the indexer's registry client and strict reader) and compares the code:
  - match: the account owns the owner key. Stored `{ ownerKey, userId, package, version, claimedAt }`.
  - no `qodalis.publisher` or another code: 409 `claim_code_missing` / `claim_code_mismatch` with a text saying exactly
    what to add and to publish a new version.
  - the owner key is claimed by another account: 409 `claimed_by_another` (a moderator can release a claim).
  - `@qodalis` and the reserved official names (`qodalis-cli*`): 403 `reserved`.
  - not on npm: 404 `package_not_found`.
- Server plugins published only on PyPI or NuGet are claimed through their npm (Node) package, which names the other
  platforms' packages in its `qodalis.platforms`; a plugin with no npm package cannot be claimed in this slice.
- A claim links the account to the store's existing publisher record of that owner key (`MarketplacePublishers`):
  the publisher gets `userId`, and its entries are "my plugins". Verified stays a moderator decision, as today.
- Releasing: `DELETE /me/claims/{ownerKey}` (own), and moderators from the Publishers tab.
- The indexer keeps `qodalis.publisher` out of public responses? No: it is public in the package anyway; it is simply not
  shown. Removing the code from a later version does not undo a claim.

## 3. API (under `/api/v1/qcli/marketplace`; `/me/*` needs a session or an API token of the account)

| Route | Needs | Answer |
|---|---|---|
| `GET /me` | session or token | `{ user: { id, name, displayName?, avatarUrl?, email }, claimCode, claims: [...], verified: boolean, signInMethods: ["github"] }` |
| `GET /me/plugins?page&pageSize` | `marketplace:publish` | `{ items, total }`: every entry of the account's owner keys, **any status**, each with `status` (`listed`, `pending`, `rejected`, `unlisted`, `flagged`), the latest version, and the moderators' `note` on the entry and on its latest version |
| `GET /me/plugins/{name}` | same | the entry with every version's status and note (the moderation view's fields, minus other publishers' data) |
| `GET /me/claims`, `POST /me/claims` | session, or an API token holding `marketplace:publish` (a claim still needs the account's own code in the published package) |
| `DELETE /me/claims/{ownerKey}` | session only (never a token) | section 2 |
| `POST /submissions` with `Authorization: Bearer` | `marketplace:publish` | as today's body `{ name }`; the package's owner key must be claimed by the caller (403 `not_owner` with the text "claim <owner key> first: qd owner claim <package>"); own limit 60 an hour per account; records `submittedBy`; answers `{ name, status, queued, review: "listed" \| "pending" }` and triggers the index run |
| `POST /submissions` without a bearer | none | unchanged (anonymous) |
| `POST /me/tokens`, `GET /me/tokens`, `DELETE /me/tokens/{id}` | session only | thin wrappers over the users plugin's API tokens that always create a token with **only** `marketplace:publish` (name, optional expiry up to 365 days, default 90); the secret is returned once. Listing shows name, created, last used, expires. |
| `POST /me/cli-login` | session only | body `{ state, port, device }`; creates a token named `qd (<device>)` and answers `{ redirect: "http://127.0.0.1:<port>/callback?state=...&token=..." }` (port 1024-65535; only `127.0.0.1`). For `qd login`. |

Errors `{ error, code }`. An invalid bearer on these routes is 401 `unauthorized` (never falls back to anonymous).
Authenticated answers are `Cache-Control: no-store`; the public routes keep their caching and CORS `*`; `/me/*` and
authenticated submissions send no CORS headers (same-origin site and non-browser clients only).

A token of a publisher is refused by every other protected route of the server (it has no other permission), including
the Console and the moderation API.

## 4. Review rules

- A **verified** publisher's versions are listed at once (today's rule; verifying stays a moderator action). An account's
  authenticated submission of an unverified publisher goes to the queue like an anonymous one, but shows in "My plugins"
  at once as pending.
- Moderation notes on reject and flag are shown to the owner in "My plugins" and by `qd ls`.
- The moderation page's Publishers tab shows the linked account (name, GitHub login, claimed since) and a "Release claim"
  action; the log records claims, releases and authenticated submissions with the account's name.

## 5. Storage

`MarketplaceClaims` (`OwnerKey` PK, `UserId`, `Package`, `Version`, `ClaimedAt`) and `MarketplaceAccounts` (`UserId` PK,
`ClaimCode` unique, `CreatedAt`), plus `UserId` on the publisher record; a new migration of the `marketplace` source, and
the JSON file store keeps the same data. PascalCase quoted names like the other tables.

## 6. Site (intuitive first)

Guests see everything they see today. Additions:

- **Header**: guests: "Publish a plugin" (link to `/publish`) and a "Sign in" button (GitHub icon, "Sign in with GitHub").
  Signed in: avatar and name with a menu: My plugins, Tokens, Sign out.
- **Home and `/publish`**: a "Publish from your terminal" block: the install line (`npm i -g qodalis`), then the numbered
  steps `qd login`, `qd init`, `qd publish`, each with one sentence saying what happens; a "CI" tab (create a token, add it
  as the secret `QODALIS_TOKEN`, `qd ci github`); and the existing anonymous "submit a package" form under
  "Or submit without an account" with a note that signed-in publishers see review status and notes. Copy buttons on
  every command.
- **`/account` (My plugins)**: a getting-started checklist that ticks itself: 1. Signed in. 2. Claim a package (shows the
  claim code with a copy button and the exact `package.json` snippet, then a field "Package name" and "Check" with the
  result explained in place). 3. Publish (the `qd publish` line, or "Submit" next to a claimed package). Below it the list
  of the account's plugins with a status chip, latest version, the moderator's note when rejected or flagged (and what to
  do: "Publish a fixed version; it is reviewed again"), and a link to the public page when listed. Empty state: the
  checklist only, no table.
- **`/account/tokens`**: what a token is for in one sentence, "Create token" (name, expiry), the secret shown once with a
  copy button and the lines to use it (`QODALIS_TOKEN=... qd publish`, the GitHub secret name), the list with last used and
  Revoke (with a confirm).
- **`/cli-login`** (opened by `qd login`): signed out: "Sign in with GitHub to connect qd" (returns here). Signed in:
  "Allow qd on <device> to publish as <name>?" with Allow / Cancel; Allow posts `/me/cli-login` and follows the redirect;
  afterwards "You can close this tab". Refuses a `port` outside the range and shows why.
- Every failure has a sentence saying what happened and what to do next; loading and empty states everywhere; works at
  phone width, in light and dark, keyboard accessible.

## 7. Tests

Server (vitest + supertest, npm faked as today, identity with a fake GitHub): sign-up lands in `publishers` without
Console access; claim success, missing code, mismatch, taken, reserved, unscoped vs scope; my plugins shows pending and
rejected with notes and never another publisher's; authenticated submission (owner, not owner, rate limit, verified vs
not); token routes create publish-only tokens and a token cannot call `/me/claims`, `/me/tokens` or the moderation API;
cli-login port and state rules; anonymous submission unchanged; Postgres store and migration. Site (vitest + testing
library): header states, the checklist, claim results, token creation, cli-login, error texts.

## 8. Local development against unreleased servers

The identity plugins are not published yet: the store's server resolves `@qodalis/cli-server-*` from the local
`wt-cli-server-node-identity` build (npm `file:` overrides kept out of the committed package.json, or `npm link`), until
the server release that contains them.

## 9. Binding decisions (server, first implementation; the site and the command-line client code against these)

Implemented in `cli-marketplace` (branch `feature/publisher-accounts`, uncommitted at the time of writing), server packages 1.0.0-beta.53 plus the identity work. Base path `/api/v1/qcli/marketplace`. Every `/me/*` answer and every authenticated submission answer is `Cache-Control: no-store` with `Vary: Authorization` and has **no CORS headers**; errors are `{ "error": "<text for people>", "code": "<code>" }`. Times are ISO 8601 strings. Auth is `Authorization: Bearer <session token or qcli_pat_ token>`.

**Auth outcomes (all `/me/*` and `POST /submissions` with a bearer):** no bearer on `/me/*`, an unknown, expired, revoked or malformed bearer, a disabled account: 401 `{ "error": "unauthorized", "code": "unauthorized" }` (a bearer on `POST /submissions` is never read as anonymous: 401 too, also with an empty header). A token missing a permission the route needs: 403 `code: "forbidden"` (`forbidden: missing permission marketplace:publish`). A token on a session-only route: 403 `session_required`. 500 `internal_error`, 429 `rate_limited` (with `Retry-After` seconds).

**Wiring and deviations**

1. Env: `MARKETPLACE_GITHUB_CLIENT_ID` and `MARKETPLACE_GITHUB_CLIENT_SECRET` (both or neither), `MARKETPLACE_IDENTITY_SECRET` (required with GitHub, at least 16 characters), `MARKETPLACE_PUBLIC_URL` (default `https://plugins.qodalis.com`). Without the client id and secret no identity plugin is mounted: no identity routes, no sign-up; `/me/*` and token submissions still exist (the moderator may use them) but no one can sign up.
2. Group `publishers` (created on start when missing, never changed afterwards): permissions `["marketplace:publish"]` only (own API tokens need no permission). `marketplace:publish` is in the permission catalog. A publisher's session or token is refused (403) by the Console's pages and API (`admin:access`), the moderation API, commands (`commands:execute`), the users, groups-write, jobs, audit and config routes. **Open reads that every signed-in user has on the CLI server and a publish token therefore has too** (users-plugin behaviour, not changed here): `GET /api/v1/qcli/commands`, `/version`, `/capabilities`, `/permissions`, `/groups`, own `/tokens`, own `/identity/links`.
3. The token created by `qd login` is named **`qd - <device>`** (not `qd (<device>)`): the users plugin allows only `[A-Za-z0-9._ -]` in a token name. `<device>`: characters outside that set become `-`, at most 50 characters; a second login from the same device while the first token lives is `qd - <device> 2`, `... 3`.
4. Unscoped claims do not set `userId` on a publisher record (the record of an unscoped package is its maintainer's, not the package's); scoped claims set it on the scope's record (`@acme`, created when missing). "My plugins" and ownership use the claims (owner key of a plugin name = its lower-case scope, else its lower-case name), never the publisher record. Official entries are never anyone's.
5. A deleted user's account, claims and publisher link are removed (the users plugin's `user:deleted` event).
6. The claim, token and login routes are rate limited per account: 20 claim checks an hour, 30 token creations an hour (`/me/tokens` and `/me/cli-login` together), 60 submissions an hour.

**Shapes**

`claim` = `{ "ownerKey": "@acme", "package": "@acme/cli-kanban", "version": "1.2.0", "claimedAt": "…" }` (`ownerKey` lower case; `package`/`version` are the manifest that carried the code, refreshed when the owner checks again).
`token` = `{ "id": "…", "name": "…", "createdAt": "…", "lastUsedAt": "…" | null, "expiresAt": "…" | null }`.

- `GET /me` (session or token) → 200 `{ "user": { "id", "name", "displayName"?, "avatarUrl"?, "email" }, "claimCode": "qodalis-claim-…", "claims": [claim], "verified": boolean, "signInMethods": ["github"] }`. `name` is the GitHub login (lower case, made unique); `email` may be a placeholder `<name>@github.users.invalid`. `verified`: a claimed owner key's publisher is verified. Creates the account (and its claim code) on first use.
- `GET /me/plugins?page=1&pageSize=50` (needs `marketplace:publish`; `pageSize` up to 100) → 200 `{ "items": [item], "total", "page", "pageSize" }`, newest update first, queued submissions first. `item` = `{ "name", "shortName", "kind": "web"|"dashboard"|"server", "title"?, "description", "icon"?, "status": "listed"|"pending"|"rejected"|"unlisted"|"flagged", "note"?, "latestVersion": { "version", "status": "listed"|"pending"|"rejected"|"unlisted"|"flagged", "note"?, "publishedAt" } | null, "versions": number, "createdAt", "updatedAt", "queued"?: true }`. `status` is the entry's, except a listed entry whose newest version is flagged reads `flagged`. `note` on the item is the moderators' note on the entry (reject); on `latestVersion` the version's (reject, flag, unlisted by the indexer). `queued: true` (with `latestVersion: null`, `versions: 0`, status `pending`) is a package submitted with a token that the indexer has not made an entry of yet (up to 15 minutes). 400 `bad_request` for a bad `page`/`pageSize`.
- `GET /me/plugins/{name}` (URL-encode the `/` of a scoped name or leave it; needs `marketplace:publish`) → 200 the moderation view of the entry (the fields of `GET …/admin/plugins/{name}`: `versions` with each version's `status` and `note`, `publisher`, `status` as above, `note`?, `readme` always `""`, no other publishers' data) or 404 `plugin_not_found` (also for another account's entry).
- `GET /me/claims` (session, or a token with `marketplace:publish`) → 200 `{ "claimCode", "claims": [claim] }`.
- `POST /me/claims` (session, or a token with `marketplace:publish`; 403 `forbidden` for any other token) body `{ "package": "@acme/cli-kanban" }` → 201 `{ "claim": claim }` (also when the account already held the key: refreshed, `claimedAt` kept). Errors: 400 `invalid_package`; 403 `reserved` (`@qodalis`, `qodalis`, `qodalis-cli*`); 404 `package_not_found` (npm has no such package or no version); 409 `claim_code_missing` (the error text says exactly what to add to `package.json` and to publish a new version); 409 `claim_code_mismatch`; 409 `claimed_by_another`; 502 `registry_unavailable`; 429 `rate_limited`. Only the latest version's `qodalis.publisher` counts (compared trimmed and lower-cased).
- `DELETE /me/claims/{ownerKey}` (session only; `%40acme` or `@acme`) → 204, or 404 `claim_not_found` (also for another account's key).
- `GET /me/tokens?page=1&pageSize=50` (session only; `pageSize` up to 100) → 200 `{ "items": [token], "total", "page", "pageSize" }`, newest first, only publish tokens (exactly one permission, `marketplace:publish`); never a secret. 400 `bad_request` for a bad `page`/`pageSize`.
- `POST /me/tokens` (session only) body `{ "name": "GitHub Actions", "expiresInDays"?: 1..365 (default 90) }` → 201 `{ "token": "qcli_pat_…", "apiToken": token }`; the secret is in this answer only. Errors: 400 `invalid_name` (1-64 characters of `[A-Za-z0-9._ -]`), 400 `invalid_expiry`, 409 `name_taken` (names are unique per account, case-insensitive), 429.
- `DELETE /me/tokens/{id}` (session only) → 204, or 404 `token_not_found` (another account's token, or one that is not a publish token).
- `POST /me/cli-login` (session only) body `{ "state": 8-256 characters of [A-Za-z0-9._~-], "port": 1024-65535 (number or digit string), "device": text }` → 200 `{ "redirect": "http://127.0.0.1:<port>/callback?state=<state>&token=qcli_pat_…" }` (state and token URL-encoded; the token is the 90-day publish token `qd - <device>`). 400 `invalid_state`, `invalid_port`, `invalid_device`; 409 `too_many_tokens` (20 tokens named for the device already); 429. Nothing is created on a 400.
- `POST /submissions` with a bearer (needs `marketplace:publish`; no CORS headers) body `{ "name": "@acme/cli-kanban" }` → 202 `{ "name", "status": "queued" | "known", "queued": true, "review": "listed" | "pending" }`. `known`: the entry exists (a new version is indexed). `review` is the prediction: `listed` when the publisher the indexer will file the package under is verified, else `pending`: the entry's publisher when it exists, the scope's record (or the configured verified list) for a scoped name, the npm maintainer found in the latest manifest for a new unscoped name (`pending` when npm cannot say). The index run starts at once; the log gets `submit` by the account's name. Errors: 400 `invalid_package`; 403 `reserved` (also an official entry); 403 `not_owner` with the error text exactly `claim <ownerKey> first: qd owner claim <package>`; 429 `rate_limited` (60 an hour per account, counted after the ownership check). Anonymous `POST /submissions` (no `Authorization` header) is unchanged: `{ "status": "queued" | "known", … }`, CORS `*`, 10 an hour per address.
- Moderation (`marketplace:moderate`): `GET …/admin/publishers` items gain `account?: { userId, name, displayName?, login? (GitHub), ownerKey, package, claimedAt }` and rows `claimOnly: true` for a claimed unscoped package; `POST …/admin/publishers/{id}/release-claim` body `{ note? }` (id = the owner key, `@acme` or `cli-solo`) → 200 `{ id, released: true, ownerKey }` or 404 `claim not found`; log entries `claim`, `release` (actor = the account's name, or the moderator's), `submit`. `GET …/admin/plugins/{name}` gains `note?` and `submittedBy?` (the account's name); plugin reject/approve keep or clear the entry's note. `GET /me/plugins/{name}` has `submittedBy` only when the caller is the one who submitted it (never a previous owner's).

**Review rule (indexer):** an entry that is `rejected` goes back to review when a NEW version that is not itself rejected is indexed: `listed` for a verified publisher, else `pending`; the moderator's `note` stays on the entry until a moderator acts (so the owner sees why it was rejected before). A rejected version alone, or no new version, changes nothing.

**Publisher link:** `userId` of a publisher record is written only by a claim (link) and a release (clear, only for the holder); saving the record for any other reason (verify, the indexer) never changes it.

**Site (sign-in handoff):** the site takes `#token=` only when this tab started the sign-in within the last 10 minutes (a `sessionStorage` marker `qodalis-store-signing-in`, set when "Sign in with GitHub" is pressed, removed on first use); any other `#token=` is dropped, removed from the address bar, with the notice "Sign-in was not started from this browser tab. Try again.". Requests of the account API never leave without a bearer (a 401 error is thrown locally), and other tabs follow a sign-in or sign-out through the `storage` event. My plugins and Tokens are paged (`?page=` in the address, 20 a page). `/cli-login` shows the device sanitised like the server names the token (`[^A-Za-z0-9._ -]` → `-`, trimmed, at most 50).

**Storage (migration 4 of the `marketplace` source):** `"MarketplaceAccounts"` (`"UserId" text` PK `PK_MarketplaceAccounts`, `"ClaimCode" varchar(64)` unique `IX_MarketplaceAccounts_ClaimCode`, `"CreatedAt" timestamptz`), `"MarketplaceClaims"` (`"OwnerKey" varchar(214)` PK `PK_MarketplaceClaims`, `"UserId" text`, `"Package"`, `"Version" text`, `"ClaimedAt" timestamptz`, index `IX_MarketplaceClaims_UserId`), `"MarketplacePublishers"."UserId" text NULL` (index `IX_MarketplacePublishers_UserId`). No foreign keys (the users tables belong to another migration source).

**Server access (2026-12-24, [2026-12-24-server-access-permission-design.md](2026-12-24-server-access-permission-design.md)):** the store's users plugin runs with `serverAccessPermission: "admin:access"` (`SERVER_ACCESS_PERMISSION` in `server/src/app.ts`; moderators hold it through `admin`, publishers do not). A publisher's session or publish token is refused with 403 `{ "error": "forbidden: this account cannot use this server", "code": "server_access" }` by every CLI server route and socket (commands list, permissions, groups, `sessions/current`, `sessions/ws-ticket`, execute, plugin routes such as jobs, the Console's routes, the moderation API) **except the self-service ones**: `GET /auth/me` (answers 200 `{ username, authenticatedAt, serverAccess: false }`, which is how the Console knows to show "This account cannot use this server's Console." with a Sign out button), `DELETE /sessions/current` (the site's sign-out), the caller's own password change and API tokens, and the identity plugin's own-account routes (`/identity/links`, `/link-intents`, `/links/confirm`, `DELETE /links/{provider}`). Public routes stay public: `identity/providers` and `identity/github/start|callback` (sign-in), version and capabilities. The store's own routes need no change: `/me/*` and submissions live in the outer app and use the users plugin's service guard (`requireAuth`-style host guards do not apply the rule), so claims, tokens, `cli-login`, `me/plugins` and submissions keep working for publishers. The site calls only `identity/providers`, the identity start redirect, `/me/*`, submissions and `DELETE sessions/current`, so it needs no adaptation. Consequences: **(a)** `GET /sessions/current` is refused for a publisher: the tests read the account from `/me`; **(b)** a group that moderates (`marketplace:moderate`) must also hold `admin:access` (or be `admin`), like for the Console, or its members are refused everywhere; **(c)** MCP is not enabled in the store, so there is nothing to refuse there; **(d)** the value is read on every request, so the `users` config setting `serverAccessPermission` can change it at run time (an operator who empties it opens the CLI server's permission-free routes to publishers again).
