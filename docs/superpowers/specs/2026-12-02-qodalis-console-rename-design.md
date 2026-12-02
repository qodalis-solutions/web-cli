# Qodalis Console rename: design and plan

Issues: cli-server-dashboard#81 (phases 1 and 2, both done now), web-cli#248, cli-server-node#106,
cli-server-python#111, cli-server-dotnet#131. Decided 2026-11-27: the servers' admin UI is **Qodalis Console**
("the Console"). "Qodalis CLI" stays the web terminal. Decided 2026-12-02: phase 2 is not held for the breaking
release; it ships now, with the old names kept working.

## 1. Principles

1. **Nothing that works today breaks.** A host app, a third-party plugin, a stored grant, a saved setting, an
   installed plugin, an old Console on a new server and a new Console on an old server all keep working.
2. **New names are canonical everywhere** (code, docs, UI); every old public name stays as a deprecated alias
   (`@deprecated` / `DeprecationWarning`-free alias / `[Obsolete]`) for at least one release.
3. **URLs do not change**: `/qcli/admin`, `/qcli/admin/x/...`, `/qcli/modules/<id>/...`.
4. Mechanical rule for identifiers: `Dashboard` -> `Console`, `dashboard` -> `console`, `DASHBOARD` -> `CONSOLE`
   in every public identifier that names the product, its plugins, its extensions or its marketplace. Generic UI
   words that are not the product (`DashboardLayout`, `DashboardOverview` in the kit) are renamed too
   (`ConsoleLayout`, `ConsoleOverview`) with aliases where exported.
5. User-visible text: "Qodalis Console" as the name, "the Console" in running text, "Console plugins",
   "Console extensions", "Console pages". Never "dashboard" for the product. Page title `Qodalis Console`.

## 2. Names

| Today | New | Old name afterwards |
|---|---|---|
| repo `cli-server-dashboard` | `qodalis-console` | GitHub redirect |
| `@qodalis/cli-server-dashboard` | `@qodalis/console` | published once more with the same contents, then `npm deprecate` |
| `@qodalis/cli-server-dashboard-kit` | `@qodalis/console-kit` | same |
| `@qodalis/cli-dashboard-module-<id>` | `@qodalis/console-module-<id>` | same |
| `@qodalis/cli-server-portal` | unchanged | |
| manifest `qodalis.kind: "dashboard"` | `"console"` | accepted |
| keyword `qodalis-dashboard-plugin` | `qodalis-console-plugin` | accepted (indexer searches both) |
| manifest `qodalis.dashboardApi` | `qodalis.consoleApi` | accepted |
| permission `dashboard:install` | `console:install` | equivalent (section 3) |
| event `dashboard:extensions-changed` | `console:extensions-changed` | both published |
| config provider id `dashboard-plugins` | `console-plugins` | alias + migration (section 3) |
| `<dataDir>/dashboard-plugins/` | `<dataDir>/console-plugins/` | moved on first start |
| REST `/api/v1/qcli/dashboard/extensions`, `/api/v1/qcli/dashboard/marketplace/*` | `/api/v1/qcli/console/...` | both served |
| command `admin dashboard ...` | `admin console ...` | alias |
| audit events `dashboard.plugin.install\|update\|remove` | `console.plugin.*` | old entries stay as written |
| embedded folders `dashboard/`, `dashboard-users/` (`dashboard_users/`) in server plugins | `console/`, `console-users/` (`console_users/`) | none (internal) |
| scripts `copy-dashboard(.js\|.py)`, MSBuild `Qcli.DashboardModules.targets`, `QcliDashboardModule` | `copy-console`, `Qcli.ConsoleModules.targets`, `QcliConsoleModule` | none (internal) |
| docs route `/docs/admin-dashboard`, assets `admin-dashboard/` | `/docs/console`, `assets/console/` | route redirect |

Server and kit identifiers follow principle 4. The ones hosts and plugins use, with their aliases:

| Concept | Node (new) | Python (new) | .NET (new) |
|---|---|---|---|
| register / remove a page | `addConsoleExtension`, `removeConsoleExtension` | `add_console_extension`, `remove_console_extension` | `AddConsoleExtension` |
| list | `consoleExtensions` | `console_extensions` | `ConsoleExtensions`, `CliConsoleExtensions` |
| extension type | `CliConsoleExtension` | `CliConsoleExtension` | `CliConsoleExtension` |
| module page | `CliConsoleModulePage`, `CliConsoleModuleInfo`, `consoleModulePage`, `findConsoleModule`, `resolveConsoleModulePage`, `consoleModuleIdentity`, `CONSOLE_MODULES_PREFIX` | `ConsoleModulePage`, `console_module_page`, `find_console_module`, `console_module_identity`, `CONSOLE_MODULES_PREFIX` | `CliConsoleModule`, `CliConsoleModules`, `AddConsoleModule`, `ConfigureConsoleModule` |
| per-plugin exports | `*_CONSOLE_MODULE`, `*ConsolePage(s)` | `*_CONSOLE_PAGE` | |
| core option | `setConsoleModuleDir` | `CliServerOptions.console_pages`, `add_console_page` | |
| admin SPA dir | `setConsoleDir` | `set_console_path` | `AdminConfig.ConsolePath` |
| plugin page dirs | `setConsoleDir`, `setUsersConsoleDir` | `set_console_dir`, `set_users_console_dir` | |
| marketplace | `ConsoleMarketplace`, `ConsoleMarketplaceOptions`, `ConsoleMarketplaceError`, ... | same | `ConsoleMarketplace`, `ConsoleMarketplaceOptions`, `ConsoleMarketplaceException`, ... |
| permission constant | `CONSOLE_INSTALL_PERMISSION`, `Permissions.ConsoleInstall` | `CONSOLE_INSTALL_PERMISSION` | `CliRoutePolicy.ConsoleInstall` |
| other constants | `CONSOLE_API_VERSION`, `CONSOLE_EXTENSIONS_CHANGED_EVENT`, `CONSOLE_PLUGINS_CONFIG_PROVIDER_ID`, `DEFAULT_CONSOLE_PLUGINS_DIR`, ... | same | `ConsoleApiVersion`, ... |
| plugin entry builder | `CliPluginBuilder.addConsoleExtension` | same in snake_case | same in PascalCase |

Aliases:
- **Node/TS**: every renamed export keeps its old name as `/** @deprecated Use X. */ export const/type Old = X`
  (classes: `export const Old = New; export type Old = New`). Old methods on builders delegate to the new ones.
  Interfaces plugins implement or receive (`CliPluginBuilder`) carry both members.
- **Python**: old names are module-level aliases; old module paths (`dashboard_modules`,
  `cli_dashboard_extension`, `dashboard_marketplace`, `dashboard_plugin_config`, `dashboard_resolver`,
  `dashboard_marketplace_controller`, `dashboard_page`) stay as thin shim modules re-exporting the new modules;
  old methods and option fields delegate (a dataclass field alias reads and writes the new field). No runtime
  deprecation warnings (docs and docstrings say deprecated).
- **.NET**: types hosts or plugins can reference (`CliDashboardExtension`, `CliDashboardExtensions`,
  `CliDashboardModule`, `CliDashboardModules`, `DashboardMarketplaceOptions`, `AdminConfig.DashboardPath`,
  `CliRoutePolicy.DashboardInstall`, `AddDashboardExtension`, `AddDashboardModule`, `ConfigureDashboardModule`,
  `CliBuilder.DashboardExtensions`) stay as `[Obsolete("Use …")]` members that derive from, wrap or forward to
  the new ones and keep their runtime values (`DashboardInstall` stays `"dashboard:install"`). Obsolete is a
  warning, never an error. Service, controller and internal classes are renamed without aliases.
- **Kit**: `useConsole`, `fakeConsole`, `ConsoleExtension*`, `ConsolePluginConfig*`, `ConsoleMount`,
  `ConsoleOverview`, `ConsoleTheme`; old names exported as deprecated aliases. The extension context has
  `consoleVersion` and keeps `dashboardVersion` (same value): bundles in the wild read it.

## 3. Wire compatibility (same on all three servers)

- **Routes**: the handlers are mounted at both `/api/v1/qcli/console/...` and `/api/v1/qcli/dashboard/...`, with
  the same route-permission entries for both paths (an alias path must never be less protected). The Console
  calls the new paths and falls back to the old ones on 404, remembering the answer for the session.
- **Permission**: `console:install` is what the servers require and list in the permission catalog.
  `dashboard:install` and `console:install` are equivalent wherever a permission is checked or granted: a holder
  of either (or of `dashboard:*` / `console:*`) passes a check for either. One helper in each core does the
  equivalence so API tokens, users' groups, the anonymous-admin set and host grants (RateBell grants
  `CliRoutePolicy.DashboardInstall`) keep working unchanged. Session/permission lists sent to the Console include
  `console:install` whenever the user holds either. The Console accepts either (old servers send the old one).
  The 403 text names `console:install`.
- **Event**: the servers publish `console:extensions-changed` and `dashboard:extensions-changed` (same payload).
  The Console listens to both and handles a pair once.
- **Config provider**: the id is `console-plugins` (title "Console plugins"). Lookups by `dashboard-plugins`
  (REST, `config get|set|reset`, MCP, the Console's URL `?provider=dashboard-plugins`) resolve to it. On start,
  values stored under `dashboard-plugins` in the provider's store are copied to `console-plugins` when the new
  id has none (the old values are left in place for a rollback). `config:changed` events carry
  `provider: "console-plugins"`; the Console matches both ids.
- **Data directory**: default `<dataDir>/console-plugins/`. On start, when it does not exist and
  `<dataDir>/dashboard-plugins/` does, the old folder is renamed to the new name (one log line); when both exist
  the new one is used. An explicit `dir` option is used as given. `installed.json` is unchanged.
- **Marketplace API v1** (plugins.qodalis.com): the wire value of the kind stays `dashboard` in responses and in
  stored records (old servers filter on it, old web terminals treat unknown kinds as web plugins). The
  marketplace accepts `kind=console` as a synonym in queries, `consoleApi` as a synonym of the `dashboardApi`
  query parameter, and returns both `dashboardApi` and `consoleApi` (same value) on versions and summaries.
  Servers keep sending `kind=dashboard&dashboardApi=<n>` (works with every marketplace) and read
  `consoleApi ?? dashboardApi`. Manifests: `kind: "console"`, keyword `qodalis-console-plugin` and
  `qodalis.consoleApi` are the documented forms; the old forms are accepted for good.
- **Updates**: results carry `consolePlugins` and `dashboardPlugins` (same list); update items keep
  `kind: "dashboard"` on the wire and the Console also accepts `"console"`. Notification keys
  `update:dashboard:<pkg>` are unchanged (persisted, used for dedupe).
- **Official module packages**: every place that recognises `@qodalis/cli-dashboard-module-<id>` (official-module
  regexes, id derivation by prefix strip, `findDashboardModule`, the banner fallback, MSBuild paths, the
  marketplace's official map) recognises `@qodalis/console-module-<id>` too and derives the same id. The
  marketplace treats the old official names as aliases of the new entries: a lookup by the old name answers the
  new entry (`package` is the new name, `aliases: [old]`). A server whose installed record has the old package
  name is offered the update; installing it replaces the old record and folder (same id).
- **Console package resolution in the servers**: sibling `../qodalis-console/dist`, then
  `../cli-server-dashboard/dist`; npm `@qodalis/console`, then `@qodalis/cli-server-dashboard`; the same order for
  module builds (`…/modules/<m>/dist`, `@qodalis/console-module-<m>` then the old name) and the portal build.
- **Terminal**: the processor's command is `console` with alias `dashboard`; descriptions, examples and output
  say Console. `admin console install @qodalis/console-module-jobs`.

## 4. What waits for the release (not done on the branches)

These need packages on npm first, so they are one release commit per repo, in this order:
1. Console repo: publish `@qodalis/console`, `@qodalis/console-kit`, `@qodalis/console-module-*` and the last
   versions of the old names (`scripts/publish-legacy` builds each old-named package from the same contents with a
   deprecation note), then `npm deprecate` the old names.
2. Marketplace: deploy (aliases, labels), index the new packages.
3. Servers: switch the pin in `plugins/admin/package.json` (and lockfiles, Dockerfiles, CI install lines of the
   module packages) from the old names to the new ones. Until then the branches keep installing the old names
   in CI and resolve either at runtime.
4. Examples, RateBell and the marketplace's own admin move to the new names at their next bump.

The GitHub repo rename, the submodule folder, `.gitmodules`, CLAUDE.md and the memory notes are done at the end
of the implementation (the old URL redirects, so the order is free).

## 5. Per-repo work

- **Console repo**: package names (root, kit, modules; `repository` URLs to `qodalis-console`), kit and app
  identifiers with aliases, `consoleVersion`, routes with fallback, permission, events, provider ids, kinds,
  title, sign-in screen, header, every message in 11 languages, README and docs (`docs/extensions.md`),
  CI labels, `scripts/publish-legacy`, the workflow publishing both name sets, tests.
- **Servers** (Node reference, then Python and .NET): sections 2 and 3, folders and scripts, READMEs (every
  "Install from the dashboard" / "Dashboard page(s)" heading), startup and log lines, config section titles,
  permission catalog, tests for every alias and migration (old route, old permission in each grant source,
  old provider id, folder move, both package names, both events, `admin dashboard` alias).
- **Marketplace**: query synonyms, both API fields, manifest/keyword/consoleApi detection, official aliases,
  labels on the site, filters and admin ("Console plugins", "Console API", "Install from the Console"),
  Publish page sample, README, tests. The admin keeps depending on the old kit name until the release.
- **web-cli**: `pkg add` hint text ("is a Console plugin … install it from your server's Console (Plugins ->
  Marketplace) or with: admin console install <name>"), kind `console` accepted, docs/ai, docs site (route
  `/docs/console` with a redirect from `/docs/admin-dashboard`, assets folder, i18n keys in every language
  file), root README link.
- **mcp-cli**: README link, `npm run sync-docs` after the web-cli docs are final.
- **Meta repo**: `.gitmodules`, folder, CLAUDE.md.

## 6. Tests and verification

Every repo's full suites; in each server a test file dedicated to the compatibility matrix of section 3; a
browser run of the new Console against the new Node server (fresh data dir and a data dir created by the old
version: installed Console plugin, saved plugin settings, a token holding `dashboard:install`) and of the
currently published Console (npm `@qodalis/cli-server-dashboard`) against the new Node server.
