# Task 2: form sections as tabs — report

Status: done. Files: form-input-mode.ts, input-reader.ts (`section`, `generalLabel`), controls-form-sections.spec.ts (11 specs).
Checks (--skip-nx-cache): build core/cli ok; `core` 79,525 B (limit 79,900); nx test cli 2218 SUCCESS (one earlier run had 16 failures, all in another task's in-progress `context.view.tabs`); lint cli/core ok.
Failing first (against the old form): 9 of 11 (the no-sections and declared-order specs pass on the old code by design).

Decisions
- Ctrl+arrows: the form has no word movement on them, so no clash: Ctrl+→/← and PageDown/PageUp always switch section (only when some field has a section; otherwise ignored as before).
- Tab/↓/Enter walk fields grouped by section; the submit row is reached after the last field of the last section (then wraps to the first section). It is drawn in every section.
- Label column is computed over all shown fields so it does not jump when switching tabs.
- Sections are grouped in order of first appearance; the result and answered line keep declared order.
- Hint with sections: `tab next · ctrl+→ section · ctrl+s submit · esc cancel` (Shift+Tab and Enter still work).
- Submit with sections checks every field (validate of all runs); without sections it stops at the first problem as before.
- Window size reserves one more row for the tab row.
