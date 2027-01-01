# UI refresh, part 10: services, ps, htop and the ai command: Design and Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The process and service commands (`services`, `ps`, `kill`, `htop`) and the `ai` command read as part of the refreshed terminal: the view's style, honest states, clear next steps.

**Architecture:** `services`, `ps` and `kill` live in the system plugin and use `context.view`; one defect is in the engine's background service registry (a job started with `register` + `start` is never marked done). `htop` is a full-screen program that draws itself; it keeps doing so, with the terminal theme's 16 colours and the view's glyphs. `ai` streams a turn; its drawing is in `packages/plugins/ai/src/lib/render.ts` and `services/turn.ts`.

**Tech Stack:** TypeScript, xterm.js 6, Jasmine on Karma ChromeHeadless, the harness of `@qodalis/cli-testing`.

**Spec:** this file (the owner asked for these four after seeing the demo of parts 1 to 9: "I'd want bg services and ps, htop improved, also check the new ai, perhaps can improve the ui too"). The style rules are section 1.2 of `docs/superpowers/specs/2027-01-01-ui-refresh-design.md`.

## Global Constraints

- The view's glyphs and colours, everywhere: running `◐` blue (34), success/done `✓` green (32), failed `✕` red (31), stopped/off `○` muted (90), warning `!` yellow (33), pending `○` muted. Only the theme's 16 colour slots (SGR 30-37, 90-97, bold, dim, inverse): no 256-colour or RGB sequences, so light and dark themes both work.
- Captured output (`|`, `>`, `$(...)`) of `services list` and `ps` keeps working for scripts: one row per line, status as its word, no glyph, no footer or hint lines.
- `core` is at 79,750 B gzip of 80,000 (`pnpm size`). The registry fix is in the eager engine: it may add at most 60 B. Everything else is in plugins; the `system` and `htop` stubs stay under 3,072 B.
- No public export removed or renamed. New options are additive. Words a person reads go through `context.translator` with an English fallback where the file already does so (new keys are added to the ten language packs of `packages/plugins/lang-*` when the command's other texts have keys there).
- Security rules of the ai plugin stay: every text from the server or the model goes through `cleanText` / `cleanLine` before it is written; no provider or model name is shown.
- Tests: spec first, see it fail. One karma run at a time: `npx nx test <project> --include="**/name.spec.ts"` (the `**/` glob is required). Lint with `--skip-nx-cache`. Never start or stop a dev server: the owner has one running on port 4311; never `pkill` vite.
- Commits: small, message ends with `(#272)`, no attribution lines, stage only your files, no push.

## Review Focus

- `services logs heartbeat --limit 4` (today: "No service registered with name "heartbeat 4"") and `services logs heartbeat -n 4`.
- A job that throws: `services list` shows it `✕ failed` with its error in `services info`, and `ps` shows a non-zero exit.
- `htop` on a 60 × 15 terminal and on a light theme: nothing overlaps, the selected row is readable, the footer fits or drops items from the right.
- `ai`: a tool result that arrives for a call whose line has scrolled out of view, and a turn stopped with Ctrl+C while a tool line is still "running": no stale spinner line, no cursor-up into the scrollback.
- `ps | wc -l` and `services list | grep running` give the same lines as before this part (apart from the fixed job states).

---

## Mock-ups

`services` (same as `services list`):

```
Name                  Type    Status      Mode         Uptime  Description
───────────────────────────────────────────────────────────────────────────────
heartbeat             daemon  ◐ running   main-thread  1m 17s  Logs a heartbeat every 10s
ticker                daemon  ◐ running   worker       1m 17s  Counts in a worker
pkg-install:cron      job     ✓ done      main-thread    0.4s  Installing package 'cron'
pkg-install:nosuch    job     ✕ failed    main-thread    0.6s  Installing package 'nosuch'
old-sync              daemon  ○ stopped   main-thread       –  Syncs every hour

2 running · 1 done · 1 failed · 1 stopped
ℹ services info <name> for details, services logs <name> for its log
```

`services info heartbeat`:

```
heartbeat  ◐ running
  Description  Logs a heartbeat every 10s
  Type         daemon
  Mode         main-thread
  PID          5
  Started      18:58:11 (1m 17s ago)
  Last log     18:59:21  info  heartbeat 7
```
(a failed one adds `Error  <message>` and a stopped one `Stopped  <time>`.)

`services logs heartbeat -n 3`:

```
18:59:01  info   heartbeat 5
18:59:11  warn   slow tick (120 ms)
18:59:21  error  could not reach the server
```
(time muted, `warn` yellow, `error` red, `info` default; `--follow` / `-f` keeps printing new entries until Ctrl+C.)

`ps`:

```
 PID  Name                   Type     Status       Time  Command
─────────────────────────────────────────────────────────────────────────────
   5  heartbeat              daemon   ◐ running  1m 17s
   6  ticker                 daemon   ◐ running  1m 17s
  10  services logs          command  ✕ failed     0.1s  services logs heartbeat --limit 4
   9  services info          command  ✓ done       0.1s  services info heartbeat

2 running · 9 finished (showing the last 10; ps --all for every one)
ℹ kill <pid> stops a running process
```

`htop` (80 × 24):

```
 htop   ◐ 6 running   ✓ 4 done   ✕ 1 failed                      up 1m 17s
 Running  [██████████░░░░░░░░░░]  6/11     Memory  [███░░░░░░░░░░░░░░░░░]  41/512 MB
──────────────────────────────────────────────────────────────────────────────
  PID  Name                     Type     Status       Mode     Time
▌   6  ticker                   daemon   ◐ running    worker   1m 17s
    5  heartbeat                daemon   ◐ running    main     1m 17s
   10  services logs heartbeat  command  ✕ failed     main       0.1s
    9  services info heartbeat  command  ✓ done       main       0.1s
 …
──────────────────────────────────────────────────────────────────────────────
 ticker · Counts in a worker · started 18:58:11 · last log: tick 77
 k Kill  t Stop  s Start  r Restart  l Logs  / Filter  o Sort: status  a All  q Quit
```

`ai` (one turn):

```
❯ ai which jobs failed last night?

  ◐ List jobs  {"state":"failed","since":"…"}          ← while it runs
  ✓ List jobs  3 results · 0.8s                        ← the same line, rewritten when the result arrives
  ✕ Read log   not found: nightly-export.log

Three jobs failed last night: …                        ← the answer, Markdown as today

  ┄ 2 tools · 4.1s
```

Approval:

```
  ! Approval needed   Delete file   destructive
    path   /data/exports/old.csv
    …preview blocks…
  ? Run this?  ❯ Yes   No   Always for this conversation
```

---

### Task 1: services, ps, kill and the job state (system plugin, engine registry)

**Files:**
- Modify: `packages/cli/src/lib/services/background/cli-background-service-registry.ts` (job state)
- Modify: `packages/plugins/system/src/lib/processors/cli-services-command-processor.ts`, `cli-ps-command-processor.ts`, `cli-kill-command-processor.ts`
- Test: `packages/cli/src/tests/` (the registry's existing spec file, extended), `packages/plugins/system/src/tests/` (services, ps, kill specs)

**Rules the tests pin:**

- Registry: a service of type `job` started with `register` + `start` (not only through `startJob`) becomes `done` when its `onStart` resolves and `failed` with the error message when it rejects; `stoppedAt` is set; the process registry entry is completed with exit code 0 or failed, as `startJob` does today (reuse its code: move the completion from `startJob` into the path both share, do not duplicate it). `startJob` behaves as before (its lifecycle events fire once, not twice). Daemons are untouched.
- `services` with no sub-command lists (today it prints help): same output as `services list`.
- `services list`: the mock-up. Columns Name, Type (optional), Status (status cell: running → `running`, done → `success` with the word `done`, failed → `error`, stopped → `off`, anything else → its word), Mode (optional), Uptime (right-aligned; a running one shows time since start, a finished one its duration, a never-started one `–`), Description (optional, truncated). Duration format: under 1 s `0.4s`, under 1 min `17s`, under 1 h `1m 17s`, else `2h 05m`. A summary line `N running · N done · N failed · N stopped` (only the groups that are not zero) and one hint line. No services: `view.hint`-style "No background services registered". Order: running first, then failed, then done, then stopped; inside a group by start time, newest first.
- `services start|stop|restart <name>`: success through `writeSuccess` as today; an unknown name is `view.error("No service named \"x\"", { hint })` where the hint names up to three registered services whose name contains or starts like the argument, else `services list`; a service already in the wanted state says so as a hint, exit code 0.
- `services logs <name>`: `--limit <n>` and `-n <n>` are declared parameters of the sub-command (type number) so the parser no longer glues the number to the name; default 50. Lines as in the mock-up (`HH:MM:SS`, level padded to 5, message; time muted; warn yellow; error red). No entries: a hint. `--follow` / `-f`: after the existing entries, print new ones as they arrive until the command's abort signal fires (subscribe if the registry or log buffer offers a subscription; otherwise poll `getLogs` every 500 ms with `context.createInterval`), then exit 0. Captured: plain `HH:MM:SS level message`.
- `services info <name>`: the mock-up, through `view.section` / `view.keyValue` with a status badge in the title; includes PID when it has one, the error of a failed one, the last log entry when there is one.
- Every sub-command's help (`writeDescription`) uses `writeUsage` / `writeExamples` from cli-core like `ps` does, not hand-coloured lines.
- `ps`: the mock-up. It does not list itself. `Command` is shown only when it differs from `Name` (empty cell otherwise); the `Exit` column appears only when some row has a non-zero exit code. Running processes first (oldest first), then finished ones newest first. Default: all running plus the 10 most recent finished, with the footer `N running · N finished (showing the last 10; ps --all for every one)` (the parenthesis only when some are hidden). `--all` / `-a` shows every one; `--running` / `-r` only running ones. Status cell: completed → `success` with the word `done`, failed → `error`, killed → `off`. Time uses the duration format above (a finished process shows how long it ran if the registry has an end time, else time since start as today). A hint line about `kill`. No processes: "No processes".
- `kill <pid>` keeps working; `kill <name>` also works when exactly one running process has that name (several: `view.error` listing their PIDs). Unknown pid or name: `view.error` with the hint `ps`. Success line names the process: `Killed 6 (ticker)`.
- Captured output: see Global Constraints; spec for `ps` and `services list` through the harness with captured output.

- [ ] **Step 1:** Registry spec (job done, job failed, startJob events once), fail, fix, pass; `pnpm size` (core ≤ 79,810).
- [ ] **Step 2:** services specs, fail, implement, pass.
- [ ] **Step 3:** ps and kill specs, fail, implement, pass.
- [ ] **Step 4:** whole `system` suite, the registry spec file and the whole `cli` suite once, lint of `system` and `cli` with `--skip-nx-cache`, builds, `node tools/build-command-manifest.mjs` if a command's parameters changed (then `--check`). Commit per step.

### Task 2: htop

**Files:**
- Modify: `packages/plugins/htop/src/lib/processors/cli-htop-command-processor.ts` (split the drawing into `packages/plugins/htop/src/lib/htop-render.ts`: pure functions from state to lines, so they can be tested without a terminal)
- Test: `packages/plugins/htop/src/tests/htop-render.spec.ts` (new), the existing htop spec

**Rules the tests pin** (`renderScreen(state, { cols, rows, ascii }) → string[]`, exactly `rows` lines, each at most `cols` cells wide after stripping SGR):

- Layout top to bottom: title line (name, counts with glyphs, session uptime right-aligned); meter line (a `Running` meter `running/total`, and a `Memory` meter only when `performance.memory` exists, used/limit in MB; 20-cell bars `█`/`░`, under 70 columns the bars are 10 cells, under 50 the memory meter is dropped); rule; header; rows; rule; details line for the selected row (description, start time, last log entry when it is a service; command and exit code when it is a command), truncated with `…`; footer.
- Rows: the selected row starts with `▌` in blue and is drawn bold with inverse video on the name cell only (readable on light and dark); other rows start with a space. Status cell uses the shared glyphs and colours. Names are truncated with `…`. Time uses the duration format of Task 1 (copy the small function into the plugin; do not import from the system plugin).
- Footer: key hints as `key Label` with the key in inverse video: `k Kill  t Stop  s Start  r Restart  l Logs  / Filter  o Sort: <field>  a All|Running  q Quit`; when it does not fit, items are dropped from the right but `q Quit` always stays. Keys that do not apply to the selected row (Start on a running one, Kill on a finished one) are dim.
- New keys: `/` opens a one-line filter at the footer (typed text filters by name, Enter keeps it, Esc clears it; the title shows `filter: text`); `o` cycles the sort field: status (default: running first), pid, name, time; `a` toggles all / running only; `g` and `G` jump to the first and last row; PageUp/PageDown move a page. Existing keys keep their meaning (the `controls.keys` list for the panel's Send key menu gains the new ones).
- An action's result (killed, started, an error) shows on the details line for 3 s, errors in red, then the details return.
- The logs overlay (`l`): title `Logs · <name>`, entries formatted as in Task 1 (time muted, level coloured), follows new entries, `q`/Esc back; an empty log says so.
- Sizes: under 20 columns or 6 rows it draws one line `htop needs a larger terminal` and still quits on `q`.
- `ascii` (the `asciiIcons` option): `*`, `+`, `x`, `o` for the glyphs, `#`/`-` for bars, `>` for the selection mark.
- Nothing but SGR 0, 1, 2, 7, 30-37, 90-97 in the output (spec scans the lines).

- [ ] **Step 1:** `htop-render.spec.ts` for the rules above (an 80 × 24 golden check of the plain text; 60 × 15; 18 × 5; light/dark does not matter since only the 16 slots are used; footer dropping; filter; sort orders; ascii). Fail.
- [ ] **Step 2:** Implement the pure renderer and move the processor onto it; keys and timers in the processor. Pass.
- [ ] **Step 3:** whole `htop` suite, lint with `--skip-nx-cache`, build, `pnpm size` (htop stub under 3,072 B). Commit.

### Task 3: the ai command

**Files:**
- Modify: `packages/plugins/ai/src/lib/render.ts`, `packages/plugins/ai/src/lib/services/turn.ts`, `packages/plugins/ai/src/lib/processors/cli-ai-command-processor.ts`
- Test: the ai plugin's spec files (it has its own rig with a fake server; extend it)

First read the whole plugin and `docs/superpowers/specs/2026-12-30-ai-assistant-design.md` (the terminal section). The turn's events are `text`, `tool-call`, `tool-result`, `approval`, `done` (and ends `stopped`, `limit`, `error`).

**Rules the tests pin:**

- **Waiting:** from the moment a request is sent until the first `text`, `tool-call` or `approval` event, a spinner line `◐ Thinking…` (translated; the spinner frames of the view: `⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏`, 80 ms) is shown and then erased; the same after a tool result while the model continues. Use `context.spinner` if it can show a custom text and be hidden without leaving a line; otherwise a small line writer in the plugin. Not shown when output is captured.
- **Tool calls:** a call is written as `  ◐ <title>  <args, dim, cut to the width>`; when its result arrives and the call's line is still the last line written by the turn, it is rewritten in place as `  ✓ <title>  <summary, dim>` (summary: the result's own short text if the event carries one, else the elapsed time `0.8s`) or `  ✕ <title>  <first line of the error, red>`. When other output came in between (a second call, text), the call's line is left as it is and the result is written as a new line below with the same glyphs. Never move the cursor above the last line written by the turn. Result blocks (`renderBlocks`) stay indented under their call as today.
- **Ctrl+C / stop:** a call still shown as running gets its line finished as `  ○ <title>  stopped` (same in-place rule), then the existing "Stopped." line.
- **Approval:** the mock-up: a line `  ! Approval needed   <tool title>   <class>` with the class coloured (read: default, change: yellow, destructive: red bold), the arguments as aligned `key   value` lines (one per top-level key, values through `cleanLine`, nested values as compact JSON, at most 8 lines then `… N more`), the preview blocks, then the existing `readSelect` question unchanged (same options, same answers sent to the server).
- **Answer text:** unchanged Markdown streaming; one blank line before the first answer line after tool lines, none doubled.
- **Footer:** after a turn that used tools or took more than 2 s: a dim line `  ┄ N tools · 4.1s` (tools part only when N > 0; plus `· N approvals` when there were any). Nothing about tokens, models or providers. Not written when captured.
- **`ai chat`:** the prompt of the chat loop is visibly different from the shell prompt (`ai ❯ ` in magenta/35, or the existing prompt mechanism of `readLine` if it takes a prompt string), and the first line says how to leave (`/exit` or Ctrl+C, whatever the code does today).
- **`ai show <id>`:** each message starts with a role line (`You` bold, `Assistant` bold cyan/36) and the text indented by two spaces under it (Markdown for the assistant, plain for the user), tool calls as finished lines (`✓`/`✕`) from the stored conversation, a blank line between messages.
- **Errors:** a request that fails (no server, 401, 403 `server_access`, the assistant not enabled) is `view.error(message, { hint })` with a next step (for example `server add`, `login`, or "ask an administrator for the ai:use permission"); keep the existing messages' meaning and translation keys, add hints.
- Captured output of `ai <request>` is the answer text only (as today): no spinner, no tool lines, no footer.
- Every new word goes through the plugin's `tr(context, key, fallback)` helper, with keys in the ten language packs if the plugin's other keys are there.

- [ ] **Step 1:** Specs for the rules above with the plugin's rig (spinner shown then gone; in-place rewrite when the call is the last line; new line when it is not; stop; approval layout and class colours; footer; chat prompt; show; errors with hints; captured). Fail.
- [ ] **Step 2:** Implement. Pass.
- [ ] **Step 3:** whole `ai` suite, lint with `--skip-nx-cache`, build, `pnpm size` (ai entry rows unchanged or within budget). Commit per rule group.

### Task 4: docs

- [ ] `CHANGELOG.md` (Unreleased, "Processes, services and the assistant"): what a person sees now in `services`, `ps`, `kill <name>`, `htop` (new keys) and `ai`; the fixed job state; `services logs --limit`. `docs/ai/*.md` where these commands are described (search for `services list`, `htop`, `ai chat`). Docs site texts only where a page describes these commands (then in all eleven languages). `node tools/build-llms.js` and `node tools/check-docs-code-blocks.js` pass. Commit.
