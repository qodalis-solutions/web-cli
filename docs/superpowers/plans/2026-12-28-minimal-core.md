# Minimal core (web-cli 3.0) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Shrink `@qodalis/cli` to an engine with the shell commands, move every other built-in command into plugin packages that load on first use, and ship it as a clean 3.0.0.

**Architecture:** A plugin registers command stubs generated from its real processors (`lazyCommands(manifest, () => import('./commands'))`); the registry swaps a module's stubs for the real processors on first use. Plugins depend on `@qodalis/cli-core` only and reach engine services through tokens. The server client becomes the module `@qodalis/cli-server`, which owns connecting at boot.

**Tech Stack:** TypeScript, tsup (esbuild), pnpm workspaces, Nx 24, Jasmine on Karma (ChromeHeadless), Playwright (new, for the time-to-prompt report), Angular 22 docs site.

**Spec:** `docs/superpowers/specs/2026-12-28-minimal-core-design.md`. Read it first; section numbers below refer to it.

## Global Constraints

- Branch `feature/minimal-core`, based on `develop`. Linear history: rebase, never merge. No push and no PR unless the owner asks.
- A plugin package imports from `@qodalis/cli-core` only, never from `@qodalis/cli`. Exceptions: `@qodalis/cli-panel` and `@qodalis/cli-testing`, which keep `@qodalis/cli` external.
- Command names, aliases, parameters, sub-commands, output and translation keys do not change. The golden list (Task 1) is the check.
- Package names and contents are exactly those of spec section 5.1. Module `name` equals the npm name. Exported module constant: `<group>Module` (`textModule`, `datetimeModule`, `convertModule`, `browserModule`, `systemModule`, `debugModule`, `nanoModule`, `htopModule`, `serverModule`).
- Budgets, gzipped, eager code only: core (engine plus cli-core) 76 KB (77,824 B); core plus `fullPreset` 100 KB; each command package's stub entry 3 KB.
- `API_VERSION` is `3` from Task 14 on. Versions become `3.0.0` only in Task 17.
- TypeScript: 4 spaces, single quotes, semicolons. Specs in `src/tests/*.spec.ts`, Jasmine.
- New command packages are scaffolded with `pnpm run qd -- init <name> --kind web --description "<text>" --no-install` (it adds the `tsconfig.base.json` alias and the Karma project). `packages/panel`, `packages/testing`, `packages/preset-standard`, `packages/preset-full` are libraries, not plugins: created by copying the shape of `packages/react-cli` (tsup, `project.json`), with an alias added to `tsconfig.base.json` by hand.
- Every new package has a `README.md` (`node tools/copy-readmes.js --check` runs in CI).
- **Processes:** after every test run, `pkill -f "karma|ChromeHeadless"`. Never leave `nx serve`, Vite preview or Playwright browsers running; kill by PID. Before starting one, check with `ps aux | grep` that none is running.
- Run for a package: `npx nx build <name>`, `npx nx test <name>`, `npx nx lint <name>`. Whole repo: `pnpm run build`, `pnpm test`, `pnpm run lint`.

## Review Focus

Conditions the spec implies and that are easy to miss. Each has its test in the task named.

1. **Two commands of one package used at once** (`lorem | json`, or two tabs' worth of quick typing) while the chunk is still loading: it loads once and both run. Task 4.
2. **A lazy command anywhere a command can appear**: in a pipe, after `&&`, with output redirection, inside a script, behind an alias, with `--help` and `--json`. Same result as an eager command. Task 4.
3. **A browser that used 2.x opens 3.0**: saved theme applied before the first prompt, aliases and snippets intact, linked servers kept in storage when `cli-server` is absent and restored when it is present, a 2.x package installed with `pkg add` refused with the message of spec section 10 and no exception. Tasks 6 and 14.
4. **`servers` set without `cli-server`**: one boot warning naming the package, the prompt appears, `server-logs` is skipped with the existing missing-dependency message. Task 11.
5. **The same plugin twice**: in the host's `modules` and again through `pkg add` (or listed twice): registered once, no duplicate commands, no second chunk load. Task 4.

---

### Task 1: Size check, golden command list

**Files:**
- Create: `tools/check-size.mjs`, `tools/check-size.test.mjs`, `size-budget.json`
- Create: `tools/dump-commands.mjs`, `packages/cli/src/tests/fixtures/commands-2.16.json`
- Modify: `.github/workflows/build.yml` (a step after "Build affected projects"), `package.json` (script `size`)

**Interfaces:**
- Produces: `node tools/check-size.mjs [--report]`. Reads `size-budget.json`:
  `{ "entries": [{ "name": string, "entry": string, "external": string[], "budgetGzip": number | null }] }`.
  `entry` is a TypeScript file that imports what is measured. It bundles with esbuild (`bundle`, `minify`, `format: 'esm'`, `splitting: true`, `outdir` in a temp directory), and measures the gzip size of **the entry chunk plus every chunk it imports statically** (dynamic imports excluded). Prints one table row per entry; in GitHub Actions also appends the table to `$GITHUB_STEP_SUMMARY`. Exit code 1 when a size exceeds a non-null budget, unless `--report`.
- Produces: `commands-2.16.json`: `CliCommandDescription[]` from `registry.describe({ includeHidden: true })` over 2.16's `builtinProcessors` plus the server module's processors, plus the `string` plugin's processor (it joins `cli-text`).

- [ ] **Step 1: Write `tools/check-size.test.mjs`** (`node --test`): a fixture entry that statically imports module A and dynamically imports module B. Assert the measured size includes A's marker string's bytes and not B's; assert exit code 1 with `budgetGzip: 1` and 0 with `--report`.
- [ ] **Step 2: Run it.** `node --test tools/check-size.test.mjs`. Expected: fails, `check-size.mjs` missing.
- [ ] **Step 3: Implement `tools/check-size.mjs`.** Static closure from esbuild's metafile: start at the entry output, follow `imports` whose `kind` is `import-statement`.
- [ ] **Step 4: Write `size-budget.json`** with two entries, budgets `null` for now (they are set in Task 17): `core` (`tools/size-entries/core.ts`: `import { CliEngine } from '@qodalis/cli'; new CliEngine(...)` enough to keep the boot path) and `core-full` (the same; the preset import is added in Task 13). `external`: `@xterm/*`, `rxjs`, `rxjs/*`. Paths resolve to source through `tsconfig.base.json` replaced by an esbuild `alias` to `packages/*/src/public-api.ts`.
- [ ] **Step 5: Run.** `node --test tools/check-size.test.mjs` passes. `node tools/check-size.mjs --report` prints `core` near 187 KB gzipped (the spec's measurement). Record the printed numbers in the commit message.
- [ ] **Step 6: Write `tools/dump-commands.mjs`** (bundles a small entry with esbuild for Node, runs it, writes the JSON sorted by `name`) and generate the fixture. The fixture is generated **now, before any command moves**, and is never regenerated.
- [ ] **Step 7: CI.** In `build.yml` add step "Bundle sizes": `node --test tools/check-size.test.mjs && node tools/check-size.mjs`.
- [ ] **Step 8: Commit.** `Tools: bundle size check and the 2.16 command list`

### Task 2: Boot metrics and the time-to-prompt report

**Files:**
- Modify: `packages/core/src/lib/interfaces/services.ts`, `packages/core/src/lib/tokens.ts`
- Modify: `packages/cli/src/lib/engine/cli-engine.ts`, `packages/cli/src/lib/services/cli-boot-log.ts`
- Modify: `packages/cli/src/lib/processors/system/cli-debug-command-processor.ts`
- Create: `packages/cli/src/tests/boot-metrics.spec.ts`
- Create: `e2e/time-to-prompt.spec.ts`, `e2e/playwright.config.ts`, `e2e/baseline.json`; modify `package.json` (dev dependency `@playwright/test`, script `bench:boot`), `.github/workflows/build.yml`

**Interfaces:**
- Produces (cli-core):
  ```ts
  export interface CliBootMetrics {
      /** Milliseconds from the engine's constructor to the first prompt. */
      timeToPromptMs: number;
      steps: { name: string; ms: number }[];
  }
  export interface ICliBootMetricsProvider { readonly bootMetrics: CliBootMetrics | undefined; }
  export const ICliBootMetrics_TOKEN = createCliToken<ICliBootMetricsProvider>('cli-boot-metrics');
  ```
- Produces: `CliEngine.bootMetrics: CliBootMetrics | undefined` (undefined until the first prompt); `performance.mark('qcli:boot:start')` and `('qcli:boot:prompt')`; `window.__qcliBootMetrics` is **not** added (the Playwright test reads the marks).

- [ ] **Step 1: Failing spec** `boot-metrics.spec.ts`: after `await engine.start()` (use the pattern of `engine-boot.spec.ts`), `engine.bootMetrics.timeToPromptMs` is a number `>= 0`, `steps` is non-empty and contains a step for each boot-log step name, and `performance.getEntriesByName('qcli:boot:prompt').length === 1`. A second spec: `debug` output contains `Time to prompt`.
- [ ] **Step 2: Run.** `npx nx test cli`. Expected: the two specs fail.
- [ ] **Step 3: Implement.** Step durations come from the boot log (`setCurrent` to `completeStep`). Register the provider under `ICliBootMetrics_TOKEN`; `debug` reads it through the token.
- [ ] **Step 4: Run.** `npx nx test cli` passes. `pkill -f "karma|ChromeHeadless"`.
- [ ] **Step 5: Playwright report.** `e2e/time-to-prompt.spec.ts` serves `apps/demo-minimal/dist` with `vite preview` on a free port (started and killed by Playwright's `webServer`), loads it five times with a cold context, reads the two marks, writes the median to the job summary, and fails only when the median is more than **2 times** `e2e/baseline.json` (`{ "demo-minimal": <ms> }`, recorded from the first local run). CI step "Time to prompt" after the build: `pnpm exec playwright install chromium --with-deps && pnpm run bench:boot`.
- [ ] **Step 6: Run locally.** `npx nx build demo-minimal && pnpm run bench:boot`. Expected: PASS with a median printed. Check no `vite` or `chromium` process is left.
- [ ] **Step 7: Commit.** `Engine: boot metrics, time-to-prompt report`

### Task 3: Seams between the engine and the server client

Still one package. After this task nothing under `packages/cli/src/lib` outside `server/` imports from `server/`, except `engine/cli-engine.ts` importing `createServerModule`.

**Files:**
- Modify: `packages/core/src/lib/interfaces/services.ts` (grow `ICliServerManager`; add the redactor), `packages/core/src/lib/tokens.ts`, `packages/core/src/lib/utils/` (new `escape-control.ts`, exported from `utils/index.ts`)
- Modify: `packages/cli/src/lib/context/cli-execution-context.ts:45,64,65,487-498`, `packages/cli/src/lib/services/cli-command-history.ts:1,50`, `packages/cli/src/lib/processors/system/cli-help-command-processor.ts:22,374`, `packages/cli/src/lib/processors/system/cli-debug-command-processor.ts`, `packages/cli/src/lib/completion/cli-server-name-completion-provider.ts` (moves to `server/`), `packages/cli/src/lib/engine/cli-engine.ts:373-460`, `packages/cli/src/lib/engine/cli-engine-boot.ts`, `packages/cli/src/lib/server/cli-server-module.ts`
- Move: `packages/cli/src/lib/server/output/command-offer.ts` to `packages/cli/src/lib/context/command-offer.ts`
- Test: `packages/cli/src/tests/history-redactor.spec.ts`, `packages/cli/src/tests/server-module-boot.spec.ts`, existing server specs

**Interfaces:**
- Produces (cli-core):
  ```ts
  export function escapeControl(text: string): string;            // moved as is from server/output/text.ts

  export interface ICliHistoryRedactors {
      /** Adds a redactor; returns a function that removes it. */
      register(redact: (command: string) => string): () => void;
      /** Runs every registered redactor, in order. */
      redact(command: string): string;
  }
  export const ICliHistoryRedactors_TOKEN = createCliToken<ICliHistoryRedactors>('cli-history-redactors');
  ```
- Produces (cli-core): `ICliServerManager` gains every member that `help`, `debug`, `panel/panel-status.ts`, and the plugins `server-jobs`, `server-logs`, `data-explorer`, `todo`, `users` read from the concrete `CliServerManager` today. Find them by replacing the `CliServerManager` type with `ICliServerManager` at each call site and adding what the compiler reports missing. `CliServerManager_TOKEN` in `server/` becomes an alias of `ICliServerManager_TOKEN` (same string, `'cli-server-manager'`).
- Produces: `createServerModule(): ICliModule` with `priority: -100` and an `onInit(context)` that does what `CliEngine.registerRuntimeServices` (the server parts) and `CliEngine.connectServers` do today: registers `ICliServerAuthService_TOKEN` and the manager, reads `context.options.servers`, connects with one boot-log step per server, calls `restoreLinkedServers`, registers the server-name completion provider and the linked-server history redactor.
- Consumes: boot-log access from a module. If `ICliExecutionContext` does not expose it, add `ICliBootLog_TOKEN` in cli-core with the three methods the server module calls (`setCurrent`, `ok`, `warn`, `completeStep`).

- [ ] **Step 1: Failing spec** `history-redactor.spec.ts`: with a redactor registered that replaces `secret` by `***`, a command `echo secret` is stored in history as `echo ***`; after calling the returned remove function it is stored unchanged; with none registered, history is unchanged.
- [ ] **Step 2: Failing spec** `server-module-boot.spec.ts`: an engine built with `servers: [{ name: 'a', url: 'http://localhost:1' }]` and a module with `onInit` that records `context.services.get(ICliServerManager_TOKEN) !== undefined` records `true` (servers are set up **before** host modules boot). An engine built with `servers` and a test-only option that omits the server module shows a boot warning containing `@qodalis/cli-server`, and `start()` resolves.
  The test-only way to omit it: `CliEngineOptions` gets no new field; the spec constructs `CliEngine` with `modulesToBoot` overridden through a subclass.
- [ ] **Step 3: Run.** `npx nx test cli`. Expected: the new specs fail.
- [ ] **Step 4: Implement** the moves of the table in spec section 7. `help` groups server commands by `processor.metadata` (the proxy processors already set `module` and a server name; read `packages/cli/src/lib/server/cli-server-proxy-processor.ts` for the field) and no longer asks the manager.
- [ ] **Step 5: Verify the seam.** `grep -rnE "from '(\.\./)+server" packages/cli/src/lib --include='*.ts' | grep -v "^packages/cli/src/lib/server/" | grep -v spec` prints only the `createServerModule` import in `engine/cli-engine.ts`.
- [ ] **Step 6: Run.** `npx nx test cli` and `npx nx run-many -t test -p server-jobs server-logs data-explorer todo users` pass. Cleanup.
- [ ] **Step 7: Commit.** `Engine: the server client boots as a module; history redactors`

### Task 4: Lazy commands

**Files:**
- Create: `packages/core/src/lib/lazy/lazy-commands.ts`, exported from `packages/core/src/lib/index.ts`
- Modify: `packages/core/src/lib/interfaces/process-registry.ts`, `packages/cli/src/lib/registry/cli-command-processor-registry.ts`
- Modify: `packages/cli/src/lib/executor/cli-command-executor.ts:490,589,689`, `packages/cli/src/lib/services/cli-boot.ts:312-323,584-601`, `packages/cli/src/lib/processors/system/cli-help-command-processor.ts:297`, `packages/cli/src/lib/completion/cli-parameter-value-completion-provider.ts`
- Test: `packages/core/src/tests/lazy-commands.spec.ts`, `packages/cli/src/tests/lazy-commands.spec.ts`

**Interfaces:**
- Produces (cli-core):
  ```ts
  /** What help, completion and configure read about a command. No functions. */
  export interface CliLazyCommandManifest {
      command: string;
      aliases?: string[];
      description?: string;
      descriptionKey?: string;
      longDescription?: string;
      examples?: string[];
      version?: string;
      acceptsRawInput?: boolean;
      valueRequired?: boolean;
      supportsJsonOutput?: boolean;
      metadata?: CliProcessorMetadata;
      parameters?: Omit<ICliCommandParameterDescriptor, 'validator'>[];
      stateConfiguration?: CliStateConfiguration;
      configurationOptions?: Omit<ICliConfigurationOption, 'validator'>[];
      processors?: CliLazyCommandManifest[];
  }
  export interface CliLazyCommandsModule { processors: ICliCommandProcessor[]; }
  export interface ICliLazyCommandProcessor extends ICliCommandProcessor {
      readonly lazy: true;
      /** Loads the chunk once (shared by all stubs of the call) and returns its processors. */
      load(): Promise<ICliCommandProcessor[]>;
  }
  export function lazyCommands(
      manifest: CliLazyCommandManifest[],
      load: () => Promise<CliLazyCommandsModule>,
  ): ICliLazyCommandProcessor[];
  export function isLazyCommand(p: ICliCommandProcessor): p is ICliLazyCommandProcessor;
  ```
  A stub's `processCommand` throws `Error('lazy command was not resolved')`: the executor must never call it.
- Produces (cli-core, `ICliCommandProcessorRegistry`):
  ```ts
  /** The real processor for `processor`: itself, or, for a stub, the one loaded in its place. */
  resolveProcessor(processor: ICliCommandProcessor): Promise<ICliCommandProcessor>;
  ```
  For a stub it awaits `load()`, registers each returned processor in place of the stub with the same `command` (allowed even when the real one has `metadata.sealed`; nothing else may replace a stub), re-parents sub-commands, and returns the processor for the requested stub (matching a sub-command stub by its path). After a failed `load()` the stub stays and a later call tries again.
- Produces: the boot service initializes processors that arrive through `resolveProcessor` (`initialize(context)` once per instance, the existing `initializedProcessors` set).

- [ ] **Step 1: Failing spec** `packages/core/src/tests/lazy-commands.spec.ts`:
  - `lazyCommands([{ command: 'a' }, { command: 'b' }], load)` returns two stubs with `lazy === true`; `load` is not called.
  - `await Promise.all([stubs[0].load(), stubs[1].load(), stubs[0].load()])` calls `load` exactly once.
  - when `load` rejects, `stubs[0].load()` rejects; a second call invokes `load` again.
  - a stub copies every manifest field, and `processors` become nested stubs.
- [ ] **Step 2: Failing spec** `packages/cli/src/tests/lazy-commands.spec.ts`, with `CliTestHarness` and a fake chunk of two processors `lorem2` (writes `L`) and `json2` (writes its piped input upper-cased):
  - `help` lists both before any load; `load` not called.
  - `lorem2` runs and writes `L`; the registry's processor for `lorem2` is no longer lazy; `initialize` ran once.
  - Review Focus 1: `lorem2 | json2` loads once and writes `L`.
  - Review Focus 2: `lorem2 && lorem2`, `lorem2 > out.txt` (with the files plugin's echo redirection pattern from `shell-features.spec.ts`), a script with `lorem2`, `alias x=lorem2` then `x`, `lorem2 --help`, `lorem2 --json`: each equals the result of the same line run with the processors registered eagerly.
  - a real processor with `metadata.sealed = true` replaces its stub; registering a third processor named `lorem2` afterwards is refused as today.
  - a rejecting `load`: the command fails with exit code non-zero and the text `Could not load the "lorem2" command. Check the connection and try again.`; the stub is still registered; a second run after `load` is fixed succeeds.
  - Review Focus 5: registering the same module (same stubs array) twice, and a second module with the same `name`, leaves one `lorem2` and one `load` call.
  - `help lorem2` loads the chunk and calls the real `writeDescription`; when `load` rejects, it prints the stub's description, parameters and examples.
- [ ] **Step 3: Run.** `npx nx test core` and `npx nx test cli`. Expected: fail, `lazyCommands` not exported.
- [ ] **Step 4: Implement `lazyCommands`** and `isLazyCommand`.
- [ ] **Step 5: Implement `resolveProcessor`** and call it in the executor at the three lookups (structured run `:490`, single command `:589`, and before hooks in `executeProcessor`), in `help <command>`, and in parameter value completion when the parameter has no `allowedValues`. Show the context spinner when a load takes more than 150 ms.
- [ ] **Step 6: Run.** Both suites pass. Cleanup.
- [ ] **Step 7: Commit.** `Core: commands that load on first use`

### Task 5: The manifest tool

**Files:**
- Create: `tools/build-command-manifest.mjs`, `tools/build-command-manifest.test.mjs`
- Modify: `.github/workflows/build.yml` (step "Command manifests"), `package.json` (script `manifests`)

**Interfaces:**
- Produces: `node tools/build-command-manifest.mjs [--check] [<package dir> ...]`. With no directories: every package that has `src/lib/commands.ts`. That file's contract (used by Tasks 6 to 11): `export const processors: ICliCommandProcessor[]`. Output: `<package dir>/src/lib/commands.manifest.ts` with
  `export const manifest: CliLazyCommandManifest[] = [...]` (header comment: generated, do not edit, the command to regenerate). `--check`: exit 1 and name the stale files without writing.
- The tool bundles `commands.ts` for Node with esbuild (cli-core aliased to source, everything else external or stubbed with `platform: 'neutral'`), imports it, and maps each processor to the manifest fields of Task 4, dropping functions.

- [ ] **Step 1: Failing test** (`node --test`): a fixture package with one processor having two parameters (one with a `validator`), a sub-processor and `configurationOptions`. Assert the generated file contains the names, has no `validator`, nests the sub-command; `--check` exits 0 right after generating and 1 after the fixture's description is edited.
- [ ] **Step 2: Run.** Expected: fails, tool missing.
- [ ] **Step 3: Implement.** A processor that throws in its constructor under Node makes the tool exit 1 with `<package>: <class> cannot be constructed outside a browser: <message>`.
- [ ] **Step 4: Run.** `node --test tools/build-command-manifest.test.mjs` passes.
- [ ] **Step 5: CI step** "Command manifests": `node --test tools/build-command-manifest.test.mjs && node tools/build-command-manifest.mjs --check`.
- [ ] **Step 6: Commit.** `Tools: generated command manifests`

### Task 6: Lazy loading inside the engine

**Files:**
- Modify: `tsup.shared.ts` is **not** changed; `packages/cli/tsup.config.ts` sets `splitting: true` (ESM only; tsup ignores it for CJS)
- Create: `packages/cli/src/lib/commands.ts` (exports `processors`: `pkg`, `configure`, `theme`, `font-size`, `snippet`), `packages/cli/src/lib/commands.manifest.ts` (generated)
- Create: `packages/cli/src/lib/services/cli-theme-restore.ts`, `packages/cli/src/lib/services/cli-installed-packages-restore.ts`
- Modify: `packages/cli/src/lib/processors/index.ts`, `packages/cli/src/lib/services/cli-boot.ts:466-470` (`buildCoreModule`), `packages/cli/src/lib/processors/theme/cli-theme-command-processor.ts:590-605`, `packages/cli/src/lib/processors/system/cli-packages-command-processor.ts`, `packages/cli/src/lib/processors/configure/cli-configure-command-processor.ts`
- Modify: `packages/cli/src/lib/input/` (the reader that creates modes), `packages/cli/src/lib/executor/cli-command-executor.ts` (script runner use), `packages/cli/src/lib/engine/cli-engine.ts:192` (wasm)
- Modify: `packages/core/src/lib/utils/version-utils.ts`
- Test: `packages/cli/src/tests/engine-lazy.spec.ts`, `packages/cli/src/tests/state-from-2x.spec.ts`

**Interfaces:**
- Consumes: `lazyCommands`, `resolveProcessor` (Task 4); the manifest tool (Task 5); `check-size` (Task 1).
- Produces: the core module's processors are the eager list (`help`, `clear`, `echo`, `history`, `version`, `alias`, `unalias`, `export`, `unset`, `env`, `test`, `true`, `false`, `sleep`, `hotkeys`) plus `lazyCommands(manifest, () => import('./commands'))`. Everything else in `builtinProcessors` stays registered eagerly **until its package moves** (Tasks 8 to 11).
- Produces (cli-core): `compareVersions`, `satisfiesMinVersion`, `minVersionOfRange` implemented without `semver`; `satisfiesVersionRange(version, range): Promise<boolean>` becomes asynchronous and imports `semver` dynamically. Callers: `cli-boot.ts:553-581` (`filterByVersion` becomes async), `marketplace.ts:360-377`.

- [ ] **Step 1: Failing spec** `engine-lazy.spec.ts`: after boot, the registry's `pkg`, `configure`, `theme`, `font-size`, `snippet` are lazy and the fifteen eager commands are not; running `theme list` resolves it.
- [ ] **Step 2: Failing spec** `state-from-2x.spec.ts` (Review Focus 3, the part that concerns the core): with the key-value store pre-filled as 2.16 writes it (capture the exact keys and values by running `theme apply dracula`, `alias ll=help`, `snippet save ...` on the current code in a scratch spec, then paste them as the fixture), boot applies the saved theme **before** the first prompt with `theme` still lazy; `ll` works; `snippet list` shows the saved snippet.
- [ ] **Step 3: Run.** `npx nx test cli`. Expected: both fail.
- [ ] **Step 4: Extract boot work.** `cli-theme-restore.ts`: what `CliThemeCommandProcessor.initialize()` does at `:590-605` (apply the saved theme, follow other tabs), reading the same state store name. `cli-installed-packages-restore.ts`: the part of `pkg`'s `initialize()` that reloads installed packages. `configure`: defaults and state restore move to the place that builds the configuration state at boot. Each command's `initialize()` keeps only what the command itself needs.
- [ ] **Step 5: Stubs.** `commands.ts`, generate the manifest (`node tools/build-command-manifest.mjs packages/cli`), wire `buildCoreModule`.
- [ ] **Step 6: `semver`.** Make the three synchronous helpers dependency-free; move `semver` behind the asynchronous one.
- [ ] **Step 7: Input modes, script runner, wasm.** `import()` for select, multi-select, inline select, date, file and number modes inside the reader methods that create them; `import()` for `CliScriptRunner` where the executor first needs it; replace the boot-time `initWasmAccelerator(...)` call by one scheduled with `requestIdleCallback` (fallback `setTimeout(..., 2000)`) after the first prompt.
- [ ] **Step 8: Run.** `npx nx build cli && npx nx test cli` pass; `ls dist/cli/*.mjs` shows chunk files next to `public-api.mjs`; `node tools/check-size.mjs --report` shows `core` lower than in Task 1 (record both numbers in the commit message). Cleanup.
- [ ] **Step 9: Commit.** `Engine: pkg, configure, theme, font-size, snippet, input modes and the script runner load on first use`

### Task 7: `@qodalis/cli-testing`

**Files:**
- Create: `packages/testing/` (`package.json` name `@qodalis/cli-testing`, dependencies `@qodalis/cli` and `@qodalis/cli-core` as `workspace:^`; `tsup.config.ts` with both external; `project.json`; `README.md`; `src/public-api.ts`)
- Move: `packages/cli/src/lib/testing/*` to `packages/testing/src/lib/`
- Modify: `packages/cli/src/lib/index.ts` (drop `./testing`), `tsconfig.base.json` (alias `@qodalis/cli-testing` to `./dist/testing`), `.github/workflows/deploy.yml:75` (`PRIORITY` gets `testing` after `cli`)
- Modify: the 30 plugin spec files and the `packages/cli/src/tests` specs that import `CliTestHarness`, `CliTestResult` or `runCliFileSystemContract`

- [ ] **Step 1: Move and re-point.** Find the importers: `grep -rlE "CliTestHarness|runCliFileSystemContract|CliTestResult" packages --include='*.spec.ts'`. Inside `packages/cli` the specs import from `@qodalis/cli-testing` too (the harness's own source imports engine classes from `@qodalis/cli`).
- [ ] **Step 2: Nx order.** The harness needs `dist/cli`; give `packages/testing/project.json` `implicitDependencies: ["cli", "core"]`, and add `"testing"` to `implicitDependencies` of every project whose specs use it (plugins do not list it in `package.json`).
- [ ] **Step 3: Run.** `pnpm run build && pnpm test` pass. Cleanup.
- [ ] **Step 4: Commit.** `Testing: the harness is the package @qodalis/cli-testing`

### Task 8: The four small command groups

One commit per package, the same procedure for each.

| Package | Directory | Commands, files under `packages/cli/src/lib/processors/` | Also |
|---|---|---|---|
| `@qodalis/cli-text` | `packages/plugins/text` | `json`, `diff` (with `diff-utils.ts`), `lorem`, `random`, `seq`, `yes` | The `string` command from `packages/plugins/string` (with its `lodash` dependency and specs); `packages/plugins/string` is deleted |
| `@qodalis/cli-datetime` | `packages/plugins/datetime` | `cal`, `time`, `timestamp` | |
| `@qodalis/cli-convert` | `packages/plugins/convert` | `convert`, `color` | |
| `@qodalis/cli-browser` | `packages/plugins/browser` | `open`, `clipboard`, `capture`, `ping`, `eval` | The `system:eval` permission definition moves from `cli-boot.ts` `buildCoreModule` to `browserModule.permissions` |

**Interfaces:**
- Consumes: `lazyCommands`, the manifest tool, `@qodalis/cli-testing`.
- Produces, per package:
  - `src/lib/commands.ts`: `export const processors = [new ...()]`
  - `src/lib/commands.manifest.ts`: generated
  - `src/lib/module.ts`: `export const <group>Module: ICliModule = { apiVersion: API_VERSION, name: '<npm name>', version: LIBRARY_VERSION, description, processors: lazyCommands(manifest, () => import('./commands')) }`
  - `src/public-api.ts`: exports the module **and** the processor classes (`export * from './lib/processors'`) for hosts that imported them from `@qodalis/cli`. The classes are a separate entry point `./processors` in `package.json` `exports` and in tsup `entry`, so importing the module does not pull them.
  - `src/cli-entrypoint.ts`: `bootCliModule(<group>Module)`
  - `tsup.config.ts`: the scaffold's two configs, with `splitting: true` on the first.

Procedure for each package:

- [ ] **Step 1: Scaffold.** `pnpm run qd -- init <name> --kind web --description "<the 'What it is' text of spec 5.1>" --no-install`. Delete the generated sample processor and its spec.
- [ ] **Step 2: Move the processors and their specs** from `packages/cli` (`git mv`). Replace imports of engine internals by cli-core equivalents. Known ones: `cli-time-command-processor.ts` and `cli-uname-command-processor.ts` import `../version` (use the package's own `version.ts`; `uname` reads the engine version through `context` or `ICliBootMetrics_TOKEN`'s neighbour, whichever the context already exposes, not a new import). If a processor needs an engine service that has no token in cli-core, add the interface and token to cli-core in this commit and say so in the commit message.
- [ ] **Step 3: Remove them from `packages/cli/src/lib/processors/index.ts`** (imports, exports, `miscProcessors`/`builtinProcessors` entries).
- [ ] **Step 4: Module, commands file, manifest.** `node tools/build-command-manifest.mjs packages/plugins/<name>`.
- [ ] **Step 5: Spec** `src/tests/module.spec.ts`: registering `<group>Module` in a `CliTestHarness` makes `help` list exactly the package's commands; each command runs (one smoke assertion per command, taken from its moved spec); the commands are lazy before first use.
- [ ] **Step 6: Budget.** Add `{ "name": "<name>-stub", "entry": "tools/size-entries/<name>.ts", "budgetGzip": 3072 }` to `size-budget.json` (the entry imports only the module constant).
- [ ] **Step 7: Run.** `npx nx build <name> && npx nx test <name> && npx nx test cli && node tools/check-size.mjs --report`. The stub entry is under 3 KB. `ls dist/<name>/umd/index.global.js` exists. Cleanup.
- [ ] **Step 8: Commit.** `Plugins: @qodalis/cli-<name> (<commands>) leaves the engine`

For `cli-text`, after Step 2: every importer of `@qodalis/cli-string` / `stringModule` in `apps/` (`grep -rln "cli-string\|stringModule" apps`) switches to `@qodalis/cli-text` / `textModule`; the `tsconfig.base.json` alias and the Karma project of `string` are removed; `apps/docs/src/app/data/plugins.ts` loses the `string` entry (the docs regrouping is Task 16).

### Task 9: `@qodalis/cli-nano`, `@qodalis/cli-system`, `@qodalis/cli-htop`, `@qodalis/cli-debug`

The procedure of Task 8, one commit per package, with these specifics.

| Package | Directory | Moves |
|---|---|---|
| `@qodalis/cli-nano` | `packages/plugins/nano` | `system/cli-nano-command-processor.ts`, `editor/nano-editor-buffer.ts`, `editor/nano-editor-renderer.ts` |
| `@qodalis/cli-system` | `packages/plugins/system` | `system/cli-ps-command-processor.ts`, `cli-kill-…`, `cli-services-…`, `cli-uname-…`, `cli-uptime-…`, `cli-screen-…`; permission `system:services` |
| `@qodalis/cli-htop` | `packages/plugins/htop` | `system/cli-htop-command-processor.ts` |
| `@qodalis/cli-debug` | `packages/plugins/debug` | `system/cli-debug-…`, `cli-events-…`, `cli-feedback-…`; permission `system:events` |

**Interfaces:**
- Produces (cli-core), as needed by the moved code, each with a token and implemented by the engine class that exists today:
  - `ICliSyntaxHighlighterRegistry` and `ICliSyntaxHighlightEngine` (what `nano` and `server/output/highlight.ts` call on `SyntaxHighlighterRegistry` and `SyntaxHighlightEngine`); `editor/syntax/` **stays in the engine**. `SyntaxHighlighterRegistry_TOKEN` moves from `packages/cli/src/lib/tokens.ts` to cli-core with the same string.
  - `ICliWasmAccelerator` access: `ICliWasmAccelerator_TOKEN` (`'cli-wasm-accelerator'`) returning what `getAccelerator()` returns; `nano`'s buffer uses it and keeps its JavaScript path when the service is absent.
  - `ICliBackgroundServiceRegistry` members that `ps`, `kill`, `services`, `htop` call (the token `CliBackgroundServiceRegistry_TOKEN` moves to cli-core, same string).
  - For `debug`: read-only views it prints today (engine and core versions, state store names, wasm status, boot metrics). One interface `ICliDiagnostics` with a single method `collect(): CliDiagnosticsSnapshot`, implemented in the engine, so `debug` has one dependency; `CliDiagnosticsSnapshot`'s fields are exactly the sections `debug` prints today.
  - `events` and `feedback` use `ICliEventBus_TOKEN` and `context` only; `feedback` reads the version from the snapshot or `context`.

- [ ] **Step 1 to 8 per package:** as in Task 8. Order: `nano`, `system`, `htop`, `debug`.
- [ ] **Extra for `nano`:** `command-controls.spec.ts`, `panel-keys.spec.ts`, `resize-prompt.spec.ts` and `cli-environment.spec.ts` in `packages/cli` use `nano` or `htop` as their example full-screen command; replace it there with a ten-line test processor that enters full-screen mode, and move the nano-specific assertions to the new package.
- [ ] **Extra for `debug`:** the server section of `debug` uses `context.services.get(ICliServerManager_TOKEN)` and prints `No server client installed` when absent (spec for both cases).
- [ ] **After the fourth commit:** `packages/cli/src/lib/processors/system/index.ts` exports only `help`, `history`, `hotkeys`, `version` and the `pkg` files; `miscProcessors`, `systemProcessors`, `builtinProcessors` are deleted and `buildCoreModule` lists its processors itself. Run `pnpm run build && pnpm test`. Cleanup. Commit `Engine: no command lists left to export`.

### Task 10: `@qodalis/cli-server`

**Files:**
- Create: `packages/plugins/server/` (scaffolded)
- Move: all of `packages/cli/src/lib/server/` and `packages/cli/src/lib/services/cli-server-auth.service.ts`; the 12 server specs listed in spec section 15
- Modify: `packages/cli/src/lib/engine/cli-engine.ts` (no server import left; `modulesToBoot` no longer adds a server module), `packages/cli/src/lib/services/cli-boot.ts` (permission `shell:execute` moves to `serverModule.permissions`)
- Modify: `packages/plugins/server-logs`, `server-jobs`, `data-explorer`: module `dependencies: ['@qodalis/cli-server']`, `package.json` `peerDependencies` `"@qodalis/cli-server": "workspace:^"`

**Interfaces:**
- Consumes: Task 3's `createServerModule` shape, `ICliHistoryRedactors_TOKEN`, the syntax highlighter and wasm tokens of Task 9, `lazyCommands`.
- Produces: `serverModule: ICliModule` with `name: '@qodalis/cli-server'`, `priority: -100`, `onInit` from Task 3, and `processors: lazyCommands(manifest, () => import('./commands'))` for `server` and `ssh`.
- Produces: two more lazy boundaries inside the package: the shell session (`shell-session.ts`, used by `ssh`) rides with the commands chunk; the output renderers `output/table.ts`, `output/pager.ts`, `output/live.ts`, `output/blocks.ts` are imported with `import()` from the proxy processor the first time a server returns a block that needs them. Plain text output needs no renderer chunk.
- Produces: exports `CliServerManager` and the other public classes from the `./processors`-style second entry point `./internals`, for hosts and specs that used them from `@qodalis/cli`.

- [ ] **Step 1: Failing spec** in `packages/plugins/server/src/tests/server-module.spec.ts`:
  - with `serverModule` and `servers` set, a module depending on it sees the manager in `onInit` (moved from Task 3's spec);
  - Review Focus 4: an engine with `servers` set and **no** `serverModule` boots, shows exactly one warning `servers are configured, but @qodalis/cli-server is not installed. Add serverModule (or fullPreset) to modules.`, and a `server-logs` module in the list is skipped with the existing missing-dependency message;
  - Review Focus 3: linked servers stored by 2.16 (fixture captured as in Task 6 Step 2, with `server add`) are restored when the module is present; when it is absent the stored keys are untouched after boot;
  - registering `serverModule` **after** boot (what `pkg add server` does) connects to `context.options.servers`.
- [ ] **Step 2: Run.** Expected: fails, package empty.
- [ ] **Step 3: Move**, following Task 8's procedure Steps 2 to 4. The moved code's imports of `../processors/system/packages/package-help` (`writeExamples`, `writeUsage`, `writeWrapped`): move those three helpers to cli-core `utils`.
- [ ] **Step 4: The warning** lives in the engine: after modules boot, `options.servers?.length` and no `ICliServerManager_TOKEN` service.
- [ ] **Step 5: Budget.** `size-budget.json`: `{ "name": "server-eager", "entry": "tools/size-entries/server.ts", "budgetGzip": 25600 }`.
- [ ] **Step 6: Run.** `npx nx build server && npx nx test server && npx nx run-many -t test -p cli server-logs server-jobs data-explorer todo users` pass; `grep -rn "server/" packages/cli/src/lib --include='*.ts' -l` prints nothing. Cleanup.
- [ ] **Step 7: Commit.** `Plugins: @qodalis/cli-server, the server client, leaves the engine`

### Task 11: `@qodalis/cli-panel` and the wrappers

**Files:**
- Create: `packages/panel/` (as `packages/testing`; `@qodalis/cli` and `@qodalis/cli-core` external; `sideEffects: false`)
- Move: `packages/cli/src/lib/panel/*`, the six panel specs
- Modify: `packages/cli/src/lib/index.ts` (drop `./panel`), `tsconfig.base.json`, `deploy.yml` `PRIORITY` (`panel` after `cli`, before the wrappers)
- Modify: `packages/angular-cli/src/lib/cli-panel/cli-panel.component.ts:26-83`, `cli-panel-icon.component.ts:2`, `packages/angular-cli/ng-package.json` (allowlist), `packages/react-cli/src/CliPanel.tsx:3-55`, `packages/vue-cli/src/CliPanel.ts:3-56`; the three `package.json` files (peer `@qodalis/cli-panel`), tsup `external`

- [ ] **Step 1: Move and re-point** the imports. `SvgIcon` and the icon constants come from `@qodalis/cli-panel`. What the panel imports from the engine (`keys`, `engine`, `services`, one processor) it imports from `@qodalis/cli`; if a needed symbol is not exported from the engine's public API, export it.
- [ ] **Step 2: Run.** `pnpm run build && npx nx test panel && npx nx test cli` pass. `node tools/check-size.mjs --report`: `core` no longer contains the panel. Cleanup.
- [ ] **Step 3: Check tree shaking.** Add a `size-budget.json` entry `react-cli-terminal-only` whose entry imports only `Cli` from `@qodalis/react-cli`, with `@qodalis/cli` external; `--report` must show under 10 KB gzipped (the panel is not in it).
- [ ] **Step 4: Commit.** `Panel: the package @qodalis/cli-panel`

### Task 12: Presets and the not-installed message

**Files:**
- Create: `packages/preset-standard/`, `packages/preset-full/` (each: `package.json`, `tsup.config.ts`, `project.json`, `README.md`, `src/public-api.ts`)
- Create: `packages/cli/src/lib/executor/moved-commands.ts`
- Modify: `packages/cli/src/lib/executor/cli-command-executor.ts:434,639`, `packages/cli/src/lib/processors/system/cli-help-command-processor.ts`, `packages/cli/src/lib/processors/system/packages/package-utils.ts:9` (`KNOWN_PLUGIN_SHORT_NAMES`), `deploy.yml` (`PRIORITY` ends with the two presets **after** an explicit list of the nine command packages)
- Test: `packages/cli/src/tests/moved-commands.spec.ts`, `packages/preset-full/src/tests/golden.spec.ts`

**Interfaces:**
- Produces: `export const standardPreset: ICliModule[]` = `[nanoModule, htopModule, textModule, datetimeModule, convertModule, browserModule, systemModule, debugModule]`; `export const fullPreset: ICliModule[]` = `[...standardPreset, serverModule]`.
- Produces: `export const MOVED_COMMANDS: Readonly<Record<string, string>>` mapping each of the 28 moved commands (and `string` is **not** in it: it was never built in) to its short package name, e.g. `cal: 'datetime'`, `server: 'server'`.
- Produces: when a command is not found and is in the table, the message
  ```
  <command>: command not found. It is part of @qodalis/cli-<name>.
  Install it for this browser:  pkg add <name>
  ```
  translation key `cli.run.command_moved`. `help <command>` prints the same.

- [ ] **Step 1: Failing spec** `moved-commands.spec.ts`: `cal` on a core-only harness prints the two lines with `@qodalis/cli-datetime` and `pkg add datetime`; `help ssh` prints them with `server`; an unknown command `zzz` prints the existing not-found text; a user alias named `cal` wins over the message; every key of `MOVED_COMMANDS` is a command in `commands-2.16.json` and every command there is either registered by the core or a key of `MOVED_COMMANDS`.
- [ ] **Step 2: Failing spec** `golden.spec.ts`: a harness with the core module's processors plus `fullPreset`, all stubs resolved, `describe({ includeHidden: true })` compared with `commands-2.16.json` on `name`, `aliases`, `parameters` (name, aliases, type, required), `acceptsValue` and nested `commands`. The only allowed difference is the `module` field.
- [ ] **Step 3: Run.** Expected: fail.
- [ ] **Step 4: Implement** the presets, the table, the message, the nine names in `KNOWN_PLUGIN_SHORT_NAMES`. Set `core-full` in `size-budget.json` to import `fullPreset`.
- [ ] **Step 5: Run.** `pnpm run build && pnpm test` pass; `node tools/check-size.mjs --report` prints `core` and `core-full`. Cleanup.
- [ ] **Step 6: Commit.** `Presets: standard and full; a moved command says where it lives`

### Task 13: Removals

Everything in spec section 13a. One commit per row keeps reverts easy.

- [ ] **Step 1:** Delete `packages/create-cli-plugin`, `tools/create-library.js`, the root script `create-plugin`, the `tsconfig.typedoc.json` entry, the `tsconfig.base.json` alias if any. `packages/qodalis-cli/README.md:145`: one sentence, the old package was removed in 3.0. Commit.
- [ ] **Step 2:** Remove `unsafeHeadersInWebSocketUrl` (`packages/core/src/lib/models/server.ts:84-93`) and the code that reads it (`grep -rn unsafeHeadersInWebSocketUrl packages`); its spec cases go. Commit.
- [ ] **Step 3:** Angular wrapper: delete the re-exports in `packages/angular-cli/src/lib/cli/services/index.ts:3-10` and `src/lib/utils/index.ts` (and `utils/command-parser.ts`). Engine: delete the re-export at `packages/cli/src/lib/tokens.ts:76-80`. Fix importers in `apps/`. Commit.
- [ ] **Step 4:** Users plugin: delete the four aliases in `packages/plugins/users/src/lib/guards/users-guards.ts:10-23` and their exports; importers use the cli-core guards. Commit.
- [ ] **Step 5:** data-explorer: remove `aliases = ['data-explorer']` (`cli-data-explorer-command-processor.ts:72`), the notice at `:185-186`, the message `deprecated_name`, its translations in the ten language packs, the README sentence. Spec: `data-explorer` is not found. Commit.
- [ ] **Step 6:** `pkg`: remove the `window[packageName]` fallback (`package-installer.ts:655-661`). Spec: a bundle that only sets a window global installs nothing and reports `did not register a module`. Commit.
- [ ] **Step 7:** cli-core: members documented "Optional for backward compatibility" (`interfaces/progress-bars.ts:88`, `interfaces/execution-context.ts:80,86`) become required; fix implementers and test doubles. Remove the "Re-export … for backward compatibility" lines in `interfaces/permissions.ts:4`, `file-transfer.ts:11`, `completion.ts:1`, `drag-drop.ts:3`, `services.ts:184` after checking `packages/core/src/lib/index.ts` exports `tokens` (the public names stay). Commit.
- [ ] **Step 8: Run.** `pnpm run build && pnpm test && pnpm run lint` pass. Cleanup.

### Task 14: API version 3

**Files:**
- Modify: `tools/inject-versions.js` (the hard-coded `API_VERSION = 2`), then run it: every `src/lib/version.ts`
- Modify: `packages/cli/src/lib/services/cli-boot.ts` (the refusal message), the ten plugins' `requiredCoreVersion` (`browser-storage`, `curl`, `password-generator`, `qr`, `regex`, `server-logs`, `speed-test`, `text-to-image`, `todo`, and `text`, which inherited it from `string`): `'>=3.0.0 <4.0.0'`
- Modify: `packages/qodalis-cli/src/scaffold/templates/package-json.ts:6,28` (`qodalis.apiVersion: 3`), `templates/agents-md.ts:22-25` (`@qodalis/cli-testing`), `packages/qodalis-cli/src/publish/manifest.ts` and the `doctor` command (flag `apiVersion < 3`)
- Test: `packages/cli/src/tests/api-version.spec.ts`, `packages/qodalis-cli` tests

**Interfaces:**
- Produces: a module with `apiVersion < 3` is not booted; the boot log shows `Plugin "<name>" was built for CLI <apiVersion>. Install a version for CLI 3.`

- [ ] **Step 1: Failing spec** `api-version.spec.ts`: a module `{ apiVersion: 2, name: 'old', processors: [p] }` is refused with exactly that text and `p` is not registered; boot completes; the same module registered after boot (the `pkg add` path) is refused the same way without throwing (Review Focus 3). In `packages/qodalis-cli`: the scaffold writes `apiVersion: 3`; `doctor` reports a manifest with `apiVersion: 2`.
- [ ] **Step 2: Run.** Expected: fail.
- [ ] **Step 3: Implement**, run `pnpm run inject-versions`.
- [ ] **Step 4: Run.** `pnpm run build && pnpm test` pass. Cleanup.
- [ ] **Step 5: Commit.** `Plugin API 3: plugins built for 2.x are refused`

### Task 15: Hosts in this repository

**Files:** `apps/demo-angular`, `apps/demo-react`, `apps/demo-vue`, `apps/demo-vanilla`, `apps/demo-electron`, `apps/docs` (`app.component.ts:134-178`, home, Try-It terminals, `playground-runner.ts`), `tools/size-entries/*`. `apps/demo-minimal` is **not** changed.

- [ ] **Step 1:** The five demos and the docs site's terminals add `...fullPreset` (they pass `servers` or want every command). The built-in-commands Try-It (`tryItModules: []`) gets `...standardPreset`. The playground exposes `@qodalis/cli`, `@qodalis/cli-core` and the presets to snippets.
- [ ] **Step 2: Angular budgets.** `angular.json`: leave the docs and demo budgets; if the build warns, lower nothing and raise nothing, report the numbers.
- [ ] **Step 3: Run each host once.** `pnpm run build`, then for each of the three framework demos: start it (`pnpm run serve:<x>-demo` in the background, record the PID), load it with the Playwright config of Task 2 in a one-off script, type `cal`, `nano x.txt` (then Ctrl+X), `server ls`, `help`, assert no console error and that each printed output; **kill the PID** and verify with `ps aux | grep "nx.js\|vite"`.
- [ ] **Step 4: `pkg add` of a moved package.** Serve `apps/demo-minimal` (core only) with the local package source that `demo-angular` uses (`packageSources`, served by `tools/serve-local.js`; record both PIDs). In the page: `cal` prints the not-installed message; `pkg add datetime`; `cal` prints a calendar; reload; `cal` still works. Repeat with `pkg add nano` and `pkg add server` (then `server ls` prints the empty list). **Kill both PIDs.**
- [ ] **Step 5: Commit.** `Demos and docs site use the presets`

### Task 16: Documentation

**Files:**
- Create: `apps/docs/src/app/pages/docs/pages/architecture/architecture.component.{ts,html,sass}`; route and `data/navigation.ts` entry under Core concepts; text keys in `apps/docs/src/assets/i18n/*.json` (11 files)
- Modify: `apps/docs/src/app/data/commands.ts`, `data/plugins.ts`, pages `built-in-commands`, `migration`, `panel-api`, `engine-api`, `server-integration`, `connect-your-server`, `qd` (drop the "migrating from create-cli-plugin" section and its sidebar keys)
- Modify: `docs/ai/01-overview.md:19` and the packages table, `02-web-plugins.md` (`:245` advice on `requiredCoreVersion`, `:641-690` registration, `:751` testing import), `04-recipes.md:111-170`; add a short section "Minimal core and plugins" to `01-overview.md`. Topic headings unchanged.
- Modify: `CHANGELOG.md` (section `## v3.0.0`: what moved where, removed, how to migrate), READMEs of the new packages, root `README.md`, `CLAUDE.md` of the workspace is **not** in this repo: leave it.

**The six figures** (spec section 12), inline SVG in the existing convention: `<figure class="diagram"><div class="diagram-scroll" tabindex="0" role="group" aria-label="…"><svg viewBox="0 0 740 H" role="img" aria-labelledby="ID-t ID-d" style="min-width: 640px"><title id="ID-t">…</title><desc id="ID-d">…</desc>…`, only the classes of `apps/docs/src/styles.sass:1802-1890` (`dg-box`, `dg-key`, `dg-system`, `dg-ghost`, `dg-lane`, `dg-line`, `dg-dash`, `dg-accent`, `dg-head`, `dg-label`, `dg-tag`, `dg-b`, `dg-s`, `dg-muted`), no colors of their own. Copy the structure of `events/how-it-works/how-it-works.component.html:5-41`.

| Id | Figure | Source |
|---|---|---|
| `arch-packages` | The packages and the rule "plugins depend on cli-core only" | Spec 5, the flowchart |
| `arch-commands` | Each command in its package; the two presets as outlines | Spec 5.1, the table |
| `arch-boot` | From `new CliEngine` to the first prompt, and what loads later | Spec 8 |
| `arch-first-use` | A command on first use | Spec 6.1 |
| `arch-pkg-add` | Store or CDN, bundle, registration, command available | `package-installer.ts` flow |
| `arch-server` | Terminal, `cli-server`, REST and WebSocket, output rendering | Spec 7 |

- [ ] **Step 1:** The Architecture page with the six figures and, under each, two or three sentences. Text in `en.json` first.
- [ ] **Step 2:** Translate the new keys into the other ten languages (same keys in each file; `node tools/check-docs-code-blocks.js` must pass).
- [ ] **Step 3:** `data/commands.ts`: groups become the packages of spec 5.1 (core first), each with its `pkg add` name; `TOTAL_COMMAND_COUNT` recomputed. `built-in-commands` page: title stays, intro says which are in the core and which arrive with a preset.
- [ ] **Step 4:** Migration page: replace the 2.0 sections by 3.0: the table of spec 13, the removals of 13a, a plugin-author section (raise `apiVersion` to 3, cli-core `^3.0.0`, republish; testing import).
- [ ] **Step 5:** The other pages and the AI guide. `node tools/build-llms.js` runs without error.
- [ ] **Step 6: Look at it.** `pnpm run serve:docs` in the background (PID recorded), open `/docs/architecture` with Playwright at 1280 and 390 pixels wide in the light and the dark theme, save four screenshots to the scratch directory, check each figure renders, scrolls sideways when narrow and has no text overflowing a box. **Kill the PID.**
- [ ] **Step 7:** `npx nx build docs && npx nx lint docs` pass.
- [ ] **Step 8: Commit.** `Docs: Architecture page with diagrams, 3.0 migration, commands by package`

### Task 17: Budgets on, version 3.0.0

- [ ] **Step 1: Set the budgets** in `size-budget.json`: `core` 77824, `core-full` 102400 (bytes; the stub and `server-eager` entries already have theirs). Run `node tools/check-size.mjs`.
  - If `core` is over 76 KB: the report lists the largest eager inputs (add `--why <entry>` printing the top 15 inputs by bytes from the metafile). Move the next candidates behind `import()` in this order: `help`'s long-form rendering, the welcome message art, `cli-boot-log` rendering, the glob expander. Do not raise the budget; if it cannot be met after these, stop and report the numbers to the owner.
- [ ] **Step 2: Baseline** `e2e/baseline.json` re-recorded on the final build of `demo-minimal`; add a second page with `fullPreset` to the report.
- [ ] **Step 3: Versions.** Every `package.json` under `packages/` to `3.0.0` (they share one version); internal ranges stay `workspace:^`; `pnpm run inject-versions`; `pnpm install` to refresh the lockfile.
- [ ] **Step 4: Everything.** `pnpm run build && pnpm test && pnpm run lint && node tools/check-size.mjs && node tools/build-command-manifest.mjs --check && node tools/copy-readmes.js --check && pnpm run bench:boot`. All pass.
- [ ] **Step 5: Pack check.** For `cli`, `text`, `server`, `panel`, `preset-full`: `cd dist/<name> && npm pack --dry-run`; the chunk files are in the list and `package.json` `exports` point at files that exist.
- [ ] **Step 6: Final sweep.** `ps aux | grep "nx.js\|karma\|ChromeHeadless\|vite\|playwright" | grep -v grep` prints nothing.
- [ ] **Step 7: Commit.** `Release v3.0.0`. Stop here: pushing, the PR and the release are the owner's call.

## After the plan (not tasks; each needs the owner's go-ahead)

1. PR `feature/minimal-core` into `develop` (rebase merge), then `pnpm run release`.
2. On npm after publishing: `npm deprecate @qodalis/create-cli-plugin "Use: npx qodalis init"`, `npm deprecate @qodalis/cli-string "Moved to @qodalis/cli-text"`.
3. cli-games: peer `^3.0.0`, API 3, major release.
4. Plugin store: 2.x versions show as not installable on API 3; list the nine packages; check `pkg add nano` and `pkg add server` live.
5. Console (add `serverModule`), pwa-cli (`standardPreset`), the four examples, `mcp-cli` `npm run sync-docs`.
6. Workspace `CLAUDE.md`: the package table and the plugin list.
