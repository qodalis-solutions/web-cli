# UI refresh, part 11: interaction controls — design and implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task.

**Goal:** The nine prompts of the input reader get one look and better keys, and five new controls are added: form, search select,
multi-line text, steps (wizard), and a slider; passwords can be revealed.

**Architecture:** Every control is an `IInputMode` (`packages/cli/src/lib/input/modes/*`) pushed by `CliInputReader`
(`packages/cli/src/lib/services/cli-input-reader.ts`). All modes, old and new, load lazily through `readLazy`; shared drawing
(question line, hint line, error line, the answered line) lives in `InputModeBase`. Types live in
`packages/core/src/lib/interfaces/input-reader.ts` (types only: no bytes).

**Tech stack:** TypeScript, xterm.js 6, Jasmine on Karma ChromeHeadless, Nx, tsup.

**Spec:** this document (the owner approved the list on 2027-01-01: "yes, add all you mentioned") and
`docs/superpowers/specs/2027-01-01-ui-refresh-design.md` for the look (palette, glyphs, "captured output keeps its shape").

## Global constraints

- **Size:** after `npx nx build core && npx nx build cli`, `pnpm size` shows `core` ≤ **79,900 B** gzip (79,737 B today; hard limit
  80,000). Report the number in every task. New controls must not add to the eager core beyond a loader entry and a thin method.
- A lazy chunk must not import an eager module **as a value** (it costs ~540 B); types are free. `InputModeBase` moves to the lazy side
  in Task 1, so modes may extend it.
- Only SGR 0,1,2,3,4,7,30–37,90–97. No background colours, no 256-colour, no RGB. Widths in terminal cells (`visibleLength`,
  `truncateToWidth`, `displayWidth` from `@qodalis/cli-core`), never `.length`, for anything a person typed or a command supplied.
- A prompt never wraps a line it redraws: every redrawn row goes through `fitLine`. Every control handles `onResize`.
- Esc and Ctrl+C cancel and resolve `null` (a search filter is cleared first, as today). The command's abort resolves `null`.
- Existing signatures keep working: every new parameter is optional, every old call behaves as before except for the look.
- Text a person reads goes through the translator where the mode already has one; key hints stay English as today.
- Specs go in `packages/cli/src/tests`, named `*.spec.ts`; run with `npx nx test cli --skip-nx-cache`
  (one file: `--include "**/name.spec.ts"`). After each run: `pkill -f "[k]arma start"; pkill -f "[C]hromeHeadless"`.
  Lint: `npx nx lint cli --skip-nx-cache` and `npx nx lint core --skip-nx-cache`.
- Never touch ports 4311/8047. Do not start servers. Commits on `feature/ui-refresh`, `controls: … (#272)`, no attribution, no push.
  Stage files by path. Do not dispatch subagents.

## Review focus

1. A redraw after the terminal became narrower or shorter than the control (40×10): no stray rows, no wrapped line.
2. Wide characters (CJK, emoji) in labels, typed text and filters: the cursor and the columns stay aligned.
3. A control cancelled while its chunk loads, and a control open when the command is aborted: `null`, nothing left on screen.
4. A long list (500 options) with a filter: moving, paging and the `a–b of n` indicator stay consistent; no option is unreachable.
5. Pasted text with newlines and control characters into every text field: inserted as text (multi-line) or cleaned (one line);
   never executed as keys.

---

## Design

### D0. One look for every prompt

```
? Question text                      ← `?` cyan, the text default colour; while open
  ❯ the control                      ← its own rows
  ↑/↓ navigate · enter to select · esc to cancel     ← hint line: dim, always the LAST row of the control
  ✕ The error message                ← at most one error row: red `✕`, directly under the input row, above the hint
✔ Question text  the answer          ← when answered: one line, `✔` green, the answer cyan; a secret is `••••`; a long answer is cut
✕ Question text  cancelled           ← when cancelled: `✕` dim, "cancelled" dim
```

The answered/cancelled line replaces the control's rows (they are erased), for every control. Hints use `·` between items and the
words `navigate`, `select`, `toggle`, `submit`, `cancel`, `filter`, `back`.

### D1. Existing controls

- **readSelect / readMultiSelect** (options `searchable`, plus new `pageSize?: number`): when the list is longer than the window, a dim
  row `  8–14 of 42` above the hint. Keys: Home/End first/last, PageUp/PageDown one window. While filtering, the matching part of a
  label is underlined (SGR 4) and the question row shows `/ <filter>`; `No matches` when empty. Multi-select: `a` toggles all
  (visible, enabled) options, `i` inverts, and the dim row shows `3 selected` (with the range when scrolled: `3 selected · 8–14 of 42`);
  new options `min?: number`, `max?: number` (Enter below `min` → error `Select at least 2`; toggling beyond `max` → error
  `Select at most 3`). When `searchable` is on, `a`/`i` are typed into the filter and the toggles are Ctrl+A / Ctrl+I.
- **readSelectInline:** same answered line; ←/→ and Tab move; cut to the width with `…` when the options do not fit.
- **readConfirm:** drawn as `? Question  ❯ Yes   No` (the current one bold with `❯`); ←/→/Tab move, `y`/`n` choose at once, Enter
  takes the current one. `defaultValue` selects the starting one. Answered line: `✔ Question  Yes`.
- **readNumber** (new options `step?: number` default 1, `slider?: boolean`): ↑/↓ step the value within `min`/`max`; an invalid
  number shows the error row. With `slider: true` (needs `min` and `max`): a track `  ━━━━━━━━●──────────  42` (width
  `min(40, cols−12)`), ←/→ one step, Shift+←/→ or PageUp/PageDown ten steps, Home/End min/max, digits type a value.
- **readDate:** under the input row a month grid (Mo–Su header, the chosen day inverse (SGR 7), today underlined, days outside
  `min`/`max` dim): ←/→ one day, ↑/↓ one week, PageUp/PageDown one month, `t` today; typing digits edits the text as today and the
  grid follows a valid date. No grid when the terminal has fewer than 12 rows or 24 columns.
- **readLine** (new options `validateOnType?: boolean`, `suggestions?: string[] | ((value: string) => string[] | Promise<string[]>)`,
  `maxLength?: number`): with `validateOnType` the error row follows each key (Enter still refuses an invalid value). With
  `suggestions`, the best match that starts with the typed text (case-insensitive) is shown as dim ghost text after the cursor;
  Tab or → at the end accepts it. `maxLength` refuses further characters and shows `12/12` dim at the right of the hint.
- **readPassword(prompt, options?)** (new `{ reveal?: boolean; validate?: (value) => string | null }`): with `reveal`, Ctrl+R shows
  or hides the text and the hint says `ctrl+r show`/`ctrl+r hide`; it always hides again before the answered line.

### D2. New controls (all lazy)

- **`readText(prompt, options?)`: multi-line text.** `{ default?, placeholder?, validate?, maxLines? (default 10 visible rows),
  submit?: 'enter' | 'ctrl-enter' (default 'enter') }` → `string | null`. With `submit: 'enter'`: Enter submits, Shift+Enter /
  Alt+Enter / Ctrl+J insert a new line; with `'ctrl-enter'`: Enter is a new line, Ctrl+Enter or Ctrl+D submits. A paste keeps its
  newlines. ↑/↓ move between lines, Home/End in the line; rows beyond `maxLines` scroll with a dim `↑ 3 more` / `↓ 2 more`.
  Continuation rows are indented under the text with a dim `│`. Answered line: the first line cut, then ` (+3 lines)`.
- **`readSearch(prompt, source, options?)`: search select.** `source: (query: string, signal: AbortSignal) =>
  CliSelectOption[] | Promise<CliSelectOption[]>`; options `{ default?: string (initial query), placeholder?, minChars?: number
  (default 0), debounceMs?: number (default 150), allowCustom?: boolean, pageSize? }` → the chosen `value` (or the typed text with
  `allowCustom` when Enter is pressed on no match) | `null`. The row under the question is the query input; results below as in
  readSelect; `Searching…` dim while a call is pending; a newer query aborts the older call's signal and a late answer is dropped;
  a rejected call shows the error row with its message and keeps the previous results. `Type 2 more characters` under `minChars`.
- **`readForm(title, fields, options?)`: a form.** `fields: CliFormField[]` where a field is `{ name, label, kind: 'text' |
  'password' | 'number' | 'confirm' | 'select' | 'multiselect' | 'date' | 'textarea', required?, default?, placeholder?, help?,
  options? (select kinds), min?, max?, step?, validate?: (value, values) => string | null, when?: (values) => boolean }`;
  options `{ submitLabel?: string (default 'Submit') }` → `Record<string, unknown> | null`.
  ```
  ? New user
    ❯ Name      ada▏
      Email     ada@example.com
      Role      ‹ admin ›
      Active    Yes
      Groups    finance, it (2)
      [ Submit ]
    The sign-in name                                ← the `help` of the current field, dim
    tab next · shift+tab back · enter next · ctrl+s submit · esc cancel
  ```
  Labels in one aligned column (dim except the current one, bold). Tab/↓ next, Shift+Tab/↑ previous; Enter: next field, on
  `[ Submit ]` submits; Ctrl+S submits from anywhere. Editing in place: text/password/number/date are typed in the row (password
  masked; number and date validated as their controls do); confirm toggles with Space/←/→/`y`/`n`; select cycles with ←/→ (and
  type-to-jump by first letter); multiselect and textarea open their own control under the form with Space or Enter and return
  to the form with the value. A field whose `when` is false is not shown and not returned. Submit validates every shown field
  (`required`, kind rules, `validate`): the first invalid field becomes current and the error row shows under it. Answered line:
  `✔ New user  Name=ada, Email=ada@example.com, …` cut to the width, passwords as `••••`.
- **`readSteps(steps, options?)`: a short wizard.** `steps: { name, title, ask: (reader, values) => Promise<unknown | null>,
  when?: (values) => boolean }[]` → `Record<string, unknown> | null`. Before each step a dim line `Step 2 of 4 · <title>`; a step
  that resolves `null` (Esc) goes back to the previous shown step (its old answer is the default when the step's `ask` uses
  `values`), and on the first step cancels the whole thing (`null`). The dim step line of an answered step is erased, so the
  screen ends as the list of `✔` answered lines.

### D3. For commands and servers

- **Server prompts** (`packages/plugins/server/src/lib/output/prompts.ts`, type `CliServerPrompt` in core): the client also accepts
  the kinds `number` (`min`, `max`, `step`), `date` (`min`, `max`), `text` (multi-line) and `form` (`fields` as above without
  functions; the answer value is the record). Servers do not send these yet: that is a follow-up in the three server repositories.
- **Adoption in this repository:** `ai chat` reads with `readText` (`submit: 'enter'`); `adduser` (users plugin) and `server add`
  ask with one `readForm` for what the command line did not give; `feedback` (debug plugin) uses `readText` for its message; the
  `input-demo` command of the three demo apps shows every control.
- **Docs:** CHANGELOG, `docs/ai/02-web-plugins.md` and `docs/ai/04-recipes.md`, and the docs site pages that list the reader's
  methods (English and the ten translations, per the site's rule).

---

## Tasks

Each task: specs first (seen failing), implementation, the checks of Global constraints, one or a few commits, a report in
`.superpowers/sdd/2027-01-01-ui-refresh-11-controls/task-N-report.md`.

### Task 1: every mode lazy, and the shared look (D0)

**Files:** modify `packages/cli/src/lib/services/cli-input-reader.ts`, `packages/cli/src/lib/input/modes/input-mode-base.ts`, all
nine `modes/*-input-mode.ts`; specs `packages/cli/src/tests/input-reader.spec.ts`, `prompt-look.spec.ts` (+ new `controls-look.spec.ts`).

**Interfaces — produces (in `InputModeBase`, used by every later task):**
- `protected question(text: string): string` → `\x1b[36m?\x1b[0m <text>` fitted.
- `protected hint(items: string[]): void` — draws/refreshes the hint as the last row (`items.join(' · ')`, dim).
- `protected error(message: string | null): void` — sets or clears the single error row (`✕` red).
- `protected finish(value: T, shown: string): void` — erases the control's rows, writes `✔ <question>  <shown>` (shown cyan, cut),
  then resolves; `protected cancel(): void` — erases, writes `✕ <question>  cancelled` dim, resolves `null`.
- `protected rows: number` bookkeeping so `finish`/`cancel`/`onResize` can erase exactly what was drawn.
- In the reader: `loaders` gains `line`, `password`, `confirm`; `readLine`/`readPassword`/`readConfirm` go through `readLazy`.

- [ ] Specs: each of the nine controls, answered → its rows are gone and one `✔ Question  answer` line remains; cancelled → one
  `✕ Question  cancelled` line; a password answer shows `••••`; at 30 columns the answered line is one row; a prompt aborted while
  its chunk loads resolves `null` and writes nothing; `readLine`/`readPassword`/`readConfirm` called twice load once.
- [ ] Move the three eager modes behind loaders; confirm with `pnpm size` that `core` went DOWN (expect roughly −1,000 B). If a
  boot path needs a prompt synchronously, stop and report instead of keeping it eager.
- [ ] Implement the base helpers and move all nine modes to them (no behaviour change besides the look).
- [ ] Update the specs/goldens in other packages that pin the old prompt look (`grep -rn "Run this?\|\? " packages/*/src/tests
  packages/plugins/*/src/tests` is a start; run the suites of `ai`, `server`, `users`, `debug`, `files` and fix what fails).
- [ ] Checks, commit.

### Task 2: select, multi-select, inline select, confirm (D1, first four bullets)

**Files:** `modes/select-input-mode.ts`, `modes/multi-select-input-mode.ts`, `modes/inline-select-input-mode.ts`,
`modes/confirm-input-mode.ts`, core `interfaces/input-reader.ts` (`pageSize`, `min`, `max`); new spec `controls-select.spec.ts`.

- [ ] Specs (exact texts from D1): range row `8–14 of 42` after PageDown in a 42-option list with a 7-row window; Home/End;
  filter underlines the match and shows `No matches`; multi-select `a`, `i`, `3 selected`, `Select at least 2`, `Select at most 3`,
  Ctrl+A with `searchable`; confirm `y`/`n` at once, ←/→ then Enter, default selects the start; inline select cut with `…` at 20
  columns; 500 options + filter: every match reachable with ↓ only; a CJK label keeps the columns aligned.
- [ ] Implement, checks, commit.

### Task 3: number, slider, date grid, line options, password reveal (D1, last four bullets)

**Files:** `modes/number-input-mode.ts`, `modes/date-input-mode.ts`, `modes/line-input-mode.ts`, `modes/password-input-mode.ts`,
core interfaces (`step`, `slider`, `validateOnType`, `suggestions`, `maxLength`, password options), reader signature
`readPassword(prompt, options?)`; new spec `controls-values.spec.ts`.

- [ ] Specs: ↑ on 5 with `step: 5, max: 12` gives 10 then stays 10 with the error row; slider track at value 42 of 0–100 has the
  knob at the cell `round(42/100 × (width−1))`, End gives max; date: → moves one day across a month end, PageDown one month
  (31 Jan → 28/29 Feb), `t` today, a day before `min` is refused, no grid at 10 rows; line: ghost text for `suggestions: ['deploy',
  'delete']` after `de` is `ploy`, Tab accepts, an async suggestions function that answers late for an older value is ignored,
  `validateOnType` shows and clears the error, `maxLength: 3` refuses the 4th character and shows `3/3`; password: Ctrl+R shows
  the text, the answered line is `••••` even while revealed, `validate` refuses with its message.
- [ ] Implement, checks, commit.

### Task 4: readText and readSearch (D2)

**Files:** new `modes/text-input-mode.ts`, `modes/search-input-mode.ts`; reader methods + loaders; core interface additions
(`CliTextOptions`, `CliSearchOptions`, `CliSearchSource`, the two methods on `ICliInputReader`); `CliTestHarness`/fake readers that
implement `ICliInputReader` (find them: `grep -rn "readMultiSelect" packages --include=*.ts -l`) get the new methods; specs
`controls-text.spec.ts`, `controls-search.spec.ts`.

- [ ] Specs: text — Enter submits, Shift+Enter/Alt+Enter/Ctrl+J add a line, `submit: 'ctrl-enter'` swaps them, a paste `a\nb\nc`
  gives three lines, ↑/↓ keep the column, 12 lines with `maxLines: 5` show `↑ 7 more`, answered line `first (+2 lines)`, control
  characters in a paste are dropped; search — the source is called with the debounced query once for fast typing (use Jasmine's
  clock), an older pending call's signal is aborted and its late result ignored, `Searching…`, `No matches`, `Type 2 more
  characters`, a rejected source shows its message and keeps old results, `allowCustom` returns the typed text, Esc clears the query
  first then cancels.
- [ ] Implement, checks (size!), commit.

### Task 5: readForm and readSteps (D2)

**Files:** new `modes/form-input-mode.ts`, `input/steps.ts` (or a mode, implementer's choice; lazy either way); reader methods +
loaders; core types `CliFormField`, `CliFormOptions`, `CliStep`; fakes as in Task 4; specs `controls-form.spec.ts`,
`controls-steps.spec.ts`.

- [ ] Specs: form — the mock-up of D2 as a golden at 80 columns (plain text, ANSI stripped); Tab/Shift+Tab order skips a field whose
  `when` is false and it is absent from the result; typing edits the current text field; ←/→ cycles a select; Space toggles a
  confirm; Space on a multiselect opens the list and the row then shows `finance, it (2)`; Ctrl+S with an empty required field
  moves to it and shows `Name is required`; `validate(value, values)` sees the other values; passwords are masked in the row and
  in the answered line; Esc resolves `null`; at 40×10 the form scrolls with the current field visible; result types: number is a
  number, confirm a boolean, multiselect an array. Steps — `Step 2 of 4 · Title` is drawn and erased; `null` on step 2 re-asks
  step 1 and the old answer is in `values`; `null` on step 1 resolves `null`; a step with `when` false is not counted (`of 3`).
- [ ] Implement, checks (size!), commit.

### Task 6: adoption and docs (D3)

**Files:** `packages/plugins/server/src/lib/output/prompts.ts` + core `CliServerPrompt` types; `packages/plugins/ai` (`ai chat`);
`packages/plugins/users` (`adduser`); `packages/plugins/server` (`server add`); `packages/plugins/debug` (`feedback`);
`apps/demo-*/src/**/cli-input-demo-command-processor.ts`; `CHANGELOG.md`; `docs/ai/02-web-plugins.md`, `docs/ai/04-recipes.md`;
docs site pages naming the reader's methods and their ten translations.

- [ ] Specs per package for the changed flows (flags given on the command line are not asked again; a cancelled form changes
  nothing; server prompt kinds `number`, `date`, `text`, `form` post the right answer value; unknown kind still falls back to a line).
- [ ] Implement; `node tools/check-docs-code-blocks.js`, `node tools/build-llms.js`, the docs i18n check of the repository if a
  translated page changed; suites and lint of every touched project; `node tools/build-command-manifest.mjs --check`; commit.
