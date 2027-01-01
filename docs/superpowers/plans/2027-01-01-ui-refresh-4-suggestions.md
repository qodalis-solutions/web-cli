# UI refresh, part 4: suggestion popover and ghost text from history Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** While typing a command, a small list with descriptions appears at the cursor (and on Tab for anything with several candidates); without a single completion the dim ghost text offers the latest matching history entry.

**Architecture:** Everything visible is a lazy chunk of `@qodalis/cli` under `packages/cli/src/lib/overlays/`: a DOM list component, its injected stylesheet, and a suggestions controller. The eager code only gains the optional `getCompletionItems` call in the completion engine and three small hooks in `CommandLineMode` that hand keys and typing to the controller once it is loaded. Descriptions of commands and options are looked up in the lazy chunk from the registry, so the eager providers stay as they are.

**Tech Stack:** TypeScript, DOM, xterm.js 6, tsup (ESM splitting), Jasmine on Karma ChromeHeadless.

**Spec:** `docs/superpowers/specs/2027-01-01-ui-refresh-design.md`, section 4. Read it before any task.

## Global Constraints

- Size: the eager core is at 78,964 B gzip of 80,000. This part may add at most **450 B** to `core` in total (`node tools/check-size.mjs` after each task that touches eager code; report the number). Moving the candidate column printer out of `command-line-mode.ts` into the lazy chunk (Task 3) is part of paying for the hooks.
- No breaking change: `API_VERSION` stays 3; `ICliCompletionProvider.getCompletions` keeps its signature; providers without `getCompletionItems` keep working; with the setting `list` the Tab behaviour is exactly 3.6's.
- Keys (spec 4.2), binding: Down/Up move the selection while the popover is open; Tab accepts the selected item, or the first when none is selected; Enter accepts only when the user moved the selection, otherwise it runs the line as typed; Esc closes; typing filters. When the popover opened by itself and nothing is selected, Up still walks the history.
- The popover opens by itself only in command, sub-command and option positions, 120 ms after typing, with at least one typed character in the token; never for values or files, which open on Tab only. It never opens while a command runs, in an input prompt, or in a full-screen program.
- At most 8 rows, then it scrolls; below the line, or above when there is no room; never wider than the terminal element.
- A host needs no extra CSS: the chunk injects one `<style>` element once per document. Colours come from the terminal theme through `--cli-overlay-bg`, `--cli-overlay-text`, `--cli-overlay-muted`, `--cli-overlay-accent`, `--cli-overlay-border`, `--cli-overlay-selected-bg`, set inline on the overlay root from the current theme and overridable by a host stylesheet with `!important`-free specificity (the inline values are set as fallbacks: `var(--cli-overlay-bg, <from theme>)` in the stylesheet, with the theme values on private `--_cli-overlay-*` properties).
- Text from providers and history is untrusted: it is set with `textContent`, never `innerHTML`.
- TypeScript: 4 spaces, single quotes, semicolons. No new dependencies.
- Tests: one spec file at a time with a glob include, `pnpm exec nx test cli --include="**/<file>.spec.ts"` (a plain path matches nothing and still reports success). Build `core` before `cli` specs when core changed. At the end of each task run the whole `cli` suite once. After every test run: `pkill -f "karma|ChromeHeadless"`. Never start a dev server.
- Work only in `/Users/nicolaelupei/Documents/Personal/wt-ui-refresh/web-cli`, branch `feature/ui-refresh`. Commit after each task; do not push. Commit messages: plain sentence ending with `(#272)`, no attribution lines. Stage only your files; no prettier over whole files.

## Review Focus

1. A slow provider answers after the user typed more or pressed Enter: the stale answer must not open or change the popover, and never after the command started. (Task 3)
2. The overlay chunk fails to load: Tab falls back to the 3.6 behaviour (complete, common prefix, print candidates), nothing throws, typing is unaffected. (Task 3)
3. A terminal at the bottom of a small container (the collapsed or short panel): the popover opens above the line and stays inside the terminal element. (Task 2)
4. A candidate or description containing `<img onerror=…>` or ANSI escapes: shown as text, no element created, no escape written to the terminal. (Task 2)
5. Two engines on one page (panel panes): each has its own popover; closing or destroying one engine removes only its overlay and listeners. (Tasks 2, 3)

---

### Task 1: Completion items in the contract and the engine

**Files:**
- Modify: `packages/core/src/lib/interfaces/completion.ts`, `packages/core/src/lib/models/options.ts` (`CliOptions.suggestions?: 'popover' | 'list'`)
- Modify: `packages/cli/src/lib/completion/cli-completion-engine.ts`
- Test: `packages/cli/src/tests/completion-items.spec.ts`

**Interfaces:**
- Produces (cli-core):
  ```ts
  export interface CliCompletionItem { value: string; description?: string; kind?: 'command' | 'option' | 'value' | 'file' | 'history' }
  // on ICliCompletionProvider:
  getCompletionItems?(context: ICliCompletionContext): CliCompletionItem[] | Promise<CliCompletionItem[]>;
  ```
- Produces (cli, on `CliCompletionEngine`):
  ```ts
  /** The candidates for the token at the cursor, from the first provider that has any. */
  candidates(input: string, cursor: number): Promise<{ items: CliCompletionItem[]; context: ICliCompletionContext }>;
  ```
  A provider with `getCompletionItems` is asked through it; otherwise its strings become `{ value }`. The existing `complete()` and `completeSingle()` use the same lookup (values only). `getCompletions` stays required by the interface.

- [ ] **Step 1: Spec**: a provider with only `getCompletions(['alpha','beta'])` → `candidates('a', 1)` gives items `[{ value: 'alpha' }, { value: 'beta' }]` and a context with `token: 'a'`, `tokenStart: 0`; a provider with `getCompletionItems` returning descriptions → those items, and `complete()` still completes from its values; the first provider with results wins over a later one with items; an async provider works; a provider that throws from `getCompletionItems` is skipped (falls back to its `getCompletions`).
- [ ] **Step 2: Run, fail, implement, pass; existing `completion.spec.ts` and `ghost-text.spec.ts` pass unchanged.**
- [ ] **Step 3: `node tools/check-size.mjs`; commit.**

### Task 2: The list overlay (lazy)

**Files:**
- Create: `packages/cli/src/lib/overlays/overlay-style.ts`, `packages/cli/src/lib/overlays/list-overlay.ts`, `packages/cli/src/lib/overlays/overlay-position.ts`
- Test: `packages/cli/src/tests/list-overlay.spec.ts`, `packages/cli/src/tests/overlay-position.spec.ts`

**Interfaces:**
- `overlay-position.ts` (pure):
  ```ts
  export interface CellBox { left: number; top: number; width: number; height: number } // the cursor cell, relative to the terminal element
  export interface Size { width: number; height: number }
  /** Below the cell when `content.height` fits under it, else above; left clamped so the box stays inside `container`; width at most `container.width`. */
  export function placeAtCell(cell: CellBox, content: Size, container: Size): { left: number; top: number; maxWidth: number; above: boolean };
  /** Centred horizontally, `top` at 12% of the container height (8 px minimum); width min(560, container.width − 16). */
  export function placeCentred(content: Size, container: Size): { left: number; top: number; width: number };
  /** The cursor cell of an xterm terminal from its screen element's size and `cols`/`rows`; undefined when the terminal has no size. */
  export function cursorCell(terminal: Terminal): CellBox | undefined;
  ```
- `overlay-style.ts`: `ensureOverlayStyles(doc: Document): void` (one `<style data-qodalis-cli-overlay>` per document; idempotent) and `themeVariables(theme: ITheme | undefined): Record<string, string>` (the six private `--_cli-overlay-*` values: bg = theme background lightened or darkened 6% towards the foreground, text = foreground, muted = brightBlack, accent = cyan, border = brightBlack at 40% alpha, selected-bg = selectionBackground; sensible constants when a value is missing).
- `list-overlay.ts`:
  ```ts
  export interface OverlayItem { id: string; label: string; description?: string; kind?: string }
  export interface ListOverlayOptions { container: HTMLElement; terminal: Terminal; maxRows: number; onAccept(item: OverlayItem): void; onDismiss(): void; label: string /* aria-label */ }
  export class ListOverlay {
      constructor(options: ListOverlayOptions);
      readonly element: HTMLElement;          // role="listbox"
      setItems(items: OverlayItem[]): void;    // keeps the selection when its id is still present, else none
      readonly items: readonly OverlayItem[];
      selectedIndex: number;                   // -1 = none
      move(delta: 1 | -1): void;               // wraps; from none, +1 selects the first and −1 the last; scrolls the row into view
      accept(): boolean;                       // the selected item, or the first when none; false when empty
      placeAt(box: { left: number; top: number; maxWidth?: number; width?: number }): void;
      show(): void; hide(): void; readonly visible: boolean;
      destroy(): void;                         // removes the element and every listener
  }
  ```
  Rows are `role="option"` with an `id`; the root carries `aria-activedescendant`; a visually hidden `aria-live="polite"` node inside announces `label — description` of the selection. A row shows the label (the typed prefix is not highlighted in this part) and the description muted, truncated with CSS ellipsis. `pointerdown` on a row selects and accepts it and prevents the terminal from losing focus (`preventDefault`); `pointerdown` outside calls `onDismiss`. The element is appended to `options.container` (the terminal element), `position: absolute`.

- [ ] **Step 1: `overlay-position.spec.ts`**: a cell at `{ left: 40, top: 100, width: 8, height: 16 }`, content `200 × 120`, container `600 × 400` → `{ left: 40, top: 116, above: false }`; the same cell at `top: 360` → above, `top: 240`; a cell at `left: 560` → `left: 400`; content wider than the container → `left: 0`, `maxWidth: 600`; `placeCentred({ width: 560, height: 300 }, { width: 1000, height: 500 })` → `{ left: 220, top: 60, width: 560 }`; on a 300-wide container → `width: 284`, `left: 8`.
- [ ] **Step 2: `list-overlay.spec.ts`** (real DOM, a detached container appended to `document.body`, a fake terminal object with `options.theme` and `focus()`): `setItems` renders one `[role=option]` per item with label and description as text; Review Focus 4: an item labelled `<img src=x onerror=alert(1)>` creates no `img` element and the text is visible verbatim; `move(1)` from none selects index 0, `move(-1)` from none selects the last, moving past the end wraps; `aria-activedescendant` equals the selected row's id; `accept()` with none selected calls `onAccept` with the first item; 20 items with `maxRows: 8` → the element's max height equals 8 row heights and it is scrollable, and the selected row is inside the visible area after `move(1)` × 10; `pointerdown` on the third row calls `onAccept` with it; `pointerdown` on `document.body` outside calls `onDismiss`; `destroy()` removes the element and a later outside `pointerdown` calls nothing; two overlays in two containers do not affect each other (Review Focus 5); `ensureOverlayStyles` called twice leaves one style element.
- [ ] **Step 3: Run, fail, implement, pass. Confirm by `node tools/check-size.mjs` that `core` did not change (nothing eager imports these files); commit.**

### Task 3: The suggestions controller and the hooks

**Files:**
- Create: `packages/cli/src/lib/overlays/suggestions.ts` (lazy controller), `packages/cli/src/lib/overlays/candidate-list.ts` (lazy: the 3.6 column printer moved from `command-line-mode.ts`), `packages/cli/src/lib/overlays/describe-candidates.ts` (lazy: descriptions and kinds from the registry), `packages/cli/src/lib/overlays/index.ts` (the chunk's entry)
- Modify: `packages/cli/src/lib/input/command-line-mode.ts`, the mode host interface and `packages/cli/src/lib/context/cli-execution-context.ts` (what the controller needs from the host), the `configure` system options (`system.suggestions`: `popover` default, `list`)
- Test: `packages/cli/src/tests/suggestions.spec.ts`; existing `completion.spec.ts`, `ghost-text.spec.ts`, `command-line-mode.spec.ts` keep passing (their Tab expectations run with the setting `list`, or are updated where they describe the default)

**Interfaces:**
- Eager, in `command-line-mode.ts`:
  ```ts
  /** Where the suggestion overlay loads from (replaceable for specs). */
  export const overlayChunks = { suggestions: () => import('../overlays') };
  ```
  and three hooks, nothing else:
  1. In `handleInput`, first: `if (this.suggest?.handleKey(data)) return;`
  2. Where ghost text is scheduled after typing: also `this.suggestions()?.then((s) => s?.typed())` (load on first use; a failed load resolves to `undefined` and is retried on the next use).
  3. On Tab: `const s = await this.suggestions(); if (s && (await s.tab())) return;` then the existing completion path, whose `'show-candidates'` case calls `s?.printCandidates(candidates)` or, when the chunk could not load, writes the candidates one per line (a three-line fallback; the column printer itself lives in the chunk).
  Also: the controller is told when the line is left (Enter, Ctrl+C, a command starts, the mode is deactivated, the engine is destroyed): `this.suggest?.close()` / `destroy()`.
- Lazy, `suggestions.ts`:
  ```ts
  export interface SuggestionsHost {
      terminal: Terminal; container: HTMLElement;
      lineBuffer: { text: string; cursorPosition: number };
      completionEngine: { candidates(input: string, cursor: number): Promise<{ items: CliCompletionItem[]; context: ICliCompletionContext }> };
      registry: ICliCommandProcessorRegistry; translator: ICliTranslationService;
      mode(): 'popover' | 'list';               // options.suggestions, overridden by the stored system.suggestions
      isIdleAtPrompt(): boolean;                // no command running, no input prompt, not full screen
      applyCompletion(replacement: string, context: ICliCompletionContext): void;   // what Tab's 'complete' case does today (trailing space rule included), then redraw
      printBelowPrompt(lines: string[]): void;  // write lines under the line and redraw the prompt (today's tail of 'show-candidates')
  }
  export class Suggestions {
      constructor(host: SuggestionsHost);
      typed(): void;                 // debounced 120 ms; opens or refreshes the popover per the rules
      tab(): Promise<boolean>;       // true when it handled Tab (popover mode with more than one candidate, or an open popover)
      handleKey(data: string): boolean;   // Up, Down, Tab, Enter, Esc while open, per Global Constraints
      printCandidates(values: string[]): void;   // the 3.6 columns, through host.printBelowPrompt
      close(): void; destroy(): void; readonly open: boolean;
  }
  ```
- `describe-candidates.ts`: `describeCandidates(items, context, registry, translator): CliCompletionItem[]`: items that already carry a description or kind are kept; otherwise token index 0 → the command's (translated) description, kind `command`; a token that names a sub-command of the resolved command → its description, kind `command`; a token starting with `-` → the option's description, kind `option` (aliases resolve to the same option); anything else is left as `{ value }`. Lazy command stubs describe themselves from their manifest entry without loading their chunk.
- Rules the controller applies:
  - A request is identified by the line text and cursor at the time it was made; an answer whose text or cursor no longer match, or that arrives when `!host.isIdleAtPrompt()`, is dropped (Review Focus 1).
  - `typed()` opens only when: mode is `popover`; the token has at least one character; after `describeCandidates` every item's kind is `command` or `option`; there are at least two items, or one item that differs from the token. It refreshes an open popover with the new items and closes it when there are none.
  - `tab()` in `popover` mode: zero candidates → false; one → false (the existing path completes it); several → completes the common prefix if that extends the token (through `host.applyCompletion`) and opens the popover with all candidates, whatever their kind; returns true. With the popover open, Tab accepts (through `handleKey`). In `list` mode → false always.
  - Accepting calls `host.applyCompletion(item.value, context)` and closes.
  - Position: `cursorCell(terminal)` and `placeAtCell` at the start of the token (the cell of `tokenStart`, on the cursor's row when the line did not wrap; the cursor cell otherwise); re-placed on terminal resize; closed on terminal scroll.
  - Enter with no selection: `handleKey` returns false after closing, so the line runs as typed.

- [ ] **Step 1: `suggestions.spec.ts`** with a real `ListOverlay`, a fake host and Jasmine's clock:
  - typing `pk` with candidates `pkg`, `pkill` (registry describes them) → after 120 ms the popover is open with two rows and their descriptions; typing `x` after it with no candidates → closed;
  - a value position (`theme apply d` with candidates of kind `value`) → `typed()` does not open; `tab()` opens it and returns true;
  - keys: Down selects the first row, Down again the second, Up back; Tab accepts the selection → `applyCompletion('pkill', ctx)`; with none selected Tab accepts the first; Enter with none selected → returns false and the popover is closed; Enter after Down → returns true and accepts; Esc closes and returns true; Up with none selected returns false (history);
  - Review Focus 1: a provider resolving after the line changed does not open the popover; one resolving after `isIdleAtPrompt()` became false does not either;
  - `list` mode: `typed()` never opens, `tab()` returns false, `printCandidates(['alpha','beta','gamma'])` calls `printBelowPrompt` with the 3.6 column lines (compute the expected lines with the moved function at a fixed `cols`);
  - `destroy()` removes the overlay element (Review Focus 5).
- [ ] **Step 2: Run, fail, implement the chunk. Pass.**
- [ ] **Step 3: Hooks in `command-line-mode.ts`**; spec additions in `command-line-mode.spec.ts` (or a new `suggestions-hooks.spec.ts`): with `overlayChunks.suggestions` rejecting, double Tab on an ambiguous token still prints the candidates and typing works (Review Focus 2); with the chunk available and mode `list`, the Tab sequence is exactly 3.6's; with mode `popover`, Tab on an ambiguous token opens the popover and prints nothing to the terminal; pressing Enter on a line closes the popover before the command starts; engine `destroy()` removes the overlay element from the terminal element.
- [ ] **Step 4: `system.suggestions` in `configure`** (values `popover`, `list`; unset shows `(host default)` as `system.look` does; applies at once, no reload) and `CliOptions.suggestions`; spec in `configure-command-processor.spec.ts`.
- [ ] **Step 5: Existing specs**: those that assert the 3.6 double-Tab listing on a default engine now set `suggestions: 'list'` or assert the popover; list each changed spec.
- [ ] **Step 6: Whole `cli` suite; `node tools/check-size.mjs` (report `core` against 78,964 + what Task 1 added); commit.**

### Task 4: Ghost text from history

**Files:**
- Modify: `packages/cli/src/lib/input/command-line-mode.ts` (`computeAndShowGhostText`)
- Test: `packages/cli/src/tests/ghost-text.spec.ts` (additions)

**Interfaces:**
- When `completeSingle` gives nothing, the ghost text is the rest of the most recent history entry that starts with the line's text and is longer than it (the history service's backward prefix search; check what it is called and that it returns the newest match first). A completion candidate wins over history. Right arrow or End at the end of the line accepts it, as today. No ghost text for an empty line. History entries are already redacted when stored.

- [ ] **Step 1: Spec additions**: history `['server health local', 'server add x']` (newest last) and the line `server h` with no single completion → ghost ` ealth local` … precisely `ealth local`; line `ser` with a single completion candidate `server` → the completion ghost (`ver`), not history; accepting with Right arrow puts the whole entry on the line; an entry equal to the line gives no ghost; the popover open with a selection hides the ghost text (call the hook the controller uses).
- [ ] **Step 2: Run, fail, implement (keep it to a few lines; it is eager), pass.**
- [ ] **Step 3: Whole `cli` suite; `node tools/check-size.mjs`: `core` at most 78,964 + 450; commit.**

### Task 5: Plugins, docs, changelog

**Files:**
- Modify: `packages/plugins/files` completion provider (`getCompletionItems`: folders kind `file` with a trailing `/` as today and description `folder`, files kind `file`), `packages/plugins/server`, `server-jobs`, `todo` providers only where a description is at hand without a request (for example a job's schedule, a server's URL); leave the others
- Modify: `docs/ai/02-web-plugins.md` (completion: the optional `getCompletionItems`, replace the sentence "completion offers no descriptions"), the docs site page on completion and keys, `CHANGELOG.md` (Unreleased: the popover, keys, `system.suggestions` / `CliOptions.suggestions`, ghost text from history, `getCompletionItems`, the `--cli-overlay-*` variables)
- Test: each touched plugin's completion spec

- [ ] **Step 1: Plugin providers with specs; whole suite of each touched plugin.**
- [ ] **Step 2: Docs and changelog; `node tools/build-llms.js` runs.**
- [ ] **Step 3: Commit.**
