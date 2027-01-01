# UI refresh, part 3: the panel's styling contract and the floating dock Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A written and tested list of what a host may style on `@qodalis/cli-panel` (variables and root attributes), and a fifth dock position, `floating`: a draggable, resizable window.

**Architecture:** The controller (`packages/panel`) owns state and geometry and publishes it in its snapshot; `panel-view.ts` turns the snapshot into attributes, classes and styles shared by the three wrappers (Angular, React, Vue), which only bind them and forward pointer events. One stylesheet, `packages/panel/src/assets/cli-panel.css`.

**Tech Stack:** TypeScript, plain CSS, Jasmine on Karma ChromeHeadless; Angular 22, React, Vue 3 wrappers.

**Spec:** `docs/superpowers/specs/2027-01-01-ui-refresh-design.md`, section 3. Read it before any task.

## Global Constraints

- No breaking change: every existing class name, variable, option and the four dock positions behave and look exactly as before. Replacing a literal colour by a variable keeps the old value as the fallback, under both looks (the panel sets the look's palette inline; the stylesheet fallbacks stay the legacy values they are today).
- The contract is: the variables listed in Task 1, the root element `.cli-panel-wrapper`, and its attributes `data-position`, `data-state`, `data-theme`. Everything else is internal and the stylesheet header says so.
- The three wrappers stay in step: what one binds, all three bind, through shared helpers in `packages/panel/src/lib/panel-view.ts`.
- `'floating'` joins the type `CliPanelPosition` (cli-core). Code that switches over positions must handle it (`grep -rn "CliPanelPosition\|'bottom'" packages --include=*.ts` and check each switch).
- Wrapper size budgets: `react-cli-terminal-only`, `vue-cli-terminal-only`, `angular-cli-terminal-only` 10,240 B gzip each; the panel is not in the eager core. Run `node tools/check-size.mjs` at the end of each task (build `core`, `panel`, `cli`, `angular-cli`, `react-cli`, `vue-cli` one at a time first).
- TypeScript: 4 spaces, single quotes, semicolons. CSS: 2 spaces, as the file. No new dependencies.
- Tests: one spec file at a time with a glob include, `pnpm exec nx test panel --include="**/<file>.spec.ts"` (a plain path matches nothing and still reports success; check "Executed N of N"). At the end of each task run the whole `panel` suite once, and the wrapper suites you touched (`angular-cli`, `react-cli`, `vue-cli`; find their test commands in each `project.json`). After every test run: `pkill -f "karma|ChromeHeadless"`. Never start a dev server.
- Work only in `/Users/nicolaelupei/Documents/Personal/wt-ui-refresh/web-cli`, branch `feature/ui-refresh`. Commit after each task; do not push. Commit messages: plain sentence ending with `(#272)`, no attribution lines. Stage only your files; no prettier over whole files.

## Review Focus

1. A host stylesheet written for 3.6 that sets only the old variables: the panel looks the same (every new variable falls back to what was there). (Task 1)
2. The window is resized smaller while a floating panel sits near the right or bottom edge: the panel moves back inside the viewport and stays usable. (Task 2)
3. A phone (viewport under 640 px wide) with `position: 'floating'` saved: it is docked at the bottom, and returns to floating when the viewport is wide again. (Task 2)
4. Dragging by the header must not start from a button, a tab, a tab's rename field or a menu in the header, and must not select text on the page. (Task 2)
5. A saved rectangle in localStorage that is corrupt, negative or larger than the screen: ignored or clamped, never thrown on. (Task 2)

---

### Task 1: The styling contract

**Files:**
- Modify: `packages/panel/src/assets/cli-panel.css` (header comment; literals → variables)
- Modify: `packages/panel/src/lib/panel-view.ts` (root attributes helper), `packages/panel/src/lib/cli-panel-controller.ts` / `panel-types.ts` only if the snapshot lacks a value the attributes need
- Modify: `packages/angular-cli/src/lib/cli-panel/cli-panel.component.html` (+ `.ts`), `packages/react-cli/src/CliPanel.tsx`, `packages/vue-cli/src/CliPanel.ts` (bind the attributes)
- Create: `packages/panel/src/tests/panel-style-contract.spec.ts`; a root-attributes test in each wrapper's existing panel spec
- Modify: `docs/ai/01-overview.md` (the panel variables list), the docs site page that documents panel theming (`grep -rln "cli-panel-bg" apps/docs/src`), `CHANGELOG.md` (Unreleased)

**Interfaces:**
- Produces (`panel-view.ts`):
  ```ts
  /** Attributes of the panel's root element; part of the styling contract. */
  export function panelRootAttributes(s: CliPanelSnapshot): { 'data-position': CliPanelPosition; 'data-state': 'open' | 'collapsed' | 'maximized' | 'hidden'; 'data-theme': 'dark' | 'light' };
  ```
  `data-state`: `hidden` when the panel is hidden (the wrapper carries it while the separate hide tab is shown), else `maximized`, else `collapsed`, else `open`. `data-theme`: the resolved scheme of the panel's chrome. The existing classes `collapsed` and `maximized` stay.
- New variables (each used in the stylesheet as `var(--name, <the value that is there today>)`):
  `--cli-panel-tab-bg`, `--cli-panel-tab-active-bg`, `--cli-panel-tab-text`, `--cli-panel-tab-active-text`, `--cli-panel-divider` (pane and header separators), `--cli-panel-z-index` (the wrapper; menus keep their own stacking above it, expressed as `calc(var(--cli-panel-z-index, <today's value>) + n)` where they are fixed numbers today), `--cli-panel-overlay-bg` (menus and dropdown surfaces where they differ from the header), `--cli-panel-focus-ring`.
  Where today's value is itself an existing variable, the fallback is that variable (`var(--cli-panel-tab-text, var(--cli-panel-text-secondary))`).
- After this task no literal colour (`#…`, `rgb(`, `rgba(`, `hsl(`) remains in a declaration outside a `var()` fallback, except `transparent`, `currentColor` and the `--cli-status-*` fallbacks; each remaining literal maps to the nearest contract variable with the literal as fallback. The header comment lists every contract variable (old and new) with one line each, then the root attributes, then the sentence: `Everything else in this file (class names, markup, element order) is internal and may change in any release.`

- [ ] **Step 1: Write `panel-style-contract.spec.ts`**: it loads the stylesheet text (follow how an existing panel spec imports an asset, or fetch it through Karma's file serving; if neither works, read it with a small build-time import configured for specs) and asserts: each contract variable name (the existing ones: `--cli-panel-bg`, `--cli-panel-header-bg`, `--cli-panel-border`, `--cli-panel-text`, `--cli-panel-text-secondary`, `--cli-panel-accent`, `--cli-panel-danger`, `--cli-panel-shadow`, `--cli-panel-font`, `--cli-panel-radius`, `--cli-panel-header-size`, `--cli-panel-bottom-offset`, `--cli-btn-hover-bg`, `--cli-btn-active-bg`, `--cli-status-idle`, `--cli-status-running`, `--cli-status-error`, `--cli-status-neutral`, `--cli-status-glow`; and the eight new ones) is used at least once as `var(--name`; the selectors `[data-position=`, `[data-state=` appear; and a regex scan finds no colour literal outside `var(` fallbacks (strip comments first; allow the `--cli-status-*` definitions). Also `panelRootAttributes` for four snapshots (open, collapsed, maximized, hidden) and both themes.
- [ ] **Step 2: Run, see it fail. Implement the helper and the stylesheet changes** (use `[data-state='collapsed']` etc. only as additional selectors next to the existing class selectors, not instead of them). **Run, see it pass.**
- [ ] **Step 3: Bind `panelRootAttributes(snapshot)` on the root in the three wrappers**; in each wrapper's panel spec add: the root has `data-position="bottom"`, `data-state="open"` and a `data-theme`; after collapsing, `data-state="collapsed"`.
- [ ] **Step 4: Visual no-change check by code**: for every declaration you changed, the fallback equals the removed literal (review your own diff line by line; list the count of replaced literals in the report). Review Focus 1.
- [ ] **Step 5: Docs** (the contract list, the attributes, the "everything else is internal" sentence; an example of theming tabs with the new variables) and changelog.
- [ ] **Step 6: Whole `panel` suite, the three wrapper suites, sizes; commit.**

### Task 2: The floating dock

**Files:**
- Modify: `packages/core/src/lib/models/options.ts` (`CliPanelPosition` gains `'floating'`; `CliPanelConfig.floating?: { width?: number; height?: number }` initial size), `packages/core/src/lib/utils/panel-position-store.ts` (accept `'floating'`; the position cycle becomes bottom → right → top → left → floating; rectangle load/save)
- Modify: `packages/panel/src/lib/panel-geometry.ts`, `panel-types.ts`, `cli-panel-controller.ts`, `panel-view.ts`, `packages/panel/src/assets/cli-panel.css`
- Modify: the three wrappers (bind the style and the two pointer handlers; the position menu entry)
- Test: `packages/panel/src/tests/panel-floating.spec.ts`, additions to `panel-geometry.spec.ts`; one floating test per wrapper spec

**Interfaces:**
- Constants (`panel-geometry.ts`): `FLOATING_DEFAULT_WIDTH = 720`, `FLOATING_DEFAULT_HEIGHT = 420`, `FLOATING_MARGIN = 24`, `FLOATING_MIN_WIDTH = 320`, `FLOATING_MIN_HEIGHT = 200`, `FLOATING_BREAKPOINT = 640`.
- Pure functions (`panel-geometry.ts`):
  ```ts
  export interface PanelRect { left: number; top: number; width: number; height: number }
  export interface ViewportSize { width: number; height: number }
  /** Bottom right, FLOATING_MARGIN from the edges; size clamped to the viewport minus two margins. */
  export function defaultFloatingRect(viewport: ViewportSize, size?: { width?: number; height?: number }): PanelRect;
  /** Size within [min, viewport]; then position so the whole rect is inside the viewport. Non-finite numbers → the default rect. */
  export function clampFloatingRect(rect: PanelRect, viewport: ViewportSize): PanelRect;
  export function movedFloatingRect(start: PanelRect, deltaX: number, deltaY: number, viewport: ViewportSize): PanelRect;
  /** Resize from the bottom-right grip. */
  export function resizedFloatingRect(start: PanelRect, deltaX: number, deltaY: number, viewport: ViewportSize): PanelRect;
  export function isFloatingAllowed(viewport: ViewportSize): boolean; // width >= FLOATING_BREAKPOINT
  ```
- Store (`panel-position-store.ts`): `loadPanelFloatingRect(): PanelRect | null` (null for missing, corrupt or non-numeric data), `savePanelFloatingRect(rect)`; localStorage key next to the position key, named in the same style. Never throws.
- Snapshot (`panel-types.ts`): `position` keeps the configured position (`'floating'`); new `effectivePosition: CliPanelPosition` (`'bottom'` when floating is configured but `!isFloatingAllowed`), and `floatingRect?: PanelRect` when effectively floating. `panelRootAttributes` reports `data-position` from `effectivePosition`. Everything that lays the panel out by position uses `effectivePosition`.
- Controller: `startFloatingMove(event: { clientX: number; clientY: number })`, `startFloatingResize(event)`: same pattern as the existing `startPaneResize`/panel resize (window-level move and up listeners, removed on up and on `destroy()`); each move updates the rect through the pure functions; on up the rect is saved. A window `resize` re-clamps and re-evaluates `isFloatingAllowed`. Maximize and restore work as for a docked panel (maximized covers the viewport; restore returns to the rect). Collapse keeps the rect's left/top and width and shows the header only. `setPosition('floating')` from a docked position uses the saved rect or the default.
- View (`panel-view.ts`): `floatingStyle(s): Record<string, string>` (`left`, `top`, `width`, `height` in px; empty when not effectively floating); the header gets the move handler only when effectively floating and not maximized; `isFloatingDragTarget(target: Element): boolean` is false inside `button, input, textarea, select, a, [role="tab"], [role="menu"], .cli-panel-tab` (check the real class names in the wrappers) so drags start only from the bare header. While dragging or resizing the wrapper carries the class `cli-panel--dragging` (CSS: `user-select: none` on the wrapper and no transition).
- CSS: `.cli-panel-wrapper[data-position='floating']`: `position: fixed`, border on all sides with `--cli-panel-border`, `border-radius: var(--cli-panel-radius)`, shadow with `--cli-panel-shadow`, `z-index: var(--cli-panel-z-index, …)`; header `cursor: grab` (`grabbing` while dragging); a 16 px resize grip in the bottom-right corner (`.cli-panel-floating-grip`, `cursor: nwse-resize`, drawn with a border or gradient using `--cli-panel-text-secondary`). No `bottom-offset` or keyboard-inset rules apply to floating.
- The position menu (header ⋮ menu and wherever positions are listed) gains "Floating" with a translation key in the style of the existing position labels, added to the ten language packs if those labels are translated there.

- [ ] **Step 1: Geometry specs** (`panel-geometry.spec.ts`): `defaultFloatingRect({ width: 1440, height: 900 })` equals `{ left: 696, top: 456, width: 720, height: 420 }`; on `{ width: 700, height: 400 }` the size is clamped to `652 × 352` and the rect is inside the viewport; `clampFloatingRect` brings `{ left: 1300, top: 800, width: 720, height: 420 }` inside a `1440 × 900` viewport (`left 720, top 480`); negative left/top become 0; a width below the minimum becomes 320; `NaN` anywhere → the default rect; `movedFloatingRect` cannot leave the viewport; `resizedFloatingRect` respects the minimum and the viewport; `isFloatingAllowed({ width: 639, height: 800 }) === false`, `640` → true.
- [ ] **Step 2: Run, fail, implement the pure functions and the store, pass.** Store specs: corrupt JSON, a string, negative numbers and a rect larger than the screen never throw (Review Focus 5).
- [ ] **Step 3: Controller specs** (`panel-floating.spec.ts`, using the fake window/viewport approach of `panel-controller.spec.ts`): `position: 'floating'` at 1440 × 900 → snapshot `effectivePosition === 'floating'` with the default rect; a move by (−100, −50) then up → rect moved and saved; resize by (+80, +40); window resized to 1000 × 600 → rect re-clamped inside (Review Focus 2); viewport 500 wide → `effectivePosition === 'bottom'`, no `floatingRect`, and back to floating at 800 (Review Focus 3); `setPosition('floating')` from `bottom` uses the saved rect; maximize then restore returns to the rect; `destroy()` during a drag removes the window listeners.
- [ ] **Step 4: Run, fail, implement the controller and snapshot, pass.**
- [ ] **Step 5: View, CSS and the three wrappers**: bind `floatingStyle`, the header move handler guarded by `isFloatingDragTarget` (Review Focus 4: spec `isFloatingDragTarget` with a button, a tab and the bare header), the grip element and its handler, the dragging class, the menu entry. One test per wrapper: with `position: 'floating'` the root has `data-position="floating"` and an inline width.
- [ ] **Step 6: Every switch over positions** (`resizedPanelSize`, `dropdownAnchorStyle`, `headerMenuAnchorStyle`, `themeDropdownAnchorStyle`, the resize handle code, hide-tab alignment): floating behaves as `bottom` for menu placement (menus open towards the side with room) and has no edge resize handle (the grip replaces it). Spec the menu functions for `'floating'`.
- [ ] **Step 7: Docs** (the docs site panel page and `docs/ai/01-overview.md`: the new position, `floating` initial size, what is remembered, the 640 px rule) **and changelog** (also: `'floating'` joins `CliPanelPosition`, so host code that switches over every position needs a case).
- [ ] **Step 8: Whole `panel` and `core` suites, the three wrapper suites, sizes; commit.**
