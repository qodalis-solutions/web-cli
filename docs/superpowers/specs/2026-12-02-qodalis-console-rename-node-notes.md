# Qodalis Console rename: Node server notes (porting brief for Python and .NET)

Reference implementation: cli-server-node, branch `feature/plugin-dependencies`, commits `5445615`..`416895e`
(abstractions, core, plugins, config provider aliases, admin, tests, compat tests, CI, docs, changelog). Contract:
`2026-12-02-qodalis-console-rename-design.md`. Verified: abstractions + every plugin + core build, CI typecheck
(`tsc -p tsconfig.typecheck.json`), `npm test` 2447 passed / 57 skipped / 0 failed.

## 1. Rename map as implemented

Old names stay as `@deprecated` aliases (TS: `export const Old = New` + `export type Old = New` for classes) unless
"no alias" is said.

### Abstractions (`@qodalis/cli-server-abstractions`)

| Old | New |
|---|---|
| `dashboard-extension.ts`, `dashboard-module.ts` | `console-extension.ts`, `console-module.ts` (no shim files in Node; Python keeps shim modules per the spec) |
| `CliDashboardExtension`, `DASHBOARD_EXTENSION_GROUPS`, `validateDashboardExtension` | `CliConsoleExtension`, `CONSOLE_EXTENSION_GROUPS`, `validateConsoleExtension` |
| `CliDashboardModulePage`, `CliDashboardModuleInfo`, `DASHBOARD_MODULES_PREFIX` | `CliConsoleModulePage`, `CliConsoleModuleInfo`, `CONSOLE_MODULES_PREFIX` |
| `dashboardModulePage`, `resolveDashboardModulePage`, `dashboardModuleIdentity` | `consoleModulePage`, `resolveConsoleModulePage`, `consoleModuleIdentity` |
| `findDashboardModule(dir, pkg, req)` | `findConsoleModule(dir, pkg \| pkgs[], req, folder = 'console')`. The old name is a **function**, not a plain alias: `findConsoleModule(dir, pkg, req, 'dashboard')`, so third-party plugins that copy into `dashboard/` keep working |
| (new) | `CONSOLE_MODULE_PACKAGE_PREFIX` (`@qodalis/console-module-`), `LEGACY_CONSOLE_MODULE_PACKAGE_PREFIX` (`@qodalis/cli-dashboard-module-`), `officialConsoleModuleId(name)` (either family -> id), `consoleModulePackageNames(id)` (`[new, old]`) |
| (new) | `CONSOLE_INSTALL_PERMISSION = 'console:install'`, `DASHBOARD_INSTALL_PERMISSION = 'dashboard:install'` (old value kept) |
| (new) | `canonicalCliPermission`, `equivalentCliPermissions`, `withCliPermissionAliases` (`permission-aliases.ts`) |
| `CliPluginBuilder.addDashboardExtension` | `addConsoleExtension`; the interface declares **both** members |
| `CliUpdatesResult.dashboardPlugins` | `consolePlugins`; both declared (same list) |
| (new) | `ICliConfigProvider.aliases?: readonly string[]` |

### Core (`@qodalis/cli-server-node`)

| Old | New |
|---|---|
| `CliBuilder.addDashboardExtension`, `removeDashboardExtension`, `dashboardExtensions`, `setDashboardModuleDir`, `dashboardModuleDir` | `addConsoleExtension`, `removeConsoleExtension`, `consoleExtensions`, `setConsoleModuleDir`, `consoleModuleDir` (old methods delegate) |
| `MountablePlugin.dashboardPrefix`, `dashboardRouter`, `dashboardExtensions`, `dashboardPages` | `consolePrefix`, `consoleRouter`, `consoleExtensions`, `consolePages`; old members stay declared and `mountPlugin` reads `new ?? old` |
| `CliServerPermissions.DashboardInstall` (`'dashboard:install'`) | `ConsoleInstall` (`'console:install'`); `DashboardInstall` keeps its old value |
| (new) | `authHasPermission(auth, ctx, permission)`, exported from the package |
| catalog `dashboard:install` | `console:install` only ("Install, update and remove Console plugins from the marketplace (dashboard:install, its old name, is the same)") |
| `ANONYMOUS_ADMIN_PERMISSIONS` | holds `console:install` **and** `dashboard:install` |

### Admin plugin

| Old | New |
|---|---|
| `services/dashboard-marketplace.ts`, `dashboard-plugin-config.ts`, `dashboard-dir.ts`, `controllers/dashboard-marketplace-controller.ts` | `console-marketplace.ts`, `console-plugin-config.ts`, `console-dir.ts`, `console-marketplace-controller.ts` |
| `DashboardMarketplace*`, `DashboardInstallPolicy`, `DashboardExtensionHost`, `DashboardPlugin*`, `InstalledDashboardPlugin*`, `MarketplaceDashboard*`, `DashboardPluginsConfigProvider`, `createDashboardMarketplaceController`, `resolveDashboardDir` | `Console*` equivalents (all aliased) |
| `DASHBOARD_API_VERSION`, `DASHBOARD_PLUGIN_MAX_FILE_BYTES`, `DEFAULT_DASHBOARD_PLUGIN_CDNS`, `DASHBOARD_PLUGIN_CONFIG_*` | `CONSOLE_*` (aliased, same values) |
| `compareDashboardPluginVersions`, `dashboardPluginDirName`, `dashboardPluginId`, `isValidDashboardPlugin{Name,Version}`, `parseDashboardPluginConfig`, `validateDashboardPluginConfigValues` | `console*` (aliased) |
| `DASHBOARD_EXTENSIONS_CHANGED_EVENT` | `CONSOLE_EXTENSIONS_CHANGED_EVENT = 'console:extensions-changed'`; **old constant keeps `'dashboard:extensions-changed'`** (= `LEGACY_CONSOLE_EXTENSIONS_CHANGED_EVENT`) |
| `DASHBOARD_PLUGINS_CONFIG_PROVIDER_ID` | `CONSOLE_PLUGINS_CONFIG_PROVIDER_ID = 'console-plugins'`; **old constant keeps `'dashboard-plugins'`** (= `LEGACY_CONSOLE_PLUGINS_CONFIG_PROVIDER_ID`) |
| `DASHBOARD_INSTALL_PERMISSION` | `CONSOLE_INSTALL_PERMISSION`; **old keeps `'dashboard:install'`** (equivalent) |
| `DEFAULT_DASHBOARD_PLUGINS_DIR` | `DEFAULT_CONSOLE_PLUGINS_DIR = qcli-data/console-plugins`; the old constant names the old folder |
| (new) | `CONSOLE_PLUGINS_FOLDER`, `LEGACY_CONSOLE_PLUGINS_FOLDER`, `resolveConsolePluginsDir`, `isConsolePluginKind`, `sameConsolePlugin` |
| `CliAdminBuilder.setDashboardDir` | `setConsoleDir` (old delegates) |
| result `dashboardPrefix`, `dashboardRouter` | `consolePrefix`, `consoleRouter`; result carries both (same values) |
| `UpdateCheckerDeps.dashboard` | `console` (old still read) |
| `AdminDashboard*Processor` | `AdminConsole*Processor` (internal, no alias) |

### Plugins with Console pages

| Old | New |
|---|---|
| `<plugin>/dashboard-page.ts` | `console-page.ts` |
| `JOBS_/AUDIT_/USERS_/TOKENS_/ACCOUNT_/DATABASES_/FILESYSTEM_/DATA_EXPLORER_DASHBOARD_MODULE` | `*_CONSOLE_MODULE` |
| `jobsDashboardPage`, `auditDashboardPage`, `tokensDashboardPage`, `usersDashboardPages`, `databasesDashboardPage`, `filesystemDashboardPage`, `dataExplorerDashboardPage` | `*ConsolePage(s)` |
| `DATABASES_DASHBOARD_PREFIX` | `DATABASES_CONSOLE_PREFIX` |
| `setDashboardDir` (jobs, audit, databases, users), `setUsersDashboardDir` | `setConsoleDir`, `setUsersConsoleDir` |
| result `dashboardPages` | `consolePages`; results carry both (same array). The users plugin reads the audit plugin's `consolePages ?? dashboardPages` |

### Internal (no alias)

`scripts/copy-dashboard.js` -> `copy-console.js`, npm script `copy-dashboard` -> `copy-console` (prebuild,
prepublishOnly), folders `dashboard/` -> `console/`, `dashboard-users/` -> `console-users/` (package.json `files`,
`.gitignore`, CI publish job, demo Dockerfile). The npm pin `@qodalis/cli-server-dashboard` in
`plugins/admin/package.json`, lockfiles and the CI `npm install` of `@qodalis/cli-dashboard-module-*` keep the old names
(spec section 4).

## 2. Compatibility mechanisms: exact behaviour

### Permission equivalence

- `packages/abstractions/src/permission-aliases.ts`: resource map `{ dashboard: 'console' }` (any action, so
  `dashboard:*` = `console:*`).
- `canonicalCliPermission(p)`: trim, lower case, replace an old resource by the new one.
- `cliPermissionMatches(granted, required)` (abstractions) and the users plugin's own `permissionMatches` compare the
  canonical forms. Covers users' groups, API token scopes, `hasCliPermission` (admin controllers, config service).
- `equivalentCliPermissions(p)`: every name, given one first (`console:install` -> `[console:install, dashboard:install]`).
- Core `authHasPermission(auth, ctx, p)` (`src/auth/cli-server-auth.ts`): `equivalentCliPermissions(p).some(q =>
  auth.hasPermission(ctx, q))`, so a host adapter matching names exactly still passes. Used at: the route gate
  (`cli-server-auth-gate.ts`, including processor `requiredPermissions` and sub-command aliases), the MCP tool filter,
  WebSocket upgrade, event-socket audiences, the config context `hasPermission` (two places in `create-cli-server.ts`),
  and the MCP config provider.
- `withCliPermissionAliases(list)` appends the canonical name of every old-named entry (`dashboard:install` -> adds
  `console:install`, `dashboard:*` -> adds `console:*`). Applied in the users plugin's `getEffectivePermissions` and
  `scopePermissions`, so sessions (`GET /sessions/current`), login responses and token contexts list
  `console:install` for holders of either.
- Catalog lists only `console:install`; 403 text is `forbidden: missing permission console:install`.
- `ANONYMOUS_ADMIN_PERMISSIONS` contains both names.

### Routes

- One controller instance mounted twice: `router.use('/console/marketplace', authMiddleware, r)` and
  `router.use('/dashboard/marketplace', authMiddleware, r)`.
- `router.get(['/console/extensions', '/dashboard/extensions'], authMiddleware, ...)`.
- `routePermissions` has two identical entries: `/api/v1/qcli/console/marketplace` and
  `/api/v1/qcli/dashboard/marketplace` (`read: admin:access`, `write: console:install`). Same 401/403 on both (tested).
- `GET /` of the marketplace answers `{ marketplaceUrl, install, consoleApi: 1, dashboardApi: 1 }`.

### Events and audit

- `ConsoleMarketplace.changed()` publishes `console:extensions-changed` then, immediately after (synchronously, back
  to back), `dashboard:extensions-changed` with the same payload `{ action, name, version, id, previousVersion? }`,
  audience `admin:access`.
- Audit events are `console.plugin.install|update|remove`.

### Config provider

- `ConsolePluginsConfigProvider`: `id 'console-plugins'`, `aliases ['dashboard-plugins']`, title `Console plugins`,
  description `Settings of the Console plugins installed from the marketplace`.
- Core `CliConfigRegistry` (generic): `find(id)` matches the id, else an alias; `add` refuses an id or alias already
  taken; store resolution is the host's store for the id, else for an alias, else the provider's own, else the default.
  So `GET/PATCH /api/v1/qcli/config/dashboard-plugins[/<section>]`, `config get|set|reset dashboard-plugins...` and the
  MCP config tools all work; views, audit and `config:changed` carry `console-plugins`.
- Value copy, in the provider's `stored(section)`: when the section under `console-plugins` has `version 0` and no
  values, read `('dashboard-plugins', section)` from the same store; when that has values, write them with
  `write('console-plugins', section, values, expectedVersion 0)` and log
  `[qcli-admin] copied the settings of Console plugin <section> from dashboard-plugins to console-plugins`. The old
  values are left. Checked once per section per attached store. `attachStore` runs it for every section known at that
  time (the installed plugins at start; the registry's `ready()` awaits it); sections added later are copied on first
  read. A store error logs a warning (`could not copy the settings of Console plugin <id> from dashboard-plugins: ...`)
  and is retried on the next read. The version-0 condition means a value reset under the new id is never re-copied.

### Data folder

`resolveConsolePluginsDir(dataDir, log)`:
- `<dataDir>/console-plugins` exists, or `<dataDir>/dashboard-plugins` does not -> the new path (nothing created).
- Only the old folder -> `renameSync(old, new)`, log `[qcli-admin] moved the Console plugins folder <old> to <new>`.
- Rename fails -> warn `[qcli-admin] could not move the Console plugins folder <old> to <new>, using it where it is: <err>`
  and use the old folder (installed plugins stay loaded).
- Called by the admin builder unless `setMarketplace({ dir })` is given (an explicit dir is used as given, even one named
  `dashboard-plugins`). A `ConsoleMarketplace` built without `dir` calls it on `./qcli-data`. `installed.json` unchanged.

### Official module packages

- Regex `^@qodalis/(?:console-module-|cli-dashboard-module-)([a-z0-9][a-z0-9-]{0,39})$` (`officialConsoleModuleId`).
- `consolePluginId(name, extensionId)`: official id from either family; else `extension.id`; else the unscoped name
  with `console-module-` / `console-plugin-`, then `cli-dashboard-(module-|plugin-)?` stripped.
- `findConsoleModule` with an official name of either family tries `@qodalis/console-module-<id>`, then
  `@qodalis/cli-dashboard-module-<id>`.
- `consoleModuleIdentity`: the banner `/*! <package> <version> */` of `extension.js` (any package name, so
  `/*! @qodalis/console-module-<id> <v> */` in an old-named npm package is read as the new name); fallback package.json
  must match `console-module-|cli-dashboard-`.
- `sameConsolePlugin(a, b)`: equal names, or the same official id. Used by `recordOf` (exact name first, then
  equivalent) and `addedInCode` (a page added in code whose `package` is either name).
- `fetchPlugin(name)`: accepts an answer whose `name` differs when its `aliases` contains the asked name and both are
  the same official module.
- Renamed record = installed record name != marketplace entry name. `annotate()`, `installed({ checkUpdates })` and the
  update checker (including `refreshInstalled`) count it as an update when latest >= installed (not only >).
- `updatePlugin(name)`: finds the record by either name, resolves via the record's name, installs `plugin.name` (the new
  package) under the same page id, saves, then removes the whole old package folder (`<dir>/@qodalis+cli-dashboard-module-<id>`).
- Installing the new name while the old one is installed: 409 `already installed: <recorded name>@<version>`.
- Console SPA lookup (`resolveConsoleDir`): explicit dir; sibling `../../../qodalis-console/dist`, then
  `cli-server-dashboard/dist`; bundled `console/`; `<cwd>/../qodalis-console/dist`, then `../cli-server-dashboard/dist`;
  npm `@qodalis/console`, then `@qodalis/cli-server-dashboard`. The same order (repo name, then npm name) in every
  `copy-console.js`, and for the portal (`site-dir.ts`, `copy-portal.js`: `qodalis-console/portal/dist` then
  `cli-server-dashboard/portal/dist`).

### Marketplace wire

- Queries stay `kind=dashboard&dashboardApi=<n>` (list, details and version records).
- `apiOf(record) = consoleApi ?? dashboardApi ?? 1` (positive integers only).
- Records of kind `dashboard` or `console` are Console plugins (`isConsolePluginKind`).
- Error texts: `needs Console API <n>`, `not a Console plugin: <name>`.

### Updates

- `consolePlugins` and `dashboardPlugins` are one array in the result (and in `updates.json`); an `updates.json` with
  only `dashboardPlugins` is read.
- Items keep `kind: 'dashboard'`; notification keys `update:dashboard:<pkg>`, `update:code:dashboard:<pkg>` unchanged.
- Error prefix `Console plugins: <reason>`.

### Terminal

- `AdminConsoleProcessor`: `command = 'console'`, `aliases = ['dashboard']`. Core resolves sub-command aliases in the
  registry and in the permission gate, so `admin dashboard install` needs `console:install` too.
- Texts: `Installed <pkg>@<v>: the Console page "<title>" (/x/<id>).`, `No Console plugins installed ...`,
  `<n> Console plugin(s) from <url>`, `config set console-plugins.<id>.<key> <value>`.
- Admin `auth` config provider section title `Qodalis Console`; demo log line `Console:   http://.../qcli/admin/`;
  `the Qodalis Console is not served` (cliRoutes off).

## 3. Decisions the spec left open

- Provider id aliasing is generic (`ICliConfigProvider.aliases`, core registry), not a special case in the admin plugin.
- The value copy is per section, at start for installed plugins and lazily for later ones, guarded by "new section
  never written" (version 0 and no values), so resets are not undone.
- Permission equivalence is by resource (`dashboard:<x>` = `console:<x>`), covering wildcards.
- Folder rename failure falls back to the old folder (with a warning).
- An official module under its old name is offered the update even at the same version; the update replaces record
  and folder; install of the new name while the old is installed is a 409 naming the recorded (old) name.
- `findDashboardModule` keeps looking in `dashboard/` (third-party plugins).
- Admin plugin on an older core: it uses `builder.addConsoleExtension ?? addDashboardExtension` (same for remove and
  the list); results carry both member names so an older core mounts them.
- Error and message texts say Console (`invalid Console extension: <reason>`, `Console extension already registered: <id>`,
  `needs Console API <n>`).
- README links keep the old repo URL (it will redirect) with the new name as text.

## 5. Tests

- `src/__tests__/console-rename-compat.test.ts` (34 tests): every deprecated alias at runtime (abstractions, admin,
  every plugin with a page, builders); both route families with 401/403 and either permission; permission matching
  matrix (names, case, `dashboard:*`, `console:*`, `*:install`, `*`); catalog; users' groups and the session list;
  API tokens scoped to either name; the anonymous-admin set under both command names; a host adapter matching exactly
  (`/execute` with a processor requiring the other name); both events with the same payload and audience, and the
  `console.plugin.*` audit names; provider alias over REST, PATCH, `config set|get|reset`, `config:changed` carrying
  `console-plugins`; the host's store set for `dashboard-plugins`; the value copy once and no re-copy after a reset;
  folder move (fresh, old only, both, an end-to-end restart on an old data dir, explicit dir); official package
  families (ids, detection, lookup with a fake node_modules, identity, added in code, update from an old-named record);
  `consolePlugins` / `dashboardPlugins` and an old `updates.json`; `consoleApi ?? dashboardApi`; kind `console`;
  `admin dashboard` as an alias for every sub-command, and the gate on the alias; old plugin members read by
  `mountPlugin`; the admin plugin on a builder with only the old methods.
- `typecheck/console-aliases.ts` (compiled by CI's `tsc -p tsconfig.typecheck.json`): every old type is the same type
  as its new one (mutually assignable) and code written against the old API compiles unchanged.
- Existing tests moved to the new names (routes, permission, provider, folder, command, audit, events).

## Console expectations (from the Console repo's rename): checked

1. **Events back to back**: `console:extensions-changed` then `dashboard:extensions-changed` are published by two
   consecutive synchronous calls in `ConsoleMarketplace.changed()`, same payload and audience. OK.
2. **Old routes, same auth**: `/api/v1/qcli/dashboard/extensions` and `/api/v1/qcli/dashboard/marketplace/*` are the
   same handlers behind the same `authMiddleware`, with identical `routePermissions` entries; tested for 401, 403 and
   success with either permission. OK.
3. **blockedReason pattern**: `needs Console API <n>` (contains "Console API N"; match case-insensitively). Also the
   400 error text of install/update. OK.
4. **Server-written texts say Console**: update-check error `Console plugins: <reason>`; provider title
   `Console plugins` and description; section titles are the plugin titles; admin auth section title `Qodalis Console`
   and descriptions; permission descriptions (`console:install`: "Install, update and remove Console plugins from the
   marketplace (dashboard:install, its old name, is the same)"; `admin:access`: "Open the Qodalis Console and its
   server pages"); notification titles/messages of updates (`Update available: <title> <latest>`, `Update in code:
   ...`) carry no product name; command outputs, log lines and the 404 text of a missing Console build say Console.
   No server text the Console displays says "dashboard". OK.
5. **Banner with the new package name**: the banner regex accepts any package name, so
   `/*! @qodalis/console-module-<id> <version> */` gives `package: @qodalis/console-module-<id>` whatever npm package
   carries the build; id derivation, official detection, added-in-code matching and update matching accept both
   families everywhere the old one was accepted. OK.
6. **Extension error texts**: `invalid Console extension: <reason>` and `Console extension already registered: <id>`
   (core builder, startup, marketplace 409). OK.

Nothing from the six could not be done.
