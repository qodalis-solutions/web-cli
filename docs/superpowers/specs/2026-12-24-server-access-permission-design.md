# Users plugin: a permission to use the server at all (`serverAccessPermission`)

Status: contract, 2026-12-24. All three servers. Driver: the Plugin store's publishers (cli-marketplace#14) are users of
the store's CLI server but must not read anything of it; today a signed-in user without any permission can still read
the routes that need none (commands list, version, capabilities, permission catalog, group names).

## Option

Users plugin option `serverAccessPermission` (Node `setServerAccessPermission(name)`, Python
`server_access_permission=`, .NET `ServerAccessPermission`): a permission name, default **none** (today's behaviour,
nothing changes). Also a setting of the `users` config provider (`serverAccessPermission`, string, empty = none,
`requiresRestart: false`).

## Rule

When it is set, a **signed-in** caller (session or API token of kind `cli`) who does not hold that permission (through
their groups; `*` holds everything; permission aliases apply as everywhere) is refused on **every route and socket the
server's gate protects**, with 403 `{ "error": "forbidden: this account cannot use this server", "code": "server_access" }`
(WebSockets: closed the way a missing permission closes them today), **except the self-service routes**:

- `GET /api/v1/qcli/auth/me` (answers as today; the body gains `"serverAccess": false` for such a caller, `true` otherwise;
  the field is present only when the option is set)
- sign-out: `DELETE /api/v1/qcli/sessions/current`
- the caller's own password change (`PUT /api/v1/qcli/users/{own id}/password`)
- the caller's own API tokens (`GET/POST/DELETE /api/v1/qcli/tokens...`), unchanged rules otherwise
- the identity plugin's signed-in routes for the caller's own account (`/api/v1/qcli/identity/links`,
  `/link-intents`, `/links/confirm`, `DELETE /links/{provider}`)
- routes a host or plugin registers as **self-service** through a new registration call next to the existing
  public-route registration (Node `addSelfServiceRoute(method, path)` on the mountable plugin / server builder, the
  platform equivalents elsewhere): exact method and path (or the platform's existing prefix form), still requiring sign-in.

Not affected: public routes (no sign-in), `host` tokens (they never reach CLI routes anyway), guards a host uses on its
own routes outside the CLI server (`requireAuth`, `requirePermission`, `requireHostToken` keep their meaning: they do not
apply the rule; a host that wants it checks the permission itself).

Order of checks for a protected route: authentication (401) → password change required (as today) → **server access
(403 `server_access`)** → the route's own permission (403 as today).

The terminal over HTTP (`/execute`), MCP, the events/logs/shell sockets, the Console's routes, the admin plugin's pages
and every plugin's API are behind the gate and therefore covered without changes of their own.

## Console

When `/auth/me` answers `"serverAccess": false`, the Console shows a full-page message instead of its shell:
"This account cannot use this server's Console." with the account name, a "Sign out" button and, when identity links
exist, nothing else. No navigation, no terminal. All 11 languages.

## Tests (each server)

Option unset: nothing changes (existing suites). Option set: a user without the permission gets 403 `server_access` on
commands list, version, capabilities, permissions, groups, execute, a plugin route (jobs or docs), MCP and a socket; the
self-service routes work; a registered self-service route works and still needs sign-in; `auth/me` carries the field; a
user with the permission, and a member of `admin`, are unaffected; an API token of such a user is refused the same way;
password-change-required still wins over it; the setting can be changed at run time.

## Plugin store

`serverAccessPermission: "admin:access"` (moderators are in `admin`). A publisher's session or token is then refused by
every CLI server route except the self-service ones; the store's own `/me/*` and submissions routes live in the outer app
and are unaffected.

## Binding decisions (Node reference implementation, 2026-12-24; Python and .NET follow these)

1. **Texts.** Message exactly `forbidden: this account cannot use this server`, code exactly `server_access`; HTTP body
   `{ "error": "<message>", "code": "server_access" }`, status 403. The same body wherever a route answers it (gate, users
   plugin's own routes, MCP, plugin routes).
2. **Option value** (**see R7**: members of `admin` always pass; the config API refuses a value the caller lacks). A trimmed permission name; empty or whitespace = none. It is only a name (no check against the
   catalog). Read on **every request** (so the `users` setting takes effect on the next request; open HTTP calls are not
   affected). Held through `*`, groups, `admin`, and permission aliases (`equivalentCliPermissions`) as everywhere.
3. **Where it is checked.** (a) the server's auth gate, for every route it authenticates, right after authentication
   succeeded (password-change-required is thrown by authentication itself, so it wins) and **before** the route's own
   permission; (b) the users plugin's own routes (sessions, users, groups, tokens, permissions, link: the gate does not
   authenticate these, the plugin's middleware does) in that middleware, same order (password change → server access →
   route permission); (c) the socket upgrades (**see R3**: only a protected server applies any of it). Public routes and public prefixes are never checked. Host guards
   (`requireAuth`, `requirePermission`, `requireHostToken`) never apply it. Only a **protected** server (`protectServer`)
   applies the rule.
4. **Self-service on the users plugin's own routes** (exact, after normalising case/trailing slash): `DELETE /sessions/current`;
   `PUT /users/{id}/password` (the controller still checks that `{id}` is the caller); `GET`, `POST` on `/tokens`, `DELETE /tokens/{id}`
   (any method on `/tokens` and `/tokens/*`; **see R1**: own account and own tokens only, enforced in the controllers). Everything else of the plugin is refused, **including `GET /sessions/current`,
   `POST /sessions/ws-ticket`, `GET /users/{id}`, groups, permissions, `link/*`**. Signing in (`POST /sessions`) is public and
   unchanged: a user without access can sign in (they need a session to see `serverAccess:false`), they just cannot do anything.
5. **Self-service on the gate's routes.** Built-in: `GET /api/v1/qcli/auth/me` (and `HEAD`). Registered: an entry is
   `"METHOD /path"` with the exact upper-case method; a path ending in `/*` is a prefix (the path itself and everything
   below it, on a segment boundary), for that method only. Normalised like public routes (lower-case compare, single slashes,
   no trailing slash). Node: `MountablePlugin.selfServiceRoutes?: string[]` (entries under the plugin's own mount, otherwise
   startup fails with `invalid self-service route: <entry>`) and `builder.addSelfServiceRoute(method, path)` for the host (any
   path, no validation beyond a leading `/`). Self-service never opens a route without sign-in and never skips the route's
   own permission; it only skips the server-access check.
6. **Identity plugin** declares: `GET /api/v1/qcli/identity/links`, `POST /identity/link-intents`, `POST /identity/links/confirm`,
   `DELETE /identity/links/*`. Not the admin ones (`/identity/users/...`).
7. **`/auth/me`** (**see R2**: also in external mode) is the Console admin plugin's route (`GET /api/v1/qcli/auth/me`, needs `admin:access` today). With the option set,
   a signed-in caller **without server access** gets **200** from it even without `admin:access`, body
   `{ username, authenticatedAt, serverAccess: false }`; a caller **with** access gets the normal body plus
   `serverAccess: true` (and still 403 `missing permission admin:access` as today when they lack that). Option unset: no
   `serverAccess` field, nothing changes. (Port note: if `auth/me` lives elsewhere on your platform, same rule.)
8. **Sockets** (**see R6**: events and logs are re-checked too). `events` and `logs` upgrades: refused with the bare HTTP 403 (as a missing permission today). Shell and plugin
   sockets (accept, then close): close code **4403**, reason `forbidden: this account cannot use this server`. Open sockets are
   re-checked where permissions are re-checked today (shell interval, plugin sockets' watch): a user who loses access is closed
   with 4401 `permission removed`.
9. **MCP, `/execute`, Console and plugin API routes** are plain gate routes: the HTTP 403 body above, nothing special.
10. **Config setting.** Provider `users`, its **own section `serverAccess`** (title "Server access"; the existing `access` section
    stays read-only facts, and an existing test asserts it is read-only), key `serverAccessPermission`, label "Server access
    permission", description "Signed-in accounts without this permission can only sign out, change their password and manage
    their own tokens; empty: every account can use the server", type `string`, default = the code option (or empty),
    `requiresRestart: false`, mutable. Empty string clears it.
11. **Tests names** (suggested): one `server-access-permission` suite per server covering the Tests section of the contract.
12. **Public GETs stay public.** `version` and `capabilities` (and `/health`, `/api/qcli/versions`) are public GET routes of the
    gate: no sign-in is asked, so no server-access check either, signed in or not (an anonymous caller reads them too). The
    contract's test list names "version, capabilities": test them as **unchanged (200)**, not as refused. The refused list is:
    commands list, permissions, groups, `sessions/current`, `sessions/ws-ticket`, execute, a plugin route (jobs), MCP.
13. **Sockets are tested with a ticket issued before the option is set** (a ticket cannot be issued to an account without
    access: `POST /sessions/ws-ticket` is refused), then switch the option on at run time and open the socket.
14. **Test hints (Node).** Token creation answers `{ token, apiToken: { id, ... } }`; an admin's password reset
    (`PUT /users/{id}/password` with `{ password }`) leaves `mustChangePassword` set, which is the way to test the order of checks.

## Review amendments (2026-12-24; override the text and decisions above where they differ; all three servers unless noted)

**R1. Self-service means the caller's own things.** For a caller without server access: `PUT /users/{id}/password` is
self-service only when `{id}` **resolves to the caller's own account** (compare the resolved target's id with the caller's
id; never a name-equals-id shortcut); on the tokens routes only the caller's own tokens: `GET /tokens` ignores/refuses
`all=true` (403 `server_access`), `DELETE /tokens/{id}` of someone else's token is 403 `server_access`, whatever other
permissions the caller holds. (Replaces decision 4's assumption that the controller limits the password route to the caller.)

**R2. `serverAccess` on `/auth/me` in every sign-in mode**, including external/host sign-in (Node: `authenticateRequest`
carries it as `authenticateToken` does).

**R3. Only a protected server applies the rule, everywhere.** The gate, the users plugin's own routes, the shell, plugin
sockets, events/logs and the `/auth/me` field all check "the server is protected" first; an unprotected server behaves as if
the option were unset (no refusals, no field).

**R4. Optional identity on public prefixes.** Where a public route accepts an optional signed-in caller (the gate's optional
authentication), a caller without server access is treated as **anonymous** (no identity passed to the plugin).

**R5. Host tokens are never subject to the rule** (Python refused them on host `/api` routes: fixed). READMEs: host routes
mounted on the CLI app under the gate are refused for accounts without access like any other route; a `cli` token scoped
without the access permission is refused everywhere once the option is on.

**R6. Open events and logs sockets are re-checked** like shell and plugin sockets: closed with 4401 `permission removed`
when the account loses server access (same interval the other sockets use).

**R7. No lock-out.** Members of the group `admin` (case-insensitive) always have server access, explicitly, independent of
that group's permissions or of the group store; so does `*`. Setting `serverAccessPermission` through the config API is
refused with 400 `invalid_value` ("you do not hold this permission yourself") when the caller does not hold the new value
(an empty value is always accepted).

**R8. Plugin self-service entries stay inside the plugin** (.NET: `AddSelfServiceRoute` used by a plugin must be under that
plugin's own paths; a wildcard-only or core path is rejected at startup, as Node does). The host's own registration keeps
accepting any path.

**R9. Wire parity.** The setting's section is `serverAccess` on every server (Python had it under `access`). `HEAD
/auth/me` is answered like `GET` without a body on every server. Events/logs upgrade refusals are a bare 403 (no body) on
every server.

**R10. Console framing.** The admin plugin sends `Content-Security-Policy: frame-ancestors 'self'` and
`X-Frame-Options: SAMEORIGIN` on everything under `/qcli/admin` (pages and assets); option `allowFraming` (list of origins,
default none) replaces `'self'` with `'self' <origins>` and drops `X-Frame-Options` when set.

**R11. Tests added:** R1 (another user's password and tokens with `users:update` / `tokens:*` but no access), R2, R3
(unprotected server: nothing applied, no field), R4, R5 (a host token on a host route), R6, R7 (admin member passes with a
permission nobody holds; setting a value the caller lacks is refused), R8, R9, R10, and the shell socket (4403 at upgrade,
4401 on loss) on every server.

Node notes (implemented 2026-12-24): the config-API refusal is Node's usual 400 `{ error: 'validation failed', errors: { serverAccessPermission:
'you do not hold this permission yourself' } }` (the `invalid_value` wording of R7 maps to that shape); `CliServerAuthContext.serverAccess`
carries the provider's verdict (admin members included) and `hasServerAccess` prefers it; `CliAdminBuilder.setAllowFraming(origins)`.

**R7 note (after Node).** The refusal of a value the caller does not hold uses each server's usual config-validation answer
(Node: 400 with `errors.serverAccessPermission` set to "you do not hold this permission yourself"), not a new error code.
