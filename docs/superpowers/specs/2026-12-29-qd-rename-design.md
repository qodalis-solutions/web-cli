# The Qodalis server: `qcli` becomes `qd`, `cli-server` becomes `server`

Issue: cli-server-node#154. Reference state: servers 3.0.0 (`cli-server-node` 977f75ad, `cli-server-python` and `cli-server-dotnet` at their 3.0.0 `main`), Console 3.0.0, web-cli 3.0.1.

## Intent

The servers grew from "the backend of the web CLI" into a product of their own: jobs, flows, events, a vault, a Console. Their names still say "CLI server" and their routes say `qcli`. The owner wants the product named for what it is (the Qodalis server), with `qd` as the one short form everywhere a short form is used, the same as the `qd` developer tool.

## Goals

- One name per thing after the release: no `qcli`, `cli-server`, `Qodalis.Cli` or `qodalis_cli` left in a server package, route, table, variable, token, identifier, document or site.
- An existing install upgrades without losing data: tables, the data folder, vault, connections and installed plugins are carried over by the server itself at its first start.
- The three servers stay in parity: the same mapping applied the same way.

## Non-goals

- No behaviour change. A request, a command, a stored row means what it meant; only names change.
- The web CLI product keeps its names: `@qodalis/cli`, `@qodalis/cli-core`, `@qodalis/cli-<plugin>` (including the client plugins `@qodalis/cli-server`, `cli-server-logs`, `cli-server-jobs`), its `ICli*` types, and its browser state (`qcli-linked-servers`, `qcli-secret-*`, the `qcli-terminal-*` DOM events, pwa-cli's `qcli.*` keys). `qcli` there abbreviates "Qodalis CLI", which is still that product's name. *(My call.)*
- The Plugin store's repository (`cli-marketplace`), its `MARKETPLACE_*` settings, the `marketplace` path word, the manifest key `qodalis`, the claim prefix `qodalis-claim-` and the package keywords stay.
- History is not rewritten: changelogs, dated specs and plans, frozen fixtures that pin an old release (`commands-2.16.json`, `stored-216-state.ts`).

## Anti-goals

- A server that starts on an old configuration and silently behaves differently: a new empty data folder beside the old one, a new vault key because `QCLI_SECRETS_KEY` is no longer read, migrations run twice.
- An alias that outlives the release. The owner chose a clean break; nothing answers under an old name.
- A half-renamed platform: Console, docs or store naming things the servers no longer have.

## Decisions (owner, 2026-12-29)

| | |
|---|---|
| Names | npm `@qodalis/server-node`, `@qodalis/server-abstractions`, `@qodalis/server-plugin-<name>`; PyPI `qodalis-server`, `qodalis-server-abstractions`, `qodalis-server-plugin-<name>`; NuGet `Qodalis.Server`, `Qodalis.Server.Abstractions`, `Qodalis.Server.Plugin.<Name>`; repositories `server-node`, `server-python`, `server-dotnet`; Docker images follow the repositories |
| Routes | `qcli` → `qd` in every path |
| Tables | default prefix `Qcli` → `Qd`, with a migration |
| Depth | everything: identifiers, Python modules, .NET namespaces |
| Old routes | clean break, no aliases; the Plugin store too |
| Old tokens | invalidated; only `qd_pat_` is accepted |
| RateBell | app update to the stores first, then the server; no forced update |
| Version | 3.1.0 everywhere, mcp-cli and `qd` included |
| Also | console.qodalis.com, Docker images |

**Version (owner): one version for everything, 3.1.0.** Every published package carries the same version from this release on, not only the same major: the three servers (the new package names start at 3.1.0), the Console with its kit, modules and portal, every web-cli package including `qodalis` (`qd`), cli-games, and mcp-cli (from 0.3.x straight to 3.1.0). A later release of any of them bumps all of them. The store apps (pwa-cli, RateBell) keep their own store versions, and the four examples only raise their dependency ranges. *(The last sentence is my reading.)*

## Approaches

1. **One coordinated release, scripted (chosen).** A checked-in mapping file and a codemod per repository apply the rename; hand work is limited to migrations, startup checks and what the codemod reports as ambiguous. All repositories change on one branch name (`feature/rename-qd`) and release in a fixed order within a day. Fits the clean break: there is no period in which two names are valid.
2. **Staged, surface first.** Routes, tables and variables in one release, packages and identifiers in a second. Each step is smaller, but every user and plugin author migrates twice and the docs describe a mixed state in between.
3. **Dual names with a deprecation window.** Rejected by the owner's clean-break decision.

## The mapping

One rule set, applied in this order (longest match first), case preserved:

| Old | New |
|---|---|
| `@qodalis/cli-server-node`, `-abstractions`, `-plugin-X` | `@qodalis/server-node`, `-abstractions`, `-plugin-X` |
| `@qodalis/cli-server-portal` (built in qodalis-console) | `@qodalis/server-portal` |
| `qodalis-cli-server[-abstractions|-plugin-X]` | `qodalis-server[-abstractions|-plugin-X]` |
| modules `qodalis_cli`, `qodalis_cli_server_abstractions`, `qodalis_cli_<x>` | `qodalis_server`, `qodalis_server_abstractions`, `qodalis_server_<x>` |
| entry-point groups `qodalis_cli.plugins`, `qodalis_cli.messaging.providers` | `qodalis_server.plugins`, `qodalis_server.messaging.providers` |
| `Qodalis.Cli` (project, assembly, namespace, solution) | `Qodalis.Server`; the demo host `Qodalis.Cli.Server` becomes `Qodalis.Server.Demo` |
| `/api/qcli`, `/api/v{n}/qcli`, `/ws/qcli`, `/ws/v{n}/qcli`, `/qcli/admin|portal|api|modules|<page>` | the same with `qd` |
| `QCLI_<NAME>` | `QD_<NAME>` |
| `qcli_pat_` | `qd_pat_`; OpenAPI scheme `qdToken`, `bearerFormat: qd_pat` |
| table prefix `Qcli`, first-generation `qcli_` | `Qd` |
| migration source ids `qcli-<x>`, lock keys `qcli-migrations:`, `qcli-outbox:` | `qd-<x>`, `qd-migrations:`, `qd-outbox:` |
| Redis `qcli:cache:`, `qcli:config:` | `qd:cache:`, `qd:config:` |
| RabbitMQ exchange `qcli.events[.<id>]`, headers `x-qcli-*`, body fields `qcli<name>`, event source `qcli/…` | `qd.events[.<id>]`, `x-qd-*`, `qd<name>`, `qd/…` |
| header `X-Qcli-*` | `X-Qd-*` |
| cookie `qcli_identity`, key info `qcli-identity-cookie-v1`, AAD `qcli_identity_*`; .NET JWT issuer/audience `qcli-admin`, auth type `qcli-users` | `qd_identity`, `qd-identity-cookie-v1`, `qd_identity_*`, `qd-admin`, `qd-users` |
| config provider ids `qcli.secrets`, `qcli.data-sources` | `qd.secrets`, `qd.data-sources` |
| data folder `qcli-data` | `qd-data` |
| logger names `qcli.*`, `qcli-admin` | `qd.*`, `qd-admin` |
| identifiers: `Qcli` → `Qd`; `ICli` → `IQd`; `Cli` → `Qd` as a word (`CliBuilder` → `QdBuilder`, `createCliServer` → `createQdServer`, `CliServerOptions` → `QdServerOptions`, `AddCli`/`UseCli` → `AddQd`/`UseQd`); the command model keeps `Cli`, see below; Python `create_cli_server` → `create_qd_server`, `cli_` file and function names → `qd_`; file names follow their main export | *(my call: one mechanical prefix, the same in three languages, so parity is checkable by a script; "Server" as the prefix would give `createServerServer`)* |
| Console: storage keys `qcli_admin_*`, `qcli-*`, `qcli.*`; classes `.qcli-*`, `data-qcli-*`, `--qcli-*`; events `qcli-reports-pins`; drag type `application/x-qcli-step`; `__QCLI_*` | `qd_admin_*`, `qd-*`, `qd.*`, `.qd-*`, `data-qd-*`, `--qd-*`, … |
| mcp-cli: `QCLI_*`, tools `qcli_*`, scheme `qcli-docs://` | `QD_*`, `qd_*`, `qd-docs://` |
| docs theme key `qcli-docs-theme` (console.qodalis.com) | `qd-docs-theme` |

The **deprecated "dashboard" aliases** from the 2026-12-03 rename are removed in the same release instead of being renamed (routes `/dashboard/…`, `addDashboardExtension`, `dashboard:install`, `admin dashboard`, the `dashboard-plugins` folder and provider id, `@qodalis/cli-dashboard-module-`): a clean break is the moment to drop them. The Plugin store's wire value `kind: "dashboard"` stays. *(My call.)*

## What a server does at its first start after the upgrade

Each step is idempotent, logged in one line, and runs before anything reads the store it touches. All three servers do the same.

1. **Refuses an old configuration.** If any `QCLI_*` variable is set, the server exits before opening anything, naming each variable and its new name. It never falls back to a default while an old variable is present. The same for a host that passes an option removed with the dashboard aliases.
2. **Moves the data folder.** If the configured folder does not exist, the default was used, and `qcli-data` exists where the default resolves, it is renamed to `qd-data`. If both exist the server exits and says so.
3. **Renames tables.** For every store with the default prefix: an existing `Qcli<Base>` (or first-generation `qcli_<base>`) is renamed to `Qd<Base>` with its primary key, constraints and indexes, in one transaction per database where the database allows it; then the migration history rows are rewritten from `qcli-<x>` to `qd-<x>`, so no migration runs again. A custom `tablePrefix` or explicit table name is left alone. .NET extends `QcliEfStoreRenames<TContext>`; Node generalises the users-postgres rename; Python gains the same helper. A host that owns the schema through its own EF migrations (RateBell) opts out and renames in its migration.
4. **Rewrites stored names inside rows** where a reader validates them: the `source` of stored events (`qcli/…`), config values saved under provider ids `qcli.secrets` and `qcli.data-sources`.
5. **Redis:** `qcli:config:*` keys are renamed to `qd:config:*`; `qcli:cache:*` is left to expire.
6. **RabbitMQ:** nothing is migrated. Old and new copies cannot share a broker; the upgrade notes say to stop every copy, let the queues drain, then start the new version. The old exchange and queues are left for the operator to delete.

Sessions end once: admin tokens (.NET issuer), the identity cookie, and every `qcli_pat_` token. The Console copies its preference keys (language, panel state, filters, selected project) to the new names at first load and drops the old ones; it does not copy the session.

## What the rename must not touch, and the edges of the rules

*(All my calls, each following from the anti-goals; found by a builder's read of the code.)*

- **Strings that feed cryptography are frozen.** The vault's AAD strings (`qcli-secret-key:<name>`, `qcli-secret:<name>:<version>`, the same bytes in the three servers), the messaging key derivation (`qcli-messaging` as HKDF info in .NET and scrypt salt in Python) and the default content salt (`qcli-content`) keep their bytes for ever: renaming them makes every stored secret unreadable and resets hashes. They are named constants with a comment saying why, and are on the check's allow-list. The variable `QCLI_CONTENT_SALT` becomes `QD_CONTENT_SALT`; its default value does not change. New derivations introduced by this release (the identity cookie, which only invalidates in-flight sign-ins) use the new strings.
- **The command model keeps `Cli` (owner).** What describes or runs a command is still a CLI concept, shared in name and meaning with the web CLI, so it is not renamed: `ICliCommandProcessor` and the `CliCommandProcessor` base, every built-in `Cli<X>CommandProcessor`, `ICliCommandParameterDescriptor`, `ICliCommandAuthor`, `CliCommandExample`, `CliCommandUsage*`, `CliProcessCommand`, `ICliModule`/`CliModule`, `ICliCommandRegistry`/`CliCommandRegistry`, `ICliCommandExecutorService` and its implementations, and the output a command writes (`ICliOutput`, `CliOutput*`, `CliStructuredOutput`, `CliStreamingOutput`, `CliCollectingOutput`, `CliResponseBuilder`, `CliStructuredResponse`), with their Python and .NET counterparts. The test for a name: it has `Command`, `Processor` (of a command), `Module` (a set of commands) or `Output` in it, or it is a type only a command's signature uses. Everything else follows the rule: the builder, the server factory and options, secrets, connections, events, jobs, flows, identity, plugins, migrations, tables (`QdBuilder`, `createQdServer`, `IQdSecrets`, `IQdEventBus`, `IQdJob`). The public-identifier export used for verification lists the kept names explicitly, so the three servers keep the same set.
- **Identifier rule scope.** It applies to identifiers the server packages export and their internal names, matching `Cli`/`ICli`/`Qcli` as a whole word part (`CliBuilder`, not `Client`). It does not apply to: web-cli's types (`ICli*` from `@qodalis/cli-core`, which the Console imports and keeps), the Console's own component names that refer to the CLI panel (`ConsoleCliPanel`), a host application's own names (RateBell's `RateBell.Cli` project), and **any EF migration id or migration class name** in the servers or in a host (`20261123211310_QcliTableNames`): a changed id runs the migration again.
- **Old and new table both present.** The server exits naming both; it never merges or picks. A rename interrupted on a database without transactional DDL resumes at the next start (old present, new absent → rename).
- **Every copy stops for the upgrade**, not only with RabbitMQ: lock keys change, so a 3.0 copy and a 3.1 copy would not exclude each other. The upgrade notes say so first.
- **Stored package names are rewritten with the package mapping** in the same first-start step as the event sources: wherever a row or a data-folder file stores an official package name (event sources that decide who may claim `system`, plugin state, `plugin-settings.json`, `installed.json`, consumer groups, flow triggers). The builder enumerates the places per server; the upgrade tests assert that an official plugin's stored rows keep their standing.
- **Plugins installed at run time.** An installed official server plugin is reinstalled under its new name at 3.1.0 at first start (Node: `<dataDir>/server-plugins`; Python: the new entry-point group; .NET: its plugin folder), keeping its settings. Official Console modules are updated to 3.1.0 the same way. A third-party plugin built for the old names is left on disk, not loaded, and reported in one notification per plugin ("built for server 3.0; ask its author for a 3.1 version"). If the registry cannot be reached the server starts without those plugins, says so, and retries at the next start.
- **The startup refusal uses a fixed list**: exactly the variables each server reads at 3.0.0 (one shared fixture for the three servers), not the prefix. Variables the server sets for its own child processes (`QD_SHELL_ID`, `QD_SHELL_TOKEN`) and test variables are renamed but are not on the list, and an unrelated `QCLI_URL` exported for an old mcp-cli does not stop a server.

## Clients

- **Console** (app, kit, 14 modules, portal): every route literal, `base: '/qd/admin/'`, dev proxy, the 13 `serverPlugin.ts` maps and module manifests with the new package names, storage keys, CSS contract. Third-party Console plugins must rebuild against the new kit (`.qd-extension`). The site in `site/` (82 files, 11 languages) changes in the same pull request.
- **web-cli**: the server client and the plugins that call a server use `qd` paths. Version discovery (`GET /api/qd/versions`) no longer falls back to a guessed path: when discovery finds nothing it probes `/api/qcli/versions` once, only to say "this server is older than 3.1; upgrade it or use CLI 3.0", and never talks to it. `qd login` accepts `qd_pat_`. `qd init --kind server` generates the new names and pins 3.1.0. Docs, AI guide (`docs/ai`), README.
- **mcp-cli**: variables, tools, scheme, proxied path `/api/qd/mcp`; at start it exits with the new name if an old `QCLI_*` variable is set. `npm run sync-docs` after web-cli.
- **pwa-cli, examples, cli-games**: a README link and one test mock; they pick the rest up from the web-cli release.

## Plugin store

- Route `/api/v1/qd/marketplace` only; moderation `/qd/marketplace/admin`; health checks in `Dockerfile` and `compose.yml`; site and admin clients.
- Discovery and dependency rules use the new prefixes. **Both** generations of names stay reserved to the official publisher, so a freed `qodalis-cli*` or `Qodalis.Cli*` name cannot be claimed.
- Listings: the indexer lists the new packages; listings keyed by an old official package name are removed in the same deploy. A third-party plugin built for the old names is refused by its `serverRange` and stays listed until its author republishes.
- The GitHub OAuth app's callback changes to `…/api/v1/qd/identity/github/callback` at the moment of the deploy (one URL per app; the owner changes it).
- Its database goes through the same first-start steps (`QcliUsers`, `QcliMigrations`, source `qcli-users`); `pg_dump marketplace` first. Publishers run `qd login` again.

## RateBell

Dev first, production after the app versions are in the stores.

1. Packages `Qodalis.Server.*` 3.1.0, namespaces, renamed identifiers (181 files); web app on `@qodalis/*` 3.1.0.
2. One EF migration renames the 25 `Qcli*` tables with keys and indexes (RateBell owns the schema, so the plugins' own rename is off), with the model snapshot; the three raw SQL sites and the data explorer allow-list follow. Stored report definitions are checked for table names before the migration is written.
3. Routes its code names (`AddRoutePermission`, the usage filter, the SPA exclusion `/qcli/`, the web client's `cli()` helper, the blog under `/api/qd/content/public`, the Console link), the scope `qcli-admin`, `QD_APP_VERSION`, `QD_APP_BUILT_AT`, `QD_DATA_DIR=/data/qd-data` with the volume folder renamed on the VM, developer docs showing `qd_pat_`.
4. Order: Android, AppGallery and iOS builds with the new web bundle are released and approved; then `main` moves and the server switches. Developer tokens stop working at that moment: integrators are told beforehand on the Developers page. An old install keeps working except the blog and comments.
5. Rollback: production dumps the database before each deploy; rolling back is the previous image plus that dump, and the `qcli-data` folder name.

## Release order

1. Owner's side, before anything publishes: rename the three GitHub repositories; update the nuget.org trusted publishing policy for the renamed repository; confirm the PyPI and npm tokens may create new project names.
2. Servers 3.1.0 (the three together) → Console 3.1.0 (admin plugins pin it, as today: Console first if the pin needs it) → web-cli 3.1.0 (with `qodalis` 3.1.0) → mcp-cli 3.1.0 → Plugin store → RateBell dev → RateBell production.
3. After the new names are on the registries: the old npm packages are deprecated with a pointer to their new names, from an exact list generated from the 3.0.0 manifests of the three server repositories plus `@qodalis/cli-server-portal` (never by prefix: `@qodalis/cli-server`, `cli-server-logs` and `cli-server-jobs` are web CLI plugins and stay); the PyPI and NuGet packages get a final README note and, on nuget.org, deprecation with the alternate package (owner, in the web interface).
4. Workspace: submodule folders `server-node`, `server-python`, `server-dotnet`, `docker-compose.yml`, `CLAUDE.md`.

## How it is verified

- A script fails CI if a forbidden string appears outside an allow-list (changelog history, frozen cryptographic constants, the migration code that names old tables and folders, the old-server probe, the startup refusal list). In the servers, the Console, mcp-cli and the Plugin store the forbidden strings are `qcli`, `cli-server`, `Qodalis.Cli`, `qodalis_cli` (case-insensitive). In web-cli and pwa-cli, whose own product keeps `qcli` and the `@qodalis/cli-server*` client plugins, only server-facing strings are forbidden: `/qcli` in a path, `qcli_pat_`, `QCLI_`, `@qodalis/cli-server-node|-abstractions|-plugin-|-portal`, `qodalis-cli-server`, `Qodalis.Cli`, `qodalis_cli`.
- Upgrade tests per server and store kind: a database, data folder, Redis config and vault written by 3.0.0 (the existing `node-written`, `python-written`, `dotnet-written` fixture sets, plus a 3.0.0 database dump) start under 3.1.0 and read back the same content; a second start changes nothing; a `QCLI_*` variable stops the start.
- The cross-server parity fixtures are regenerated under the new names and read by the other two servers.
- An export of every public identifier per server before and after, diffed against the mapping: no name lost, none unmapped.

## Left to the builder

The codemod's implementation; the handful of identifiers where `Cli` is not a prefix word; index and constraint naming per database; whether Python and .NET hash tokens as Node does (it does not change the decision); the audit action and event type names, which are renamed only if they contain `qcli`.
