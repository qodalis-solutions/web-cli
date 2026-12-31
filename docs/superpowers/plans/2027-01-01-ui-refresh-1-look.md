# UI refresh, part 1: the `look` option (themes, banner, prompt) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A host option `look: 'modern' | 'legacy'` (default `modern`) that gives new default dark and light themes, a one-line welcome banner and a `path ❯` prompt, with `legacy` reproducing 3.5.0 exactly.

**Architecture:** The look is resolved once per engine from the host option and a localStorage cache of the user's `system.look` setting, before the terminal is created. Themes, banner and prompt each read the resolved look. Everything legacy-only (old palettes, banner art) sits in lazy chunks so the eager core does not grow.

**Tech Stack:** TypeScript, tsup, xterm.js 6, Jasmine on Karma ChromeHeadless, Playwright.

**Spec:** `docs/superpowers/specs/2027-01-01-ui-refresh-design.md`, section 2 (and the Decisions, Anti-goals and Constraints sections). Read it before any task.

## Global Constraints

- No breaking change: `API_VERSION` stays 3; with `look: 'legacy'` the themes, banner and prompt are byte-for-byte what 3.5.0 writes.
- Size budget (`size-budget.json`) is not raised: core 80,000 B gzip, core-full 104,576 B (raised once by the owner on 2027-01-01). Run `node tools/check-size.mjs` after each task that touches `packages/core` or `packages/cli`; a task that goes over moves eager code into a lazy chunk in the same commit. Baseline for this branch is recorded at the top of Task 1 by the controller.
- TypeScript: 4 spaces, single quotes, semicolons. No new dependencies.
- Tests: Jasmine specs in `packages/<pkg>/src/tests/*.spec.ts`. Build what the specs import first (`pnpm exec nx build core`, then `cli`), then run one spec file at a time: `pnpm exec nx test cli --include="**/<file>.spec.ts"` (a glob is required: a plain path matches no spec and still reports success; same for `core`, `panel`). Never run the whole suite. After every test run: `pkill -f "karma|ChromeHeadless"`.
- Never start a dev server. Never leave a process running.
- Work only in `/Users/nicolaelupei/Documents/Personal/wt-ui-refresh/web-cli`, branch `feature/ui-refresh`. Commit after each task; do not push.
- Commit messages: plain sentence, subject first (e.g. `Look option: modern and legacy, cached for the first paint (#272)`), no attribution lines.
- The word for the old look is `legacy` everywhere (a theme named `classic` already exists and is unrelated).

## Review Focus

1. A 3.5 user with no saved theme opens 3.6: the theme cache holds the old default palette under name `''`. Expected: the new palette after at most one repaint, and the cache rewritten under the new key. (Task 2)
2. A user saved `selectedTheme: 'light'` in 3.5 and the host sets `look: 'legacy'`: expected the old light palette, loaded from the chunk, not the new one. (Task 2)
3. The theme chunk fails to load under `look: 'legacy'`: expected the modern palette is shown and one warning is logged; boot does not fail. (Task 2)
4. A terminal 20 columns wide: the banner wraps at words into at most three lines and the prompt is `~ ❯ ` with no user name. (Tasks 3, 4)
5. `localStorage` unavailable (private mode): look falls back to the host option, nothing throws. (Task 1)

---

### Task 1: The look option and its cache

**Files:**
- Modify: `packages/core/src/lib/models/options.ts` (`CliOptions`, `CliPanelConfig`)
- Create: `packages/core/src/lib/utils/look.ts`; export it from the utils index
- Modify: `packages/cli/src/lib/engine/cli-engine.ts` (resolve the look at the top of `setupTerminal`, expose it)
- Modify: `packages/cli/src/lib/processors/configure/` (the `system` options: add `look`)
- Modify: `packages/angular-cli`, `packages/react-cli`, `packages/vue-cli`, `packages/panel`: pass `look` from panel config to each pane's engine options (find where `theme` is passed and do the same)
- Test: `packages/core/src/tests/look.spec.ts`, `packages/cli/src/tests/look-option.spec.ts`

**Interfaces:**
- Produces (cli-core):
  ```ts
  export type CliLook = 'modern' | 'legacy';
  export const DEFAULT_LOOK: CliLook = 'modern';
  /** localStorage key 'qodalis-cli:look'. undefined when unset, invalid or storage is unavailable. */
  export function readLookCache(): CliLook | undefined;
  /** Without a value the key is removed. Never throws. */
  export function writeLookCache(look?: CliLook): void;
  /** stored (the user's system.look) wins over the host's option; default 'modern'. */
  export function resolveLook(hostLook: CliLook | undefined, stored: CliLook | undefined): CliLook;
  ```
  `CliOptions.look?: CliLook`, `CliPanelConfig.look?: CliLook`.
- Produces (cli): `CliEngine.look: CliLook` (readonly after `setupTerminal`), and the same value on the execution context as `context.look` is NOT added; consumers inside `packages/cli` read it through `context.options?.look` resolved by the engine: the engine writes the resolved value back into the options object it hands to the context (`options.look = resolved`), so `context.options.look` is always set.
- `configure`: option `system.look` with values `modern`, `legacy` and no stored default (unset = host decides). On change: `writeLookCache(value)`, then tell the user the change applies on reload (`Reload the page to apply the look.`, translation key `cli.configure.look.reload`). `configure reset` clears the cache.

- [ ] **Step 1: Write `look.spec.ts`** with: `resolveLook(undefined, undefined) === 'modern'`; `resolveLook('legacy', undefined) === 'legacy'`; `resolveLook('legacy', 'modern') === 'modern'`; `readLookCache()` returns `undefined` for a missing key and for the stored string `'fancy'`; `writeLookCache('legacy')` then `readLookCache() === 'legacy'`; `writeLookCache()` removes the key; with `spyOn(Storage.prototype, 'getItem').and.throwError('denied')` `readLookCache()` returns `undefined`.
- [ ] **Step 2: Run it, see it fail** (`pnpm exec nx test core --include=src/tests/look.spec.ts`).
- [ ] **Step 3: Implement `look.ts` and the two option members** (JSDoc on `look`: what it changes, that `'legacy'` is the 3.5 look).
- [ ] **Step 4: Run the spec, see it pass.**
- [ ] **Step 5: Write `look-option.spec.ts`**: an engine started with no `look` has `engine.look === 'modern'` and `context.options.look === 'modern'`; with `{ look: 'legacy' }` it is `'legacy'`; with `{ look: 'legacy' }` and `writeLookCache('modern')` beforehand it is `'modern'`. Use the way `engine-theme-cache.spec.ts` starts an engine. `afterEach` clears the cache key.
- [ ] **Step 6: Implement in `cli-engine.ts`**, then the `configure` option and the wrappers' pass-through.
- [ ] **Step 7: Run both specs and `configure-command-processor.spec.ts`; run `node tools/check-size.mjs`.**
- [ ] **Step 8: Commit.**

### Task 2: Themes

**Files:**
- Modify: `packages/core/src/lib/themes/built-in-themes.ts` (`DefaultTheme`, `LightTheme` values), `built-in-themes-data.ts` (add `legacy`, `legacyLight` with the 3.5 values and their infos; export `LegacyTheme`, `LegacyLightTheme`), `BuiltInThemeNames` (append `'legacy'`, `'legacyLight'`)
- Modify: `packages/core/src/lib/utils/panel-theme-sync.ts`, `panel-theme-store.ts` (look-aware palettes)
- Modify: `packages/cli/src/lib/engine/cli-engine.ts` (`setupTerminal`), `packages/cli/src/lib/engine/cli-terminal-setup.ts`, `packages/cli/src/lib/services/cli-theme-restore.ts`, `packages/cli/src/lib/processors/theme/` (wherever `default`/`light` are resolved to colours)
- Test: `packages/core/src/tests/theme-contrast.spec.ts`, `packages/cli/src/tests/look-themes.spec.ts`; update `engine-theme-cache.spec.ts`, `theme-host-theme.spec.ts`, `theme-lazy-load.spec.ts` and panel specs whose expected colours change

**Interfaces:**
- Consumes: `CliLook`, `resolveLook`, `engine.look` (Task 1).
- Produces:
  - `DefaultTheme` / `LightTheme`: the palettes of spec section 2.1 (copy the hex values from the table; `selectionForeground` = the palette's foreground; `LightTheme.cursorAccent` = its background).
  - `LegacyTheme`, `LegacyLightTheme` exported from `built-in-themes-data.ts` only (lazy), equal to today's `DefaultTheme` / `LightTheme`.
  - `themeForName(name: string, look: CliLook, themes: Record<string, CliTheme>): CliTheme | undefined` in cli-core `themes/`: under `'legacy'`, `'default'` → `themes['legacy']`, `'light'` → `themes['legacyLight']`, falling back to the modern one when the chunk is not loaded; otherwise `themes[name]`. Every place that maps a theme name to colours goes through it.
  - `needsThemeChunk(name: unknown, look?: CliLook)`: under `'legacy'` also true for `'default'`, `'light'` and for no name at all.
  - `CliPanelModernPalettes` (same shape as `CliPanelPalettes`, derived with `derivePanelColors` from the new themes, then hand-tuned only if a contrast check fails); `CliPanelPalettes` keeps its values. `resolvePanelTheme(input, prefersDark, look?: CliLook)` and the panel theme store choose by look (default `'modern'`).
  - Theme cache: `readThemeCache(look?: CliLook)` / `writeThemeCache(name, theme?, look?)` use key `qodalis-cli:theme-cache:store-state-theme` for `'legacy'` (the 3.5 key, so a legacy host keeps its cache) and `qodalis-cli:theme-cache:modern` for `'modern'`.
- Behaviour in `setupTerminal`: under `'legacy'` with no `terminalOptions.theme`, await the theme chunk (existing try/catch pattern; on failure `console.warn` once and continue with the modern palette) and use the legacy palette as the base theme.

- [ ] **Step 1: Write `theme-contrast.spec.ts`**: a `contrast(fg, bg)` helper (WCAG relative luminance); for `DefaultTheme` every colour key except `background`, `black`, `selectionBackground`, `selectionForeground`, `cursorAccent` has contrast ≥ 4.5 against `background`; same for `LightTheme` (no `black` exemption needed there; keep the same exclusion list minus `black`). Also `DefaultTheme.background === '#0d1117'` and `LightTheme.background === '#fbfbfd'`, and after `loadBuiltInThemes()` `themes.legacy.background === '#070b14'`, `themes.legacyLight.background === '#f7f8fa'`.
- [ ] **Step 2: Run, see it fail. Implement the palettes and the legacy data. Run, see it pass.**
- [ ] **Step 3: Write `look-themes.spec.ts`**:
  - engine with no options: `terminal.options.theme.background === '#0d1117'`;
  - engine with `{ look: 'legacy' }`: `'#070b14'`;
  - `{ look: 'legacy', theme: 'light' }`: `'#f7f8fa'`; `{ theme: 'light' }`: `'#fbfbfd'`;
  - Review Focus 1: `localStorage['qodalis-cli:theme-cache:store-state-theme']` holds the 3.5 default palette, engine with no options ends boot with background `'#0d1117'`;
  - Review Focus 2: state store with `selectedTheme: 'light'` and `{ look: 'legacy' }` ends with `'#f7f8fa'`;
  - Review Focus 3: `savedThemeSource.load` replaced by a rejecting function and `{ look: 'legacy' }`: boot resolves, background is `'#0d1117'`, `console.warn` called once.
- [ ] **Step 4: Run, see it fail. Implement `themeForName`, `needsThemeChunk`, the cache keys, `setupTerminal`, restore and the `theme` command's lookups. Run, see it pass.**
- [ ] **Step 5: Panel palettes**: add `CliPanelModernPalettes` and the `look` parameter; spec in `packages/core/src/tests/` asserting `resolvePanelTheme('dark', true).terminal.background === '#0d1117'`, `resolvePanelTheme('dark', true, 'legacy').terminal.background === '#070b14'`, and that `CliPanelPalettes` deep-equals a literal copy of its 3.5 values.
- [ ] **Step 6: Update the existing theme and panel specs** whose expectations name the old default colours: where the spec is about the default, expect the new value; do not weaken any other assertion. Run each touched spec file.
- [ ] **Step 7: `node tools/check-size.mjs`; commit.**

### Task 3: Welcome banner

**Files:**
- Modify: `packages/cli/src/lib/services/cli-welcome-message.ts`
- Create: `packages/cli/src/lib/services/cli-welcome-legacy.ts` (lazy: the 3.5 lines and the art; move `branding.art` and the art constants from `packages/cli/src/lib/constants/index.ts` here if nothing eager needs them, otherwise keep a thin accessor)
- Test: `packages/cli/src/tests/welcome-banner.spec.ts` (new), update existing welcome specs

**Interfaces:**
- Consumes: `context.options.look` (Task 1).
- Produces: `export const welcomeChunks = { legacy: () => import('./cli-welcome-legacy') }` (replaceable in specs); `cli-welcome-legacy.ts` exports `legacyWelcomeLines(context): string[]`, returning exactly the eight lines 3.5.0 writes.
- Modern banner text, exact: `` `${branding.name} ${LIBRARY_VERSION} · type ${cyan('help')} to start` `` followed by one empty line. The name is bold. Wrapped with the existing `wrapWelcomeLine`.
- If the legacy chunk fails to load, the modern banner is written.

- [ ] **Step 1: Write `welcome-banner.spec.ts`** (harness as the existing welcome specs use): modern at 80 columns writes exactly one non-empty line whose text without ANSI is `Qodalis CLI <version> · type help to start`, and no line contains `Welcome`, `(c)` or `Documentation`; with `branding: { name: 'Acme' }` it starts with `Acme `; at 20 columns the banner is at most three lines and each is ≤ 20 visible cells; `{ look: 'legacy' }` output contains `Welcome to Qodalis CLI`, `All rights reserved.` and `https://cli.qodalis.com/docs/`; legacy with `welcomeChunks.legacy` rejecting writes the modern line; `message: 'hi'` writes `hi` in both looks.
- [ ] **Step 2: Run, fail, implement, pass.**
- [ ] **Step 3: Run the other welcome/greeting specs (`grep -l "welcome" packages/cli/src/tests`), fix expectations that describe the default banner.**
- [ ] **Step 4: `node tools/check-size.mjs` (expect the core to shrink); commit.**

### Task 4: Prompt

**Files:**
- Modify: `packages/cli/src/lib/input/cli-terminal-line-renderer.ts` (`PromptOptions`, `getPromptString`)
- Modify: `packages/cli/src/lib/context/cli-execution-context.ts` (`getPromptOptions`, remember the last exit code in `submitCommand` and on Ctrl+C of a running command)
- Test: `packages/cli/src/tests/prompt-look.spec.ts` (new); update `prompt-anonymous.spec.ts`, `resize-prompt.spec.ts`, `line-renderer-wrap.spec.ts` and any spec that matches `$ ` on a default engine

**Interfaces:**
- `PromptOptions` gains `look?: CliLook` (default `'legacy'` inside the renderer so direct callers keep today's string) and `failed?: boolean`.
- Modern string, exact (`<p>` is the shortened path or `~`):
  - prefix: nothing when `hideUserName`; else the context processor name as `\x1b[36m<name>\x1b[0m ` if set; else the user name as `\x1b[90m<name>\x1b[0m `; else the anonymous name the same way; else nothing. On a terminal narrower than `NARROW_PROMPT_COLS` a user or anonymous name is dropped (a context processor name is kept).
  - then `\x1b[34m<p>\x1b[0m ` then `\x1b[32m❯\x1b[0m ` (`\x1b[31m❯\x1b[0m ` when `failed`).
- Legacy string: unchanged code path.
- The context keeps `lastExitCode: number` (0 at boot): set from `executor.exitStatus` after each executed command in `submitCommand`; set to 130 when Ctrl+C aborts a running command; an empty Enter does not change it. `getPromptOptions()` returns `look: this.options?.look` and `failed: lastExitCode !== 0`.
- The prompt length calculation must count `❯` as one cell (check `getPromptLength` uses visible length).

- [ ] **Step 1: Write `prompt-look.spec.ts`** on the renderer directly: `{ look: 'modern' }` → `'\x1b[34m~\x1b[0m \x1b[32m❯\x1b[0m '`; with `userName: 'nicolae'` at 80 cols → `'\x1b[90mnicolae\x1b[0m \x1b[34m~\x1b[0m \x1b[32m❯\x1b[0m '`; same at 40 cols → no name; `anonymousName: 'anonymous'` → muted prefix; `contextProcessor: 'server'` with a user name → `'\x1b[36mserver\x1b[0m '` prefix and no user name; `hideUserName: true` → no prefix; `failed: true` → `\x1b[31m❯`; `pathProvider: () => '/home/n/projects'` with `homeDir: '/home/n'` at 40 cols → path segment `~/projects`; no `look` → today's string `'\x1b[34m~\x1b[0m$ '`. And on an engine: after a command that exits 1 the next prompt contains `\x1b[31m❯`, after a following successful command `\x1b[32m❯`, and after an empty Enter following a failure still `\x1b[31m❯`.
- [ ] **Step 2: Run, fail, implement, pass.**
- [ ] **Step 3: Find specs that expect the old prompt on a default engine**: `grep -rln "\\$ '" packages/*/src/tests packages/plugins/*/src/tests e2e`. For each: if it tests prompt content, expect the modern prompt; if the prompt is incidental and the spec builds its own engine options, leave the spec's meaning intact and adjust the matched string. Also `e2e/terminal-helpers.ts` (how it waits for the prompt) and `packages/testing` if it matches the prompt. Run every touched spec file one at a time.
- [ ] **Step 4: `node tools/check-size.mjs`; commit.**

### Task 5: Docs and changelog for the look

**Files:**
- Modify: `CHANGELOG.md` (an `## Unreleased` section at the top if none: the `look` option, the new themes with `legacy`/`legacyLight`, banner, prompt, `system.look`, the one repaint on upgrade)
- Modify: `docs/ai/01-overview.md` (host options: `look`), the docs site pages that describe themes, the welcome message and the prompt (`grep -rn "welcomeMessage\|DefaultTheme" apps/docs/src --include=*.html --include=*.ts -l`)
- Modify: every demo app keeps the default look; no change unless a demo names old colours.

- [ ] **Step 1: Write the texts** (short sentences, product names "Qodalis CLI"; never "By Qodalis").
- [ ] **Step 2: `node tools/build-llms.js` runs without error.**
- [ ] **Step 3: Commit.**
