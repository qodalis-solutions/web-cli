# Identity plugin, slice 1: external sign-in providers (GitHub first)

Status: contract, 2026-12-23. First slice of the Identity issue (cli-server-node#110, dotnet#134, python#114).
Driver: cli-marketplace#14 (publisher accounts on plugins.qodalis.com sign in with GitHub).

Scope of this slice: the provider contract, the sign-in / sign-up / link flow, the identity link store, the
GitHub provider as its own plugin, the Console's provider buttons and linked accounts. Not in this slice:
generic OIDC, Google, Microsoft and others (each a later plugin on the same contract), 2FA, passkeys, invites,
password reset, `server login` with SSO.

## 1. Packages

| | Node | Python | .NET |
|---|---|---|---|
| core | `@qodalis/cli-server-plugin-identity` | `qodalis-cli-server-plugin-identity` | `Qodalis.Cli.Plugin.Identity` |
| GitHub | `@qodalis/cli-server-plugin-identity-github` | `qodalis-cli-server-plugin-identity-github` | `Qodalis.Cli.Plugin.Identity.GitHub` |

Plugin ids `identity` and `identity-github`. `identity` requires the users plugin (`requires: { users: "*" }`);
`identity-github` requires `identity`. Both share the servers' one version. **A provider is always its own
plugin**: the core package contains no provider. With the users plugin in guard-only or external-auth mode the
identity plugin does not start its routes (logs one warning): the host owns sign-in there.

Host setup (names per platform's conventions):

```ts
const identity = new CliIdentityBuilder()
    .setPublicUrl('https://plugins.qodalis.com')     // optional, see 4.2
    .allowSignUp({ groups: ['publishers'] })           // off by default
    .addProvider(gitHubIdentityProvider({ clientId, clientSecret }))
    .build(usersPlugin);
mountPlugin(identity);
```

.NET: `cli.AddIdentity(o => { o.AllowSignUp(groups); }).AddGitHub(o => { o.ClientId = ...; o.ClientSecret = ...; })`.
Python: `CliIdentityBuilder().allow_sign_up(groups=[...]).add_provider(github_identity_provider(client_id=..., client_secret=...))`.

## 2. Provider contract (`ICliIdentityProvider`)

```ts
interface ICliIdentityProvider {
    id: string;            // ^[a-z][a-z0-9-]{1,31}$, e.g. "github"; unique per server
    title: string;         // "GitHub": the button reads "Continue with GitHub"
    icon?: string;         // a known icon name ("github", "google", "microsoft", "gitlab", "apple", "key"); unknown -> "key"
    /** The provider's authorize URL for this attempt. */
    authorizeUrl(ctx: { redirectUri: string; state: string; codeChallenge: string; /* S256 */ }): string | Promise<string>;
    /** Exchanges the callback's query for the person's profile. Throws IdentityProviderError(code, message). */
    profile(ctx: { redirectUri: string; query: Record<string, string>; codeVerifier: string }): Promise<IdentityProfile>;
    /** Whether the provider is configured (client id and secret present). Unconfigured providers are not listed. */
    configured(): boolean;
}
interface IdentityProfile {
    subject: string;        // stable id at the provider (GitHub: the numeric id as a string), <= 255 chars
    login?: string;         // the handle there ("octocat")
    email?: string;         // lower-cased; only when the provider says it is verified, else omitted
    name?: string;
    avatarUrl?: string;     // https only
}
```

### 2.1 GitHub provider

- Authorize `https://github.com/login/oauth/authorize` with `client_id`, `redirect_uri`, `state`, `scope`
  (default `read:user user:email`), `code_challenge` + `code_challenge_method=S256`, `allow_signup=true`.
- Token `POST https://github.com/login/oauth/access_token` (`Accept: application/json`; `client_id`, `client_secret`,
  `code`, `redirect_uri`, `code_verifier`). Profile `GET https://api.github.com/user`; email: the primary **verified**
  address of `GET https://api.github.com/user/emails` (none verified: no email). `User-Agent: qodalis-cli-server`.
- Options: `clientId`, `clientSecret`, `scopes`, `baseUrl` + `apiUrl` (GitHub Enterprise; also what tests point at a
  fake), `allowedOrganizations` (optional list: the person must be a member, checked with `GET /user/orgs`, which
  then adds scope `read:org`; else `IdentityProviderError('not_allowed')`), `timeoutMs` (10 s).
- The access token is used for these calls and then dropped: never stored, never logged.
- Settings through the config provider `identity-github`: `clientId`, `clientSecret` (type `secret`), `enabled`
  (default true), `allowedOrganizations`. Options given in code are the defaults.

## 3. Identity links

Store `ICliIdentityStore` (in the core package): in memory by default, plus a database store wherever the users
plugin has one on that platform (Node: in `users-postgres`; .NET: in `users-efcore`, table mapped by
`ApplyQcliUsers`; Python: its SQL users store if one exists, else memory only and say so in the README).

Table `<prefix>Identities` (default `QcliIdentities`): `Id` (uuid, PK), `UserId` (FK to users, cascade delete),
`Provider` (varchar 32), `Subject` (varchar 255), `Login` (varchar 255, null), `Email` (varchar 320, null),
`CreatedAt`, `LastUsedAt` (epoch ms like the users tables). Unique (`Provider`, `Subject`); index on `UserId`.
A user has at most one link per provider. Deleting a user deletes the links.

Operations: `find(provider, subject)`, `listForUser(userId)`, `add(link)`, `touch(id, login, email, now)`,
`remove(userId, provider)`, `countForUser(userId)`.

## 4. HTTP API (prefix `/api/v1/qcli/identity`)

Errors use the users plugin's shape (`{ "error": "<text>", "code": "<code>" }`).

### 4.1 `GET /providers` (public, no sign-in, `Cache-Control: no-store`)

```json
{ "providers": [{ "id": "github", "title": "GitHub", "icon": "github" }], "signUp": true, "password": true }
```

Only configured and enabled providers, in registration order. `signUp`: whether a new person gets an account.
`password`: whether the users plugin's password form works on this server (false when `passwordSignIn` is off, 6).

### 4.2 `GET /{provider}/start?returnTo=<url>&mode=signin|link` (public; browser navigation)

- 404 `unknown_provider` for an unknown or unconfigured provider.
- `returnTo` (default: the Console, `/qcli/admin/`): a root-relative path (`/x`, never `//x` or `/\x`), or an absolute
  http(s) URL whose origin is in `allowedReturnOrigins` (option, default none). Anything else: 400 `invalid_return`.
- `mode=link` needs a signed-in caller: because a navigation carries no bearer header, the client first calls
  `POST /link-intents` (signed in; body `{ "provider": "github" }`) and gets `{ "intent": "<opaque>", "expiresIn": 120 }`,
  then navigates to `/start?mode=link&intent=<opaque>`. The intent is single use and bound to the user id.
- Builds `state` (32 random bytes, base64url) and a PKCE verifier, and sets the cookie `qcli_identity` (HttpOnly,
  `SameSite=Lax`, `Secure` when the request is https, `Path=/api/v1/qcli/identity`, 10 minutes) holding
  `{ state, verifier, provider, returnTo, mode, userId?, exp }`, **authenticated-encrypted** (AES-256-GCM) with a key
  derived from the identity `secret` (option; default: 32 random bytes per process, so a host with several processes
  behind one address must set it). Then 302 to the provider's authorize URL.
- `redirectUri` = `<publicUrl>/api/v1/qcli/identity/{provider}/callback`. `publicUrl` is the option when set, else the
  request's origin as the server already computes it (trusted proxy rules).

### 4.3 `GET /{provider}/callback` (public; the provider redirects here)

Always answers a 302 and always clears the cookie. Steps, first failure wins:

1. Cookie missing, undecryptable, expired, for another provider, or `state` differs (constant-time compare):
   `invalid_state`. The provider sent `error=`: `access_denied` (for `access_denied`), else `provider_error`.
2. `provider.profile(...)`; an `IdentityProviderError` keeps its code (`not_allowed`, `provider_error`, ...), any other
   failure is `provider_error` (logged with the cause, never shown).
3. Resolve the account:
   - **link mode**: the link (`provider`, `subject`) exists for another user: `already_linked`. The user already has a
     link for this provider with another subject: `provider_already_linked`. Else add the link. Audit `identity.link`.
   - **sign-in mode**:
     a. a link (`provider`, `subject`) exists: its user.
     b. else, when `linkByEmail` is on (default **off**) and the profile has a verified email equal to exactly one
        user's email: link to that user.
     c. else, when sign-up is allowed (and `allowedEmailDomains`, if set, has the email's domain, and the optional
        host hook `onSignUp(profile, provider) => false | { groups?, name? }` does not refuse): create the user.
        Name: the provider login (else the email's local part, else `user`), lower-cased, characters outside
        `[a-z0-9._-]` replaced by `-`, made unique against names and emails with `-2`, `-3`, ...; email: the verified
        email, else `<name>@users.noreply.<provider>`; groups: `signUpGroups` (default `["users"]`), each must exist;
        no password; `data.avatarUrl`, `data.displayName` from the profile. Audit `identity.signUp`.
     d. else `sign_up_disabled` (or `domain_not_allowed`, `sign_up_refused`).
     A disabled user: `account_disabled`. A user that must change password is signed in as usual (that flag only
     concerns the password form).
   - `touch` the link (login, email, last used). Audit `identity.signIn` (user, provider, ip).
4. Sign-in mode: create a session exactly as a password login does (same lifetime, metadata, events, `lastLoginAt`)
   and redirect to `returnTo` with the fragment `#token=<session token>` (the Console's existing handoff:
   a fragment never reaches servers or logs). Link mode: redirect to `returnTo` with `?identity=linked&provider=github`.
5. Failure: redirect to `returnTo` with `?identityError=<code>&provider=<id>` (query, merged with returnTo's own).

Error codes shown to people (the Console and hosts translate them): `invalid_state`, `access_denied`,
`provider_error`, `not_allowed`, `sign_up_disabled`, `domain_not_allowed`, `sign_up_refused`, `account_disabled`,
`already_linked`, `provider_already_linked`.

### 4.4 Signed in

- `GET /links`: `{ "links": [{ "provider": "github", "title": "GitHub", "icon": "github", "login": "octocat",
  "email": "o@example.com", "createdAt": 0, "lastUsedAt": 0 }], "providers": [<as 4.1>], "hasPassword": true }`.
- `POST /link-intents` (4.2).
- `DELETE /links/{provider}`: 204. 409 `last_sign_in_method` when the user has no password and this is their only
  link. 404 `not_linked`. Audit `identity.unlink`.
- Admins: `GET /users/{id}/links` and `DELETE /users/{id}/links/{provider}` need `users:read` / `users:update`
  (no last-method check for an admin removing someone else's link).

### 4.5 Limits

`/start` and `/callback`: 30 per minute per client address (the users plugin's limiter), 429 `rate_limited` (on
`/callback`: redirect with `identityError=rate_limited`). `/link-intents`: 10 per minute per user.

## 5. Settings (config provider `identity`)

`signUp` (boolean, default false), `signUpGroups` (string[], default `["users"]`), `linkByEmail` (boolean, default
false), `allowedEmailDomains` (string[], default empty = any), `passwordSignIn` (boolean, default true). Code options
are the defaults; `secret`, `publicUrl` and `allowedReturnOrigins` are code/env only.

## 6. Password form off

`passwordSignIn: false` makes the users plugin's `POST /sessions` (password login) answer 403
`password_sign_in_disabled` for everyone **except members of `admin`** (so a broken provider never locks the
operator out), and `/providers` answers `"password": false`. Implemented through a small hook the users plugin
exposes (a sign-in policy the identity plugin registers); nothing changes without the identity plugin.

## 7. Users plugin additions (what identity builds on)

- `authService.createSessionFor(userId, metadata)`: the session a password login creates, without a password.
- `hasPassword(userId)`.
- The sign-in policy hook of 6.
- `auth/me` (and the user views) gain nothing; links are read from `/identity/links`.

## 8. Terminal and MCP

Command `identity` (module `identity`): `identity providers` (id, title, configured, enabled),
`identity links [--user <name>]` (own; another user's with `users:read`), `identity unlink <provider> [--user <name>]`.
No MCP tools in this slice.

## 9. Console (qodalis-console)

Intuitive first: a person who has never seen the Console must know what to press.

- **Sign-in page**: when `/identity/providers` lists providers, show one full-width button per provider above the
  form, "Continue with GitHub" with the provider's icon; then a divider "or sign in with a password" and the
  existing form (hidden when `password` is false, with a small "Sign in with a password instead" link that reveals
  it, for admins). When `signUp` is true, one line under the buttons: "New here? Continuing creates your account."
  A button navigates to `/start?returnTo=<the Console page that was asked for>`.
- **Errors**: `identityError` in the URL becomes a clear message above the buttons and is removed from the address
  bar. Texts say what happened and what to do, e.g. `sign_up_disabled`: "This server does not create accounts from
  GitHub. Ask an administrator for an account, then link GitHub on your Account page."; `access_denied`: "GitHub
  sign-in was cancelled."; `account_disabled`: "This account is disabled. Contact an administrator."
- **Account page** (users module): a "Sign-in methods" card: Password (set / not set) and one row per provider:
  linked ("GitHub · octocat · last used 2 days ago", button "Unlink") or not linked (button "Link GitHub", which
  posts the link intent and navigates). Unlinking the last method is disabled with the reason as a hint.
  After a link: a success notice "GitHub linked".
- **Users page** (admin): the user's details list their linked providers with "Unlink".
- All texts in the 11 languages. Older servers (404 on `/identity/providers`) show today's page unchanged.

## 10. Security rules (binding)

- PKCE S256 and `state` on every attempt; the cookie is the only place the verifier lives.
- `returnTo` validated at `/start` and again at `/callback` (from the decrypted cookie).
- No open redirect, no token in a query string, no provider access token kept after the callback.
- A profile email counts only when the provider marks it verified. `linkByEmail` is off by default because an
  email match hands an existing account to whoever controls that email at the provider.
- Constant-time comparison for state; cookie cleared on every callback; intents single use.
- Everything is audited through the users plugin's audit log: `identity.signIn`, `identity.signUp`,
  `identity.link`, `identity.unlink`, `identity.failed` (code, provider, ip).

## 11. Tests (each server)

A fake GitHub (authorize/token/user/emails/orgs) driven through `baseUrl`/`apiUrl`: sign-in of a linked user;
sign-up on and off; domain allow-list; hook refusal; unique names; link mode (intent, single use, wrong user,
already linked); unlink and last method; disabled user; state mismatch, expired or tampered cookie, another
provider's cookie; provider error and `access_denied`; `returnTo` validation (paths, `//`, origins); rate limit;
`passwordSignIn` off (admin still signs in); unverified email never used; the access token never in logs or
responses; guard-only / external-auth mode: no routes.

## 12. Binding decisions of the first implementation

Node implements first; what it decides where this contract is silent is recorded here and binds Python and .NET.

Node implemented first (cli-server-node, branch `feature/identity`, uncommitted at the time of writing). Everything below is what
Node does; Python and .NET match it on the wire (status codes, JSON, cookie, redirect URLs, audit entries, table). Names of
classes and functions follow each platform's conventions.

**Packages and wiring**

1. Plugin ids `identity` (entry order 72, `requires: { users: "*" }`, `provides: ["identity"]`) and `identity-github` (order 73,
   `requires: { identity: "*" }`). The identity entry shares itself as the service `identity` (its result: `addProvider`, `service`,
   `store`); a provider plugin registers on it. The links store comes from the option `store`, else the service `identity.store`
   (shared by the users-postgres entry), else memory. The identity package's peer dependency on users (and identity-github's on identity) is the last published server version (`^1.0.0-beta.53` today).
2. Settings providers: `identity` (section `settings`, order 72) with `signUp` boolean false, `signUpGroups` string[] `["users"]`,
   `linkByEmail` boolean false, `allowedEmailDomains` string[] `[]` (compared lower-case, a leading `@` ignored), `passwordSignIn`
   boolean true; code options are the defaults. `identity-github` (section `settings`) with `clientId` string, `clientSecret` secret,
   `enabled` boolean true, `allowedOrganizations` string[] `[]`. `publicUrl`, `secret`, `allowedReturnOrigins`, `onSignUp`, `store`,
   `providers` are code options of the identity entry (`publicUrl`, `secret`, `allowedReturnOrigins` also the environment:
   `QCLI_IDENTITY_PUBLIC_URL`, `QCLI_IDENTITY_SECRET`, `QCLI_IDENTITY_RETURN_ORIGINS` comma separated).
3. The provider contract (2) gains two optional members: `enabled()` (absent = true; a provider is listed and usable when
   `configured() && enabled()`) and `configProviders` (the provider's own settings providers, registered with the plugin's).
   Provider ids are unique; a second registration of an id and an id outside `^[a-z][a-z0-9-]{1,31}$` fail at registration.
4. In guard-only or external-auth mode `build` returns an inactive plugin: no routes (the router answers 404 for everything), no
   terminal command, no public routes, no sign-in policy, one warning `[identity] the users plugin is in guard-only|external-auth
   mode: the host owns sign-in, so the identity routes are not started`.
5. (Not binding for a name nobody registered, see A9.) Public routes of the platform's gate: `GET /providers` and, for every provider **registered** (configured or not), `GET
   /{id}/start` and `GET /{id}/callback`. A name nobody registered is not public, so on a protected server it answers the
   server's 401, not the plugin's 404 `unknown_provider`; a registered but unconfigured or disabled provider answers 404
   `unknown_provider` from `/start`. A provider added after the plugin was mounted has its two routes opened at that moment (Node: core
   hook `MountablePlugin.setPublicRouteRegistrar`; accepts only exact `GET` paths under the plugin's prefix).
6. The signed-in routes use the users plugin's request guard (a session or an API token for `GET /links` and the administrator routes; **a session only** for `POST /link-intents`, `POST /links/confirm` and the own `DELETE /links/{provider}`, see A1; `mustChangePassword` blocks them as
   everywhere). The administrator routes need `users:read` (GET) and `users:update` (DELETE): the users plugin has no `users:write`.
   An unknown user id or name is 404 `user_not_found`; a missing permission 403 `forbidden: missing permission <name>` with code
   `forbidden`. (Administrator routes on the caller's own account: see A12.)

**Errors**

7. The users plugin's errors gain an optional `code`: `{ "error": "<text>", "code": "<code>" }` when set, `{ "error": "<text>" }`
   otherwise (unchanged for existing answers). The identity routes answer (status, code, error text): 404 `unknown_provider` "unknown
   provider"; 400 `invalid_return` "returnTo must be a path of this server or an allowed address"; 400 `invalid_mode` "mode must be
   signin or link"; 400 `invalid_intent` "the link intent is missing, expired or already used"; 400 `invalid_provider` "provider is
   required" (link intents); 400 `invalid_host` "the server address cannot be determined: set publicUrl"; 429 `rate_limited` "too many
   requests, try again later"; 502 `provider_error` "the provider could not be reached" (building the authorize URL failed); 409
   `last_sign_in_method` "this is the only way to sign in to this account: set a password or link another provider first"; 404
   `not_linked` "this account is not linked to that provider"; 500 `internal_error` "internal server error"; other 4xx
   `bad_request` "bad request" / "invalid JSON body". `/start` answers these as JSON (a navigation sees JSON); only `/callback`
   redirects.
8. Sign-in policy refusal: after the password was verified (a wrong password stays 401 `invalid credentials`, no oracle) and before
   the account-disabled check: audit `login_failed` (details = the message, metadata `remoteAddress`), then 403 `{ "error":
   "password sign-in is disabled", "code": "password_sign_in_disabled" }`. `passwordSignIn: false` exempts members of the group
   `admin` (case-insensitive).

**The attempt cookie** (`/start` sets it, `/callback` reads and clears it)

9. (The serialization is not binding, see A9; the envelope is. Intents and link codes are sealed the same way with other additional data, see A2.) Name `qcli_identity`. Value `v1.` + base64url (no padding) of `iv (12 bytes) ‖ ciphertext ‖ GCM tag (16 bytes)`: AES-256-GCM of the
   UTF-8 JSON `{"state","verifier","provider","returnTo","mode","userId"?,"exp"}` (keys in that order, no whitespace, `exp` epoch
   milliseconds, `userId` only in link mode), additional authenticated data = the ASCII bytes of the cookie name `qcli_identity`.
10. Key: HKDF-SHA256 (RFC 5869), input key material = the `secret` option's UTF-8 bytes (when none: 32 random bytes of the process and one start-up warning, see A9), empty salt,
    info = the ASCII string `qcli-identity-cookie-v1`, 32 bytes. A cookie that does not decrypt, has the wrong version prefix or
    shape, is expired (`exp` <= now), is for another provider or has another `state` is `invalid_state`.
11. `Set-Cookie` at `/start`: `qcli_identity=<value>; Max-Age=600; Path=/api/v1/qcli/identity; HttpOnly; SameSite=Lax` plus `; Secure`
    when the request is https (the users plugin's trusted-proxy rules) **or** the `publicUrl` is https. At `/callback` (always):
    `qcli_identity=; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Path=/api/v1/qcli/identity; HttpOnly; SameSite=Lax[; Secure]`.
    Both answers carry `Cache-Control: no-store`; the callback also `Referrer-Policy: no-referrer`.
12. `state` and the PKCE verifier are 32 random bytes each, base64url without padding (43 characters); the challenge is
    base64url(SHA-256(verifier)) without padding.
13. `redirectUri` = `<origin>/api/v1/qcli/identity/{provider}/callback`; `origin` is the `publicUrl` with trailing slashes removed, else
    the request's origin **without a default port** (`https://host`, not `https://host:443`). (Behind proxies without a `publicUrl` the forwarded entry is taken by hops from the right: see A15.)

**returnTo and redirects**

14. Default `returnTo` `/qcli/admin/`. Valid: at most 2048 characters, no control characters, space or backslash, and either starts with
    `/` and not `//`, or is an absolute `http`/`https` URL without credentials whose origin (`scheme://host[:port]`, lower-case, default port
    dropped) equals an entry of `allowedReturnOrigins` (entries normalized the same way). A repeated `returnTo` parameter or an empty one is
    invalid. The value is kept exactly as given.
15. Failure redirect: `returnTo` with the query parameters `identityError=<code>` and `provider=<id>` appended (existing parameters of
    those names are removed; the others and the fragment are kept; `provider` is left out when the id in the URL is not a valid id).
    Link success: `identity=linked&provider=<id>` the same way. Sign-in success: the fragment is replaced by `token=<session token>`
    (query untouched). The redirect target of a failure is the cookie's `returnTo` when the cookie opens and is not expired and its `returnTo`
    is still valid, else the default. (The `Location` sent is ASCII: see A14.)

**Callback precedence** (first failure wins; every failure is audited `identity.failed`)

16. `rate_limited` (30 a minute per client address, the users plugin's limiter and address rules, shared by `/start` and `/callback`) → `invalid_state`
    (no valid cookie; provider not registered/usable; cookie for another provider; `state` missing or different, constant-time) → the
    provider's `error=` (`access_denied` for `access_denied`, else `provider_error`) → `profile()` (an `IdentityProviderError` keeps its code only when it is
    one of the codes of 4.3, else `provider_error`; any other failure is `provider_error`, logged with the cause) → profile checks (a `subject`
    that is empty or over 255 characters is `provider_error`) → the account steps. Any other exception is `provider_error`.
17. Profile normalization before use: strings trimmed, `login`/`name` cut to 255, `email` lower-cased, `avatarUrl` kept only when it starts with `https://`.
18. (The callback no longer adds the link: it redirects with `identity=confirm` and a sealed code, and `POST /links/confirm` adds it, see A2; the checks below run at both.) Link mode: the user (id from the cookie) must exist (else `invalid_state`) and be enabled (else `account_disabled`); the link
    (provider, subject) for another user is `already_linked` (checked first); the user's own link for the provider with another subject
    is `provider_already_linked`; the same subject again is not an error (its login/email/lastUsedAt are refreshed, still `identity=linked`). (A link whose user no longer exists is removed and ignored: see A13.)
19. Sign-in: a link whose user no longer exists is removed and treated as no link. Link by email (when on, and only with the profile's verified
    email): exactly one user with that email (case-insensitive); that user is linked and signed in; a user that already has a link for the provider
    gets `provider_already_linked`; a disabled user `account_disabled`. A disabled user of a link is `account_disabled`. The link is `touch`ed (login, email,
    last used) before the session is opened.
20. Sign-up (after steps a and b): refused as `sign_up_disabled` when the setting is off or the users plugin's users are read-only (also
    `signUp: false` on `/providers`), `domain_not_allowed` when `allowedEmailDomains` is set and the profile has no verified email in one of them,
    `sign_up_refused` when the hook returns `false`. The hook may return `{ groups, name }` to override the groups and the name base.
    Name (the vectors of A10 are binding): base = hook name ?? login ?? the verified email's local part ?? `user`; lower-cased, every character outside `[a-z0-9._-]` becomes `-`, leading characters that are not a
    letter or digit are dropped, cut to 60, `user` when empty. Candidate n = base for n=1, else `<base cut to fit 64>-<n>`; skipped when its lower-case form equals any existing user's
    name or email, or its placeholder address (A6) equals one; a 409 from creation skips it too; up to 50 tries, then `provider_error`. Email = the verified
    email when valid (the users plugin's email rule) and not already some user's email, else `<name>@<provider id>.users.invalid` (A6). Groups = the hook's, else `signUpGroups` (empty = `users`); a group that does not
    exist fails the sign-up as `provider_error` (a configuration fault, logged). The user is created through the users plugin's
    own user creation (validation, audit `user_created`, event `user:created`) acting as `identity:<provider id>` with all permissions, `mustChangePassword` false, no password,
    `data` = `{ "avatarUrl"?, "displayName"? }` (`displayName` = name ?? login). The link is added right after; when that fails the user is deleted again through the users plugin's own delete (audit `user_deleted`, event `user:deleted`, A8).
21. Session: the users plugin's `createSessionFor(userId, { remoteAddress: <request address>, userAgent })`: audit `login` with details `Login with <provider title>`, `session:opened` event, `lastLoginAt`.
22. Audit entries (users audit log; `username` = the user's name, else the profile login, else empty; `metadata.remoteAddress` = the request address): `identity.signIn`, `identity.signUp`,
    `identity.link` (written by `POST /links/confirm`, not by the callback; A2) with `properties { provider, login? }`; `identity.failed` with `details` = the code and `properties { provider, code, login? }`; `identity.unlink` with
    `actor`/`actorId` = who removed it, `details` `Unlinked <provider>`, `properties { provider }`.

**Link intents**

23. `POST /link-intents` body `{ "provider": "<id>" }` (400 `invalid_provider` when missing or malformed, 404 `unknown_provider` when not usable; session only, A1) → 200
    `{ "intent": "<sealed>", "expiresIn": 120 }`, `Cache-Control: no-store`; 10 a minute per user id (429 `rate_limited`). The intent is sealed and stateless, 120 seconds, not
    single use (A2). `/start?mode=link` with a missing, undecryptable, expired or other-provider intent is 400 `invalid_intent`. `POST /links/confirm` (A2): 10 a minute per user (429 `rate_limited`); errors 400
    `invalid_code` "the link confirmation is missing, expired or invalid", 403 `forbidden` "this link was started by another account", 409 `already_linked` / `provider_already_linked` with the texts of A2; 200 `{ "link": { provider, id, title, icon, login?, email?, createdAt, lastUsedAt } }`.

**Lists**

24. `GET /providers`: `{ providers: [{ id, title, icon }], signUp, password }`; `icon` is the provider's when one of the known names, else `key`; `signUp` = setting
    && users not read-only; `password` = the `passwordSignIn` setting.
25. `GET /links` and `GET /users/{id}/links`: `{ links, providers, hasPassword }`, links oldest first, each `{ provider, id, title, icon, login?, email?, createdAt, lastUsedAt }`
    (`id` = provider id; for a provider that is no longer registered `title` = the id and `icon` = `key`); `providers` = the usable ones; `login` and `email` omitted when unknown.
    `DELETE`: 204 without a body; the last-method rule (own link only; `hasPassword` false and exactly one link) is checked after `not_linked`.

**Stores**

26. `ICliIdentityStore` also has an optional `removeAllForUser(userId)` (stores without a cascading foreign key) and `unlink(userId, provider, keepOne)` returning `removed`, `not_linked` or `last` as **one atomic step** (A7; PostgreSQL: a transaction that locks the user's rows with `FOR UPDATE`, counts, then deletes). `add` fails with an error named
    `IdentityLinkConflictError` (platform equivalent) when (provider, subject) is taken **or** the user has a link for the provider. `touch(id, login, email, now)` sets
    `LastUsedAt = now` and replaces `Login`/`Email` only when a value is given.
27. PostgreSQL (`users-postgres`, migration `2` "identity links" of the source `qcli-users`, table `<prefix>Identities`, default `QcliIdentities`): `"Id" uuid` PK
    (`PK_<table>`), `"UserId" text NOT NULL` FK to the users table `"Id"` `ON DELETE CASCADE` (`FK_<table>_<users table>_UserId`), `"Provider" varchar(32)`, `"Subject"
    varchar(255)`, `"Login" varchar(255)` null, `"Email" varchar(320)` null, `"CreatedAt" bigint`, `"LastUsedAt" bigint`; unique indexes `IX_<table>_Provider_Subject`
    and `IX_<table>_UserId_Provider` (the second replaces the plain `UserId` index: it enforces "one link per provider" and serves the lookups). It is exposed as
    `identityStore` of the stores object and shared as the service `identity.store`.

**GitHub provider**

28. Authorize URL `<baseUrl>/login/oauth/authorize?` with, in this order, `client_id`, `redirect_uri`, `state`, `scope` (space separated), `code_challenge`, `code_challenge_method=S256`,
    `allow_signup=true` (form-encoded query). Scope: `read:user user:email`, plus `read:org` (appended) when `allowedOrganizations` is not empty.
29. Token: `POST <baseUrl>/login/oauth/access_token`, `Content-Type: application/x-www-form-urlencoded`, `Accept: application/json`, `User-Agent: qodalis-cli-server`, fields
    `client_id`, `client_secret`, `code`, `redirect_uri`, `code_verifier`. Failure (non-2xx, an `error` field, no `access_token`) → `provider_error`. A request that cannot be made or times
    out (`timeoutMs`, 10 s) → `provider_error`.
30. Profile: `GET <apiUrl>/user` with `Authorization: Bearer`, `Accept: application/vnd.github+json`, `X-GitHub-Api-Version: 2022-11-28`, `User-Agent: qodalis-cli-server`; non-2xx or no
    `id` → `provider_error`. `subject` = `String(id)`; `login`; `name`; `avatarUrl` when https. Email: `GET <apiUrl>/user/emails`; the entry with `primary` and `verified` both true,
    lower-cased; any non-2xx answer or no such entry = no email (never a failure).
31. Organizations (when `allowedOrganizations` is not empty): `GET <apiUrl>/user/orgs?per_page=100&page=n` (up to 5 pages, stopping at a short page); non-2xx → `provider_error`; the person must be in
    one of the organizations (case-insensitive logins), else `IdentityProviderError("not_allowed")`. Checked before the email call.
32. A provider without `clientId` and `clientSecret` is not configured; `enabled` false (setting) hides it. The provider takes the setting values live (a change applies at once).

**Terminal**

33. `identity` (module `identity`, icon 🪪) runs `providers` when given no sub-command. `providers`: table Id, Title, Configured (`yes`/`no`), Enabled; `links [--user <name>]`: key/values `User`, `Password` (`set` / `not set`), then a table Provider, Login, Email, Linked, Last used
    (`YYYY-MM-DD HH:mm` UTC) or the line `No linked accounts.`; `unlink <provider> [--user <name>]`: `Unlinked <provider> from <user>.`; errors are `Error: <text>`, exit code 1. Another user needs `users:read` (links) or `users:update` (unlink, and the users routes' "can act on" rule, A3): `forbidden:
    missing permission <name>`; an unknown user `user not found: <name>`; `--user` naming yourself is the same as none; without a signed-in caller `--user` is required (`sign in first, or name a user with --user`); every permission is granted only when the server is unprotected (A9), else `sign in first`. Your own unlink needs a session (an API token: `Error: API tokens cannot change sign-in methods`, A1). The own-unlink last-method rule applies as in 4.4.

**Users plugin**

34. Names added: `authService.createSessionFor(userId, metadata?, details?)` (404 unknown user, 403 `account disabled`; audit `login` with `details`, default `Login successful`), `hasPassword(userId)`, `setSignInPolicy(fn | undefined)` where
    `fn(user, "password")` returns nothing or `{ code, message, status? }`, `UsersPluginResult.externalAuth` and `.options`; `login` and `createSessionFor` share one session-opening routine.

**Sign-in guard answers**

35. On the identity routes the users sign-in guard's answers carry `code` too: 401 `{ "error": "unauthorized", "code": "unauthorized" }`, 403 `{ "error": "<the guard's text>", "code": "forbidden" }` (a password change required, a host token, ...), 5xx `{ "error": "internal server error", "code": "internal_error" }`, any other status `code` `bad_request`. A body that already has a `code` is left alone. (The permission refusals of the admin routes are 403 `forbidden: missing permission <name>`, code `forbidden`, as in 6.)

## 13. Review amendments (2026-12-23; these override sections 4 and 12 where they differ)

From the security review of the Node implementation. All three servers and the Console implement them.

**A1. API tokens never change sign-in methods.** `POST /link-intents`, `POST /links/confirm` (A2) and the caller's own
`DELETE /links/{provider}` accept a **session only**: a caller signed in with an API token (any kind, any scope) gets 403
`{ "error": "API tokens cannot change sign-in methods", "code": "forbidden" }`. `GET /links` and the administrator routes still
accept tokens with the permissions. (Replaces "a session or an API token" in 12.6 for these routes.)

**A2. Linking is confirmed by the signed-in Console; the callback never writes a link.** This closes login CSRF in link mode
and removes all per-process state.
- `POST /link-intents` answers a **sealed** intent: `v1.` + base64url of AES-256-GCM (same construction as the attempt cookie,
  12.9/12.10, additional data = the ASCII string `qcli_identity_intent`) over JSON `{ "userId", "provider", "exp" }`
  (120 s). Nothing is kept in memory; an intent is no longer single use (harmless, see below). `/start?mode=link` opens it:
  undecryptable, expired or for another provider is 400 `invalid_intent`.
- `/callback` in link mode runs every check of 12.18 (user exists and is enabled, `already_linked`, `provider_already_linked`)
  but does **not** add the link. It redirects to `returnTo` with the query parameters `identity=confirm`, `provider=<id>` and
  `code=<sealed>`, where the code is sealed the same way (additional data `qcli_identity_link`) over JSON
  `{ "userId", "provider", "subject", "login"?, "email"?, "exp" }` (120 s). Failures redirect with `identityError` as before.
- `POST /links/confirm` (session only, A1; body `{ "code": "<sealed>" }`): 400 `invalid_code` ("the link confirmation is
  missing, expired or invalid") when the code does not open or is expired; 403 `forbidden` ("this link was started by another
  account") when its `userId` is not the caller's id; then the checks of 12.18 again and the link is added (the same subject
  again refreshes it): 200 with the link as in `GET /links` (`{ "link": { ... } }`). Conflicts are 409 with the codes
  `already_linked` / `provider_already_linked` ("this <title> account is already linked to another user" / "this account
  already has a <title> account linked: unlink it first"). 10 a minute per user. Audit `identity.link` here, not in the callback.
- Why it is safe without single use: only a session whose user id equals the sealed `userId` can confirm, and the code names
  one provider subject; replaying an intent or a code can only repeat the same link for the same account.
- The Console: on return with `identity=confirm` it posts the code, then shows "<Title> linked" or the error, and removes the
  parameters from the address bar (before the request, so a reload does not repeat it).

**A3. Administrator unlink respects "can act on".** `DELETE /users/{id}/links/{provider}` and `identity unlink --user` also
apply the users plugin's rule for changing another user (a caller who lacks the target's permissions is refused as the users
routes refuse it: same status and text).

**A4. A user without a password may set one.** In the users plugin, a user changing their **own** password with a session
needs no `currentPassword` while they have none (`hasPassword` false). Everything else about that route is unchanged. Console:
the Account page's password form hides "Current password" and is titled "Set a password" when `hasPassword` is false.

**A5. `returnTo`.** Additionally invalid: a path under `/api/` (case-insensitive, also `/api` itself), so a token fragment can
never travel to an API route. Validation uses an explicit grammar, not the platform's URL parser: a root-relative value is `/`
followed by anything that passes the character rules of 12.14 and does not start with `//`; an absolute value is matched as
`^(https?)://([^/?#@\\]+)(?::(\d{1,5}))?([/?#].*)?$` with host and scheme lower-cased, the default port dropped and the origin compared
to the allow-list. Query editing (12.15) removes only parameters named exactly `identityError`, `provider`, `identity`, `code`
(names compared as written; never by object-property lookup). Every server runs the shared vectors of A10.

**A6. Placeholder email** of a sign-up without a usable verified email: `<name>@<provider id>.users.invalid` (replaces
`<name>@users.noreply.<provider>` in 12.20, also in the name-uniqueness check).

**A7. Unlinking the last method is atomic.** The last-method rule and the delete happen in one step (database stores: one
statement or a transaction that re-counts; memory: synchronously), so two concurrent unlinks cannot both succeed.

**A8. Sign-up rollback** removes the user through the users plugin's own delete (audit entry and event), not the store.

**A9. Portability notes (replace the corresponding parts of 12).**
- 12.5: whether a name nobody registered answers 401 or 404 on a protected server is **not binding**; a server may simply make
  every `GET /{provider}/start|callback` public and answer 404 `unknown_provider`.
- 12.9: the sealed values (cookie, intent, link code) are read only by the server that made them, so the JSON serialization
  (key order, whitespace) is not binding; the envelope (`v1.`, AES-256-GCM, HKDF of 12.10, the additional data strings) is.
- 12.10: without a `secret`, a random per-process key is used and one warning is logged at start: `[identity] no secret is set:
  sign-in attempts only survive within this process; set the identity secret when the server runs as several processes`.
- 12.33: "every permission without a signed-in caller" applies only when the server is unprotected (no users sign-in in
  front of commands), decided from the server's configuration, never from the absence of a caller in the current context.
- READMEs: rate limits are per process; `allowedOrganizations` fails closed for organizations that restrict OAuth app access
  until the app is approved there.

**A10. Shared vectors.** `docs/superpowers/specs/2026-12-23-identity-vectors.json` (written by the Node implementation):
`returnTo` cases (`{ value, allowedOrigins, valid }`), query-editing cases (`{ returnTo, params, result }`) including names
such as `constructor`, `__proto__`, `toString`, and sign-up name cases (`{ login, email, taken, name }`). Every server's tests
run all of them.

**A11. Tests added everywhere:** an API token refused on `/link-intents`, `/links/confirm` and own unlink; a link confirmed
by another account refused; a callback in link mode writes nothing; administrator unlink of a more privileged user refused;
a passwordless user sets a password; concurrent unlinks; the vectors of A10.

**Review amendments** (section 13) change these decisions: 5, 6, 9, 10, 18, 20 (placeholder address, rollback), 22, 23, 26 and 33 above were edited in place; the vectors of A10 are in `docs/superpowers/specs/2026-12-23-identity-vectors.json` (Node keeps a copy in `plugins/identity/test/fixtures/`).

36. returnTo grammar details Node adds to A5 (all in the vectors): the absolute address's host group excludes `:` (the port is its own group, 1-65535, default port dropped when the origin is compared), the scheme and host are
    case-insensitive, `allowedReturnOrigins` entries go through the same normalization (a path in an entry is ignored), a path with a `.` or `..` segment (also written `%2e`) is invalid, and the `/api` rule applies to absolute addresses too.

## 14. Second review amendments (2026-12-24; ports review, all three servers unless noted)

**A12. The administrator routes on the caller's own account are the own routes.** `DELETE /users/{id}/links/{provider}`
and `identity unlink --user <self>` where the target is the caller behave exactly as the caller's own unlink: session only
(A1's 403 for an API token) and the last-method rule (409 `last_sign_in_method`). `GET /users/{id}/links` on oneself is
unchanged. Test: an administrator's API token cannot remove its own account's link; a passwordless administrator cannot
remove their last link through the administrator route.

**A13. A link whose user no longer exists never blocks.** In the link conflict check (callback and confirm), when the link
(provider, subject) belongs to a user that no longer exists, remove that user's links and continue as if there were none.
Stores without a cascading foreign key (memory everywhere, .NET EF) also remove a user's links when the users plugin
reports the user deleted (its delete event), where the platform has such an event.

**A14. Redirect `Location` is ASCII.** Before a redirect is sent, every character above U+007F in the target is
percent-encoded as UTF-8 (existing `%XX` left alone); nothing else changes. The shared vectors gain query-editing cases with
non-ASCII values (`/qcli/admin/?q=café` -> `.../?q=caf%C3%A9&identityError=...`), added by Node; every server runs them
through its real redirect code path.

**A15. Request origin behind proxies.** When `publicUrl` is not set, the forwarded scheme and host are taken with the same
hop rule the users plugin uses for the client address (the entry `trustProxy` hops from the right), not the leftmost entry.
READMEs: set `publicUrl` in production.

**A16 (.NET only, wire parity with Node).** `POST /link-intents` and `/links/confirm`: an empty or whitespace body is `{}`
(so `invalid_provider` / `invalid_code`), a body over the limit is 413; a users 404 without a code maps to `bad_request`;
the terminal's API-token refusal applies only to the own unlink (after the subject is resolved); the fallback cookie clear
carries `Secure` on https; the rate limiter caps its tracked keys (10 000, like Python).

**A17 (all servers). An oversize JSON body on the identity routes** (`POST /link-intents` over 4 kB, `POST /links/confirm` over 8 kB) is 413 `{ "error": "request body too large", "code": "payload_too_large" }`.
