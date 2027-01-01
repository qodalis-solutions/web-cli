# UI refresh, part 9: loose ends, demos, docs, full verification: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Close what parts 1 to 8 left open, make the demos and docs show the finished work, and prove the whole branch with the checks the PR workflow runs.

**Architecture:** No new features. Task 1 is small code follow-ups found by reviews and browser checks; Task 2 is demos and docs; Task 3 is verification by the controller (main session), then a whole-branch review and one fix wave.

**Tech Stack:** as parts 1 to 8.

**Spec:** `docs/superpowers/specs/2027-01-01-ui-refresh-design.md` (section "Order", step 9; "Constraints for the builder").

## Global Constraints

- `core` must stay at or below 80,000 B gzip (`pnpm size`); it is at about 79,930. Task 1 adds nothing to the eager entry.
- No version bump, no push, no PR. `CHANGELOG.md` stays under Unreleased.
- Tests: one karma run at a time, `npx nx test <project> --include="**/name.spec.ts"` (the glob is required). Clean up with `pkill -f "[k]arma start"; pkill -f "[C]hromeHeadless"`. Never start a dev server (the controller does the browser checks).
- Commits: plain sentence ending with `(#272)`, no attribution lines, stage only your files.
- `demo-minimal` stays core only: no plugin is added to it.

## Review Focus

- A QR code drawn on a dark theme must be scannable: a light margin (quiet zone) of four modules around it.
- The cursor must come back after a task list ends in every way (done, Ctrl+C, a throw, a silent exit, a run from code).
- A docs example must compile against the built packages (`node tools/check-docs-code-blocks.js`).

---

### Task 1: Code follow-ups

**Files:** `packages/cli/src/lib/view/view-tasks.ts` (lazy), `packages/cli/src/lib/processors/system/packages/` (lazy), `packages/plugins/qr/src/lib/processors/cli-qr-command-processor.ts`, `packages/core/src/lib/utils/look.ts`, their specs.

- [ ] **Step 1: the cursor is hidden while a task list is live.** The live block writes `\x1b[?25l` when it first draws and `\x1b[?25h` in `finish` (every exit path; plain-lines mode writes neither). Spec first (real xterm: `terminal.options`/buffer cannot show it, so spy on the bottom writer for the two sequences: hide once, show once, also after an abort and after a throwing command).
- [ ] **Step 2: a built-in package in a multi-package `pkg add`.** Read what `pkg add <built-in>` alone does today (message and exit code). If it exits 0, the list shows `skip('built in')` (`–`); if it exits non-zero, keep `fail('built in')`. The multi-package exit code must equal what running the packages one by one would give. Spec first.
- [ ] **Step 3: QR quiet zone.** The image `qr` draws inline has a white margin of four modules on every side (qr-code-styling `margin`, or draw the PNG onto a white canvas), so it scans on a dark theme. `--download` saves the same image. Spec first: the corner pixel of the drawn image is white and the image is square.
- [ ] **Step 4: `resetLookCacheForSpecs`** gets `@internal` in its doc comment (it stays exported); one line in the changelog's look entry names it as a test helper.
- [ ] **Step 5:** the specs of the touched files, whole `cli` suite once, `npx nx test qr`, lint of cli, qr, core; `npx nx build core && npx nx build cli && pnpm size`. Commit per step.

### Task 2: Demos and docs

**Files:** `apps/demo-react/src/App.tsx`, `apps/demo-vue/src`, `apps/demo-vanilla/src`, `apps/demo-angular/src` (as needed), `apps/docs/src/app/data/sizes.ts`, `CHANGELOG.md`, `docs/ai/*.md`, docs site pages and `apps/docs/src/assets/i18n/*.json`.

- [ ] **Step 1: demos.** Every demo except `demo-minimal` runs the new look with nothing pinned to the 3.6 look (search for `look`, `theme`, `legacy`, custom welcome messages that draw the old banner). Add `chartModule` (`@qodalis/cli-chart`) to `demo-react` next to `qrModule` so charts can be checked in a Vite demo (add the workspace dependency the way `@qodalis/cli-qr` is declared there). Each demo builds: `npx nx run-many -t build -p demo-minimal,demo-vanilla,demo-angular,demo-react,demo-vue --parallel=2`.
- [ ] **Step 2: sizes.** Run `pnpm size`, put the measured `core` number into `apps/docs/src/app/data/sizes.ts` (`engineGzipKb`, `engineGzipKib`, the comment's byte count and date 2027-01-01) and into every place the file's comment says carries the same numbers by hand, except the historical `## v3.0.0` changelog paragraph, which describes 3.0 and stays.
- [ ] **Step 3: changelog and AI guide read as one piece.** Read the whole Unreleased section of `CHANGELOG.md` and the parts of `docs/ai/01-overview.md` and `docs/ai/02-web-plugins.md` this branch added. Fix: the typo "changed values; The themes"; duplicates and contradictions between entries written by different parts; any sentence that no longer matches the code (check against the code, not against memory); one "Breaking for types" list that names every new required member (`ICliExecutionContext.view`, `ICliTerminalWriter.writeImage`, `ICliOutputView.tasks`, `'floating'` in `CliPanelPosition`, `ICliPanelRef.rotatePanes`, `CliPanelTabState.direction`, `CliPanelPaneState.heightPercent`, `CliPanelTabStatus.failed`) and one "Upgrading from 3.6" paragraph: the new look is the default, `look: 'legacy'` brings the 3.6 look back, captured output keeps its 3.6 shapes, `qr` downloads only with `--download`, `chart bar|line` draw images (`--text` for characters). Keep every existing heading in `docs/ai`.
- [ ] **Step 4: docs site.** Every text key this branch added or changed in `en.json` exists in the ten other language files with a translation (compare key sets with a script; report the count of keys fixed). `node tools/check-docs-code-blocks.js` and `node tools/build-llms.js` pass.
- [ ] **Step 5:** Commit per step.

### Task 3: Verification (controller)

- [ ] All builds: `pnpm exec nx run-many -t build --parallel=2`.
- [ ] All tests, project by project (never in parallel), lint of everything, `pnpm size`, manifest check, command categories, plugin API check, tsconfig paths, docs code blocks, readmes check, typedoc.
- [ ] Playwright: `pnpm run bench:boot` and `E2E_HOSTS=minimal,vanilla,angular,react,vue pnpm run e2e:hosts`.
- [ ] The PR workflow's steps in a clean clone of the branch (`pnpm install --frozen-lockfile` first), since CI runs Linux and Node 22.
- [ ] Browser: a chart image, `pkg add` with several packages with no builder active, the look in the Angular and Vue demos, stacked panes in the Angular or Vue panel.
- [ ] Whole-branch review on the most capable model, one fix wave, re-check.
- [ ] Final message: every `Ruling:` from the ledgers, what was not checked, the follow-ups outside this repository.
