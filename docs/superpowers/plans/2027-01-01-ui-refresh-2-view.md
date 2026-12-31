# UI refresh, part 2: one output style (`context.view`) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A shared set of output helpers (`context.view`: table, key/value, tree, list, section, error, hint, badge) and every command of this repository using them.

**Architecture:** The interface lives in `@qodalis/cli-core`. `@qodalis/cli` has a small eager stub (`CliOutputView`) that loads one lazy chunk of pure render functions (data in, lines out) and writes the lines through the context's current writer. Commands `await context.view.*`.

**Tech Stack:** TypeScript, tsup (ESM splitting in `packages/cli`), Jasmine on Karma ChromeHeadless.

**Spec:** `docs/superpowers/specs/2027-01-01-ui-refresh-design.md`, section 1 (and Anti-goals, Constraints). Read it before any task.

## Global Constraints

- No breaking change: `API_VERSION` stays 3; every existing writer method keeps its behaviour and its exact output. Do not change `CliTerminalWriter`'s existing methods.
- Size budget (`size-budget.json`) is not raised: core 80,000 B gzip, core-full 104,576 B (raised once by the owner on 2027-01-01), each plugin stub 3,072 B. Run `node tools/check-size.mjs` after each task that touches `packages/core` or `packages/cli`. The render code must be reachable only through `import()`.
- Output order: a view call writes all its lines before its promise resolves; commands must `await` every view call.
- Captured output (`context.writer instanceof CapturingTerminalWriter`): no ANSI sequences, no truncation, no folding (width is unlimited).
- Colours are SGR codes over the 16 theme slots only: strong `\x1b[1m…\x1b[22m`, muted `\x1b[90m…\x1b[39m`, accent `\x1b[36m…\x1b[39m`, success 32, running 34, warning 33, error 31 (each closed with `\x1b[39m`).
- Widths are visible widths (`visibleLength` from cli-core; wide characters count 2).
- TypeScript: 4 spaces, single quotes, semicolons. No new dependencies.
- Tests: build what specs import first (`pnpm exec nx build core`, then `cli`), then one spec file at a time: `pnpm exec nx test <project> --include="**/<file>.spec.ts"`. Never the whole suite. After every test run: `pkill -f "karma|ChromeHeadless"`. Never start a dev server.
- Work only in `/Users/nicolaelupei/Documents/Personal/wt-ui-refresh/web-cli`, branch `feature/ui-refresh`. Commit after each task; do not push. Commit messages: plain sentence ending with `(#272)`, no attribution lines.
- Plugin peer ranges are not changed in this branch (the version is still 3.5.0); the release bump raises them to `^3.6.0`. The changelog entry says moved plugins need a 3.6 host.

## Review Focus

1. A table whose cells contain ANSI colours or wide characters (CJK, emoji): columns still line up. (Task 1)
2. The view chunk fails to load (offline, blocked): the command still prints its data through the legacy writer methods and does not throw. (Task 1)
3. A command run inside `$(...)` or a pipe: the captured text has no escape codes and no `…`. (Task 1)
4. A terminal of 24 columns: a five-column table folds into records and no line is wider than 24 cells, except a single unbreakable word. (Task 1)
5. Rows with fewer cells than columns, and `null`/`undefined`/`''` cells: drawn as a muted `–`, no "undefined". (Task 1)

---

### Task 1: The view contract, the lazy renderer for tables, and the wiring

**Files:**
- Create: `packages/core/src/lib/interfaces/output-view.ts` (types only; export from the interfaces index)
- Modify: `packages/core/src/lib/interfaces/execution-context.ts` (`view: ICliOutputView`)
- Create: `packages/cli/src/lib/view/cli-output-view.ts` (eager stub), `packages/cli/src/lib/view/view-renderer.ts` (lazy: entry of the chunk), `packages/cli/src/lib/view/view-table.ts` (lazy: table layout and rendering), `packages/cli/src/lib/view/view-style.ts` (lazy: SGR helpers, cell to text)
- Modify: `packages/cli/src/lib/context/cli-execution-context.ts`, `cli-command-execution-context.ts` (a `view` getter), `packages/cli/src/lib/engine/` (idle prefetch after the first prompt)
- Modify: `packages/testing/src/lib/cli-test-harness.ts` (`view`, `views`)
- Test: `packages/cli/src/tests/view-table.spec.ts`, `packages/cli/src/tests/view-wiring.spec.ts`

**Interfaces:**
- Produces (cli-core), exactly as in spec section 1.1: `ICliOutputView`, `CliViewStatus`, `CliViewCell`, `CliViewStyle`, `CliViewColumn`, `CliViewTableOptions`, `CliViewTreeNode`. `table`'s first parameter is `(CliViewColumn | string)[]`.
- Produces (cli, lazy chunk `view-renderer.ts`):
  ```ts
  export interface ViewEnv { cols: number; color: boolean; t(key: string, fallback: string): string }
  export function renderTable(columns: (CliViewColumn | string)[], rows: CliViewCell[][], options: CliViewTableOptions | undefined, env: ViewEnv): string[];
  export function renderBadge(status: CliViewStatus, label: string | undefined, env: ViewEnv): string;
  // Task 2 adds renderKeyValue, renderTree, renderList, renderSection, renderError, renderHint
  ```
  `view-style.ts`: `cellText(cell: CliViewCell, env: ViewEnv): string`, `strong/muted/accent(text, env)`.
- Produces (cli, eager): `export const viewChunks = { renderer: () => import('./view-renderer') }` and `class CliOutputView implements ICliOutputView` constructed with the context; it reads `context.writer` and `context.terminal.cols` at call time (a run scope is a prototype-linked copy of the root context with its own writer). `viewFor(context): CliOutputView` keeps one instance per context object in a `WeakMap`; both context classes expose `get view() { return viewFor(this); }`.
- In this task the stub's `keyValue`, `tree`, `list`, `section`, `error` and `hint` use the fallback below; Task 2 replaces them.
- Fallback when the chunk cannot load (also used after a failed load on later calls until a load succeeds): `table` → `writer.writeTable(headers, rowsAsStrings)`; `keyValue` → `writer.writeKeyValue`; `list` → `writer.writeList`; `tree` → indented `writeln` lines; `section` → `writeln('')` + `writeln(title)`; `error` → `writer.writeError(message)` then detail and hint lines; `hint` → `writeln`. `badge` returns the label (or the status name).
- Harness: `harness.views: { kind: 'table' | 'keyValue' | 'tree' | 'list' | 'section' | 'error' | 'hint'; args: unknown[] }[]`, filled by a harness `view` that records and then writes plain text lines through the harness writer (so `output`-based assertions still see the data).

**Table rendering rules (exact):**
- Header cells as given, strong. Below it a rule of `─` repeated to the table width, muted. Gutter: two spaces between columns. Right-aligned columns pad on the left. Trailing spaces are trimmed from every line.
- A cell: string or number as text; `null`, `undefined`, `''` and missing cells → `–` muted; object cells: `status` → `renderBadge(status, text)`, `style` applied, `link` → OSC 8 (`\x1b]8;;URL\x07TEXT\x1b]8;;\x07`) when `env.color`, else `TEXT (URL)`.
- `renderBadge`: glyph in the status colour, a space, the label in the default colour. Glyphs: success `●`, running `◐`, pending `○`, off `○` (muted), warning `▲`, error `✕`. Default labels (translation keys `cli.view.status.<status>`): `ok`, `running`, `pending`, `off`, `warning`, `failed`. With `env.color === false`: `<glyph> <label>` without codes.
- `options.title` → a blank line and the title strong, before the header. `options.footer` → a muted line after the rows. No rows → only the muted line `options.empty ?? t('cli.view.empty', 'Nothing to show')` (and the title if given).
- Fitting to `env.cols` (skip when `cols` is `Infinity`): natural width of a column = widest of header and cells; table width = sum + 2 × (columns − 1).
  1. Fits: done.
  2. Shrink columns that have `truncate`, widest first, one cell at a time, not below `minWidth ?? 6`, until it fits.
  3. Still too wide: drop the right-most `optional` column, restore natural widths, repeat from 1.
  4. Still too wide: records. Each row becomes lines `<header>  <cell>` (headers muted, padded to the widest header), rows separated by one blank line; values wrap at `cols − headerWidth − 2` on spaces, continuation lines indented to the value column.
- Truncation to width `w`: `'end'` → first `w − 1` cells + `…`; `'middle'` → `⌈(w−1)/2⌉` leading cells + `…` + `⌊(w−1)/2⌋` trailing cells. A truncated string cell is truncated on its text without ANSI codes (its own colours are dropped); object-cell styles are applied after truncation.

- [ ] **Step 1: Write `view-table.spec.ts`** against `renderTable`/`renderBadge` with `strip = stripAnsi`:
  - `renderTable(['Name', 'Version'], [['cli-guid', '3.6.0'], ['cli-files', '3.6.0']], undefined, { cols: 80, color: true, t: (_k, f) => f }).map(strip)` equals `['Name       Version', '──────────────────', 'cli-guid   3.6.0', 'cli-files  3.6.0']`;
  - the header line contains `\x1b[1mName`, the rule line starts with `\x1b[90m`;
  - with `color: false` no line contains `\x1b`;
  - right align: column `{ header: 'Size', align: 'right' }` with cells `5`, `120` gives lines ending `   5` and ` 120`;
  - empty cells: `[['a', null], ['b']]` → second column shows `–` in both rows;
  - badge cell `{ text: 'loaded', status: 'success' }` strips to `● loaded` and contains `\x1b[32m●`; `renderBadge('error', undefined, env)` strips to `✕ failed`;
  - wide characters: rows `[['日本', 'x'], ['ab', 'y']]` → `x` and `y` start at the same visible column (compare `visibleLength` of the text before them);
  - ANSI in a string cell (`'\x1b[31mred\x1b[0m'`) does not change column positions;
  - truncate end: column `{ header: 'Description', truncate: 'end' }`, a 60-character cell, `cols: 30` → every line ≤ 30 cells, the cell ends with `…`;
  - truncate middle: `'abcdefghijklmnop'` to width 7 → `abc…nop`;
  - optional column dropped: three columns, the last `optional`, `cols` one less than the natural width → two columns in the output;
  - records (Review Focus 4): five columns of 10-character cells at `cols: 24` → no line wider than 24, each header appears once per row, rows separated by one empty string;
  - `cols: Infinity` never truncates or folds;
  - title, footer and empty behave as specified (`[]` rows with `{ empty: 'No packages' }` → `['No packages']` stripped).
- [ ] **Step 2: Run, see it fail. Implement `view-style.ts`, `view-table.ts`, `view-renderer.ts`. Run, see it pass.**
- [ ] **Step 3: Write `view-wiring.spec.ts`** (engine or harness as `help-command.spec.ts` does):
  - `await context.view.table(['A'], [['1']])` writes the rendered lines to the terminal before the promise resolves, in order with a `writer.writeln('before')` / `writeln('after')` around it;
  - Review Focus 2: with `viewChunks.renderer = () => Promise.reject(new Error('offline'))` the same call resolves, `writer.writeTable` was called with `(['A'], [['1']])`; `context.view.badge('success', 'ok') === 'ok'`;
  - Review Focus 3: inside a captured run (`context.run('<a test command that calls view.table>', { capture: true })`, or a context whose writer is a `CapturingTerminalWriter`) the captured text contains `A` and `1`, no `\x1b`, and nothing was written to the terminal;
  - `context.view === context.view`; a run scope's view is a different object from the root's;
  - `ready()` resolves and afterwards `badge('running')` contains `◐`.
- [ ] **Step 4: Run, fail. Implement the stub, `viewFor`, the getters, the idle prefetch** (`requestIdleCallback` with a `setTimeout(…, 2000)` fallback after boot; errors ignored; cancelled when the engine is destroyed). **Run, pass.**
- [ ] **Step 5: Harness**: add `view` and `views`; a spec in `packages/testing/src/tests/` (or beside the existing harness specs) asserting a command calling `view.table(['A'], [['1']])` leaves `harness.views[0]` equal to `{ kind: 'table', args: [['A'], [['1']], undefined] }` and `1` in the harness output.
- [ ] **Step 6: Build `core`, `cli`, `testing`; `node tools/check-size.mjs`; commit.**

### Task 2: Key/value, tree, list, section, error, hint

**Files:**
- Create: `packages/cli/src/lib/view/view-blocks.ts` (lazy); export its functions from `view-renderer.ts`
- Modify: `packages/cli/src/lib/view/cli-output-view.ts` (use them), the ten `packages/plugins/lang-*/src/lib/translations.ts` (keys `cli.view.empty`, `cli.view.status.*`)
- Test: `packages/cli/src/tests/view-blocks.spec.ts`

**Interfaces:**
- Consumes: `ViewEnv`, `cellText`, `renderBadge`, style helpers (Task 1).
- Produces (all return `string[]`):
  ```ts
  renderKeyValue(entries: [string, CliViewCell][] | Record<string, CliViewCell>, options: { title?: string } | undefined, env: ViewEnv)
  renderTree(nodes: CliViewTreeNode[], options: { title?: string } | undefined, env: ViewEnv)
  renderList(items: CliViewCell[], options: { ordered?: boolean; title?: string } | undefined, env: ViewEnv)
  renderSection(title: string, env: ViewEnv)
  renderError(message: string, options: { detail?: string | string[]; hint?: string } | undefined, env: ViewEnv)
  renderHint(text: string, env: ViewEnv)
  ```
- Rules:
  - key/value: keys muted, padded to the widest key, two spaces, the value; a value wider than the room wraps on spaces with continuation lines indented to the value column.
  - tree: each top-level node starts at column 0; children use `├─ `, `└─ `, `│  ` and three spaces, all muted; `detail` is muted and starts at one shared column (widest label including its connectors, plus two); when a line would pass `env.cols` the detail is truncated with `…`, and dropped when fewer than 8 cells remain for it.
  - list: `• ` (muted bullet) or `1. `, `2. ` (numbers right-aligned to the widest number).
  - section: `['', strong(title)]`.
  - error: `✕` in red, a space, the message strong; each detail line indented two spaces, muted; the hint as `  → <hint>` with `→` muted.
  - hint: muted `→ <text>`.

- [ ] **Step 1: Write `view-blocks.spec.ts`** (stripped output unless stated):
  - `renderKeyValue([['Server', 'local'], ['URL', 'http://localhost:8047']], undefined, env80)` → `['Server  local', 'URL     http://localhost:8047']`; a `Record` gives the same; keys carry `\x1b[90m`;
  - wrapping: key `Note`, a 50-character sentence, `cols: 30` → every line ≤ 30, continuation lines start with 6 spaces;
  - tree: `[{ label: 'server', children: [{ label: 'list', detail: 'Linked servers' }, { label: 'add <name> <url>', detail: 'Link a server' }, { label: 'health' }] }]` → `['server', '├─ list              Linked servers', '├─ add <name> <url>  Link a server', '└─ health']`; a nested child under a non-last parent starts with `│  `;
  - list: `['a', 'b']` → `['• a', '• b']`; ordered with 10 items → line 1 is `' 1. …'`, line 10 `'10. …'`;
  - section: `['', 'Title']` and the second line contains `\x1b[1m`;
  - error: `renderError('Could not reach the server', { detail: 'connect ECONNREFUSED localhost:8047', hint: 'Try: server health local' }, env)` → `['✕ Could not reach the server', '  connect ECONNREFUSED localhost:8047', '  → Try: server health local']`, first line contains `\x1b[31m✕`;
  - hint: `['→ text']`;
  - every function with `color: false` returns no `\x1b`.
- [ ] **Step 2: Run, fail, implement, pass.**
- [ ] **Step 3: Wire the stub methods; extend `view-wiring.spec.ts`** with one ordering assertion per method and the fallback for `keyValue` and `error` when the chunk fails.
- [ ] **Step 4: Add the translation keys to the ten language plugins** (translate the six status words and "Nothing to show"; follow each file's existing key order and style).
- [ ] **Step 5: `node tools/check-size.mjs`; commit.**

### Task 3: Core commands use the view

**Files:**
- Modify: `packages/cli/src/lib/processors/system/cli-help-renderer.ts`, `packages/cli/src/lib/processors/system/packages/` (`package-list.ts`, `package-marketplace-output.ts`, the info/updates output in `cli-packages-command-processor.ts`), `cli-history-command-processor.ts`, `packages/cli/src/lib/processors/theme/cli-theme-command-processor.ts` (`list`, `current`, `search`), `packages/cli/src/lib/processors/configure/` (summaries), the `services` command; any other file under `packages/cli/src/lib/processors` found by `grep -rn "padEnd\|padStart" packages/cli/src/lib/processors`
- Modify: `packages/cli/src/lib/processors/system/packages/package-installer.ts` (peer-range check on the npm/CDN fallback path)
- Test: the existing spec of each command; `packages/cli/src/tests/pkg-peer-range.spec.ts` (new)

**Interfaces:**
- Consumes: `context.view` (Tasks 1, 2); in specs `harness.views`.
- Mapping (what each output becomes):
  - `help` (no arguments): per module a `view.section(<module>)` then `view.table` with columns `Command`, `Description` (`truncate: 'end'`), no header rule changes; the footer hint lines become `view.hint`. `help <command>`: `view.keyValue` for the facts (aliases, version, module, author), `view.table` for parameters (`Option`, `Type` optional, `Description` truncate), `view.tree` for sub-commands with their descriptions as `detail`, examples as `view.list`. `help --json` unchanged.
  - `pkg list`: table `Package`, `Version`, `Status` (badge: loaded → success, lazy/not loaded → pending, failed → error), `Details` (optional, truncate) with a footer count. `pkg search` / store listing: table `Package`, `Version`, `Description` (truncate), `Publisher` (optional). `pkg info`: key/value. Updates: table `Package`, `Installed`, `Latest`.
  - `history`: table `#` (right), `Command` (truncate end). `history search`: the same.
  - `theme list`: table `Theme`, `Kind` (dark/light), `Tags` (optional), the current one marked with a success badge; `theme current`: key/value.
  - `configure` summaries and `services`: key/value or table as their data suggests (a status column uses badges: running → running, stopped → off, failed → error).
  - Errors that explain a next step (for example "package not found, try pkg search") use `view.error` with `hint`. One-line errors stay `writer.writeError`.
- Peer-range check: when a package is installed without Plugin store metadata, read `peerDependencies['@qodalis/cli-core']` from its `package.json` (already fetched for the entry point; if it is not, skip the check) and refuse with `view.error('<name> needs Qodalis CLI <range>', { detail: 'This host runs <LIBRARY_VERSION>.', hint: 'Install an older version: pkg add <name>@<version>' })` when `semver.satisfies(LIBRARY_VERSION, range)` is false (use the semver helper cli-core already ships; prerelease host versions satisfy by their base version). Exit code 1.

- [ ] **Step 1: For each command, first change its spec** to assert on `harness.views` (kind, columns, the row for a known item) and on the visible text for the key facts; run it and see it fail.
- [ ] **Step 2: Move the command; run its spec; next command.** Keep `await` on every view call and keep the order of the output. Remove helper functions that only padded columns when nothing uses them any more.
- [ ] **Step 3: `pkg-peer-range.spec.ts`**: a fallback install of a package whose peer range is `^99.0.0` is refused with exit code 1 and `views` holds an `error` naming the range; `^3.1.0` installs; a package with no peer range installs.
- [ ] **Step 4: `grep -rn "padEnd\|padStart" packages/cli/src/lib/processors`**: what remains is listed in the report with the reason it stays.
- [ ] **Step 5: `node tools/build-command-manifest.mjs` check passes (CI's manifest step), `node tools/check-size.mjs`; commit** (one commit per command group is fine).

### Tasks 4 to 6: Plugins use the view

Same steps as Task 3 for each plugin (spec first on `harness.views`, move, run that plugin's specs one file at a time, `node tools/check-size.mjs` for stub budgets), one commit per plugin.

- **Task 4:** `users`, `todo`, `debug`, `system`, `browser-storage`, `cron`.
- **Task 5:** `server`, `server-jobs`, `server-logs`, `scp`, `speed-test`.
- **Task 6:** `files` (`ls -l` as a table with `Size` right-aligned and `Modified` optional; `stat` as key/value; plain `ls` stays columns of names), `data-explorer` (keep its formatter; headers strong and rules muted with the Global Constraints' codes, no vertical bars only if its paging does not depend on them), and whatever `grep -rn "writeTable\|padEnd\|padStart" packages/plugins/*/src --include=*.ts -l | grep -v tests` still lists.

Rules for all three:
- Every `writer.writeTable` call becomes `view.table`; statuses become badge cells (`success`, `running`, `pending`, `warning`, `error`, `off` by meaning); identifiers and long text columns get `truncate`; secondary columns get `optional`.
- Hand-padded key/value output becomes `view.keyValue`; hand-drawn trees become `view.tree`.
- Output that people pipe as raw text (`cat`, `guid new`, `--json`) is not touched.
- The plugin's stub entry must stay under 3,072 B gzip.
- The final report of each task lists the remaining `padEnd`/`padStart`/`writeTable` uses in its plugins with a reason.

### Task 7: Docs and changelog for the view

**Files:**
- Modify: `docs/ai/02-web-plugins.md` (a new heading "Output helpers (`context.view`)" after the writer section; existing headings unchanged; the line that lists context members), `packages/core` JSDoc as needed, the docs site page on command output (`grep -rln "writeTable" apps/docs/src`), `CHANGELOG.md` (Unreleased: `context.view`, moved commands look different, plugins that use it need a 3.6 host, the fallback install checks the peer range, `harness.views`), `packages/qodalis-cli` templates for `qd init` if the generated processor prints a table.

- [ ] **Step 1: Write the texts with one short example per helper.**
- [ ] **Step 2: `node tools/build-llms.js` runs; commit.**
