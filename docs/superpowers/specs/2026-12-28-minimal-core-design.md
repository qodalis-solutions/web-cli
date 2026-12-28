# Minimal core, everything else as plugins: design of web-cli 3.0

Date: 2026-12-28. Status: accepted 2026-12-28.
Issue: web-cli#247 (web CLI part). The servers (cli-server-node#105, cli-server-python#110,
cli-server-dotnet#130) and the Console (qodalis-console#80) get their own designs later.

## 1. What this is

`@qodalis/cli` becomes a small engine that reaches the first prompt fast. Every command a host may not need
moves into a plugin package with the same command names and the same behavior. A host chooses what it loads; a
preset gives back the 2.x set in one line. Commands that are installed but not used yet cost almost nothing,
because their code loads on first use.

Two packages have "core" in their story, and they are different things. In this document **the core** is the
engine package, `@qodalis/cli`: that is what shrinks. **`@qodalis/cli-core`** is the contracts package
(interfaces, tokens, models, small helpers, no engine and no commands). It stays, every plugin keeps depending
on it and only on it, and what changes in it is additive: the `lazyCommands` helper and a larger
`ICliServerManager` interface; `semver` leaves its startup path, and `API_VERSION` becomes 3.

This is a breaking release, **3.0.0**, done in one step (decided 2026-12-28: no intermediate 2.x release with
lazy loading only).

Why: today every host downloads and parses the whole engine, whether it uses `htop`, `ssh` or the panel or not.
The product is embedded in other people's pages (and in the Console, the phone app and the docs), so the cost
of the first prompt is paid by every visitor of every host.

## 2. Where the bytes are today (v2.16.0)

Measured with esbuild: `packages/cli/src/public-api.ts` bundled and minified, with `@qodalis/cli-core` inlined
and xterm and rxjs external. Total **651 KB minified, 187 KB gzipped**.

| Part | Minified | Share |
|---|---|---|
| Server client (`server`, `ssh`, proxy, linked servers, health monitor, output rendering) | 104 KB | 16% |
| The ~30 small commands (`cal`, `json`, `convert`, `random`, ...) | 70 KB | 11% |
| `pkg` (command, installer, store client) plus `semver` (from cli-core) | 65 KB | 10% |
| Panel | 47 KB | 7% |
| `nano` and the editor, `htop`, `debug`, `events`, `services`, `feedback`, `ps`, `kill` | 51 KB | 8% |
| `configure` and `theme` commands | 26 KB | 4% |
| Test harness | 12 KB | 2% |
| Engine essentials: services 60, input 41, cli-core 40, executor 33, engine 14, context 11, completion 8, state 7, wasm loader 6, registry 5, parsers 5, `help` 8, `history` 3, rest | about 275 KB | 42% |

Consequences for the plan:

- Moving only the small commands saves 11%. The server client and `pkg` cost more than all of them together.
- The engine essentials alone are about 80 KB gzipped. The issue's example budget of 60 KB gzipped cannot be
  reached by moving commands; it needs lazy loading inside the engine too (section 6).
- The package is published as one file with `new XProcessor()` at module level, so a host's bundler cannot
  remove anything today.

## 3. Goals, non-goals, anti-goals

Goals:

1. The eager JavaScript of a host that uses only the core is **at most 76 KB gzipped (77,824 B)** (engine plus cli-core,
   without xterm). 60 KB stays the stretch target and is tracked in the same report.
2. A host that adds the full preset pays for the server client's boot part and for small command descriptions,
   not for the commands: **at most 100 KB gzipped** eager.
3. Same commands, same parameters, same output as 2.16 when the full preset is used. A golden list checks it.
4. Budgets are enforced in CI; time-to-prompt is measured and reported on every PR.
5. The docs get an Architecture page with diagrams (section 12).

Non-goals:

- The servers and the Console (their own issues).
- Changing what any command does, or its name.
- Restructuring the language packs (section 10a).
- A 2.x release that deprecates things first.

Anti-goals (the release fails if any of these happens, even if the numbers are met):

- A plugin built for 2.x half-works on 3.0. It is refused as a whole, with a message that says why and what
  to install instead (section 10).
- A host that uses the full preset loses a command, a parameter or a translation.
- `pkg add <name>` stops working for a moved package.
- Two copies of the engine end up in one page.

## 4. Approaches considered

**A. Two releases.** 2.17 adds lazy loading inside the current package (no breaking change), 3.0 moves the code
into packages later. Hosts get faster without doing anything, and the migration comes later. Rejected by the
owner: one migration, one release.

**B. Straight to 3.0, lazy loading and package split together (chosen).** One migration guide, one coordinated
round of downstream bumps. Hosts get nothing until they migrate, and the release is large; section 14 orders
the work so that each step builds and passes on its own.

**C. Split packages, no lazy loading.** Simpler, but a host that wants every command is back to loading
everything at startup, and the core cannot reach the budget (`pkg`, `configure` and `theme` must stay in it).
Rejected: it misses goal 2 and the issue's point 3.

Inside B, two sub-choices:

- *Where lazy descriptions come from*: written by hand next to each command, or **generated** from the real
  processor. Generated (chosen): about 60 commands, and a hand-written copy of names, parameters and
  descriptions drifts. A `--check` mode in CI fails on a stale file.
- *Panel and test harness*: sub-paths of `@qodalis/cli` (`@qodalis/cli/panel`), or **their own packages**
  (chosen). The CommonJS build cannot share chunks between entry points, so a sub-path would carry a second
  copy of the engine classes. A package that keeps `@qodalis/cli` external has no such problem and uses the
  build and publish plumbing every other package already uses.

## 5. Packages after the change

```mermaid
flowchart TB
    core["@qodalis/cli-core<br/>interfaces, tokens, models, helpers"]
    engine["@qodalis/cli<br/>the engine and the core commands"]
    panel["@qodalis/cli-panel<br/>tabs, panes, panel controller"]
    testing["@qodalis/cli-testing<br/>CliTestHarness, contracts"]
    wrappers["@qodalis/angular-cli, react-cli, vue-cli"]
    apps["Apps: cli-nano, cli-htop"]
    groups["Command groups: cli-text, cli-datetime,<br/>cli-convert, cli-browser, cli-system, cli-debug"]
    server["@qodalis/cli-server"]
    other["the other 34 plugins, games,<br/>Plugin store plugins"]
    std["@qodalis/cli-preset-standard"]
    full["@qodalis/cli-preset-full"]

    engine --> core
    panel --> engine
    testing --> engine
    wrappers --> engine
    wrappers --> panel
    apps --> core
    groups --> core
    server --> core
    other --> core
    std --> apps
    std --> groups
    full --> std
    full --> server
```

The rule the picture shows: **a plugin depends on `@qodalis/cli-core` only, never on `@qodalis/cli`.** What a
plugin needs from the engine it gets at run time, through a token and an interface that live in cli-core. This
is already true for all 34 plugins; the moved code has to follow it too, because each plugin's `pkg add` bundle
inlines its dependencies, and an engine import would put a second engine in the page.

### 5.1 How the commands are grouped

Three rules decide where a command goes:

1. **A full-screen program is its own package**, named after its command, like the existing single-tool
   plugins (`cli-curl`, `cli-qr`): `nano`, `htop`.
2. **Small commands are grouped by what the person is doing**, so that the name after `pkg add` says what
   arrives. A group has two to six commands; a command that fits no group stays alone rather than being
   forced into one.
3. **A command that is the face of an engine service stays in the core**, loaded on first use when it is
   not needed at startup.

| Package | `pkg add` | Commands | What it is |
|---|---|---|---|
| `@qodalis/cli` | (always there) | Eager: `help`, `clear`, `echo`, `history`, `version`, `alias`, `unalias`, `export`, `unset`, `env`, `test`, `true`, `false`, `sleep`, `hotkeys`. On first use: `pkg`, `configure`, `theme`, `font-size`, `snippet` | The engine and the shell |
| `@qodalis/cli-nano` (new) | `nano` | `nano` | The text editor |
| `@qodalis/cli-htop` (new) | `htop` | `htop` | The process and service monitor |
| `@qodalis/cli-text` (new) | `text` | `string` (from the plugin `@qodalis/cli-string`, which it replaces), `json`, `diff`, `lorem`, `random`, `seq`, `yes` | Produce, change, format and compare text |
| `@qodalis/cli-datetime` (new) | `datetime` | `cal`, `time`, `timestamp` | Dates and times |
| `@qodalis/cli-convert` (new) | `convert` | `convert`, `color` | Units and colors |
| `@qodalis/cli-browser` (new) | `browser` | `open`, `clipboard`, `capture`, `ping`, `eval` | What the browser does for the terminal: tabs, clipboard, downloads, requests, JavaScript |
| `@qodalis/cli-system` (new) | `system` | `ps`, `kill`, `services`, `uname`, `uptime`, `screen` | Processes and information about this terminal |
| `@qodalis/cli-debug` (new) | `debug` | `debug`, `events`, `feedback` | Look inside the CLI and report a problem |
| `@qodalis/cli-server` (new) | `server` | `server`, `ssh` | The server client (section 7) |

Everything in the new packages loads on first use, except the boot part of `cli-server`.

Not command packages:

| Package | Contents |
|---|---|
| `@qodalis/cli-panel` (new) | Everything under `panel/` today. Imported by the wrappers' panel components only |
| `@qodalis/cli-testing` (new) | `CliTestHarness`, `runCliFileSystemContract`. A dev dependency |
| `@qodalis/cli-preset-standard` (new) | `standardPreset`: nano, htop, text, datetime, convert, browser, system, debug. Every 2.x command that needs no server |
| `@qodalis/cli-preset-full` (new) | `fullPreset`: standard plus the server client. Exactly what 2.x had built in |

Why the core keeps what it keeps: `echo` is extended by the files plugin (redirection), `test`/`true`/`false`
and `sleep` are what scripts are written with, `export`/`unset`/`env` are the face of the environment service,
`font-size` belongs with `theme` (both change how the terminal looks and both are saved settings), and
`snippet` is the sibling of `alias`. The eager ones are about 15 KB minified together; the others cost
nothing until used.

The presets are plain arrays of modules, so the wrappers need no new option:

```ts
import { fullPreset } from '@qodalis/cli-preset-full';
<Cli modules={[...fullPreset, guidModule]} options={options} />
```

`fullPreset` is "everything 2.x had built in", not "every official plugin". The issue says both in different
places; the migration guide's promise ("use the full preset to keep 2.x behavior") only holds for the first,
and the second would make one import pull ten language packs and six games.

## 6. Loading on first use

### 6.1 The mechanism

A module registers **command stubs**: objects that satisfy `ICliCommandProcessor` with everything `help`,
completion and `configure` read (name, aliases, description and its key, long description, examples,
parameters, sub-commands, metadata, state configuration, configuration options), and no command code.

```mermaid
sequenceDiagram
    participant U as User
    participant X as Executor
    participant R as Registry
    participant S as Stub
    participant C as Chunk (import)
    U->>X: cal 2027
    X->>R: find "cal"
    R-->>X: stub
    X->>S: resolve()
    S->>C: import('./commands')
    C-->>S: real processors of the module
    S->>R: replace the module's stubs
    R-->>X: real processor
    X->>X: initialize(), validate, run
    X-->>U: output
```

- cli-core gets `lazyCommands(manifest, load)`. It returns the stubs; `load` is the module's
  `() => import('./commands')`. One chunk per package, loaded once, replaces all of that module's stubs.
- The registry gets `resolve(processor)`. The executor calls it before hooks, validation and execution. For a
  real processor it returns it at once. Completion of a parameter's values that needs the real processor
  resolves it too.
- A stub can be replaced by its real processor even when the real one is sealed; nothing else can replace it.
- While a chunk loads for more than about 150 ms the terminal shows the spinner. If the import fails (offline,
  a chunk missing after a deploy), the command fails with a clear message and the stub stays, so a retry works.
- `initialize()` of a lazily loaded processor runs when it is loaded, not at boot.
- `help` (the list) and tab completion use the stubs only. `help <command>` and `<command> --help` load the
  chunk, because the long help of 49 commands is code (`writeDescription`), not data. If the chunk cannot be
  loaded, help falls back to what the stub has: description, parameters, examples.

### 6.2 What may be lazy

A command may be lazy only when its `initialize()` has no effect a user can see before the command is first
run. Boot work (restoring a saved theme, connecting to servers, loading aliases, starting a background
service) stays in a small eager part: the module's `onInit`, or an eager service. Each moved command's
`initialize()` is audited when it moves; the result is recorded in the package's README table of commands.

Known cases:

- `theme`: today the command's own `initialize()` applies the saved theme and follows theme changes from
  other tabs. That part is pulled out into an eager service that keeps reading the same state store (so saved
  themes survive the upgrade); the command is lazy.
- `configure`: the option defaults and the state it restores stay eager; the command and its menus are lazy.
- `pkg`: restoring installed packages at boot stays eager and small; the installer, the store client and
  `semver` load with the command. `semver` must leave the eager path of cli-core (a small comparison for the
  boot-time dependency check, the full library behind the lazy part).
- `services`, `ps`, `kill`, `htop`: the background service registry stays in the engine; the commands are
  lazy and reach it through its token.
- `nano`: the syntax highlighter registry stays in the engine (server output uses it too); the editor buffer
  and renderer move with the command.
- `server`: section 7.

### 6.3 The manifest

`tools/build-command-manifest` instantiates a package's processors in Node, runs them through the registry's
`describe()` plus the fields above, and writes `src/lib/commands.manifest.ts`. The file is committed. CI runs
the tool with `--check` and fails when the file is stale, the same way `copy-readmes --check` works. Functions
(parameter and option validators) are not in the manifest; they run after the real processor is loaded, which
is always before execution.

A processor that touches `window` in its constructor breaks the tool and is fixed as part of the move.

### 6.4 Inside the engine

The engine's own build turns on ESM code splitting. Behind `import()`:

- `pkg`, `configure`, `theme` (stubs, as above);
- the heavier input modes (`readSelect`, `readMultiSelect`, `readSelectInline`, date, file, number): the reader
  methods are already asynchronous;
- the script runner (used when a script or a control structure runs, not for a single command);
- the WebAssembly helper: no fetch during boot. It is requested when the browser is idle after the first
  prompt; the JavaScript fallback serves until it arrives.

The `pkg add` bundles (IIFE) cannot split; there `import()` becomes a deferred `require`, in the same file. That
is fine: a `pkg add` bundle is itself loaded on demand. The CommonJS build splits too (corrected during the
build: it was first assumed to stay in one file).

## 7. The server client: `@qodalis/cli-server`

The largest piece and the one with the most hidden users. The package is named `cli-server` (decided by the
owner 2026-12-28, replacing the earlier `cli-remote`): the name is free on npm, and the servers' own packages
(`@qodalis/cli-server-node` and the others) are to lose the `cli` part later. The commands keep their names
(`server`, `ssh`). The module's name stays `'@qodalis/cli-server'`, the name the built-in module already has in
2.x; that string is what dependents put in `dependencies`.

- `CliEngineOptions.servers` stays where it is, with the same shape. The engine no longer reads it. The server
  module's boot hook does: it connects to the configured servers, restores the linked ones and adds its steps
  to the boot log, as the engine does today.
- When `servers` is set and no module provides the server manager, the boot log shows a warning that names
  `@qodalis/cli-server` and the fix. Without that, a 2.x host that upgrades would silently lose its server
  commands.
- The server manager is reached through `ICliServerManager_TOKEN` in cli-core (it exists; the value is the
  string `'cli-server-manager'`, which data-explorer, todo, server-jobs and the panel status already use). The
  interface in cli-core grows to what those callers need, so none of them imports the plugin.
- `server-logs` and `server-jobs` extend the `server` command; `data-explorer` has its own `data` command and
  extends the server's `data` proxy command. All three declare `dependencies: ['@qodalis/cli-server']` in their
  module (boot skips a module whose dependency is missing, with a message), and their `package.json` lists it
  as a peer.
- **The order at boot does not change**: servers are connected before any other module's `onInit` runs, so
  proxy commands exist when plugins start, the same `data` command wins as today, and `help` lists the same
  things. The server module boots first (`bootPriority: -100`; `bootPriority`, lower first, default 0, dependencies win, is the field that orders boot; `priority` orders only `onAfterBoot`, as in 2.x) and connects in its own boot hook. The users
  plugin's token provider is passed as a service, before any module boots, as today.
- Eager part: manager, connection, proxy command registration, auth, health monitor. Lazy part: the `server`
  and `ssh` commands with the link sub-commands, the shell session, and the output renderers for tables, pager
  and live blocks (loaded when a server command first writes such output).

What the engine uses from `server/` today moves the other way, into the engine or cli-core, as general
features:

| Today | Becomes |
|---|---|
| `context` imports `escapeControl` (output text) | A helper in cli-core |
| `context` imports `takeOfferedCommand` (a command offered by output) | Stays an engine feature; the server output renderer calls it through the context |
| `history` and `context` import `redactSecrets` (linked server tokens) | A history redactor extension point: modules register patterns; the server module registers its own |
| `help` reads `CliServerManager` to group server commands | `help` groups by the processor's metadata (`module`, source), which proxy commands already carry |
| `debug` reads the server manager | `debug` moves to cli-debug and looks the token up optionally |
| The engine registers the server name completion provider | The server module registers it |
| The panel status reads `'cli-server-manager'` | Unchanged; it is already optional |

## 8. Boot

```mermaid
flowchart LR
    a["new CliEngine<br/>mark boot start"] --> b["terminal and services"]
    b --> c["server module (if present):<br/>connect to servers<br/>(bootPriority -100)"]
    c --> d["core module:<br/>eager commands, stubs<br/>(bootPriority 0)"]
    d --> e["host modules in dependency order:<br/>stubs, onInit"]
    e --> f["welcome, first prompt<br/>mark prompt"]
    f -.-> g["idle: wasm helper"]
    f -.-> h["first use: command chunks"]
```

The engine records two marks, boot start and first prompt, and exposes `engine.bootMetrics`
(`timeToPromptMs` and the duration of each boot step). `debug` shows them. Connecting to servers is reported
as its own step, so a slow server does not hide an engine regression.

## 9. A command that is not installed

The core holds a small table from each moved command to its package (29 commands and 22 aliases, under 1 KB; `packages/cli/src/lib/executor/moved-commands.ts`). When a
command is not found and is in the table:

```
cal: command not found. It is part of @qodalis/cli-datetime.
Install it for this browser:  pkg add datetime
```

`help <command>` answers the same way. `pkg add` asks the Plugin store first and then tries
`@qodalis/cli-<name>` on the CDNs, so the nine packages must be listed in the store. The not-installed message for `server` and `ssh` says
`pkg add server`. `KNOWN_PLUGIN_SHORT_NAMES` (used by `pkg` search and browse) gets
the nine names too. Loaded with `pkg add`, the server module connects to the configured servers when it
registers, not only at boot.

## 10. Plugins built for 2.x

3.0 does not run them (decided 2026-12-28, replacing an earlier decision the same day to run them). Every
plugin is rebuilt for 3.x; the official ones in this release, the games and the Plugin store's right after.

- **`API_VERSION` becomes `3`.** A module with a lower `apiVersion` is refused at boot with the message that
  exists today, extended with the fix: `Plugin "<name>" was built for CLI 2. Install a version for CLI 3.`
- `pkg add` and the store listing already require the plugin's API version to equal the runtime's and its
  cli-core peer range to accept the running core. No change in the rule: a 2.x version shows as not
  installable, and `pkg add` picks the newest version that fits, as today.
- Every package in this repo is republished as 3.0.0. `inject-versions` writes `API_VERSION = 3` (it is
  hard-coded there). The ten plugins that declare `requiredCoreVersion: '>=2.0.0 <3.0.0'` change it to
  `'>=3.0.0 <4.0.0'`.
- `qd init` templates: `qodalis.apiVersion: 3`, cli-core `^3.0.0`. `qd publish` and `qd doctor` flag a plugin
  that still targets 2.
- The plugin API itself does not change shape. A 2.x plugin's source compiles against cli-core 3 as it is;
  the author raises the version and republishes. The migration guide has that as its plugin-author section.

## 10a. Translations

The language packs stay as they are: one flat file per language that keeps the keys of the moved commands
(`cli.server.*` is 199 of about 1,100 keys). A key for a command that is not installed costs a few bytes and
breaks nothing. English defaults move with each command, because they are inline in the code. Panel labels
move with the panel.

## 11. Measuring and enforcing

- `tools/check-size.mjs` bundles each entry with esbuild (already a dependency), follows only static imports,
  gzips, and compares with `size-budget.json`. It runs in `build.yml` after the build, writes a table to the
  job summary and fails on a number over its budget. No new dependency (the issue names `size-limit` as an
  example; this does the same in about 50 lines).

  | Entry | Budget, gzipped |
  |---|---|
  | `@qodalis/cli` with cli-core, eager | 76 KB (stretch 60) |
  | The above plus `fullPreset`, eager | 100 KB |
  | Each command package's stub entry | 3 KB |

  The first task measures; if a budget turns out wrong it is changed there, with the reason, before any code
  moves. After that a budget only goes down.
- Time-to-prompt: a Playwright test (new dev dependency in web-cli) loads production builds of `demo-minimal`
  (core only) and of a page with the full preset, five runs each, and reports the median in the job summary.
  It fails only on a gross regression (more than twice the committed baseline), because shared CI machines are
  too noisy for a tight time limit. Bytes are the hard gate.
- The golden list: `tests/fixtures/commands-2.16.json` is the output of `describe()` on 2.16.0. A spec
  registers the core plus `fullPreset` and compares names, aliases, parameters and sub-commands.

## 12. Documentation

A new page, **Architecture**, in the docs under Core concepts, with inline SVG figures in the existing
convention (`<figure class="diagram">`, the `dg-*` classes, theme tokens only, title and description for
screen readers, sideways scroll on narrow screens):

1. **The packages**: the layers of section 5 and the rule that plugins depend on cli-core only.
2. **What is in the core and what is a plugin**: each command in its package, the two presets as outlines.
3. **Boot**: section 8, from `new CliEngine` to the first prompt, with what loads later.
4. **A command on first use**: section 6.1.
5. **`pkg add`**: store or CDN, the bundle, registration, the command is available.
6. **A server command**: the terminal, the server module, REST and WebSocket, output rendering.

Also:

- `built-in-commands` and `data/commands.ts` are regrouped by package; the home page count follows.
- `migration`: a 3.0 section (section 13).
- `panel-api`, `engine-api`, `server-integration`, `connect-your-server`: import paths, the server module.
- The AI guide (`docs/ai/01-overview.md` packages table, `02-web-plugins.md` testing and registration,
  `04-recipes.md` servers) and a short "minimal core and plugins" principle. Topic headings stay the same,
  because mcp-cli's prompts cite them.
- Each new package has a README (CI requires it).
- The docs site's text is translated into 11 languages; the new page is too.

The diagrams in this document (sections 5, 6.1, 8) are the sources for figures 1, 4 and 3.

## 13. Migration for hosts

| 2.x | 3.0 |
|---|---|
| Every command is there with no modules | `modules: [...fullPreset]` for the same set, or pick packages |
| `servers: [...]` is enough | Add `serverModule` (or the full preset). A boot warning says so |
| `import { CliPanelController, ... } from '@qodalis/cli'` | `from '@qodalis/cli-panel'` |
| `import { CliTestHarness } from '@qodalis/cli'` | `from '@qodalis/cli-testing'` |
| `import { CliServerManager } from '@qodalis/cli'` | `ICliServerManager_TOKEN` from cli-core, or the class from `@qodalis/cli-server` |
| `import { CliCalCommandProcessor, ... } from '@qodalis/cli'` | From the package that now owns the command (section 5.1) |
| `builtinProcessors`, `miscProcessors`, `systemProcessors` | Removed; use the modules |

Unchanged: `CliEngine`, `createCliEngine`, `CliEngineOptions`, `resolveCliHostConfig`, the wrappers' inputs
and props, the wasm and stylesheet paths inside `@qodalis/cli` (the Console and pwa-cli copy them), every
plugin's API shape.

## 13a. Removed in 3.0

A clean major: everything kept only for older versions goes (decided 2026-12-28).

| Removed | Use instead |
|---|---|
| The package `@qodalis/create-cli-plugin`, the root script `create-plugin`, `tools/create-library.js` | `qd init` (`npx -y qodalis@latest init`), `pnpm run qd -- init` in the monorepo. The last 2.x version stays on npm, marked deprecated |
| `CliServerOptions.unsafeHeadersInWebSocketUrl` | WebSocket tickets (users plugin) |
| The Angular wrapper's re-exports of engine classes (`ScriptLoaderService`, `CdnSourceName`, `CliPackageManagerService`, `CliCommandHistory`, `CliCommandExecutor`, `CommandParser` and its types, `openLink`, `getGreetingBasedOnTime`) | Import them from `@qodalis/cli` |
| `@qodalis/cli` re-exporting `ICliUserSessionService_TOKEN` and `ICliUsersStoreService_TOKEN` | Import them from `@qodalis/cli-core` |
| The users plugin's guard aliases (`requireAuthGuard`, `requiredGroupsGuard`, `requiredPermissionsGuard`, `usersGuards`) | The guards in `@qodalis/cli-core` |
| The command name `data-explorer` (alias of `data`) and its notice | `data` |
| `pkg`'s fallback that reads a plugin from a `window` global | Bundles register through the module registry (all 3.x bundles do) |
| `builtinProcessors`, `miscProcessors`, `systemProcessors` | The modules |
| The package `@qodalis/cli-string` (`stringModule`) | `@qodalis/cli-text` (`textModule`); the `string` command is unchanged. The last 2.x version stays on npm, marked deprecated |
| Interface members marked "optional for backward compatibility" in cli-core (`ICliExecutionContext`, progress bars) | They become required |
| "Re-export for backward compatibility" lines inside cli-core's interface files | Internal only: the tokens are exported once, from `tokens` |
| The docs page "Migrating from create-cli-plugin" and the 2.0 sections of the migration page | The 3.0 migration page |

Not removed, because they read data that exists, not old code: stored passwords in the old hash format (users
plugin), files without an owner (files plugin), and plain (v1) output blocks from servers.

## 14. Order of work

One branch, `feature/minimal-core`, one commit or a few per step; each step builds and passes.

1. **Measure.** `check-size`, boot marks and `bootMetrics`, the Playwright report, the golden command list from
   2.16. Budgets confirmed or corrected. No behavior change.
2. **Seams.** The table in section 7, the grown `ICliServerManager` interface, the history redactor, `help`
   grouping by metadata. The engine no longer imports from `server/` except to register it. Still one package.
   `API_VERSION` becomes 3 here (section 10).
3. **Stubs.** `lazyCommands`, `registry.resolve`, the manifest tool, ESM splitting in the engine; `pkg`,
   `configure`, `theme`, the input modes, the script runner and the wasm helper become lazy.
4. **Move**, one package per commit, scaffolded with `qd init`, specs moving with their code:
   `cli-testing` (first, so the others' specs can use it), `cli-text`, `cli-datetime`, `cli-convert`,
   `cli-browser`, `cli-nano`, `cli-system`, `cli-htop`, `cli-debug`, `cli-server`, `cli-panel` (with the
   three wrappers re-pointed in the same commit).
5. **Removals** of section 13a.
5a. **Presets**, the not-installed message, `KNOWN_PLUGIN_SHORT_NAMES`, the publish order in `deploy.yml`.
6. **Hosts in this repo**: demos, docs site, playground, `qd init` templates and their AGENTS.md.
   `demo-minimal` stays core only: it is the page the budget is about.
7. **Docs**: the Architecture page and the rest of section 12, the changelog's 3.0.0 section.
8. **Release** 3.0.0, then downstream.

Downstream, in this order:

- **cli-games, right after 3.0.0 is on npm**: peer range `^3.0.0`, `API_VERSION = 3` in its own
  `inject-versions`, a major release. Until then the games do not load on 3.0.
- **Plugin store** (cli-marketplace), right after 3.0.0 is on npm: check that it reports the 2.x versions as
  not installable for a CLI on API 3 (its own `compatible` flag), list the nine new command packages, and
  check `pkg add nano` and `pkg add server` against the live store.
- **Console**: add the server module (its terminal has `servers` set), keep the wasm copy script.
- **pwa-cli**: add the standard preset (its tests and store screenshots use `nano`, `cal` and
  `events watch`).
- **The four examples**: ranges and lockfiles.
- **mcp-cli**: `npm run sync-docs`.

## 15. Tests

- Specs move with their code: about 28 processor specs, 12 server specs (about 196 cases) and 6 panel specs
  (about 146 cases) leave `packages/cli`.
- Plugin specs that import `CliTestHarness` (30 files) switch to `@qodalis/cli-testing`; the few that import
  built-in classes (`CliHelpCommandProcessor`, `miscProcessors`, `CliServerManager`) import them from their new
  package or use the harness.
- New: stub resolution (first use, concurrent first uses load once, failed import then retry, sealed
  replacement), manifest check, the golden list, the boot warning for `servers` without the module, the
  not-installed message, each moved package through its `pkg add` bundle.

## 16. Left to the builder

- The exact fields of a stub and where `resolve` is called in the executor.
- How `semver` leaves the eager path.
- The interface additions to `ICliServerManager` (driven by the callers listed in section 7).
- Whether a release candidate is published first. `deploy.yml` publishes everything as `latest` today; a
  candidate needs a `next` tag there first.

## 17. Calls made in this document that the owner may want to change

1. The core keeps `echo`, `test`/`true`/`false`, `sleep`, `export`/`unset`/`env` and `hotkeys` eager, and
   `font-size` and `snippet` on first use, beyond the issue's list (section 5.1).
1a. The grouping of section 5.1: nine command packages instead of the issue's four.
2. The budget is 76 KB gzipped (77,824 B) with 60 as the stretch, not 60 (sections 2 and 11).
3. `fullPreset` is what 2.x had built in, not every official plugin (section 5).
4. The panel and the test harness are packages, not sub-paths (section 4).
5. `CliEngineOptions.servers` stays, with a boot warning when the server module is missing (section 7).
6. The language packs are not restructured (section 10a).
7. Size is checked by a small script, not `size-limit`; time is reported, bytes are the gate (section 11).
8. Servers connect before the other modules boot, as today (section 7).
9. `help <command>` may load the command's code (section 6.1).

10. Refusing 2.x plugins is done by raising `API_VERSION` to 3, not by version ranges alone (section 10).

Decided by the owner: straight to 3.0 (section 4), 3.0 does not run plugins built for 2.x (section 10), the
server client is `@qodalis/cli-server` (section 7).
