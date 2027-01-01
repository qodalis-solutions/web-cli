# Task 3 fix round (review F1–F12)

Files: `packages/panel/src/lib/{cli-panel-controller,panel-tabs-store,panel-types}.ts`, `packages/panel/src/tests/panel-tabs.spec.ts`. The wrappers needed no change.

Specs seen failing first: new specs run against the old controller: 20 failed (shortcut layouts/inputs/menus, reopen order, default titles, reopen after emptying, addTab-before-open, pagehide, no-write-after-destroy, second default panel, drop activation, click snapshots, clamp/reset sizes). Then all pass: 382/382.
Checks: panel test/lint/build, angular-cli/react-cli/vue-cli lint+build, demo-react/vue/angular build: ok. Sizes: core 79,601 B (budget 80,000), angular-cli-with-panel 26,222 B.

Decisions
- F1: `shortcutKey()`: printable ASCII `key` wins; `code` only for non-ASCII or `Dead`; AltGraph never.
- F2/F6: one rule in the controller: no shortcut when the target is an input, a textarea other than `.xterm-helper-textarea`, contenteditable, or inside `[role="menu"]`. So the three wrappers match (Angular now ignores menus like React/Vue; the reverse of "menus covered").
- F3: the panel keeps collapsing on its last tab; closed tabs stay; `open()` makes one default tab (`freshTabId`); reopen replaces it while it is the only tab, untouched (default title, one pane, no command running). Alt+Shift+T on the emptied panel reopens directly.
- F4: `removeTabs` remembers highest index first.
- F5: `addTab`/`reopenClosedTab` on an unopened panel mark it opened, restore stored tabs first, then add.
- F7: active clamped to 0; pane shares not summing to 100 (±1) on the direction axis reset to equal.
- F8: `ClosedTab.defaultTitle`. F9: `pagehide` flush, `destroyed` flag (reset on mount). F10: slots `default`, `default-2`… claimed at first use (lazy, so React StrictMode throw-away instances claim nothing), released on destroy; a named panel still loads in the constructor; documented with last-write-wins across browser tabs. F12: `tabDrag` committed only once dragging; a drop selects the dragged tab.

Skipped: F11 (edge scroll while dragging), F13 (user-select in rename box), F14 (zoneless focus check, needs a browser).
Concerns: a tab that ran a command and finished is still "unused" for the replace rule (only a running command counts).
