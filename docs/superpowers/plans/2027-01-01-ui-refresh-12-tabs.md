# UI refresh, part 12: tabs — design and implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task.

**Goal:** Three kinds of tabs: a tabbed output view for commands (`context.view.tabs`), sections of a form shown as tabs, and
better terminal tabs in the panel (reorder, keyboard, reopen, restore, overflow).

**Architecture:** The tabbed view is an input mode loaded lazily by the output view (`packages/cli/src/lib/view/`), drawing tab
contents that were rendered to lines by the view's own renderer. Form sections extend `form-input-mode.ts`. The panel work is in
the framework-agnostic controller and view model (`packages/panel/src/lib`) and in the three wrappers that draw it
(`packages/angular-cli/src/lib/cli-panel`, `packages/react-cli/src/CliPanel.tsx`, `packages/vue-cli/src/CliPanel.ts`).

**Tech stack:** TypeScript, xterm.js 6, Jasmine on Karma ChromeHeadless, Nx, tsup; Angular 22, React, Vue 3 for the wrappers.

**Spec:** this document (the owner chose all three on 2027-01-01), `docs/superpowers/plans/2027-01-01-ui-refresh-11-controls.md`
(D0: the look of prompts; its Global constraints apply here too) and `docs/superpowers/specs/2027-01-01-ui-refresh-design.md`
(the panel styling contract, "captured output keeps its shape").

## Global constraints

- `core` ≤ **79,900 B** gzip after `npx nx build core && npx nx build cli` + `pnpm size` (79,369 B today). New terminal code is lazy;
  the eager side gets a loader and a thin method only. `angular-cli-with-panel` and the panel entries of `size-budget.json` must
  stay within their budgets: report them for panel tasks.
- Only SGR 0,1,2,3,4,7,30–37,90–97 in terminal output. Widths in terminal cells. No redrawn row wraps. Every mode handles `onResize`
  (re-find the first row with the base's `clearFromFirstRow()`, then `refit()`), Esc / Ctrl+C / the command's abort.
- Specs model the real terminal: keys go through the shared helper `packages/cli/src/tests/press-key.ts` (a key handler that
  returns `true` is followed by the data xterm emits), and the fake host re-activates the mode below after a pop.
- Captured or piped output never becomes interactive and keeps a plain shape.
- Panel: every new control is reachable by keyboard and has an accessible name; colours only through the panel's CSS variables
  (the styling contract); nothing new is drawn unless the feature applies (no empty buttons). The three wrappers behave the same.
- Existing signatures and options keep working; every new option is optional and off unless stated.
- Checks with `--skip-nx-cache`, one project at a time. Never touch ports 4311/4312/8047 (the owner's demo server runs on 4311).
  Commits on `feature/ui-refresh`, `tabs: … (#272)`, no attribution, no push, stage by path, no subagents.

## Review focus

1. A tabbed view taller than the terminal, and a terminal resized to 40×10 while it is open: nothing left behind, no wrap.
2. A tab whose content throws or never resolves: the other tabs stay usable, Esc still leaves.
3. Leaving a tabbed view must leave readable output in the scrollback (the current tab), never a half-erased frame.
4. Panel: closing, reordering and restoring tabs while a command runs in one of them; the ids of open tabs never change.
5. Restored tabs from storage that is corrupt, from an older shape, or too large: ignored without an error, the panel opens normally.

---

## Design

### A. `context.view.tabs(tabs, options?)` — a tabbed output view

```ts
interface CliViewTab {
    title: string;
    /** Short text after the title, dim: a count or a state. */
    badge?: string;
    /** Draws the tab with the same view methods a command uses; called the first time the tab is shown. */
    render: (view: ICliOutputView, writer: ICliTerminalWriter) => void | Promise<void>;
}
interface CliViewTabsOptions { title?: string; initial?: number; onChange?: (index: number) => void; }
tabs(tabs: CliViewTab[], options?: CliViewTabsOptions): Promise<number | null>;   // the index of the tab shown when it closed; null when cancelled
```

```
  services · ticker                                  ← the optional title, bold
  Overview   Logs 12   Settings                      ← tab row: the current tab bold + underlined (SGR 1;4), others dim; badge dim
  ──────────────────────────────────────────────
  Status     ◐ running                               ← the current tab's lines, at most `rows − 6` of them
  Mode       worker
  …
  ↓ 8 more                                           ← only when it scrolls (`↑ 3 more` at the top likewise)
  ←/→ tab · 1–9 jump · ↑/↓ scroll · q close
```

- Keys: ←/→ and Tab/Shift+Tab previous/next (wrapping), digits 1–9 jump, ↑/↓ one line, PageUp/PageDown one window, Home/End;
  `q`, Enter or Esc close. Ctrl+C and the command's abort close and resolve `null`.
- A tab is rendered once, on first show, into lines: its `render` gets a view and a writer that COLLECT styled lines at the
  current width (the same look as on the terminal: tables, key-values, badges, links) instead of writing. While it renders, the
  body shows `◐ Loading…` dim; a `render` that throws shows `✕ <message>` in that tab only. After a resize the current tab is
  rendered again at the new width (others when next shown).
- Drawn on the alternate screen: the view is a full-screen program (`context.enterFullScreenMode`, like a pager), uses the whole
  height (the tab's lines get `rows − 4` rows with a title, `rows − 3` without, `↑ n more` / `↓ n more` taking two of them when
  it scrolls; below 5 rows: the tab row and as many lines as fit, no help row), and a resize only redraws the screen. While it is
  open `context.reader.read*` and a nested `view.tabs` reject with `Not available while a tabbed view is open`.
- Closing: the alternate screen is left and the normal screen gets `title · <tab title>` (bold; only the tab title without a
  title option), then ALL lines of the tab that was showing — as if the command had printed that tab normally (the last good
  lines when the tab is being rendered again). Ctrl+C and the command's abort leave `✕ <title>  cancelled` (dim; the current tab's
  title without a title option) and resolve `null`.
- A tab's `render` gets a view and a writer that collect lines: the writer is the terminal's own (same glyphs and colours); only
  `writeImage`, `writeToFile` and `tasks()` throw `Not available inside a tab`.
- A resize renders again only when the width changed, never two renders of a tab at once, and the old lines stay until the new
  ones are ready.
- Captured / piped output, and a terminal that is not interactive: no frame; every tab is printed in order as
  `view.section(<tab title>)` followed by its content; resolves `0`.
- One tab: printed directly, no frame. Zero tabs: nothing, resolves `null`.
- The tab row never wraps: when the titles do not fit, it scrolls so the current tab is visible, with `‹` / `›` dim at the cut ends.

### B. Form sections as tabs

`CliFormField` gains `section?: string`. When at least one field has a section, the form shows a tab row under the title, in order
of first appearance (fields without one belong to a first section named by `CliFormOptions.generalLabel`, default `General`):

```
? New user
  Account   Access !   Notes                  ← current section bold + underlined; `!` red after a submit found an error there
    ❯ Name      ada▏
      Email
      [ Submit ]
  tab next · pgdn section · ctrl+s submit · esc cancel
```

- Only the current section's fields are drawn. Ctrl+→ / Ctrl+← and PageDown / PageUp switch section (wrapping); Tab past the last
  field of a section moves to the first field of the next one, Shift+Tab back likewise; `[ Submit ]` is shown in every section.
- Submit validates ALL sections; the first invalid field's section becomes current with the error row; every section holding an
  invalid field gets the red `!` until that field validates. A section whose fields are all hidden by `when` is not shown.
- The answered line and the result are unchanged (all fields, all sections). Without any `section` nothing changes.

### C. Panel tabs

- **Reorder:** drag a tab to a new place (pointer events; a 4 px threshold so a click is not a drag; an insertion marker where it
  will land; Escape cancels) and from the keyboard: Alt+Shift+← / Alt+Shift+→ move the active tab; the tab menu gains
  `Move Left` and `Move Right` (disabled at the ends). Controller: `moveTab(tabId: number, toIndex: number): void`. Tab ids,
  engines and running commands are untouched by a move.
- **Keyboard** (only while focus is inside the panel; these are panel keys, handled before the terminal gets the key, also
  while a full-screen command runs): Alt+1…Alt+8 activate that tab, Alt+9 the last one;
  Alt+T new tab; Alt+W close the active tab; Alt+Shift+T reopen the last closed tab. Option `tabShortcuts?: boolean`
  (default `true`); when `false` none of them is bound.
- **Reopen:** the controller remembers the last 10 closed tabs (title, pane layout and direction; not the scrollback, not a running
  command). `reopenClosedTab(): boolean`; the tab menu gains `Reopen Closed Tab` (disabled when there is none). A reopened tab
  comes back at its old index when that still exists, else at the end.
- **Restore after reload:** option `persistTabs?: boolean` (default `false`): titles (only renamed ones; default titles are
  regenerated), order, the active tab, pane layout and direction are written to `localStorage` under
  `qodalis-cli-panel:tabs:<panel id or 'default'>` (debounced 300 ms) and restored when the panel is created. Stored data with a
  version field; anything that does not validate (wrong version, not an array, more than 20 tabs, a title over 80 characters) is
  ignored and removed. Storage that throws (private mode, quota) is ignored.
- **Overflow:** when the tabs do not fit, the tab strip scrolls horizontally (no wrap), the active tab is scrolled into view when
  it changes, and a `⌄` button at the right end (only then) opens a list of all tabs (title, a dot for the active one and for a
  running command); choosing one activates it. Keyboard: the button is focusable, the list is a menu (arrows, Enter, Escape).
- View model (`panel-view.ts`) carries what the wrappers need (`tabOverflow`, `dragState`, menu items) so the three wrappers only
  draw it. Labels are in the panel's existing label table so hosts can translate them.

### D. Adoption and docs

- `input-demo tabs` in the three demo apps: a tabbed view with three tabs (a key-value tab, a 40-row table tab with a badge, a tab
  that loads for 600 ms); `input-demo form` gets sections (`Account`, `Access`, `Notes`).
- `services info <name>`: with `--tabs` (`-t`) shows `Overview | Logs <count>` as a tabbed view; without the flag its output is
  unchanged except for one dim hint line `→ services info <name> --tabs to browse` (terminal only).
- Demo apps turn on `persistTabs` for their panel.
- Docs: CHANGELOG (**Tabs** group under Unreleased), `docs/ai/02-web-plugins.md` + `docs/ai/04-recipes.md` (view.tabs, form
  sections), the docs site's panel page and core-concepts (with its i18n keys, following what the page already does).

---

## Tasks

Each task: specs first (seen failing), implementation, the checks of Global constraints, commit(s), a report in
`.superpowers/sdd/2027-01-01-ui-refresh-12-tabs/task-N-report.md`.

### Task 1: the tabbed output view (A)

**Files:** `packages/core/src/lib/interfaces/output-view.ts` (types + the method), `packages/cli/src/lib/view/cli-output-view.ts`
(thin eager method + loader), new `packages/cli/src/lib/view/view-tabs.ts` (lazy: the mode and the line-collecting view/writer),
fakes implementing `ICliOutputView` (`grep -rln "keyValue(" packages --include="*.ts" | grep -v node_modules`), spec
`packages/cli/src/tests/view-tabs.spec.ts`.

- [ ] Specs: the mock-up of A as a golden at 80×24 (ANSI stripped) plus the SGR of the current tab (`1;4`); ←/→/Tab/Shift+Tab wrap;
  `2` jumps; a 40-line tab at 24 rows shows 18 lines and `↓ 22 more`, PageDown then `↑ 18 more`; a tab is rendered once (render
  call counts) and again after a resize; `◐ Loading…` while a render is pending and the other tab usable meanwhile; a throwing
  render shows `✕ boom` in that tab only; `q` leaves `title · Logs` + all 40 lines in the scrollback and resolves `1`; Ctrl+C
  resolves `null`; captured output prints `section` + content for every tab and resolves `0`; one tab prints directly; titles
  wider than 40 columns scroll the row with `‹`/`›`; resize to 40×10 while open leaves no stray rows (through `press-key.ts` and a
  host that re-activates on pop).
- [ ] Implement; checks (`core` size!); commit.

### Task 2: form sections (B)

**Files:** `packages/cli/src/lib/input/modes/form-input-mode.ts`, `packages/core/src/lib/interfaces/input-reader.ts`
(`section`, `generalLabel`), spec `packages/cli/src/tests/controls-form-sections.spec.ts`.

- [ ] Specs: the mock-up of B as a golden; Ctrl+→/Ctrl+← and PageDown/PageUp switch and wrap; Tab from the last field of `Account`
  lands on the first of `Access`; Ctrl+S with an invalid field in `Notes` while on `Account` switches to `Notes`, shows the error,
  and marks `Notes !` (red) — and the mark goes when the field validates; a section whose fields are all hidden is absent; fields
  without a section appear under `General` (and under `generalLabel`); a form without sections is byte-identical to before
  (existing goldens untouched); the result holds the fields of all sections.
- [ ] Implement; checks; commit.

### Task 3: panel controller and view model (C)

**Files:** `packages/panel/src/lib/cli-panel-controller.ts`, `panel-view.ts`, `panel-types.ts`, specs in `packages/panel/src/tests`.

- [ ] Specs: `moveTab` keeps ids and the active tab, clamps the index, emits one snapshot; menu items `Move Left`/`Move Right`/
  `Reopen Closed Tab` with their disabled states; shortcuts (Alt+3, Alt+9 = last, Alt+T, Alt+W, Alt+Shift+T, Alt+Shift+←/→) only
  with focus inside the panel and not when `tabShortcuts: false`; reopen restores title + layout at the old index, keeps 10;
  persist: written debounced, restored on creation, each invalid stored shape is ignored and removed, a throwing storage is
  ignored; overflow flag and the tab list model; a move/close/reopen while a command runs in another tab does not touch it.
- [ ] Implement; `npx nx test panel`, lint, build, sizes; commit.

### Task 4: the three wrappers (C)

**Files:** `packages/angular-cli/src/lib/cli-panel/*`, `packages/react-cli/src/CliPanel.tsx`, `packages/vue-cli/src/CliPanel.ts`,
the panel stylesheet(s) (find where `.cli-panel` tab styles live for each wrapper and the shared `cli-panel.css`), wrapper specs.

- [ ] Specs per wrapper (same cases): dragging tab 1 after tab 3 calls `moveTab`; the insertion marker shows while dragging; Escape
  cancels; the `⌄` button is present only when the strip overflows and lists all tabs; choosing one activates it; the menu shows
  the three new items; new elements have accessible names and are reachable by Tab.
- [ ] Implement in the three wrappers from the view model; suites, lint, builds of the three packages and of `demo-angular`,
  `demo-react`, `demo-vue`; `pnpm size`; commit.

### Task 5: adoption and docs (D)

- [ ] Specs for `services info --tabs` (tabbed on a terminal, sections when captured, unchanged without the flag but for the hint).
- [ ] Demos, docs, `node tools/check-docs-code-blocks.js`, `node tools/build-llms.js`, the docs i18n check,
  `node tools/build-command-manifest.mjs --check`; suites/lint of touched projects; commit.
