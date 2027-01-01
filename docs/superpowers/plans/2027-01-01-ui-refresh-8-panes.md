# UI refresh, part 8: stacked panes and tab status over all panes: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A tab's panes can be stacked (one above the other) as well as side by side, and the tab's status dot tells the truth about every pane.

**Architecture:** All state and behaviour live in `@qodalis/cli-panel` (`CliPanelController`, `panel-geometry.ts`, `panel-status.ts`, `panel-view.ts`, the stylesheet); the three wrappers only bind what the view helpers return. `@qodalis/cli-core` changes in types only (`cli-panel-ref.ts`), so the size budget is not touched.

**Tech Stack:** TypeScript, Jasmine on Karma ChromeHeadless (`nx test panel`), tsup; Angular template, React TSX, Vue render function.

**Spec:** `docs/superpowers/specs/2027-01-01-ui-refresh-design.md`, section 8.

## Global Constraints

- No public export is removed or renamed; every existing call keeps compiling (`splitPane(tabId)`, `startPaneResize(tabId, dividerIndex, clientX, containerWidth)`, `normalizePaneWidths`, `distributePaneWidths`, `resizePaneWidths`, `paneStyle(number)`, `panesContainerClass(s)`).
- One direction per tab. Grids (a row inside a column) are a non-goal.
- The polling in `panel-status.ts` (`EXEC_POLL_MS`, `GLOBAL_POLL_MS`, the event subscriptions) stays as it is.
- `pnpm size` must not change for `core` (types only there). Do not touch `packages/cli`.
- Tests: one spec file at a time, `npx nx test panel --include="**/<name>.spec.ts"` (a path without the `**/` glob matches nothing and reports success). Afterwards: `pkill -f "[k]arma start"; pkill -f "[C]hromeHeadless"`. Never the pattern `"karma|ChromeHeadless"` (it kills your own shell).
- Commit after every task, small commits, message ends with `(#272)`, no attribution lines. Do not push.
- Labels use the menu's title case: `Split Right`, `Split Down`, `Rotate Panes`.

## Review Focus

- Rotating a tab whose panes were resized: the shares must carry over (30/70 side by side becomes 30/70 stacked), and the cross size becomes 100.
- Closing a pane of a stacked tab: the remaining heights are rescaled to 100, not the widths.
- A divider drag in a stacked tab uses the pointer's Y and the container's height; a caller that still passes only X and width (old signature) must not produce `NaN` sizes.
- A failed command in a background tab's second pane turns the dot red even when the first pane's last command succeeded; selecting the tab clears it; the same old failure must not turn it red again on the next poll.
- `splitPane(tabId, 'column')` on a tab that already has two side-by-side panes: the direction argument is ignored and the tab stays a row.

---

### Task 1: Direction in the model, split down, rotate, resize along the direction

**Files:**
- Modify: `packages/core/src/lib/interfaces/cli-panel-ref.ts` (types only)
- Modify: `packages/panel/src/lib/panel-types.ts`, `panel-geometry.ts`, `cli-panel-controller.ts`, `panel-view.ts`
- Test: `packages/panel/src/tests/panel-geometry.spec.ts` (extend), `packages/panel/src/tests/panel-panes.spec.ts` (new)

**Interfaces (produced):**

```ts
// core, cli-panel-ref.ts
export type CliPanelPaneDirection = 'row' | 'column';
interface CliPanelTabState  { /* … */ direction: CliPanelPaneDirection; }
interface CliPanelPaneState { /* … */ heightPercent: number; }
interface ICliPanelRef {
    /** `direction` is used only when the tab has a single pane; later splits follow the tab. */
    splitPane(tabId?: number, direction?: CliPanelPaneDirection): number;
    /** Side by side becomes stacked and back; the panes keep their shares. No-op with one pane. */
    rotatePanes(tabId?: number): void;
}

// panel-types.ts
interface CliPanelPane { /* … */ heightPercent: number; }
interface CliPanelTab  { /* … */ direction: CliPanelPaneDirection; }

// panel-geometry.ts
export type PaneSizeKey = 'widthPercent' | 'heightPercent';
export function paneSizeKey(direction: CliPanelPaneDirection): PaneSizeKey;   // row → widthPercent
export function normalizePaneSizes(panes: readonly CliPanelPane[], direction: CliPanelPaneDirection): CliPanelPane[];
export function distributePaneSizes(panes: readonly CliPanelPane[], direction: CliPanelPaneDirection): CliPanelPane[];
export function rotatePaneSizes(panes: readonly CliPanelPane[], to: CliPanelPaneDirection): CliPanelPane[];
// normalizePaneWidths / distributePaneWidths stay and call the two above with 'row';
// resizePaneWidths is already direction-free (it works on a number[]), reuse it.

// cli-panel-controller.ts
startPaneResize(tabId: number, dividerIndex: number, clientX: number, containerWidth: number,
                clientY?: number, containerHeight?: number): void;

// panel-view.ts
export function panesContainerClass(s: CliPanelSnapshot, tab?: CliPanelTab): string; // adds 'column' for a stacked tab
export function paneStyle(pane: number | CliPanelPane, direction?: CliPanelPaneDirection): Record<string, string>;
export function panesContainerHeight(target: EventTarget | null): number;            // twin of panesContainerWidth
type PanelContextMenuAction = /* … */ | 'split-down' | 'rotate-panes';
```

**Rules the tests pin:**

- The share of a pane along its tab's direction is `widthPercent` in a row and `heightPercent` in a column; the other one is `100`. Every new pane and tab is created with both (`{ widthPercent: 100, heightPercent: 100 }`, tab `direction: 'row'`), also in `duplicateTab`.
- `rotatePaneSizes(panes, 'column')` moves each `widthPercent` into `heightPercent` and sets `widthPercent` to 100; `'row'` does the reverse.
- `splitPane(tabId, direction)`: with one pane the tab takes `direction ?? 'row'`; with more the argument is ignored. Shares are distributed evenly along the tab's direction, as today.
- `closePane` rescales along the tab's direction. A tab left with one pane keeps its direction value but the pane is 100/100.
- `rotatePanes(tabId?)`: default the active tab; no-op (no commit) with one pane; otherwise flips `direction` and applies `rotatePaneSizes`.
- Pane drag: in a column the delta is `(clientY - startY) / containerHeight * 100` and writes `heightPercent`; a missing or non-positive `containerHeight` is treated as 1 and a missing `clientY` as the start value (delta 0). The minimum share stays `MIN_PANE_WIDTH_PERCENT`. While dragging a column the body class is `cli-pane-resizing cli-pane-resizing-column` (both removed at the end).
- `getState()` reports `direction` per tab and `heightPercent` per pane.
- `contextMenuItems(s)` (for the tab in `s.contextMenu.tabId`): after `Split Right` come `Split Down` and `Rotate Panes`. With two or more panes, the split item of the other direction is `disabled`; `Rotate Panes` is `disabled` with one pane. `runContextMenuAction`: `split-right` → `splitPane(tabId, 'row')`, `split-down` → `splitPane(tabId, 'column')`, `rotate-panes` → `rotatePanes(tabId)`.
- `paneStyle(pane, direction)` returns `{ flex: '<share> 1 0' }` with the share of that direction; called with a number it behaves as before.

- [ ] **Step 1:** Write the failing specs for the rules above (geometry helpers in `panel-geometry.spec.ts`; controller, menu and view helpers in the new `panel-panes.spec.ts`, built like `panel-floating.spec.ts`). Include the five Review Focus cases that belong to this task (the first three and the last).
- [ ] **Step 2:** Run both spec files, see them fail for the right reason.
- [ ] **Step 3:** Implement. In `cli-panel-controller.ts` the `PaneResizeDrag` gains `startY`, `containerHeight` and the tab's direction at drag start.
- [ ] **Step 4:** Run both spec files and `panel-controller.spec.ts`; all pass. `npx nx build core && npx nx build panel` pass.
- [ ] **Step 5:** Commit: `Panes can be stacked: split down, rotate, and resizing along the tab's direction (#272)`.

### Task 2: The tab's dot reflects every pane

**Files:**
- Modify: `packages/panel/src/lib/panel-types.ts`, `panel-status.ts`, `panel-view.ts`
- Test: `packages/panel/src/tests/panel-status.spec.ts` (new)

**Interfaces (produced):**

```ts
// panel-types.ts
interface CliPanelTabStatus { /* … */ failed: boolean; }   // DEFAULT_TAB_STATUS.failed = false

// panel-status.ts
/** `seen`: results the user has already looked at (the tab was selected after they were stored). */
export function computeTabStatus(engines: Iterable<CliEngine>, seen?: WeakSet<object>): CliPanelTabStatus;
```

**Rules the tests pin** (fake engines: `{ getContext: () => ({ isExecuting, contextProcessor, lastCommandResult, notifier }) }`):

- `executionState` is `running` when any pane executes or holds a context processor (already so; pin it with a two-pane case where only the second runs).
- `failed` is true when any pane is not executing, has a `lastCommandResult` with `success: false`, and that result object is not in `seen`. A pane that is executing does not count: its old failure is cleared by the command that started.
- `lastCommand` keeps today's meaning (the result of the last pane that has one).
- `CliPanelStatusTracker.setActiveTab(tabId)`, when the tab actually changes, adds the current `lastCommandResult` object of every pane of that tab to its `seen` set and refreshes the tab, so the listener gets `failed: false`. A later poll with the same result objects stays `failed: false`; a new failing result (a new object) makes it `failed: true` again.
- A failure in the tab that is already active stays red until the next command starts there or the tab is selected again after another one (no clearing on a timer).
- `tabDotClass(status)`: `running` → `dot-running`; else `status.failed` → `dot-error`; else `dot-idle`. It no longer reads `lastCommand`.

- [ ] **Step 1:** Write the failing spec file (including the fourth Review Focus case: two panes, first succeeded, second failed, background tab → `failed`; `setActiveTab` → cleared; next `refresh()` → still cleared).
- [ ] **Step 2:** Run it, see it fail.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run `panel-status.spec.ts` and `panel-controller.spec.ts`; pass.
- [ ] **Step 5:** Commit: `The tab's status dot covers every pane, and a failure clears when the tab is selected (#272)`.

### Task 3: Wrappers, stylesheet, docs

**Files:**
- Modify: `packages/panel/src/assets/cli-panel.css`
- Modify: `packages/angular-cli/src/lib/cli-panel/cli-panel.component.html`, `cli-panel.component.ts`
- Modify: `packages/react-cli/src/CliPanel.tsx`, `packages/vue-cli/src/CliPanel.ts`
- Modify: `docs/ai/01-overview.md` (a new bullet "**Stacked panes**" after "**Floating dock**", and the dot's meaning), the docs site's panel page under `apps/docs/src` (find it with `grep -rl "Split" apps/docs/src`), `CHANGELOG.md` under Unreleased ("Stacked panes and tab status")
- Test: `packages/panel/src/tests/panel-style-contract.spec.ts` (extend if it reads the stylesheet; otherwise no new spec)

**What to do:**

- Each wrapper: the container class comes from `panesContainerClass(s, tab)` (per tab, not once per snapshot: Angular's precomputed `view.panesContainerClass` becomes a method or a per-tab map), the pane style from `paneStyle(pane, tab.direction)`, and the divider's pointerdown passes `clientY` and `panesContainerHeight(target)` as the fifth and sixth arguments. Angular's `[style.flex]="pane.widthPercent + ' 1 0'"` must use the helper.
- Stylesheet: `.cli-panel-panes-container.column { flex-direction: column; }`; inside it the pane is `width: 100%; height: auto; min-height: 0`, the divider is 6 px high, full width, `cursor: ns-resize`, its grip 24 × 2 px; `.cli-panel-panes-container.column.resizing` and `body.cli-pane-resizing-column` use `cursor: ns-resize`; under `(pointer: coarse)` the stacked divider is 14 px high. Only existing contract variables; no new ones.
- Docs say: `Split Down` and `Rotate Panes` in the tab menu; `splitPane(tabId, 'column')`, `rotatePanes(tabId)`; one direction per tab; `CliPanelTabState.direction`, `CliPanelPaneState.heightPercent`; the dot is running when any pane runs, red when the last command of any pane failed, and the red clears on the next command in that pane or when the tab is selected; `CliPanelTabStatus.failed`.

- [ ] **Step 1:** Stylesheet and the three wrappers.
- [ ] **Step 2:** `npx nx build panel && npx nx build angular-cli && npx nx build react-cli && npx nx build vue-cli` pass; `npx nx lint panel` passes; the whole `panel` suite passes once (`npx nx test panel`).
- [ ] **Step 3:** Docs and changelog.
- [ ] **Step 4:** Commit: `Angular, React and Vue panels draw stacked panes; docs (#272)`.

The controller (main session) then checks in a browser: split down, drag the divider, rotate, a failing command in the second pane of a background tab.
