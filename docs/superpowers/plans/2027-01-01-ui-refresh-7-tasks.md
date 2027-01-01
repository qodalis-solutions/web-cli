# UI refresh, part 7: task lists and several progress bars Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A command can show a live list of tasks, each pending, running (with an optional progress bar), done, failed or skipped, and `pkg` and the server jobs commands use it.

**Architecture:** `context.view.tasks(options)` is one more method of the output view. The eager stub only loads the view's lazy chunk and hands over; the task list itself (state, live redraw, captured output) is in the chunk. There is no fallback drawing when the chunk cannot load: the call rejects with a clear message, as a lazy command does.

**Tech Stack:** TypeScript, xterm.js 6 (cursor movement sequences), Jasmine on Karma ChromeHeadless.

**Spec:** `docs/superpowers/specs/2027-01-01-ui-refresh-design.md`, section 7. Read it before any task.

## Global Constraints

- Size: the eager `core` entry is at 79,935 B gzip of 80,000. This part may add at most **60 B**. The only eager code is the `tasks` method on `CliOutputView` (and its type in cli-core, which costs nothing). Measure with `node tools/check-size.mjs` after Task 1; if it does not fit, stop and report the number.
- No breaking change. `tasks` is a required member of `ICliOutputView` (the engine provides it); `progressBar`, `spinner` and `textAnimator` are unchanged. A hand-written `ICliOutputView` (a test double) must add it: the harness does, and the changelog says so.
- Glyphs and colours (the view's style, SGR over the theme's 16 slots): done `✓` green (32), failed `✕` red (31), skipped `–` muted (90), running a spinner frame from `⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏` in blue (34), pending `○` muted; the label in the default colour; the note after it muted. All glyphs are one cell wide.
- A progress bar is 12 cells: filled `█`, empty `░`, then a space and the percentage right-aligned in 4 cells (` 62%`). Progress is a number from 0 to 1, clamped.
- Live redraw: the block is redrawn in place at most every 80 ms (the spinner's frame time) and at once when a task changes state. It never writes below the bottom of the viewport: when the block is taller than `rows − 2`, finished tasks are written once as normal output above and only running and pending ones stay in the live block (at most `rows − 2` lines; more pending tasks are summarised as `… and N more`).
- Captured output (a pipe, a file, `$(...)`, a captured run) and terminals narrower than 30 columns: no live block; one line per task when it finishes (`✓ label note`, `✕ label note`, `– label note`, with the glyphs but no colour when captured), the title first.
- Ctrl+C (the context's abort signal): running tasks become failed with the note `cancelled` (translation key `cli.tasks.cancelled`), pending ones are dropped from the block, the block is finalised, `done()` resolves.
- While a list is live the terminal's input is ignored, as while the progress bar shows (find how the execution context decides that and make the list count the same way).
- One live list per context: a second `tasks()` call while one is live returns the same list (its title is ignored).
- Words the list writes itself go through the translator: `cli.tasks.cancelled` ("cancelled"), `cli.tasks.more` ("… and {n} more"), in the ten language packs.
- TypeScript: 4 spaces, single quotes, semicolons. No new dependencies.
- Tests: one spec file at a time with a glob include, `pnpm exec nx test <project> --include="**/<file>.spec.ts"`. Whole `cli` suite at the end of Task 1, the whole suite of each plugin touched. After every test run: `pkill -f "[k]arma start"; pkill -f "[C]hromeHeadless"`. Never start a dev server.
- Work only in `/Users/nicolaelupei/Documents/Personal/wt-ui-refresh/web-cli`, branch `feature/ui-refresh`. Commit after each task; do not push. Commit messages: plain sentence ending with `(#272)`, no attribution lines. Stage only your files; no prettier over whole files.

## Review Focus

1. A command writes normal output (`writer.writeln`, a `view.table`) while a list is live: the line appears above the live block, which is redrawn below it; nothing is overwritten or duplicated.
2. The terminal is resized while a list is live (lines wrap differently): the redraw does not leave stale lines or eat output above the block.
3. A command throws, or returns without calling `done()`, while a list is live: the block is finalised when the command ends and input works again.
4. 200 tasks on a 24-row terminal: the live block never exceeds 22 lines and every task's result is written exactly once.
5. `succeed()`, `fail()` or `progress()` called on a task after it finished, or after `done()`: ignored, nothing throws.

---

### Task 1: The task list in the view

**Files:**
- Modify: `packages/core/src/lib/interfaces/output-view.ts` (types, `tasks` on `ICliOutputView`)
- Modify: `packages/cli/src/lib/view/cli-output-view.ts` (the eager method), `packages/cli/src/lib/view/view-renderer.ts` (export)
- Create: `packages/cli/src/lib/view/view-tasks.ts` (lazy: the list), `packages/cli/src/lib/view/view-tasks-render.ts` (lazy, pure: lines for a state)
- Modify: `packages/testing/src/lib/cli-test-harness.ts` (the harness view's `tasks`), the ten `packages/plugins/lang-*/src/lib/translations.ts`
- Test: `packages/cli/src/tests/view-tasks-render.spec.ts`, `packages/cli/src/tests/view-tasks.spec.ts`

**Interfaces:**
- cli-core:
  ```ts
  export interface CliViewTask {
      /** Running, with a spinner; `note` is shown after the label. */
      start(note?: string): void;
      /** Running, with a bar; `value` from 0 to 1. */
      progress(value: number, note?: string): void;
      succeed(note?: string): void;
      fail(note?: string): void;
      skip(note?: string): void;
  }
  export interface CliViewTaskList {
      add(label: string): CliViewTask;             // pending
      /** Finalises the block and resolves with the counts. Safe to call twice. */
      done(): Promise<{ succeeded: number; failed: number; skipped: number }>;
  }
  // on ICliOutputView:
  tasks(options?: { title?: string }): Promise<CliViewTaskList>;
  ```
- Eager (`CliOutputView`): `tasks(o) { return loadRenderer().then((r) => { if (!r) throw new Error(<the message the view's other load failures use, or 'Could not load the output helpers. Run the command again.'>); return r.taskList(this.context, this.env(), o); }); }` (write it in the file's style, as small as it can be).
- Lazy, `view-tasks-render.ts`:
  ```ts
  export type TaskState = 'pending' | 'running' | 'done' | 'failed' | 'skipped';
  export interface TaskView { label: string; state: TaskState; note?: string; progress?: number }
  /** One line for a task. `frame` picks the spinner glyph. Never wider than `env.cols` (the note is truncated with `…`, then the label). */
  export function taskLine(task: TaskView, frame: number, labelWidth: number, env: ViewEnv): string;
  /** The live block: title (if any), then the tasks that are still shown, then the "… and N more" line when pending tasks do not fit in `maxLines`. */
  export function liveBlock(title: string | undefined, tasks: TaskView[], frame: number, maxLines: number, env: ViewEnv): string[];
  ```
  Labels are padded to the widest label among the shown tasks (at most 40% of `env.cols`), so notes and bars start at one column.
- Lazy, `view-tasks.ts`: `taskList(context, env, options): CliViewTaskList` (and a `WeakMap` of the live list per context). It draws through the context's current writer and `context.terminal` using cursor-up and erase-line sequences for the number of terminal rows the previous block occupied (count wrapped rows with the visible width and `terminal.cols`, as the progress bar implementation does: read packages/cli/src/lib/services/progress-bars/cli-terminal-progress-bar.ts first and reuse its approach, not its code, unless importing it from the chunk costs no eager bytes). While live it wraps the context writer's line-writing so that normal output goes above the block (Review Focus 1): clear the block, write the line, redraw the block. It listens to `context.signal` / `context.onAbort` for Ctrl+C, to the terminal's `onResize` (clear and redraw), and finalises itself when the command ends without `done()` (find the hook the progress bar or spinner use to be cleaned up when a command ends, and use the same).

- [ ] **Step 1: `view-tasks-render.spec.ts`** (`env80 = { cols: 80, color: true, captured: false, t: (_k, f) => f }`, `strip = stripAnsi`):
  - `taskLine({ label: 'cli-guid', state: 'done', note: '3.7.0' }, 0, 10, env80)` strips to `✓ cli-guid    3.7.0` and contains `\x1b[32m✓`;
  - failed → `✕` in 31; skipped → `–` muted; pending → `○ cli-users` with no note column;
  - running without progress at frame 0 → starts with `⠋`, at frame 1 with `⠙`, in 34;
  - running with `progress: 0.62` → strips to `<frame> cli-files    ███████░░░░░  62%` (7 of 12 cells filled: `Math.round(0.62 * 12)`); `progress: 1.4` → 12 filled and `100%`; `progress: -1` → 0 filled and `  0%`;
  - a 200-character note at `cols: 40` → the line is at most 40 cells and ends with `…`;
  - `liveBlock('Installing 3 packages', threeTasks, 0, 22, env80)` → the title line then three lines with labels padded to the same width;
  - 30 pending tasks with `maxLines: 10` (no title) → 9 task lines and `… and 21 more`;
  - `color: false` → no `\x1b`.
- [ ] **Step 2: Run, fail, implement the pure functions, pass.**
- [ ] **Step 3: `view-tasks.spec.ts`** with a real `Terminal` opened in the page (24 rows × 80 cols) and the engine's context or a minimal one (see how `view-wiring.spec.ts` and `view-pipes.spec.ts` build theirs), reading the terminal buffer's lines after writes are flushed:
  - three tasks added, one started, one succeeded: the buffer shows the title and three lines once (not repeated per redraw) after several redraws (advance Jasmine's clock by 400 ms);
  - `done()` resolves `{ succeeded, failed, skipped }` and leaves the final block in the buffer, the cursor on the line after it;
  - Review Focus 1: `writer.writeln('hello')` while live → `hello` is above the block in the buffer, once;
  - Review Focus 2: `terminal.resize(40, 24)` while live → after the next redraw no stale copy of the block remains above it;
  - Review Focus 3: a command that adds a running task and returns without `done()` → after the command ends the block is final: a task still running or pending is shown as skipped (`–`), the spinner stops, and typing reaches the line again;
  - Review Focus 4: 200 tasks succeeding one by one on 24 rows → every label appears exactly once in the buffer plus scrollback, and at no time are more than 22 lines redrawn (spy on the writer or count cursor-up amounts);
  - Review Focus 5: calls after finish or after `done()` are ignored;
  - captured (`muted` capturing writer): one plain line per finished task, title first, no `\x1b`, no cursor sequences; a 20-column terminal: the same line-per-task mode, coloured;
  - abort: the context's signal aborted → running tasks `✕ label cancelled`, pending ones gone, `done()` resolves;
  - a second `tasks()` while live returns the same object;
  - the chunk failing to load → `tasks()` rejects with an `Error`.
- [ ] **Step 4: Run, fail, implement `view-tasks.ts`, the eager method, the harness view** (`harness.views` gets `{ kind: 'tasks', args: [options] }` and a recorded list: `harness.tasks: { title?: string; items: { label: string; state: TaskState; note?: string }[] }[]`, final states; plain lines written like the captured mode). **Pass.**
- [ ] **Step 5: Translations; build `core`, `cli`, `testing`; whole `cli` suite; `pnpm exec nx lint cli`; `node tools/check-size.mjs` (`core` at most 79,995). Commit.**

### Task 2: `pkg` and server jobs use it

**Files:**
- Modify: `packages/cli/src/lib/processors/system/packages/` (`pkg add` with more than one package, `pkg update` with more than one, `pkg remove` with more than one; single-package runs keep today's progress bar flow), `packages/plugins/server-jobs/src/lib/processors/` (commands that wait on several runs or jobs: list them first with `grep -n "spinner\|progressBar" packages/plugins/server-jobs/src/lib -r` and pick those that wait on work; a command that only fetches a list keeps its spinner)
- Test: the `pkg` and server-jobs specs (harness `tasks`)

**Interfaces:**
- Consumes: `context.view.tasks`, `harness.tasks`.
- `pkg add a b c`: title `Installing 3 packages` (existing translation style); one task per package: `start('looking up')`, then `start('downloading')`, `succeed(<version>)`, `fail(<short reason>)`, `skip('already installed')`. Packages are processed as they are today (keep today's order and concurrency; do not make a sequential flow parallel). The summary line after the list and the exit code are today's. Errors with a next step still use `view.error` after the list is done.
- All of this is in the lazy `pkg` code (no eager bytes).
- Server jobs: a command that triggers or waits on several runs shows one task per run with the run's state mapped: queued → pending, running → `start()` (with `progress()` when the server reports a percentage), succeeded → `succeed(duration)`, failed → `fail(error, truncated by the list)`, cancelled → `skip('cancelled')`.

- [ ] **Step 1: Specs first** (`harness.tasks[0].items` has the three packages with their final states and notes; a failing package is failed with its reason and the command's exit code is what it was before; a single package still uses the progress bar and records no task list). Run, fail.
- [ ] **Step 2: Implement; whole `cli` suite and whole `server-jobs` suite; `node tools/check-size.mjs` (`core` unchanged by this task, `server-eager` and stubs within budget). Commit per package.**

### Task 3: Docs and changelog

**Files:**
- Modify: `docs/ai/02-web-plugins.md` (under "Output helpers": `view.tasks`, an example with three tasks, what a pipe receives, that it must be awaited and `done()` called, that it rejects when the helpers cannot load), the docs site page on command output (short form, texts in en.json and the ten other languages as the page's other texts are), `CHANGELOG.md` (Unreleased, "Task lists": the API, `pkg add/update/remove` with several packages, the server jobs commands, `harness.tasks`, `ICliOutputView.tasks` required for hand-written views).

- [ ] **Step 1: Write the texts; `node tools/build-llms.js` runs.**
- [ ] **Step 2: Commit.**
