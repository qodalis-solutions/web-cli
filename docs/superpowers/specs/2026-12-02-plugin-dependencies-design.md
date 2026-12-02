# Plugin dependencies: design and plan

Issues: cli-server-node#117 (reference), cli-server-python#121, cli-server-dotnet#141, cli-marketplace#17,
roadmap cli-server-dashboard#82. Shared test vectors: `2026-12-02-plugin-dependencies-vectors.json` (next to this
file); every server copies it into its tests and must pass all of it.

## 1. Goal

A server plugin declares the plugins (or capabilities) it needs. The server loads dependencies first, disables a
plugin whose dependencies are missing instead of failing at runtime, and the marketplace installer installs a
plugin's dependencies with it. Uninstall and update protect dependents. The Console and `admin plugins deps` show
the graph. Same contract on Node, Python and .NET.

Not in this change: moving store interfaces of `users-efcore`/`public-api-efcore` into abstractions packages,
new `*-abstractions` packages (only the convention is documented), capability auto-selection among several
providers.

## 2. Declaration

Four fields, the same names everywhere:

| Field | Type | Meaning |
|---|---|---|
| `requires` | `{ [pluginId]: range \| { range, order } }` | Hard: the plugin does not load without them |
| `optional` | `{ [pluginId]: range }` | Soft: loaded first when present and compatible; never blocks |
| `requiresCapability` | `string[]` | Hard: any loaded plugin that `provides` it satisfies it |
| `provides` | `string[]` | Capabilities the plugin provides. Its own id is always provided implicitly |

- Plugin ids are marketplace ids (`users`, `data-explorer-postgres`). Capabilities match
  `^[a-z0-9][a-z0-9._-]{0,63}$` (`messaging.email`). A capability name is also the conventional name of the
  service the provider shares (`context.services`).
- `requires` object form: `{ "range": "*", "order": "before" }`. `order` is `after` (default: the dependency loads
  first) or `before` (this plugin extends the other one and loads before it, e.g. `users-postgres` gives `users`
  its stores). Presence, version, install and uninstall rules are identical for both.
- Where it is declared:
  - Node: the `qodalis` block of `package.json` (`CliServerPluginManifest`) and/or the entry's
    `export const plugin = { id, package, requires, ... }` (`CliPluginEntryInfo`). A field present on the entry's
    `plugin` wins over the manifest's.
  - Python: the entry module's `plugin` (`CliPluginEntryInfo` gets the four fields, snake_case:
    `requires`, `optional`, `requires_capability`, `provides`).
  - .NET: `ICliPluginEntry` gets default-implemented properties `Requires`, `Optional`
    (`IReadOnlyDictionary<string, string>`; the `before` form is written `"before:<range>"` in .NET and accepted
    in that string form on every platform too), `RequiresCapability`, `Provides` (`IReadOnlyList<string>`).
  - The marketplace reads them from the Node package's `qodalis` block per version and applies them to the Python
    and .NET versions of the same version number (as it already does for runtime flags).
- Invalid declarations (bad id, bad capability, unparsable range, a plugin requiring itself) do not throw: the
  dependency gets status `invalid` and, when hard, the plugin is `needs-dependencies`.

### Version ranges

One small grammar, implemented natively on each platform (no semver library differences):

```
range      := "*" | "" | comparator (" " comparator)*        (space = AND)
comparator := (">=" | ">" | "<=" | "<" | "=" | "^" | "~")? partial
partial    := N ("." N ("." N)?)? ("-" prerelease)?
```

- `^1.2` = `>=1.2.0 <2.0.0`; `^0.3` = `>=0.3.0 <0.4.0`; `^0.0.3` = `>=0.0.3 <0.0.4`; `~1.2` = `>=1.2.0 <1.3.0`;
  `~1` = `>=1.0.0 <2.0.0`.
- No operator: a full `1.2.3` is exact; a partial is a prefix (`1.2` = `>=1.2.0 <1.3.0`, `1` = `>=1.0.0 <2.0.0`).
- Missing parts of a partial after an operator are `0` (`>=1.2` = `>=1.2.0`).
- Prereleases: a comparator **without** a prerelease tag compares the release tuple only, so `1.0.0-beta.35`
  satisfies `>=1.0` (everything official is beta). A comparator **with** a prerelease tag uses full semver
  precedence (`>=1.0.0-beta.36` rejects `1.0.0-beta.35`, accepts `1.0.0-beta.36`, `1.0.0`, `1.0.1-beta.1`).
- Versions are normalized before comparing: Python `1.0.0b35` -> `1.0.0-beta.35` (`a` alpha, `b` beta, `rc` rc),
  a leading `v` dropped, build metadata (`+…`) ignored. An unparsable version satisfies only `*`.

## 3. Resolution and load order

Inputs: the candidates (code plugins and installed records, as today) and the host's own packages
(`builder.installedPlugins` not loaded through an entry: `mountPlugin`, `addModule`). A host package counts as a
loaded plugin whose id is its package name without scope and `cli-server-plugin-` / `qodalis-cli-server-plugin-` /
`Qodalis.Cli.Plugin.` prefix, lower-cased, dots to dashes; it provides only its id.

1. **Index**: id -> candidate (or host package), capability -> providers.
2. **Check each hard dependency** statically: `missing` (nobody has the id / provides the capability),
   `incompatible` (present, version outside the range), `invalid`. A plugin with one is `needs-dependencies`.
3. **Cycles** over `after` edges of `requires` (plus `before` edges reversed): every member of a cycle is
   `needs-dependencies` with reason `cycle`. `optional` edges that would close a cycle are ignored for ordering.
4. **Effective order**: a plugin's order is the minimum of its own order and the effective order of everything
   that must load after it (its dependents; for a `before` edge, the plugin it extends). The `AUTH` and
   `CONFIG_STORE` thresholds (`releaseAuth`, `settleConfigStore`) use the effective order.
5. **Sort**: stable topological order. Take the existing order (effective order, then code before marketplace,
   then insertion) and repeatedly pick the first plugin whose predecessors are all placed. With no declarations
   the result is exactly today's order.
6. **At load time**, before `createPlugin`: every hard dependency must be `loaded`. If one is `failed`,
   `needs-configuration`, `needs-dependencies` or `skipped` without the host having it, the dependent is
   `needs-dependencies` with reason `not-loaded`. It registers nothing; startup goes on.

A capability required by a plugin adds ordering edges to every provider present.

### State

`CliServerPluginStatus` gains `needs-dependencies`. `CliServerPluginState` and `CliInstalledPlugin` gain:

```ts
pluginId?: string;                       // CliInstalledPlugin only (state has `name`)
requires?: Record<string, string>;       // normalized: "before:<range>" for the before form
optional?: Record<string, string>;
requiresCapability?: string[];
provides?: string[];
dependencies?: CliPluginDependencyState[];
dependents?: string[];                   // ids of plugins that hard-require it (CliInstalledPlugin and graph)
```

```ts
interface CliPluginDependencyState {
    kind: 'requires' | 'optional' | 'capability';
    id: string;                          // plugin id or capability
    range?: string;                      // without the before: prefix
    order?: 'before';
    status: 'ok' | 'missing' | 'incompatible' | 'not-loaded' | 'cycle' | 'invalid';
    version?: string;                    // the version found
    providedBy?: string[];               // capability: provider ids
    message?: string;                    // one line for people
}
```

`installed.json` records (`CliServerPluginRecord`): `status` may be `needs-dependencies`, with `dependencies`
(the non-`ok` ones) saved like `missing` is for `needs-configuration`; plus `requires`, `optional`,
`requiresCapability`, `provides` copied from the package at install (so dependents are known without loading)
and `auto?: true` for a plugin installed as a dependency.

Notification: key `plugin-dependencies:<id>`, kind `plugin`, severity `warning`, title
`Plugin <id> needs other plugins`, message one line per problem, link to the plugin's page; resolved when it
loads. Same pattern as the needs-configuration notification.

Log line: `<id> needs dependencies: contacts (missing), messaging >=1.2 (found 1.1.0)`.

## 4. Services between plugins

`context.services` (`ICliPluginServices`) stays. Added to the plugin context:

- `provide(name, value)`: `services.set` that remembers the providing plugin; logs a warning when a different
  plugin replaces a name.
- `plugin(id)`: `{ id, version, status } | undefined` for a plugin or host package: how a plugin checks an
  optional dependency (`if (context.plugin('search')?.status === 'loaded')`).

Python: `provide`, `plugin`; .NET: `Provide`, `Plugin`. Convention (documented, not enforced): interfaces of
shared services live in small `*-abstractions` packages and are versioned with the provider.

## 5. Installer (admin plugin, `/api/v1/qcli/server/marketplace`)

Marketplace version records gain `requires`, `optional`, `requiresCapability`, `provides` (section 7). Old
marketplaces without them: no dependencies, everything works as today.

**Plan** `GET /plan?action=install|update|remove&name=<id>&version=<v>` (read permission):

```json
{
  "action": "install", "ok": true,
  "plugin": { "name": "store", "version": "1.2.0" },
  "install": [ { "name": "contacts", "package": "…", "version": "1.3.0", "range": ">=1.2", "requiredBy": ["store"] } ],
  "update":  [ { "name": "media", "package": "…", "from": "1.0.0", "version": "1.1.0", "range": ">=1.1", "requiredBy": ["store"] } ],
  "satisfied": [ { "name": "users", "version": "1.0.0-beta.35", "range": "*", "source": "code" } ],
  "optional": [ { "name": "search", "range": "*", "installed": false } ],
  "capabilities": [ { "capability": "messaging.email", "providedBy": ["messaging"] } ],
  "conflicts": [ { "id": "media", "kind": "requires", "reason": "incompatible", "range": ">=2", "found": "1.0.0", "message": "…" } ],
  "dependents": [ { "name": "site", "version": "1.0.0", "range": ">=1.0" } ]
}
```

Resolution for install/update of plugin P at version V, depth-first, visited set against cycles:
- required id present (code plugin, host package, installed record) and in range: `satisfied`;
- present from the marketplace but out of range: `update` to the newest version that satisfies the range, the
  ranges of its current dependents and the server (`serverRange`, `autoInstall`); none: conflict `incompatible`;
- present from the host/code and out of range: conflict `incompatible` (the host updates its own packages);
- absent: newest marketplace version in range that the server can install: `install`, and recurse into its
  `requires`; unknown plugin: conflict `missing`; only `autoInstall: false` versions: conflict `needs-setup`;
- a required capability nobody present provides: conflict `capability` with the marketplace's providers in the
  message when the marketplace lists them (`GET /plugins?kind=server&provides=<cap>`); never auto-installed;
- `optional` is listed, never installed.
`ok` is false when `conflicts` is not empty. For `remove`, `dependents` lists installed/loaded plugins that
hard-require the plugin (or a capability only it provides); `ok` false when there are any. For `update`,
`dependents` whose range the new version leaves are conflicts `breaks-dependent`.

**Writes**:
- `POST /installed { name, version?, dependencies?: true }`: installs the plan's `install`/`update` items first
  (dependencies before dependents), then P, inside the one `exclusive()` section; a failure stops and reports
  what was installed. `dependencies: false` installs P alone (it will show `needs-dependencies`). Conflicts:
  `409 { error, code: "dependency-conflict", plan }`. Response adds `installed: [{ name, version }]`.
- `PUT /installed/{name} { version?, force? }`: same for the new version's requirements;
  `409 { code: "breaks-dependents", plan }` unless `force`.
- `DELETE /installed/{name}?force=true`: `409 { code: "has-dependents", dependents }` unless `force`.

**Graph** `GET /api/v1/qcli/plugins/dependencies` (admin read), for the Console and the command:

```json
{ "nodes": [ { "id": "store", "package": "…", "version": "1.2.0", "status": "loaded", "source": "marketplace", "provides": ["store"] } ],
  "edges": [ { "from": "store", "to": "contacts", "kind": "requires", "range": ">=1.2", "status": "ok" } ] }
```
Nodes: every candidate state and host package; a missing dependency is a node with `status: "missing"`. A
capability edge has `kind: "capability"`, `capability`, and one edge per provider (or one to a `missing` node
named after the capability).

`GET /api/v1/qcli/plugins/installed` items carry the new `CliInstalledPlugin` fields.

**Commands** (`admin plugins`): `deps [id]` prints the tree of what `<id>` requires (status per line) and its
dependents; without an id, every plugin with dependencies and a summary of problems. `install` prints the plan
and installs the dependencies (`--no-deps` to skip); `remove` and `update` refuse with the dependents unless
`--force`. Follow the existing processors' output and permission conventions (`deps` needs only admin access).

## 6. Console (cli-server-dashboard)

- Types and API: the new fields on `InstalledPluginDto`, `ServerPluginVersion`, `InstalledServerPlugin`;
  `getServerPluginPlan(action, name, version)`, `getPluginDependencyGraph()`; `installServerPlugin` passes
  `dependencies`, remove/update pass `force`; error kinds `dependency-conflict`, `has-dependents`,
  `breaks-dependents` in `serverPluginErrorKind`.
- Plugin details page (installed): a "Dependencies" section (requires/optional/capabilities with status badges,
  links to the plugins) and "Required by". Status `needs-dependencies` gets a badge and a notice like
  needs-configuration, with an "Install missing" action when the marketplace has them.
- Marketplace server plugin details: "Requires", "Optional", "Provides" per selected version.
- Install confirm: fetches the plan and lists what will be installed/updated with it; conflicts disable Install
  and are explained. Remove confirm: lists dependents; a second, explicit "Remove anyway" (force). Update: same
  with breaks-dependents.
- A "Dependencies" graph view on the Plugins page (a tab): layered SVG (dependencies left, dependents right),
  nodes coloured by status, click opens the plugin; no new runtime dependency.
- All 11 locales for every new key; skeletons and error states as on the other tabs; tests for each piece.

## 7. Marketplace (cli-marketplace#17)

- `MarketplaceVersion` gains `requires`, `optional`, `requiresCapability`, `provides`, read from the Node
  package's `qodalis` block at index time (normalized to the string forms of section 2, invalid entries dropped
  with an indexer log entry) and applied to the Python/.NET versions of the same version. JSON columns: no
  migration.
- `pluginView`/`versionView` return them; `GET /plugins?provides=<capability>` filters to plugins whose latest
  version provides it.
- Validation at index time, as log warnings on the plugin (not a rejection): unknown required plugin, cycle.
- Site plugin page: "Requires: Contacts ≥ 1.2, Messaging" (links), "Optional", "Provides", for the shown
  version; the versions table unchanged. Admin plugin detail shows the same fields.
- Tests for indexing, views, the filter, validation warnings and the page.
- Work on `feature/plugin-dependencies` only. Never push `main` (it auto-deploys).

## 8. Official plugins that get declarations

Only where the plugin really cannot work without the other:
`users-postgres` (and .NET `users-efcore`): `requires: { users: "before:*" }`; `data-explorer-*` sources:
`requires: { "data-explorer": "*" }`; `filesystem-json|s3|sqlite`: `requires: { filesystem: "*" }`. Others
(`public-api`, `portal`, `audit-efcore`, `config-efcore`, database driver packages, ...) only after checking the
code hard-fails without the other plugin; when unsure, leave it out and list it in the report. Load order after
the change must equal the order before it for today's official set (a test).

## 9. Tests (every server)

- The shared vectors: ranges, and resolution scenarios (order, missing, incompatible, cycle, optional,
  capability, `before`, effective order, host packages).
- Loader: needs-dependencies state, `not-loaded` cascade, installed.json status, notification, nothing
  registered, `provide`/`plugin`.
- Installer: plan for install/update/remove, install with dependencies (order, integrity still checked per
  package), `dependencies: false`, conflicts 409, uninstall protection and force, update protection.
- API and commands: `/plugins/dependencies`, `/plugins/installed` fields, `admin plugins deps`, `--no-deps`,
  `--force`.
- Existing suites stay green; no existing public signature changes incompatibly.

## 10. Execution plan

Branch `feature/plugin-dependencies` in every repo, commits only (no push, no PR, no version bump until asked).

1. Wave 1, in parallel:
   - **cli-server-node** (reference): abstractions types and range/resolver module, loader, installer, API,
     commands, official declarations, README, tests.
   - **cli-marketplace**: section 7.
   - **cli-server-dashboard**: section 6, against the contract above (fakes in tests).
2. Wave 2, in parallel, porting from the Node branch:
   - **cli-server-python**, **cli-server-dotnet**: same contract, same vectors.
   - **web-cli docs**: `docs/ai/03-server-plugins.md` (new heading "Plugin dependencies"), the docs site's
     server plugin pages, CHANGELOG entries where a repo keeps one.
3. Verification: full suites per repo, a cross-server check of the vectors, a local run (Node server + Console)
   of install-with-dependencies against the local marketplace branch; process cleanup.
4. Release later, when asked: marketplace first (records the fields), dashboard npm release and pin bump, then
   the servers under one shared version.

## 11. Decisions taken during the Node implementation (they override the sections above)

- **Official declarations (section 8)**: `filesystem-json|s3|sqlite` declare nothing (their entries cannot run next
  to the `filesystem` plugin's own storage; they only use its npm package). Data explorer sources declare
  `optional: { "data-explorer": "*" }` (the data explorer is part of the core; the plugin only adds a policy).
  `public-api`: `optional: { users }`; `portal`: `optional: { docs, public-api }`. `users-postgres`:
  `requires: { users: "before:*" }` as planned.
- **installed.json**: the unmet plugin dependencies are saved as `unmetDependencies` (`dependencies` already holds
  the npm/PyPI/NuGet packages of a record).
- **Notification key**: `plugin.needs-dependencies:<id>`, like `plugin.failed:` and `plugin.needs-configuration:`.
- **Plan conflicts**: `reason` is `missing | incompatible | invalid | needs-setup | blocked | capability |
  breaks-dependent` (`blocked`: the install policy refuses the dependency); `kind` is `requires | capability |
  dependent`, with optional `range`, `found`, `requiredBy`.
- **Writes**: the response's `installed` lists every package installed or updated, in order, ending with the
  plugin itself. A failure partway answers `{ error, code: "dependency-failed", failed, installed }` with the
  failing dependency's own status code.
- **Graph**: edges also carry `version` and `message`; a missing node is `{ id, status: "missing", provides: [] }`.
  The graph shows this start only.
- **State**: `order` stays the plugin's own order; the effective order drives loading and the thresholds only.
  `context.plugin(id)` is undefined for a plugin that loads later in this start; a `before` dependency is not
  checked at load time. `provide` and `plugin` are optional members of the context type.
- **Marketplace**: plugin details also return `dependencyPlugins: { id: { name, title } }`; a plugin requiring
  itself is kept and reported as a warning.
- **Console**: its own `dependencies` message namespace, a custom confirm dialog for install/update/remove, no
  "install without dependencies" option in the UI.
