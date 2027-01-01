# UI refresh, part 5: command palette and history search Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ctrl+R opens a fuzzy search over the command history, and Ctrl+K (Cmd+K on macOS) on an empty line opens a palette of every command with its description; Enter puts the choice on the line.

**Architecture:** One lazy picker (a filter input over the `ListOverlay` of part 4) in `packages/cli/src/lib/overlays/`, in the same chunk as the suggestions. The eager code gains one branch in `CommandLineMode.handleKeyEvent` that loads the chunk and opens the picker, and two entries in the window listener that stops browser defaults.

**Tech Stack:** TypeScript, DOM, xterm.js 6, Jasmine on Karma ChromeHeadless.

**Spec:** `docs/superpowers/specs/2027-01-01-ui-refresh-design.md`, section 5. Read it before any task.

## Global Constraints

- Size: this part may add at most **200 B** gzip to the eager `core` entry (`node tools/check-size.mjs`; the ledger holds the number after part 4). There is no `palette` command: the keys and the phone's Send-key menu open the picker (the spec was amended; a command would cost eager bytes).
- No breaking change. Ctrl+K with text on the line still deletes to the end of the line, exactly as in 3.6. Ctrl+R did nothing in 3.6.
- The keys act only while the terminal has focus, the prompt is idle (no command running, no input prompt, no full-screen program) and no picker is open.
- Enter puts the selected entry on the line and does not run it. For a command, a space follows the name. Esc, a click outside, or the terminal losing the picker closes it; focus returns to the terminal; the line the user had is unchanged unless they accepted.
- At most 12 rows; centred over the terminal element with its top at 12% of the element's height (`placeCentred` of part 4).
- Text is untrusted: `textContent` only. History entries are already redacted when stored.
- Labels go through the translator with English defaults, keys `cli.overlay.history`, `cli.overlay.commands`, `cli.overlay.empty` ("No matches"), `cli.overlay.hint` ("Enter insert · Esc close"), `cli.overlay.filter` (the input's aria-label), in the ten language packs.
- TypeScript: 4 spaces, single quotes, semicolons. No new dependencies.
- Tests: one spec file at a time with a glob include, `pnpm exec nx test cli --include="**/<file>.spec.ts"`. Whole `cli` suite once at the end of each task. After every test run: `pkill -f "karma|ChromeHeadless"`. Never start a dev server.
- Work only in `/Users/nicolaelupei/Documents/Personal/wt-ui-refresh/web-cli`, branch `feature/ui-refresh`. Commit after each task; do not push. Commit messages: plain sentence ending with `(#272)`, no attribution lines. Stage only your files; no prettier over whole files.

## Review Focus

1. 500 history entries and fast typing: filtering stays synchronous and under a frame (no provider calls, no debounce needed); the list never shows more than it can render (cap the rendered matches at 200).
2. The picker's input has focus: keys typed there must not reach the terminal's line, and xterm's own key handlers must not see them (stop propagation at the picker root).
3. Ctrl+R pressed in Firefox or Chrome on Windows/Linux would reload the page: `preventDefault` must run on the keydown in the window capture listener, but only when the terminal (or the picker) has focus.
4. The engine is destroyed, or a command starts (for example from another pane's broadcast or a scheduled run), while the picker is open: it closes and leaves no element or listener.
5. A history entry with newlines or 2,000 characters: one row, truncated with an ellipsis; accepting puts the full text on the line.

---

### Task 1: Fuzzy matching and the picker (lazy)

**Files:**
- Create: `packages/cli/src/lib/overlays/fuzzy.ts`, `packages/cli/src/lib/overlays/picker.ts`; export from `packages/cli/src/lib/overlays/index.ts`
- Modify: `packages/cli/src/lib/overlays/overlay-style.ts` (styles of the picker frame, input and footer, same variables)
- Test: `packages/cli/src/tests/fuzzy.spec.ts`, `packages/cli/src/tests/picker.spec.ts`

**Interfaces:**
- `fuzzy.ts`:
  ```ts
  /** null when the characters of `query` do not appear in `text` in order (case-insensitive). Higher is better. */
  export function fuzzyScore(query: string, text: string): number | null;
  /** The items that match, best first; ties keep the input order. An empty query returns the items unchanged. At most `limit` (default 200). */
  export function fuzzyFilter<T>(query: string, items: readonly T[], text: (item: T) => string, limit?: number): T[];
  ```
  Scoring: +1 per matched character; +8 when the match starts at the first character of the text; +5 for each matched character at the start of a word (after a space, `-`, `_`, `/`, `.` or `:`); +3 for each matched character directly after the previous matched one; −1 per 8 characters of text length (floor). The first occurrence that satisfies the order is used (greedy, left to right).
- `picker.ts`:
  ```ts
  export interface PickerOptions {
      container: HTMLElement; terminal: Terminal;
      title: string; hint: string; emptyText: string; filterLabel: string;
      items: OverlayItem[];                       // in display order for an empty filter
      onAccept(item: OverlayItem): void; onClose(): void;
  }
  export class Picker {
      constructor(options: PickerOptions);
      readonly element: HTMLElement;              // role="dialog", aria-label = title
      readonly input: HTMLInputElement;
      setFilter(text: string): void;              // also what typing in the input does
      next(): void;                               // moves the selection down, wrapping (Ctrl+R again)
      close(): void;                              // removes everything, focuses the terminal, calls onClose once
      readonly open: boolean;
  }
  ```
  Behaviour: on construction it is shown, placed with `placeCentred`, the input focused, the first item selected. Typing filters with `fuzzyFilter` over `label` (and `description` for a second pass appended after the label matches); the first match is selected after each change; no match shows `emptyText` in place of the list. Keys in the input: Down/Up move, Enter accepts the selection (nothing happens when there is none), Esc closes, Ctrl+R calls `next()`, Tab does nothing. Every keydown, keypress, keyup, input, paste and beforeinput event stops propagating at the picker's root (Review Focus 2). `pointerdown` outside closes. Re-placed on terminal resize. A row shows the label on one line (newlines shown as `↵`), truncated by CSS; the description muted on the right where there is room.

- [ ] **Step 1: `fuzzy.spec.ts`**: `fuzzyScore('srv', 'server health')` is a number and `fuzzyScore('xyz', 'server')` is null; case-insensitive; `fuzzyFilter('sh', ['history search', 'server health', 'sleep 1'], (s) => s)` puts `server health` first (two word starts) and excludes `sleep 1`… note `sleep 1` contains no `h`; an empty query returns the input array order; ties keep input order (`fuzzyFilter('a', ['ba', 'ca'], …)` → `['ba', 'ca']`); a prefix match outranks a later match (`fuzzyFilter('pk', ['apk tool', 'pkg add'], …)[0] === 'pkg add'`); consecutive characters outrank scattered ones (`'serv'` ranks `server` above `s e r v` spread over `some extra rather verbose`); the limit is honoured with 500 items.
- [ ] **Step 2: `picker.spec.ts`** (real DOM, a fake terminal with `focus` spy and `onResize`): opening focuses the input and selects the first row; typing `srv` through `setFilter` leaves only matching rows, best first; no match shows the empty text; Down then Enter calls `onAccept` with the second row; Enter with no rows calls nothing; Esc closes, calls `onClose` once and `terminal.focus()`; `next()` wraps; a keydown dispatched on the input does not reach a listener on the container's parent (Review Focus 2); an entry `'echo a\necho b'` renders as one row containing `↵`, and accepting returns the original text (Review Focus 5); a 2,000-character entry renders one row; 500 items render at most 200 rows (Review Focus 1); `close()` twice is safe and removes the element and the outside-click listener (Review Focus 4).
- [ ] **Step 3: Run, fail, implement, pass. `node tools/check-size.mjs`: `core` unchanged. Commit.**

### Task 2: The keys, the sources, and what accepting does

**Files:**
- Modify: `packages/cli/src/lib/input/command-line-mode.ts` (`handleKeyEvent`; closing the picker where the suggestions are closed), `packages/cli/src/lib/context/cli-execution-context.ts` (the window listener: `r` joins the Ctrl list; a Cmd+K branch), `packages/cli/src/lib/keys/terminal-keys.ts` (the Send-key list: the description of Ctrl+K becomes "Delete to the end, or commands on an empty line"; add `ctrl('r', 'Search the history')`)
- Create: `packages/cli/src/lib/overlays/picker-sources.ts` (lazy); extend the chunk's entry with `openPicker`
- Modify: the ten `packages/plugins/lang-*/src/lib/translations.ts`
- Test: `packages/cli/src/tests/picker-keys.spec.ts`, `packages/cli/src/tests/picker-sources.spec.ts`

**Interfaces:**
- Eager, in `handleKeyEvent` (one branch, before the Shift+arrow handling):
  ```ts
  const k = event.ctrlKey || event.metaKey ? event.code : '';
  if (k === 'KeyR' && event.ctrlKey || k === 'KeyK' && !this.host.lineBuffer.text) { /* idle at the prompt only */
      event.preventDefault();
      void this.openPicker(k === 'KeyR' ? 'history' : 'commands');
      return false;
  }
  ```
  (write it in the file's style; the point is one small branch). `openPicker(kind)` loads the overlays chunk through the existing `overlayChunks.suggestions` loader and calls the chunk's `openPicker(host, kind)`; when the chunk cannot load nothing happens. Ctrl+K with text on the line falls through to today's handling unchanged. The mode keeps the open picker and closes it where it closes the suggestions (a command starts, the mode is deactivated, the engine is destroyed). While a picker is open the suggestions popover stays closed.
- Lazy, `picker-sources.ts`:
  ```ts
  /** Newest first, no duplicates, empty entries dropped. */
  export function historyItems(history: string[]): OverlayItem[];
  /** Every command and sub-command that is not hidden, as `name` / `parent child`, with its translated description; top-level commands first in registry order, each followed by its sub-commands. */
  export function commandItems(registry: ICliCommandProcessorRegistry, translator: ICliTranslationService): OverlayItem[];
  ```
  Lazy command stubs describe themselves from their manifest entries; nothing is loaded to build the list.
- `openPicker(host, kind)`: builds the items, opens a `Picker` with the translated labels, and on accept sets the line (`history`: the entry; `commands`: the label plus a space), cursor at the end, redraws the line, and schedules ghost text as typing does. It uses the same host object as the suggestions plus `history(): string[]` and `setLine(text: string): void` (add these two to the host interface built in `cli-execution-context.ts`).
- Window listener: the existing Ctrl branch gains `'r'`; a new branch for `event.metaKey && !event.ctrlKey && !event.altKey && event.key.toLowerCase() === 'k'` prevents the default. Both only when the terminal element contains the active element (the picker is inside it, so its input counts).

- [ ] **Step 1: `picker-sources.spec.ts`**: `historyItems(['a', 'b', 'a', '', 'c'])` labels are `['c', 'a', 'b']`; `commandItems` on a registry with `pkg` (sub-commands `add`, `ls`), a hidden command and a lazy stub gives `pkg`, `pkg add`, `pkg ls`, the stub's name with its manifest description, and not the hidden one; descriptions go through the translator (a German translator gives the German text).
- [ ] **Step 2: `picker-keys.spec.ts`** on an engine (as `command-line-mode.spec.ts` builds one), dispatching real `keydown` events on the terminal's textarea:
  - Ctrl+R at an idle prompt opens a dialog titled "History" listing the history newest first; typing filters; Enter puts the entry on the line, the command has not run (history length unchanged), the picker is gone and the terminal has focus;
  - Ctrl+K on an empty line opens "Commands"; accepting `pkg add` leaves `pkg add ` on the line;
  - Cmd+K (metaKey) does the same;
  - Ctrl+K with `echo hello` on the line and the cursor after `echo` leaves `echo` (the 3.6 kill) and opens nothing;
  - Ctrl+R while a command runs opens nothing; Ctrl+R while a `readLine` prompt is active opens nothing;
  - Ctrl+R with the picker open moves the selection to the next row;
  - Esc closes and the line is what it was before;
  - the keydown's `defaultPrevented` is true for Ctrl+R and for Ctrl+K on an empty line (Review Focus 3), and false for Ctrl+K with text only if it was false before this change (assert against the 3.6 behaviour: check what the window listener did for `k`);
  - starting a command programmatically while the picker is open closes it; `engine.destroy()` closes it and the terminal element has no picker node (Review Focus 4);
  - with `overlayChunks.suggestions` rejecting, Ctrl+R does nothing and throws nothing.
- [ ] **Step 3: Run, fail, implement, pass.**
- [ ] **Step 4: Translations in the ten packs; the Send-key list; the `panel-keys.spec.ts` expectations for that list.**
- [ ] **Step 5: Whole `cli` and `panel` suites; `node tools/check-size.mjs`: `core` at most 200 B above the number in the ledger. Commit.**

### Task 3: Docs and changelog

**Files:**
- Modify: the docs site page on keys and shortcuts (`grep -rln "Ctrl+L\|Ctrl+U" apps/docs/src docs/ai`), `docs/ai` where shortcuts are listed, `CHANGELOG.md` (Unreleased: history search on Ctrl+R, the command palette on Ctrl+K or Cmd+K on an empty line, what Enter does, the Send-key entries, the `--cli-overlay-*` variables already listed by part 4), `docs/superpowers/specs/2027-01-01-ui-refresh-design.md` section 5 only if the product differs from it (it already says there is no `palette` command after the amendment).

- [ ] **Step 1: Write the texts; `node tools/build-llms.js` runs.**
- [ ] **Step 2: Commit.**
