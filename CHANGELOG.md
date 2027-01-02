# Change Log

This document records all notable changes to the [Qodalis CLI](https://cli.qodalis.com/docs/) ecosystem.
This project adheres to [Semantic Versioning](https://semver.org/).

## v3.8.0

`qd init --kind console` scaffolds a Console page built for the Console's shared runtime (Console API 2). Nothing else changed in the CLI engine or the plugins.

- **`qd init --kind console`:** the generated build uses `qodalisConsoleRuntime` from `@qodalis/console-kit/vite`, so the page holds only its own code: React and the kit come from the Console. The page declares `consoleApi: 2` and needs Qodalis Console 3.8.0 or newer (`@qodalis/console-kit` `^3.8.0`).
- **Docs:** the AI guide and the quick start describe a Console page built for the shared runtime.

## v3.7.0

Qodalis CLI gets a refreshed default look. The look is resolved once per page load: a change made with `configure` applies to the next load. It is on by default; `look: 'legacy'` keeps the 3.6 look.

- **`look` option** (`'modern'` default, `'legacy'`) on `CliOptions` and on the panel config (`CliPanelConfig`, handed to every pane). A user can switch with `configure set system.look modern|legacy`: the choice wins over the host's option, applies on reload and is cached in `localStorage` (`qodalis-cli:look`) so the look is known before the terminal exists. Unset shows as `(host default)`; `configure reset` clears it. `CliEngine.look` and `context.options.look` hold the resolved value. New in cli-core: `CliLook`, `DEFAULT_LOOK`, `resolveLook`, `readLookCache`, `writeLookCache`, and the test helper `resetLookCacheForSpecs` (for specs only, not for apps).
- **Themes:** `default` and `light` have new palettes. The 3.6 palettes are the themes `legacy` and `legacyLight`; under `look: 'legacy'` the names `default` and `light` mean them. The constants `DefaultTheme` and `LightTheme` of cli-core changed values. The themes `legacy` and `legacyLight` come from `loadBuiltInThemes()`. New export `themeForName(name, look, themes)` gives the colors of a built-in name under a look. `CliPanelModernPalettes` sits beside `CliPanelPalettes`, which keeps its values (the legacy chrome); `resolvePanelTheme` takes a look, and under the legacy look it needs `await loadBuiltInThemes()` first for `default`, `light`, `dark` and `auto` too. The first-paint theme cache is kept per look, so a cache written by 3.6 is not used under the modern look: the first load after the upgrade may repaint once.
- **Welcome banner:** one line under the modern look (`Qodalis CLI <version> · type help to start`). The 3.6 banner (art, copyright, documentation link) is written under `look: 'legacy'`, from a lazy chunk. `welcome.message` and `show` work as before.
- **Prompt:** `path ❯` under the modern look. The user name is muted (dropped under 60 columns), a context processor keeps its accent colour, and `❯` is red after a command that failed (its exit code; 130 after Ctrl+C or Esc). The legacy look keeps `user:path$ `. Scripts and tests that wait for `$ ` must wait for `❯` or set `look: 'legacy'`.

**Upgrading from 3.6**

- The new look is the default. `look: 'legacy'` (or `configure set system.look legacy`) brings the 3.6 look back: palettes, banner and prompt. A test or script that waits for the prompt `$ ` must wait for `❯` or set `look: 'legacy'`.
- Captured output (a pipe, a file, `$(...)`) keeps its 3.6 shapes: the view writes data for programs, so `ls -l | wc -l` and `stat f | grep Size:` keep working.
- Most commands keep their 3.6 text in pipes, but a few changed: the header words of `users list`, `users audit`, sessions, tokens, perms and `who` are in sentence case (`Name`, `Last login` instead of `NAME`, `LAST LOGIN`); `cron list` is a table with a header line; `speed-test` writes `Download: …` lines.
- `qr generate` shows the code in the terminal and saves a file only with `--download` or `--fileName`; `chart bar` and `chart line` draw images (`--text` draws the characters, and a pipe always gets the characters).
- Plugins that call `context.view` need a host on 3.7 or later.

**Breaking for types** (every new required member; the runtime classes of this repo already have them)

- `ICliExecutionContext.view` (`ICliOutputView`), `ICliOutputView.tasks`, `ICliTerminalWriter.writeImage`: a class that implements the whole interface by hand (a test double without a cast, a wrapper) must add them.
- `'floating'` joins `CliPanelPosition`: host code that switches over every position needs a case.
- `ICliPanelRef.rotatePanes`, `CliPanelTabState.direction`, `CliPanelPaneState.heightPercent` and `CliPanelTabStatus.failed`: a class that implements `ICliPanelRef`, or hand-built state or status objects in tests, need them.
- In `@qodalis/cli-panel`: `CliPanelTab.direction`, `CliPanelSnapshot.effectivePosition`, `CliPanelSnapshot.floatingDragging` and `CliPanelSnapshot.positionDropdownStyle` are new required members: hand-built tabs or snapshots in tests need them.

**Suggestions**

- **Suggestion list:** while you type a command, sub-command or option, a small list with descriptions opens at the cursor (120 ms after the last key, once one character of the word is typed); Tab opens it for any token with several candidates, values and file names included, after completing the common prefix. Down/Up move, Tab accepts (the first item when none is selected), Enter accepts only after you moved the selection (otherwise the line runs as typed), Esc closes, typing filters; a tap or click accepts. At most 8 rows, below the line or above when there is no room, never outside the terminal; it takes the terminal's font and colours. It is drawn by a lazy chunk that injects its own stylesheet; a host may override `--cli-overlay-bg`, `-text`, `-muted`, `-accent`, `-border` and `-selected-bg`. If the chunk cannot load, Tab keeps the 3.6 behaviour.
- **Setting:** `CliOptions.suggestions` (`'popover'` default, `'list'` for the 3.6 Tab listing) and `configure set system.suggestions popover|list` (wins over the option, applies at once, unset shows `(host default)`). `look: 'legacy'` does not change it.
- **Ghost text from history:** when no single completion exists, the dim ghost text is the rest of the newest history entry that starts with the typed text; Right arrow or End accepts it. A completion candidate wins.
- **Completion items:** `ICliCompletionProvider.getCompletionItems(context)` (optional) returns `CliCompletionItem` (`value`, `description?`, `kind?`); `getCompletions` stays required and is used when the new method is absent or throws. New: `CliCompletionItem` in cli-core and `CliCompletionEngine.candidates()`. Descriptions of commands and options come from the registry. The `files` plugin marks folders and files (`kind: 'file'`, folders described as `folder`); the `server` plugin describes server names by URL.

**Command palette and history search**

- **Command palette and history search:** Ctrl+R opens a fuzzy search over the command history (newest first); Ctrl+K, or Cmd+K on macOS, on an empty line opens a palette of every command and sub-command with its description. Type to filter, Down/Up move, Ctrl+R again moves to the next entry, Enter puts the choice on the line without running it (a command is followed by a space), Esc or a click outside closes it. At most 12 rows, centred over the terminal, in the lazy chunk of the suggestion list (same font, colours and `--cli-overlay-*` variables); it acts only at an idle prompt (also not while a command started from code runs; Ctrl+Shift+R and Ctrl+Shift+K do nothing), and Ctrl+K with text on the line still deletes to the end. An entry with newlines or tabs goes on the line with each one as a space. With the on-screen keyboard up it sits at the top of the visible part of the terminal. The palette also lists server commands a local command hides, as `server:command`. The `hotkeys` command lists both keys. There is no `palette` command. Labels are the translation keys `cli.overlay.history`, `.commands`, `.empty`, `.hint` and `.filter`, added to the ten language plugins.
- **Send key:** the phone menu gains Ctrl+R (Search the history) and Ctrl+K reads "Delete to the end, or commands on an empty line".

**Panel**

- **Styling contract** of `@qodalis/cli-panel`: the variables and root attributes a host may style are written down in the header of `cli-panel.css`, in the AI guide and in the docs, and a spec fails when one disappears. New variables for what was hard-coded: `--cli-panel-tab-bg`, `-tab-text`, `-tab-active-bg`, `-tab-active-text`, `--cli-panel-divider`, `--cli-panel-overlay-bg`, `--cli-panel-focus-ring`, `--cli-panel-z-index` (menus sit 100 above it) and `--cli-status-glow-tint`. Each falls back to the value or variable the stylesheet used before, so a host that sets none of them sees no change.
- **Root attributes:** `.cli-panel-wrapper` carries `data-position`, `data-state` (`open|collapsed|maximized|hidden`) and `data-theme` (`dark|light`) in the Angular, React and Vue panels (`panelRootAttributes(snapshot)`); the classes `collapsed` and `maximized` stay.

- **Floating dock:** `position: 'floating'` makes the panel a window you drag by the header and resize from a grip in the bottom-right corner (720 × 420 px at the bottom right at first; `CliPanelConfig.floating` sets the initial size). It stays inside the viewport, remembers its rectangle in `localStorage` (`cli-panel-floating-rect`), collapses to the header in place, maximizes to the viewport and is docked at the bottom under 640 px of viewport width. New in cli-core: `CliPanelRect`, `loadPanelFloatingRect`, `savePanelFloatingRect`; the position cycle of `nextPanelPosition` gains `floating`. New in `@qodalis/cli-panel`: `effectivePosition`, `floatingRect` and `floatingDragging` on the snapshot, `startFloatingMove`/`startFloatingResize` on the controller, `floatingStyle`, `isFloatingDragTarget` and the geometry functions.
- **Stacked panes and tab status:** the tab menu gains `Split Down` and `Rotate Panes` next to `Split Right`; `splitPane(tabId, 'column')` and `rotatePanes(tabId)` do the same from code (`ICliPanelRef`). One direction per tab: the first split picks it, later splits follow it, `Rotate Panes` flips it and keeps each pane's share (30/70 side by side becomes 30/70 stacked). `CliPanelTabState.direction` (`'row' | 'column'`) and `CliPanelPaneState.heightPercent` are new in `getState()`; `startPaneResize` takes `clientY` and `containerHeight`, `paneStyle` and `panesContainerClass` take the pane or tab. The tab's dot covers every pane: running when any pane runs, red when the last command of any pane failed; the red stays until the next command starts in that pane, or until the tab is selected or left (`CliPanelTabStatus.failed`). `CliPanelPaneDirection`, `CliPanelTabState` and `CliPanelPaneState` are in `@qodalis/cli-core`; `CliPanelTab` and `CliPanelTabStatus` are in `@qodalis/cli-panel`.

**One output style**

- **`context.view`** (`ICliOutputView`, cli-core) draws tables, key/value blocks, trees, lists, sections, errors and hints in one style, with `badge()` and `ready()`. A table fits the terminal: columns marked `truncate` shrink, `optional` columns drop from the right, and what still does not fit folds into records. Always `await` a call. If the renderer chunk cannot load, the view falls back to the writer methods. The existing writer methods are unchanged.
- **Pipes, files and `$(...)` keep the 3.6 shapes.** When output is captured, the view writes data for programs: a table is a header line and one line per row (cells joined by two spaces), key/value is `key: value`, a list is its items, a hint writes nothing. `ls -l | wc -l` and `stat f | grep Size:` keep working.
- **`view.error`** uses the error channel like `writer.writeError`: never captured into pipe data, a file or `$(...)`, counted as an error, written as plain text to `2>`.
- **Moved to the view** (they look different on a terminal and keep their 3.6 shapes in pipes): `help`, `hotkeys`, `theme`, `history`, `pkg` (list, browse, search, check, versions, info), `configure`, `font-size`, `whoami`, `sessions`, `feedback`; and the plugins `files` (`ls -l`, `stat`, `tree`), `scp`, `users`, `todo`, `cron`, `cookies`, `debug`, `data-explorer`, `server-jobs`, `server` (`server list`, `status`, `commands`), `speed-test`, `guid` (`inspect`), `string` (`split`), `url` (`parse`), and `ps`, `services`, `screen`, `uname` and `uptime`. Tables and key/value blocks that a server command returns are drawn with the view too.
- Plugins that call `context.view` have their peer ranges raised at the release.
- **`pkg add`** refuses a package that is not in the Plugin store when its `@qodalis/cli-core` peer range is not satisfied by the host.
- **`@qodalis/cli-testing`:** `harness.views` lists every view call as `{ kind, args }`; the harness writes the view's data as plain text in the shapes above, and `view.error` lands in `stderr`.
- **Widths:** symbols such as `✕`, `✔` and `❯` count as one cell, as xterm draws them; only emoji-presentation symbols count as two. `visibleLength` is shared, so other code that aligns text changes with it.
- Words of the view (`cli.view.empty`, `cli.view.status.*`) are translated in the ten language plugins.

**Images and links**

- **`writeImage(source, options?)`** on `ICliTerminalWriter` draws an image in the terminal: it scrolls, reflows and clears with the text. `source` is a `Blob`, an `HTMLCanvasElement`, or a `data:`, `blob:` or http(s) URL; `options` are `alt`, `width` and `height` (terminal cells; by default the natural size, at most the terminal's width and 20 rows, aspect kept). It returns a promise that never rejects: always `await` it. Where no image can be drawn (a pipe, a file, `$(...)`, a terminal without a pixel size, a failed load, an image over 4 MiB, or a picture that cannot be made small enough) the text `[image: <alt>]` (`[image]` without an alt) is written instead, and that is what a program downstream of a pipe reads, so a command that has data for pipes should also call `context.process.output(...)`. Once a terminal has shown an image, later output from any source can draw inline images within the limits: 8 MiB per image sequence and 32 MB kept per terminal.
- **`@xterm/addon-image`** is a regular dependency of `@qodalis/cli` (`^0.9.0`), loaded only when the first image is written: a terminal that never shows an image does not fetch it.
- **`chart bar` and `chart line`** draw an image (own canvas code, the terminal's theme colours, up to 64 columns wide, twice as wide as high, fewer columns on a narrower terminal). Where no image can be drawn the text says the data (`bar chart: Jan 100, Feb 200`). `--text` writes the character chart as before; a pipe always gets the character chart.
- **`qr generate`** shows the code in the terminal (12 rows) and no longer downloads by default (a changed default: it used to always save the PNG). `--download` saves the PNG as before, and the result line says `Save it with --download`.
- **`text-to-image`** shows a preview (at most 12 rows) and still downloads the file.
- **Links:** a click on a link opens it at once, without xterm's confirm dialog, in a new tab (`noopener,noreferrer`). Only `http`, `https` and `mailto` open; every other scheme is ignored. Hovering an OSC 8 link shows a tooltip with where it really goes. A plain URL in the text opens as before.
- **`OverlayAddon`** is deprecated and no longer loaded.
- `@qodalis/cli-testing` records `writeImage` calls in `harness.images` and writes the fallback text.

**Task lists**

- **`context.view.tasks({ title? })`** shows a live list of tasks, redrawn in place like the progress bar: `const list = await context.view.tasks({ title: 'Installing 3 packages' }); const t = list.add('cli-guid'); t.start('fetching'); t.progress(0.62); t.succeed('3.7.0'); t.fail('not found'); t.skip('already installed'); await list.done()`, which resolves `{ succeeded, failed, skipped }`. A task is pending `○`, running (a spinner, or a 12-cell bar with the percentage), done `✓`, failed `✕` or skipped `–`. New in cli-core: `CliViewTask`, `CliViewTaskList` and `ICliOutputView.tasks`.
- **Live behaviour:** output a command writes while a list is live goes above the block; a resize redraws it; Ctrl+C makes running tasks fail with the note `cancelled` and drops the pending ones; a command that ends without `done()` leaves a final block (unfinished tasks skipped) and input works again; more tasks than the screen holds scroll into the output as they finish and the block keeps the rest with `… and N more`. Input is ignored while a list is live. One live list per context: a second call returns it; one live block per terminal (a list another context starts meanwhile writes lines). Every line that reaches the terminal meanwhile, the error of a command that throws and `writeImage` included, goes above the block. Captured output (a pipe, a file, `$(...)`) and terminals narrower than 30 columns get one line per finished task and no block. The call rejects when the output helpers cannot load. The words `cli.tasks.cancelled` and `cli.tasks.more` are in the ten language plugins. `progressBar`, `spinner` and `textAnimator` are unchanged.
- **`pkg add`, `pkg remove` and `pkg update` (all packages)** with more than one package show a task list (`Installing 3 packages`: `looking up`, `downloading`, the version, the reason it failed, `already installed`); errors with a next step are written after the list. One package keeps the progress bar. Order, exit codes and the update summary line are unchanged. The server jobs commands do not wait on runs, so they are unchanged.
- **`@qodalis/cli-testing`:** `harness.tasks` lists each task list with the final state and note of every task; `harness.views` has `{ kind: 'tasks', args }`.

**Fixed**

- `history search <word>` answered "Command not found" (present since 3.5): its sub-command did not accept arguments.

**Processes, services and the assistant**

- **`services`** (same as `services list`) shows one table: name, type, status (`◐ running`, `● done`, `✕ failed`, `○ stopped`), mode, uptime and description, then a count line (`2 running · 1 done · 1 failed`) and a hint. `services info <name>` adds the PID, when it started, the last log entry, the error of a failed job and when a stopped one stopped. `services logs <name>` prints time, level and message (`warn` yellow, `error` red); `-n` / `--limit <count>` (default 50, validated) picks how many entries and `-f` / `--follow` keeps printing until Ctrl+C. Before, `services logs heartbeat --limit 4` looked for a service called `heartbeat 4`.
- **A job that ends is marked so.** A job started with `register` + `start` was never marked done; it now ends `done`, or `failed` with its error when it throws (a worker job stays running until the worker reports). A `pkg add` whose install fails ends `failed` with the reason. A stopped or replaced run cannot fail or complete a service that a newer run owns. Registering over a job that is not running replaces it, so a repeated `pkg add x` after a failure shows the new run.
- **`ps`** has the columns PID, name, type, status, time and (only when a command used it) the command, with a summary line and a hint. A non-zero exit shows as `✕ failed`; a killed process as killed with exit code -9. It lists the last 10 finished processes: `ps --all` (`-a`) lists every one and `ps --running` (`-r`) only the running ones. **`kill`** takes a PID or a name (when only one running process has it).
- **`htop`** is a full-screen view with a header (counts and uptime), meters for the running processes and for memory, a status glyph per row, a line about the selected process and a footer of keys: `k` kill, `t` stop, `s` start, `r` restart, `l` logs, `/` filter, `o` sort (status, pid, name, time), `a` all or running, `q` quit; Ctrl+C leaves it, and a key that does not apply is dim. It uses the terminal theme's 16 colours only, fits the terminal width in cells (the optional columns go first, then footer items from the right) and no longer lists itself.
- **Pipes keep their shape.** The captured output of `services list` and `ps` is still one row per line, with the status as its word and no glyph, footer or hint.
- **`ai`** shows `◐ Thinking…` while it waits, then one line per tool call: `◐ <tool>  <arguments>` (the tool's name) that is rewritten in place as `✓ <tool>  <summary · time>` or `✕ <tool>  <error>` (the message of the error, also when the server sends it as JSON) when its result arrives and it is still the last line (else the result is a new line below; a call stopped with Ctrl+C ends `○ … stopped`). An approval is `! Approval needed  <tool>  <class>` with a dim line saying what the tool does, the arguments as aligned lines and the preview under a `Preview` label; the question and its answers are unchanged. After a turn that used tools or took more than 2 s a dim line `┄ 2 tools · 4.1s` follows. `ai chat` asks with `ai ❯`, `ai show` gives each message a role line and the tool calls as finished lines, and a failed request says what to do next (`server add`, `login`, the `ai:use` permission). Captured output of `ai <request>` is the answer text only; the approval block and messages such as "Stopped." go to the terminal.
- **Server commands, hints and Markdown.** Tables a server sends (`jobs list`, ...) use the same look as every other table: bold headers, two spaces between columns, a `─` rule. `server list`, `server info` and `server commands` lost the emoji of their titles. A hint is `→ Use <command> ...` and "Command not found" is followed by two such lines. `ai history` shows the local date and time, `ai show` marks a failed call as failed, and Markdown code (inline and the label of a block) no longer has a dark background, so it reads on light themes.

**Prompts and controls**

- **One look for every prompt.** A prompt is `? Question` with a dim hint line (`↑/↓ navigate · enter to select · esc to cancel`) and, at most, one red `✕` error row above it; when answered it becomes one line, `✔ Question  answer` (a secret is `••••`, a long answer is cut), and `✕ Question  cancelled` after Esc or Ctrl+C. Every prompt refits when the terminal is resized and never wraps a row it redraws.
- **`readSelect` and `readMultiSelect`** take `pageSize`; a long list shows `8–14 of 42` and answers Home, End, PageUp and PageDown; while filtering, the matching part of a label is underlined and the question row shows `/ <filter>` (or `No matches`). Multi-select has `min` and `max` (`Select at least 2`), `a` toggles every option, `i` inverts, and a row counts `3 selected` (with `searchable` on they are Ctrl+A and Ctrl+I).
- **`readConfirm`** is `? Question  ❯ Yes   No` (←/→ and Tab move, `y` and `n` answer at once); **`readSelectInline`** cuts to the width with `…`.
- **`readNumber`** takes `step` (↑/↓) and `slider: true` (with `min` and `max`: a track with ←/→ one step, Shift+←/→ or PageUp/PageDown ten, Home and End). **`readDate`** shows a month grid under the input (←/→ day, ↑/↓ week, PageUp/PageDown month, `t` today; days outside `min` and `max` are dim) when the terminal has 12 rows and 24 columns.
- **`readLine`** takes `validateOnType`, `suggestions` (a list or a function; the best match shows as ghost text, Tab or → accepts it) and `maxLength` (`12/12`); **`readPassword(prompt, { reveal, validate })`** reveals the text with Ctrl+R.
- **`readText(prompt, options?)`** reads several lines: Enter sends and Shift+Enter, Alt+Enter or Ctrl+J add a line (`submit: 'ctrl-enter'` turns it round: Enter adds a line, Ctrl+Enter or Ctrl+D sends); `default`, `placeholder`, `validate`, `maxLines` (rows beyond it scroll with `↑ 3 more`), a paste keeps its newlines. **`readSearch(prompt, source, options?)`** is a select whose options come from a function called as the person types (`debounceMs`, `minChars`, `allowCustom`, `pageSize`; a newer query aborts the older `signal`, `Searching…` while it waits, a rejection shows as the error row).
- **`readForm(title, fields, options?)`** shows several fields in one form (`text`, `password`, `number`, `confirm`, `select`, `multiselect`, `date`, `textarea`; each with `required`, `default`, `placeholder`, `help`, `validate(value, values)` and `when(values)`): Tab, Shift+Tab and ↑/↓ move, Enter goes to the next field or submits from `[ Submit ]` (`submitLabel`), Ctrl+S submits from anywhere, Esc cancels; the first invalid field becomes current with its error. It resolves the record, or `null`. **`readSteps(steps, options?)`** is a short wizard: a dim `Step 2 of 4 · <title>` line before each step, Esc goes back a step (and cancels on the first one), `when` skips a step.
- **Adopted here:** `ai chat` reads each line with `readText`; the description of `feedback` is read with `readText`; `adduser` and `server add` ask for what the command line did not give with one `readForm`; server commands may ask the prompt kinds `number` (`min`, `max`, `step`), `date` (`min`, `max`), `text` (several lines) and `form` (`fields`; the answer is the record) besides the old ones, and an unknown kind is still a line prompt (answer types: `CliServerPromptKind`); the `input-demo` command of the demo apps has one sub-command per control (`input-demo select`, `input-demo slider`, ..., `input-demo all`).
- **Adopted in the commands:** the first-run account of the users plugin is one `readForm` (the password policy and the retype check are field validators; a failed creation prints the error and opens the form again), and the new and retyped passwords of `adduser`, `passwd` and the forced change are `readPassword` with `validate`; `server jobs edit` is one `readForm` that starts from the job's values (`Edit job "<name>"`); `configure` asks a string option with `default` and the option's `validator` as `validate`, and a select option starts on the current value; `theme import` reads the JSON with `readText` (a paste arrives whole, Ctrl+Enter imports). The test harness (`@qodalis/cli-testing`) has `setReaderValidation()`: the queued reader then runs the `validate` option of `readLine`, `readPassword` and `readText` like the real controls.

**Tabs**

- **`context.view.tabs(tabs, { title, initial, onChange })`** shows several views as tabs: the tab row (current tab bold and underlined, badges dim, `‹` and `›` when the titles do not fit), ←/→ or Tab to switch, `1`–`9` to jump, ↑/↓ PageUp PageDown Home End to scroll (`↓ 22 more`), `q`, Enter or Esc to close. A tab's `render(view, writer)` runs once, the first time it is shown (`◐ Loading…` meanwhile; a throw shows `✕ message` in that tab only) and again when the width changed. The view is drawn on the alternate screen (like a pager, the whole height), so a resize only redraws it; closing prints the shown tab on the normal screen and resolves its index, Ctrl+C prints `✕ <title>  cancelled` and resolves `null`. A tab's writer is the terminal's own; prompts and a nested `tabs` are refused with `Not available while a tabbed view is open`. Captured output and a single tab print every tab under its title with no frame.
- **Form sections:** a `readForm` field takes `section`; the form shows the sections as tabs (Ctrl+←/→ or PageUp/PageDown switch, the row scrolls with `‹` `›`, ↓ goes through `[ Submit ]` to the next section, Tab past a section's last field goes to the next, submit validates all of them and marks those with an error with `!`); `generalLabel` names the section of fields without one.
- **Panel tabs:** drag a tab to reorder it (or Alt+Shift+←/→; `Move Left` and `Move Right` in the tab menu; `moveTab(tabId, toIndex)`), keyboard shortcuts while focus is in the panel (Alt+1…8, Alt+9 the last tab, Alt+T new, Alt+W close, Alt+Shift+T reopen; option `tabShortcuts`, on by default), `Reopen Closed Tab` (the last 10 closed tabs; `reopenClosedTab()`), `persistTabs` and `panelId` to restore the tabs after a reload, and a `⌄` tab list when the tabs do not fit. The three wrappers take the same options.
- **`services info <name> --tabs`** (`-t`) browses the details and the log as `Overview | Logs <count>`; without the flag the output is the same plus one hint line on a terminal. The demo apps have `input-demo tabs`, sections in `input-demo form` and turn on `persistTabs`.

**Data explorer console and commands**

- **A script that fails partway shows what ran.** The console draws the finished result sets and the messages, then `✕ Not run: <statement>` for each statement that did not run, then the error; `data query` prints the same line instead of `(empty result set)` (result sets carry an optional `error`). `data export --format ndjson --stdout --output ndjson` prints objects, not strings.
- **Text from a server cannot reach the terminal through the history.** A saved query, a history entry and a pasted C1 control are sanitised before they are stored or drawn. One write classifier (`classifyQuery`) serves the console and the commands, so a source without `capabilities` asks before a write in the console too; a backslash before a quote in SQL counts as a write. An answer without `rows`, without a time or with an odd `rowCount` no longer breaks the output.
- **The editor knows the screen.** A line longer than the terminal, a resize, wide characters, a tab (four spaces) and a multi-line query with the cursor on an upper line draw right; Enter, Ctrl+C and the meta commands always start below the input. A SQL statement is complete at the `;` that ends it, outside strings and comments (`SELECT 1; -- note` runs; a `BEGIN … END` block runs after its `END;`); a line that starts with `/*` is a query; Alt+Enter runs whatever is typed. Ctrl+C on an empty prompt prints `\q or Esc to quit` and stays; Esc clears the input, and leaves from an empty prompt. Keys typed while a query runs are kept and replayed (Ctrl+C drops them). Up keeps the unsent draft. New keys: Ctrl+U, Ctrl+K, Ctrl+W, Ctrl+Left/Right and Alt+B/Alt+F, and Left/Right across lines. A meta command keeps the spacing of its argument.
- **Saved queries with parameters** ask for them in a `readForm` (`\run <name>`, the saved values as defaults) and run with the answers; `\run` alone searches the saved names, `\history` searches the history (Enter puts the choice in the prompt), and `\use [name]` puts a template's query in the prompt. Text columns of a table are cut at the end instead of turning the table into records (`\format json` shows every value). An exported file's name from `filename*=UTF-8''…` is percent-decoded and stripped of path parts and control characters.

**Changed**

- The commands `history`, `env`, `export` and `unset` load their code on first use. Their classes are still exported; `historyChunks` and `envChunks` can be replaced in specs. Saved variables still restore at boot.
- The size budget of the core is 80,000 B gzip (was 77,824), raised once for the UI work of #272; core-full is 104,576 B.

## v3.6.1

Every package is released at 3.6.1 together with the servers (`server-node`, `server-python`, `server-dotnet`) and the Console. The one code change in this repository is in the terminal plugin `@qodalis/cli-ai`.

- **`@qodalis/cli-ai`.** The plugin takes the block renderer from `@qodalis/cli-server/internals`, so the eager entry of the server plugin (`@qodalis/cli-server`) keeps its size. The `ai` command behaves as before.

There are no changes that need action.

## v3.6.0

Every package is released at 3.6.0 together with the servers (`server-node`, `server-python`, `server-dotnet`) and the Console. This release brings the AI assistant: the servers gain the `ai` plugin and its provider plugins (Anthropic, OpenAI, Ollama), the Console gains the assistant panel, and the terminal gains the `ai` command.

- **Terminal plugin `@qodalis/cli-ai` (`pkg add ai`).** The command `ai` asks the server's AI assistant: `ai <request>`, `ai chat [--continue <id>]`, `ai history`, `ai show <id>`, `ai usage` (`--server <name>`, `--json` where it fits). Answers are rendered as Markdown, tool calls as one dim line, an approval shows its preview and asks Run, Run don't ask again or No (no editing of arguments, no `--yes`), and Ctrl+C stops the turn on the server. The plugin needs a server with the `ai` plugin and the permission `ai:use`. `@qodalis/cli-markdown` exports `renderMarkdown` and `@qodalis/cli-server` exports its block renderer for it.
- **Docs site.** The page "AI assistant in the terminal" (`/docs/ai-assistant`, translated into the ten languages) and the entry `ai` in the plugin catalog and in the server plugin commands.
- **AI guide.** `docs/ai` gains the sections "AI assistant" (what it is, turning it on, settings and budgets, what leaves the server, approvals, the shell, restarts, the HTTP API) and "Tools for the assistant" (marking commands `readOnly` / `destructive`, `classify`, `preview`, blocks, the Console panel slot and page context). The topic "Data explorer: the workbench routes and capabilities" says that data queries run by the assistant are classified per statement, and the topics "Node: permissions and MCP tools" and "Python: permissions and MCP tools" describe the class marks, `classify`, `preview`, `readOnly` and `shell`.
- **Operator guide for the assistant.** `docs/assistant/*.md` (plugins, flows, jobs, reports, data, tasks, messaging, commands, the shell, connections and secrets) is built into `assistant-guide.json` for the server plugins by `tools/build-assistant-guide.js`.

There are no changes that need action.

## v3.5.0

Every package is released at 3.5.0 together with the servers (`server-node`, `server-python`, `server-dotnet`) and the Console. The one code change in this repository is in the web terminal's shell connection.

- **Shell in token mode:** the web terminal now opens the shell of a server that runs in token mode (a static shell token, no users plugin) once the server is 3.5.0. It already asked for a single-use WebSocket ticket, and servers 3.5.0 answer `POST /api/v1/qd/sessions/ws-ticket` for the shell token (#275).
- The console warning for a server that issues no ticket now says what the server needs.
- Docs: server integration, configuration, security and the 3.0 migration note corrected in 11 languages.

There are no changes that need action.

## v3.4.0

Every package is released at 3.4.0 together with the servers (`server-node`, `server-python`, `server-dotnet`) and the Console. The one code change in this repository is in `qodalis` (`qd`), which learns to work with site themes for the Site builder.

- **`qd init --kind site-theme`** scaffolds a site theme that passes the site engine's theme check.
- **`qd doctor`** in a theme folder runs the engine's theme check and lists its errors with file and line.
- **`qd publish`** in a theme folder runs the theme check first, verifies the kind, the keyword and the files, and refuses on errors. It packs the theme, checks the packed tarball again and publishes that same file, so npm's lifecycle scripts cannot change what was checked. Without a local engine it runs the engine version the theme asks for (`engine` in `theme.json`, else `package.json`) with `npx` and says which.
- **`qd search --kind site-theme`** and **`qd view`** find and show site themes in the Plugin store.
- The package `@qodalis/site-engine` that `qd` runs for these checks has its own repository; this one ships only the `qd` side.
- Docs: the design documents of the Site builder and of site themes (`docs/superpowers/specs`), and the AI guide topic "qd: site themes".

There are no changes that need action.

## v3.3.0

No code changes in this repository. Every package, `qodalis` (`qd`) included, is released at 3.3.0 together with the servers (`server-node`, `server-python`, `server-dotnet`) and the Console.

- **Logs on Seq for the Node and Python servers.** The plugin `logs-seq`, until now .NET only, also exists for Node (`@qodalis/server-plugin-logs-seq`) and Python (`qodalis-server-plugin-logs-seq`). It ships the server's logs to Seq, and the Console's Logs page and `admin logs` read their history from there.
- **Docker plugin.** A folder under `composeRoots` whose compose file already runs as a project of another name (`name:` in the file or `-p`) is no longer listed a second time as a `down` stack.

There are no changes that need action.

## v3.2.0

No code changes in this repository. Every package, `qodalis` (`qd`) included, is released at 3.2.0 together with the servers (`server-node`, `server-python`, `server-dotnet`) and the Console, which add a setup wizard for server plugins installed from the Plugin store.

- **Setup wizard.** Right after a Plugin store install, the Console walks the person through the plugin's connections, secrets, settings and permissions. Python and .NET plugin packages carry a `qodalis.json` manifest for it.
- **AI guide.** `docs/ai` gains the section "Setup wizard for Plugin store plugins (all servers)".

There are no changes that need action.

## v3.1.1

A fix and polish release of 3.1. Every package of this repository, `qodalis` (`qd`) included, is 3.1.1, and it is released together with the servers (`server-node`, `server-python`, `server-dotnet`) and the Console at 3.1.1. The Node server fixes a crash in the secrets routes. There are no changes that need action.

### Fixes

- **Two terminals on one page.** A sub-command that two engines share now points at the shared parent, so one engine's boot no longer changes what the other one sees. A stub's copy stays the parent of an extension's sub-commands until its chunk loads, and only a view points at the shared command.
- **Package installs with two terminals.** A bundle names the engine that injected it with a per-script token. A queued package install is cancelled when its command is aborted or its engine is destroyed, and the wait for it ends with an abort. A script that never loads is abandoned after 30 seconds.
- **`--version` reports what the command has.** A command that inherits `--version` reports the inherited version and never an invented `1.0.0`. A command without a version prints the notice that it has none. The language packs and the electron module report `LIBRARY_VERSION`.
- **Server commands.** A server command that a local command hides is no longer announced at start. `server ls` counts such commands and `server commands` marks them.
- **Language packs.** The 3.0 strings are checked in every pack, and `command_missing` is reworded in German, Italian and Portuguese.
- **Electron.** `open` now replaces the built-in command (it is sealed, not an extension) and accepts a bare host. The demo app uses the Qodalis icon.
- **Tab completion.** A free-text flag that a stub declares no longer loads the command's code.

### History redaction of secrets

- The engine masks parameters that a command declares secret, in every form the parser accepts. An unclosed quote masks to the end of the command. The name-based rule moved from `cli-system` into the engine.
- `server add` and `server edit` declare their token as secret.
- After boot, every saved history is run through the redactors once, and a version marker per history key records it, so entries saved by an older version are cleaned up. The rules for declared secrets and this clean-up load after boot as a lazy chunk, and nothing is kept or emitted before they are ready.

### Boot size and speed

- The code that restores packages loads only when a package is saved. The core is back within its size budget.
- The side panel's plugins load as a lazy chunk, which cuts the docs site's initial bundle from 2.06 MB to 1.28 MB.
- `@qodalis/cli-text` imports lodash by method, which cuts its standalone bundle from 340 KB to 144 KB.
- The boot benchmark baseline is the median of eight CI runs instead of one taken on a Mac.

### Publishing

- A peer dependency on a workspace package keeps its range (`^3.0.0`) and no longer becomes the exact version.

### Docs

- Every language of the docs site has the keys of `en.json`: 261 missing keys are translated in the ten languages and nine stale keys are removed. The docs build now fails when a language misses a key or a page uses a key that does not exist.
- The home page gets the plugin count, `help <command>` is escaped, and `--accent-glow`, `--hover` and `--hover-strong` are real colours in the dark theme.
- A wrapper host installs `@qodalis/cli-panel`: the migration page, the changelog, the READMEs and the AI guide say so, and "Migrating to 2.0" is translated into the ten languages.
- The AI guide says that a command's version has no default.

### Build and CI

- CI builds the TypeDoc output, runs a workspace dependency test and runs host smoke tests for the Angular, React and Vue demos.
- `sync:tsconfig-paths` rewrites the repeated path aliases from the base `tsconfig`.
- `minimatch` is 11 everywhere except TypeDoc, which stays on 10.

## v3.1.0

3.1 names the server for what it is: **the Qodalis server**. Every package of this repository, `qodalis` (`qd`) included, is 3.1.0 from now on, and the servers (`server-node`, `server-python`, `server-dotnet`), the Console, the games and `@qodalis/mcp-cli` share that version.

### Changes that need action

- **The CLI needs a server 3.1.** The server client, `server add`, the plugins that call a server (files, scp, users, data explorer, server logs and jobs, todo in server mode) and the Plugin store client use the `qd` paths: `/api/qd/versions`, `/api/v{n}/qd/...`, `/ws/v{n}/qd/...`, `/qd/admin`. A server before 3.1 is refused with `This server is older than 3.1. Upgrade the server, or use CLI 3.0.` The CLI asks such a server one question (`GET /api/qcli/versions`) to say that, and nothing else; it no longer guesses a path when version discovery finds nothing.
- **API tokens start with `qd_pat_`.** `qd login` accepts only `qd_pat_...`; run `qd login` again, and create new tokens (`token create`) for MCP clients, CI and scripts: the 3.0 `qcli_pat_...` tokens stop working with a 3.1 server.
- **`qd init --kind server` generates the new names**: `@qodalis/server-abstractions` and `@qodalis/server-node`, PyPI `qodalis-server-abstractions` (module `qodalis_server_abstractions`, entry-point group `qodalis_server.plugins`), NuGet `Qodalis.Server` and `Qodalis.Server.Abstractions` (namespaces `Qodalis.Server.*`), settings `QD_*`, routes under `/api/v1/qd`, and the builder, options and plugin types as `Qd*` (`QdBuilder`, `createQdServer`, `AddQd`, `QdPlugin`, `IQdCacheStore`, ...). The command model keeps `Cli` (`ICliCommandProcessor`, `CliCommandProcessor`, `ICliModule`, `CliProcessCommand`, `ICliOutput`). It pins server 3.1.0 and Console kit `^3.1.0`. The reserved names `qodalis-server*` and `Qodalis.Server*` are refused next to the old `qodalis-cli*` and `Qodalis.Cli*`.
- **The web CLI keeps its names**: `@qodalis/cli`, `@qodalis/cli-core`, every `@qodalis/cli-<plugin>` (including the client plugins `@qodalis/cli-server`, `-server-logs` and `-server-jobs`), the `ICli*` types and the browser state (`qcli-linked-servers`, `qcli-secret-*`) do not change.

### Docs

- The AI guide (`docs/ai`), the docs site (11 languages) and the README use the new server names, paths, variables and identifiers; `docs/ai/03-server-plugins.md` no longer lists the removed Console "dashboard" aliases as working.
- `tools/check-server-names.mjs` fails CI when a server's old name (`/qcli` in a path, `qcli_pat_`, `QCLI_`, `@qodalis/cli-server-node`, `-abstractions`, `-plugin-`, `-portal`, `qodalis-cli-server`, `Qodalis.Cli`, `qodalis_cli`) appears outside `tools/check-server-names.allow` (history, the two 2.16 fixtures, the old-server probe).

### Docs: the Console documentation moved to console.qodalis.com

- The pages about Qodalis Console (the Console, reports, flows, tasks, jobs, events, cache, connections, secrets and system) left this site for **https://console.qodalis.com**, under the same paths. The old `cli.qodalis.com/docs/...` addresses redirect there, in the app and with static pages, and are out of the sitemap.
- This site links the Console documentation from the sidebar, the header, the footer and the home page.

### Docs: connections, the secrets vault, choices and data explorer sources

- New docs section **Connections** (`/docs/connections`): what a connection is and the types that ship, adding one in the Console (the guided dialog, test, Default and None), what an upgrade does to plugins that kept their own connection string, data explorer sources on connections, the `connection` setting for plugin authors (types, testers, connections in code, source types), choice providers, and the API and `connections` command.
- New docs section **Secrets** (`/docs/secrets`): the vault and its master key, references and managed secrets, types, versions, expiry and rotation, folders, access rules and environments, import, export and restore, external vaults (HashiCorp Vault, AWS Secrets Manager, Azure Key Vault), secrets for plugin authors (`secret` settings, `context.secrets`, `ICliSecretBackend`), and the API and `secrets` command.
- AI guide: the section **Connections, secrets and choices** (`docs/ai/10-connections-secrets.md`); existing topic headings are unchanged.

## v3.0.1

### Fixes

- A command that shows its help (`time`, `timestamp`, `base64`, `hash`, `qr`, `todo` and the others that print their help when you give them no subcommand) no longer prints the next prompt before the help box. The engine now waits for the help a command asked for before the command ends, so plugins that do not await `context.executor.showHelp(...)` are fixed too. The built-in commands and the `qd init` plugin template await it.
- `time` and `date` alone print the time, like `time now`. `time --help` still shows the help.
- The demos and docs use the games 3.0.0.
- A command shows its package version in its help (`base64 v3.0.1`) instead of an invented `v1.0.0`, and a command that has no version (a plugin that sets none) shows none.

## v3.0.0

3.0 makes the engine small. `@qodalis/cli` with `@qodalis/cli-core` is about 77.0 KB (75.2 KiB) gzipped, against 187 KB in 2.16 (same measurement: the whole public API, xterm and rxjs left out), under the 76 KiB budget; with the full preset it is 99.8 KB (97.5 KiB) against a budget of 100 KiB. The commands that were built in moved into packages that load on first use, the panel and the test harness have their own packages, and the plugin API is version 3. The 2.x versions of the `@qodalis/*` packages will be deprecated on npm once 3.0.0 is published.

### Moved: commands in packages

The engine keeps `help`, `clear`, `echo`, `history`, `version`, `alias`, `unalias`, `export`, `unset`, `env`, `test`, `true`, `false`, `sleep` and `hotkeys`, and loads `pkg`, `configure`, `theme`, `font-size` and `snippet` on first use. These 29 commands (and 22 aliases) are in a package now:

| Package (`pkg add <name>`) | Commands |
|---|---|
| `@qodalis/cli-nano` | `nano` |
| `@qodalis/cli-htop` | `htop` |
| `@qodalis/cli-text` | `json`, `diff`, `lorem`, `random`, `seq`, `yes` |
| `@qodalis/cli-datetime` | `cal`, `time`, `timestamp` |
| `@qodalis/cli-convert` | `convert`, `color` |
| `@qodalis/cli-browser` | `open`, `clipboard`, `capture`, `ping`, `eval` |
| `@qodalis/cli-system` | `ps`, `kill`, `services`, `uname`, `uptime`, `screen` |
| `@qodalis/cli-debug` | `debug`, `events`, `feedback` |
| `@qodalis/cli-server` | `server`, `ssh` |

- New packages `@qodalis/cli-nano`, `-htop`, `-text`, `-datetime`, `-convert`, `-browser`, `-system`, `-debug` and `-server` (the server client: `serverModule`, `server`, `ssh`). The default entry of each exports its module (`<name>Module`) and the version only; the classes are at `@qodalis/cli-<name>/processors` (`@qodalis/cli-server/internals`).
- `@qodalis/cli-text` replaces `@qodalis/cli-string`: the `string` command is unchanged. The last 2.x version of `@qodalis/cli-string` stays on npm.
- **Presets.** `@qodalis/cli-preset-standard` exports `standardPreset` (nano, htop, text, datetime, convert, browser, system, debug) and `@qodalis/cli-preset-full` exports `fullPreset` (the standard preset and `serverModule`): exactly what 2.x had built in. Pass them as the modules (the wrappers' `modules` input or prop, or `engine.registerModules([...fullPreset, ...yourModules])` in plain TypeScript); the wrappers need no new option.
- **A command that moved and is not installed** prints `<command>: command not found. It is part of @qodalis/cli-<name>.` and `pkg add <name>`; `help <command>` answers the same way.
- Every command of a package is registered as a stub (name, aliases, description, parameters) and its code is imported once on first use (`lazyCommands`, the registry's `resolve`). `help` and tab completion read the stubs; while a chunk loads for more than about 150 ms the terminal shows the spinner, and a failed import leaves the stub so a retry works.

### Moved: panel, test harness, server client

- `@qodalis/cli-panel` (new) holds the panel (`CliPanelController`, the view helpers, the icons). The Angular, React and Vue wrappers need it as a peer dependency, so a host that uses a wrapper installs it (`npm install @qodalis/cli-panel`); a terminal-only host does not load it. The stylesheet is `@qodalis/cli-panel/assets/cli-panel.css`: the wrappers' all-in-one stylesheets (`@qodalis/angular-cli/src/assets/styles.css`, `@qodalis/react-cli/styles.css`, `@qodalis/vue-cli/styles.css`) import it, and an Angular host that uses `@qodalis/cli/assets/styles.css` lists it in the `styles` of `angular.json`; `@qodalis/cli/assets/cli-panel.css` is gone and `@qodalis/cli/assets/styles.css` no longer styles the panel.
- `@qodalis/cli-testing` (new, a dev dependency) holds `CliTestHarness` and `runCliFileSystemContract`.
- **`servers` needs the server module.** The engine no longer reads `CliEngineOptions.servers`: add `serverModule` from `@qodalis/cli-server` (or use `fullPreset`). The module has `bootPriority: -100`, so servers are connected before other modules start, as in 2.x. Without it the boot log warns that `@qodalis/cli-server` is not installed. `server-logs`, `server-jobs` and `data-explorer` declare it as a dependency. Plugins reach the manager through `ICliServerManager_TOKEN` (cli-core). With `pkg add server` the module connects to the configured servers when it registers.
- The server client's output renderers `renderSingleOutput` and `renderServerResponse` are in `@qodalis/cli-server/internals` and are asynchronous now: a 2.x caller that imported them from `@qodalis/cli` and does not `await` gets a Promise.
- New `ICliModule.bootPriority` (lower boots first, default 0, dependencies win); `priority` orders only `onAfterBoot`, as in 2.x.

### Plugin API 3

- `API_VERSION` is 3. A module built for CLI 2 is refused at boot: `Plugin "<name>" was built for CLI 2. Install a version for CLI 3.` `pkg add` and `pkg update` refuse it with the same sentence, and every `pkg` failure now exits with a non-zero code. New public methods `refusalMark()` and `refusalsSince()` on the core module registry, engine-internal `setPageRegistry(registry)` and `holdPageRegistry(registry)` (plugins must not call them; who owns the page's global registry while a bundle is injected, so an engine that boots meanwhile cannot take the bundle), and `reject(name, message)`: the engine drops a module whose provider was refused (a sealed token) and records the refusal, so `pkg add` reports it ("Nothing was installed") and saves nothing.
- The shape of the API did not change: raise `apiVersion` to 3, accept `@qodalis/cli-core` `^3.0.0` (`requiredCoreVersion: '>=3.0.0 <4.0.0'`) and republish. `qd init` templates do this; `qd publish` and `qd doctor` flag a plugin that still targets 2.
- A plugin depends on `@qodalis/cli-core` only, never on `@qodalis/cli`.
- The game plugins on npm (`@qodalis/cli-2048`, `-minesweeper` and the others) are still built for CLI 2 and are skipped at boot until they are released for 3.
- Every official plugin now declares `qodalis.apiVersion: 3` and a store category in its `package.json`, so the Plugin store lists its 3.0 versions as API 3 and `pkg add` accepts them. `tools/check-plugin-api.mjs` (a CI step) fails a plugin that lacks it. `@qodalis/cli-testing` and the two presets are not plugins and no longer carry the `qodalis-cli-plugin` keyword.

### Removed

- The package `@qodalis/create-cli-plugin`, the root script `create-plugin` and `tools/create-library.js`: use `qd init`.
- From `@qodalis/cli`: the classes of the commands `pkg`, `configure`, `theme`, `font-size` and `snippet`, six input-mode classes, `parseScript` and `CliScriptSyntaxError` (internal now); `builtinProcessors`, `miscProcessors` and `systemProcessors`; the re-exports of `ICliUserSessionService_TOKEN` and `ICliUsersStoreService_TOKEN` (import them from `@qodalis/cli-core`).
- The Angular wrapper's re-exports of engine classes (`ScriptLoaderService`, `CdnSourceName`, `CliPackageManagerService`, `CliCommandHistory`, `CliCommandExecutor`, `CommandParser` and its types, `openLink`, `getGreetingBasedOnTime`): import them from `@qodalis/cli`.
- **Breaking: the shell of a server in token mode.** `CliServerOptions.unsafeHeadersInWebSocketUrl` (use WebSocket tickets) is removed and headers are never copied into a WebSocket URL. A browser terminal 3.0 opens the shell, events and logs sockets with a single-use ticket from `POST /api/v1/qcli/sessions/ws-ticket`, an endpoint of the users plugin. A server that protects its shell with a static token and has no users plugin (token mode) has no ticket endpoint, so its shell cannot be opened from a 3.0 browser: it needs the users plugin's WebSocket tickets (users mode). The terminal logs one warning per server. Also removed: the cli-core helpers `buildAuthenticatedWebSocketUrl` and `CliWebSocketAuthOptions` (use `buildServerWebSocketUrl` or `resolveServerWebSocketUrl`), the users plugin's guard aliases (`requireAuthGuard`, `requiredGroupsGuard`, `requiredPermissionsGuard`, `usersGuards`: use the guards of cli-core), the command name `data-explorer` (use `data`), and `pkg`'s fallback that read a plugin from a `window` global.
- `DefaultThemes`, `DefaultThemeInfos` and `DefaultThemesType` (eager exports of `@qodalis/cli-core`): use `DefaultTheme`, `LightTheme`, `getBuiltInThemes()` and `loadBuiltInThemes()`. From `@qodalis/cli`: `themes`, `themeInfos` and `loadThemes`.
- From `@qodalis/cli`: `expandGlobs`, `expandBraces` and `matchGlob` (glob expansion is internal now).
- cli-core `satisfiesRangeSync`: use the asynchronous `satisfiesRangeOffline`; `minVersionOfRange` is asynchronous too.
- Interface members marked "optional for backward compatibility" in cli-core (`ICliExecutionContext`, progress bars) are required now, and cli-core's "re-export for backward compatibility" lines are gone (the tokens are exported once, from `tokens`).

### Changed

- **`describe()` and `metadata.module` of the built-in commands** return the new category ids (`shell`, `settings`, `files`, `text`, ...) where 2.x returned `misc`, `system`, `file management` and so on. A host that filters on the old strings must use the new ids.
- A later registration of a command wins between a lazy stub and an eager processor of the same name. `pkg add` of a bundle that registers no module fails with "did not register a module" and saves nothing. The Angular wrapper's `CliComponent` and `CliPanelComponent` are standalone (additive; `CliModule` still exports them).
- History redaction of `--token`, `--password`, `--secret` and `--api-key` values (also as `--flag=value`) moved out of the engine: `@qodalis/cli-system` (in the standard and full presets) and `@qodalis/cli-server` register it through `ICliHistoryRedactors_TOKEN`. A host with neither module keeps those values in the history unless it registers its own redactor.
- **`help` groups commands into fixed categories** instead of free text; "Misc" and "Uncategorized" are gone. The id is the command's `metadata.module`: `shell` (Shell), `settings` (Settings), `files` (Files), `text` (Text and data), `network` (Network), `encoding` (Encoding), `generators` (Generators), `datetime` (Date and time), `browser` (Browser), `system` (System), `server` (Server), `productivity` (Productivity), `games` (Games). Plugin authors: set one of these ids on your commands (type `CliCommandCategory`). A command that sets none is listed under its plugin's name; a custom string still works and is shown as its own group. Order: Shell, Settings, the other categories alphabetically, custom groups, then connected servers. The names are translated by the language packs.
- `CliEngine.applyUserTheme` returns `Promise<boolean>`; `resolvePanelTheme` resolves built-in theme names only after `loadBuiltInThemes()` has been awaited.
- `minVersionOfRange` (cli-core) is asynchronous. A plugin whose required core version range cannot be checked because the range reader cannot load is accepted, with a warning in the boot log.
- `help`, `test` / `[`, glob expansion, the built-in themes other than the default and light ones, the WebAssembly glue and the version-range reader load on demand.

### New

- `engine.bootMetrics` (`timeToPromptMs` and the duration of each boot step); the `debug` command shows it.
- `@qodalis/cli` exports `CliTranslationService`, `CliBackgroundServiceRegistry`, `CliEventBus` and the events `CLI_TERMINAL_READY_EVENT`, `CLI_TERMINAL_THEME_EVENT` and `CLI_TERMINAL_THEME_RESET_EVENT`. cli-core exports `DefaultTheme`, `LightTheme`, `BuiltInThemeNames`, `BuiltInThemeAliases`, `getBuiltInThemes()`, `builtInThemesLoaded()`, `loadBuiltInThemes()` (async: loads the other built-in themes on demand), the type `CliBuiltInThemes`, and `readThemeCache()` / `writeThemeCache(name, theme?)`, which replace the eager `DefaultThemes` and `DefaultThemeInfos`. Only the default and light themes ship in the first download, the others load when first used, and the colours of the last applied theme are cached in `localStorage`, so a saved theme shows from the first paint.
- cli-core exports the type `CliCommandCategory` (the ids of the help categories).
- The engine's build splits code (the heavier input modes, the script runner and the WebAssembly helper load when needed; the helper is requested when the browser is idle after the first prompt); the CommonJS build splits too. `tools/check-size.mjs` and `size-budget.json` hold the size budgets, and `tools/build-command-manifest.mjs` writes each package's `commands.manifest.ts` (CI checks it is current).

### How to migrate

1. Install `@qodalis/cli@^3`, `@qodalis/cli-core@^3` and `@qodalis/cli-preset-full@^3`, and pass `[...fullPreset, ...yourModules]` as the modules (`modules` input or prop, or `engine.registerModules(...)`). This brings every 2.x command back.
2. A host that uses the Angular, React or Vue wrapper installs `@qodalis/cli-panel` (`npm install @qodalis/cli-panel`); an Angular host that styles with `@qodalis/cli/assets/styles.css` also lists `node_modules/@qodalis/cli-panel/assets/cli-panel.css` in the `styles` of `angular.json`. Move `CliPanelController` and friends to `@qodalis/cli-panel`, `CliTestHarness` to `@qodalis/cli-testing`, and the removed re-exports to the packages named above.
3. Raise your own inline modules (the `ICliModule`s of your host) to `apiVersion: API_VERSION` (exported by `@qodalis/cli-core`, it is 3). A module without it, or with a lower one, is refused at boot with a line in the boot log (`Plugin "<name>" was built for CLI 2. Install a version for CLI 3.`) and its commands are missing.
4. A server in token mode (a shell token without the users plugin) needs the users plugin's WebSocket tickets before its shell works from a 3.0 browser.
5. Plugin authors: `apiVersion: 3`, cli-core `^3.0.0`, republish.

The migration page (`/docs/migrations/v3`) has the full table. The new Architecture page (`/docs/architecture`) explains the packages, boot, loading on first use, `pkg add` and the server client in six figures.

### Docs

- New page **Architecture** with six inline SVG figures (packages, commands by package and the two presets, boot, a command on first use, `pkg add`, a server command), in all 11 languages.
- **Built-in commands** and the home page count are grouped by package, with the preset and the `pkg add` name of each. The plugins list has the nine new packages. The migration page is rewritten for 3.0 (the 2.0 sections are gone) and the qd page "Migrating from create-cli-plugin" is removed.
- The Engine API, Panel API, Configuration, Getting started, Server integration and Connect your server pages say where the panel, the test harness and the server client are now. The AI guide has the section "Minimal core and plugins" and the updated package table, registration, testing and server recipes (topic headings unchanged).

## v2.16.0

### Docs: flows and tasks together, extension points, Console

- New Tasks page **Flows and tasks** (`/docs/tasks/flows-and-tasks`): the steps `tasks.create`, `tasks.update`, `tasks.move`, `tasks.comment` and `tasks.wait` (settings, outputs, ports, error codes, the wait's default 7 and longest 30 days), the trigger `trigger.task` (rules in order, no self-trigger, depth 5, run input), a flow acting as itself (grant `tasks:use`, add the flow as a project member, `Flow: <name>` in the history), the limits `flowTasksPerRun` and `flowTasksPerHour`, retries without duplicates, who may publish a flow that is a member of projects, hidden run data (`dataHidden`), the last trigger error and its two usual causes, stale memberships pruned, Approvals in My work, and one worked example as builder steps and YAML (the YAML was read by `POST /flows/yaml/check` of a running Node server without errors or issues). The other Tasks pages, the Flows steps, triggers, API and permissions pages and the Tasks Console page say what is now built (menu badge, Approvals, flows as members, flow actors).
- Flows: **Extension points for plugins** on the "Your own steps" page: a step that parks on events (`parksOnEvents`, `ctx.events.wait`, `resolveWait`), plugin trigger types (`eventTrigger`: `events`, `maxHops`, `matches`, `accept`, the order, the last trigger error), `checkConfig`, the guards (`flows.guards:<pluginId>`: run data, publishing, validation) and the flow identity of commands and tools, with the names on Python and .NET.
- Console: Configuration is a tab of the System page (`/system/config`, the old `/config` redirects); modules can show a count next to their menu entry (`widgets: ["menu"]`, `menuBadge`, `menuBadgeEvents`). New screenshots (Tasks board, My work, a flow's comment, a flow as project member, the flow builder's Tasks steps, the trigger warning, System Configuration); the two earlier Tasks screenshots are replaced.
- AI guide: three topics for flows and tasks in `docs/ai/09-tasks.md`, the section "Extension points for plugins" in `07-flows.md`, and the Console topics updated (Configuration tab, `menu` widget); existing headings unchanged.

### Docs: the Tasks plugin

- New docs section **Tasks** (`/docs/tasks`, seven pages): overview with install and registration on Node, Python and .NET (memory and database stores, the dialects each server supports, the tables, the options), permissions and project roles, projects and tasks (versions, board order, due dates as calendar days and the tasks time zone, status names, limits), My work and notifications (the providers, the daily digest), the API reference (filters, bulk, events), terminal and MCP, and the Console page. Linked from the sidebar, the "What is Qodalis" page and the Todo plugin page (server mode needs the Tasks plugin).
- The AI guide has the topics "Tasks plugin: what it is and how to install it", "Tasks: permissions and project roles", "Tasks: projects, tasks, versions and due dates", "Tasks: API, My work and events" and "Tasks: terminal commands and MCP tools" (new file `docs/ai/09-tasks.md`; existing topic headings unchanged), and `llms.txt` links the section.

### `@qodalis/cli-todo`: server mode

- **Called from code** (`run({ command: ['todo', 'rm'], args: ['ANN-23'], options: { yes: true } })`): the server commands read the `options` of the object form (repeated options as arrays, booleans, values that look like options, an unknown option is the usual "unknown option" error with exit 1); before, they were dropped when the call had a positional word. Typed lines read as before; the local commands were not affected. `-p=DEMO`, `-a=ann` and `-l=bug` are read like the long forms. `todo push` declares `--resend` (it shows in `help --json` and in option completion), `ls`, `add` and `edit` list their server options in `help --json` and completion while server mode is on (not in local mode, where declaring them would change how a typed line is read), and the ten language packs have `cli.todo.delete.description`.
- The todo plugin can also work on the tasks plugin of a connected server. `todo use` prints the mode, `todo use server [name]` and `todo use local` switch it, and nothing switches it by itself. `todo use server` first checks the server (the tasks plugin must be there and the account must have `tasks:use`) and refuses otherwise; with several connected servers and no name it asks (or fails with the list when not interactive).
- **The mode and the server are per browser (origin) and shared by its tabs**: `todo use server` in one tab also puts the other open terminals of the origin in server mode. What is done on the server is done as the server account signed in there; when that is not the account that chose the mode, its first server-mode command says so once. Pushed marks, the remembered personal project and the push lock are kept per server and server account.
- In server mode `ls` (my open tasks), `add`, `edit`, `done`, `toggle` and `rm` call the tasks API directly with the signed-in session, and `show`, `move`, `assign`, `comment`, `board`, `projects` (and the names `delete` and `get`) are new. Same options and status-name matching as the server's own `todo` commands, `--json` everywhere, an unknown option is an error, refs and keys are checked before anything is sent. `--due` and `--start` are sent as typed (the server resolves the words in its tasks time zone and answers the day); days are labelled from the server's `today` (`GET /my-work/count`, kept 10 s; an older server that does not say: the terminal's day). Texts from the server are stripped of escape sequences and control characters before they are printed, and `--json` output escapes them (see core below). A request that cannot reach the server fails with exit code 1 and names `todo use local`; there is no silent fallback to the local list.
- `todo push [--project KEY] [--server name] [--yes] [--remove-local] [--resend]` copies the local list into a project. The server account (asked from the server: `GET /sessions/current`, else the name from `/auth/me`) decides.
  - Without `--project` the push uses a private `Personal` project with a key from the account's name, remembered per server and account. The remembered project is read from the server before every push and used only if it is private, not archived, and **the project's members list has an entry for the account itself (kind user, its id) with the role admin**: a role from `tasks:admin`, a membership through a group and the `member` flag do not count. Otherwise a new project is created. A project is never found by its name, and a key that exists is a clash. Without an account id on the server there is no personal project: `--project` is needed. `--project` is used as asked.
  - Pushed tasks are assigned to the server account. One push runs at a time: the whole run, prompts included, holds a Web Lock (only that lock where the browser has Web Locks; a mark in the state, stale after 2 minutes, where it has not), and the local list is read again after every question.
  - A task is marked "sent" before its request. If the answer is lost, a later push looks in the project: with exactly one matching server task (same title, made by the account, created from the mark on, not claimed by another local task) it adopts it; with none it creates the task again (the request never arrived). With several candidates, a single candidate that another local task claims, or a list that cannot be read, it creates nothing, leaves the task unpushed and reports that it "may already exist on the server"; `--resend` creates it anyway. A mark for another server or account, or older than 10 minutes, is ignored. A task the server refuses stays unpushed and is reported.
  - `--remove-local` shows what it will remove and removes only tasks that are unchanged since the push (text, done state, due day), whose server task still exists and whose ref no other local task claims; the others are kept and listed with the reason. `--yes` answers the question.
- Tab completion of task refs and project keys in server mode (only texts shaped like refs and keys are offered; cached 30 s per server session, dropped by this plugin's own writes and by `todo use`; Tab waits at most 1.5 s for the server, the request is then aborted and nothing is offered).
- **What hosts get.** `todoModule` (and the `pkg add todo` bundle) registers `CliTodoCommandProcessor` and the second processor `CliTodoServerExtensionProcessor`, which carries `use`, `push`, `show`, `delete`, `move`, `assign`, `comment`, `board` and `projects`. Constructing the extension processor turns server mode on in the processor it is given. A host that registers only `CliTodoCommandProcessor` gets the local plugin: no server mode, no `use` or `push`, a stored mode is ignored, completion stays local.
- **Local mode** keeps its parsing, parameters, messages and exit codes for `add`, `edit`, `done`, `toggle` and `rm` (a word such as `-a` stays part of the task text; pinned by tests). The differences that remain, all of them:
  1. `todo ls` now accepts raw input. Free words are still refused with "Command not found: todo ls <words>" and exit -1, but the message is the plugin's own: it prints the words without quotes or flags (`todo list foo` prints `todo ls foo`), has no hint lines and does not mark the process as failed.
  2. The names `use`, `push`, `show`, `delete`, `get`, `move`, `assign`, `comment`, `board` and `projects` exist as commands; in local mode they fail with exit 1 and a message that names `todo use server` (before: "Command not found", exit -1).
  3. `todo` help and `help todo` list the new commands and have a "Server mode" block.
  4. Tab completion offers `server` and `local` after `todo use`; local id completion is unchanged.
  5. The state gains keys only after server commands (`mode`, `server`, `modeAccount`, `announcedAccount`, `personal`, `pushing`, and `pushed`/`sent` on tasks after a push).
- Core: `formatJson` (used by `--json` output of every plugin) now escapes DEL, the C1 controls (U+0080 to U+009F) and U+2028/2029 as `\uXXXX`, which `JSON.stringify` leaves as they are; the JSON stays valid and parses back to the same value. The language packs translate the new descriptions and help lines.

### `qd init --template cache-store`

- New option `--template command|cache-store` for `qd init --kind server` (default `command`: the project is the same, byte for byte). `cache-store` scaffolds a plugin that provides the server's cache store, which was only possible by copying `cache-redis`. Any other value is a usage error; `--template` with another kind is one too (as `--platform`). In a terminal, `qd init` without a name asks for the template (after the kind) and the answer sets the description and icon defaults. The option is the place for further templates (a config store, an event transport).
- The Node.js project (and, with `--platform`, the Python one in `python/` and the .NET one in `dotnet/`) has an in-memory store behind the real `ICliCacheStore` contract (get and set with a life, delete by key, by tag and by prefix, keys listing with paging, stats, `shared`, `lists`, a `describe`, `start`/`stop`, a `ping` the server calls once so the health entry `cache` is `ok` only after it answered, the eviction listener), with every place that talks to a backend marked `BACKEND:` and the `shared` flag and the optional lock explained in the code. The entry hands the store to the server and declares the settings `connectionString` (secret, default the environment variable `QCLI_CACHE_<NAME>_CONNECTION_STRING`) and `keyPrefix` (default `qcli:cache:<deployment id>:`); `package.json` carries the `qodalis` block of `cache-redis` (`kind`, `plugin`, `entry`, `order`, `config`, `platforms`) and the same abstractions range as the command template. Tests cover the contract (they must still pass with your backend), the entry and the key prefix; the README says how to mount the plugin (in code, installed, settings, `QCLI_CACHE_BACKEND`, `QCLI_DEPLOYMENT_ID`).
- A project generated today builds against the servers' develop, not yet against the published packages: the cache contract (`ICliCacheStore` and the helpers) is in no server release up to 1.0.0-beta.57, so `npm run build` of a generated Node project, `pytest` of the Python one and `dotnet build` of the .NET one work once the next server release is published. The opt-in real-build test (`QD_TEST_BUILD=1`) points the three projects at local server checkouts (`QD_SERVER_NODE`, `QD_SERVER_PYTHON`, `QD_SERVER_DOTNET`).
- Docs: the `qd` quick start, Cache stores ("Write your own store"), the AI guide (topics `qd`, Server plugins and Server cache; existing headings unchanged) and the command reference.

## v2.15.0

### Data explorer plugin: the terminal UI of the server's `data` command (`@qodalis/cli-data-explorer`)

- **The plugin extends the server command `data`.** A server with the data explorer plugin has the command `data` (servers 1.0.0-beta.58: `data sources|schema|objects|describe|count|browse|query|explain|cancel|export|relations|access|saved ...`, each with `--json`, which prints exactly what the REST route answers; exit codes 0, 1 and 2). It runs from any terminal connected to that server, with or without this plugin. The plugin registers `data` in the browser (the published name `data-explorer` stays as a **deprecated alias** of the same tree: the description says "old name" and the console prints a one-line hint when it was started under it) and, for every operation the server command covers, runs `<server>:data <path> ... --json` through the engine (so the server's authentication, `--server` naming and streaming apply) and renders the answer with its own UI. It marks itself with the new metadata flag `extendsServerCommand` (see Core). With a server that has no `data` command (older, or the plugin not installed), a server given by URL, or no server manager, it falls back to the REST routes exactly as before, including its guard for servers that do not preview writes; when the data explorer is not installed on the server at all it says so (`not_installed`).
- **One syntax, as on the server:** `data <command> <source> <rest...>` (`data query main "select 1"`, `data browse main orders`). The plugin adds `--source <name>` and a default source (`data use <name>`, `data use --clear`), with which the source word may be left out. The rule: `--source` wins and every word is the rest; else a first word that names a source of the server is the source; else all words are the rest and the source is the default or the only one; with several sources and none chosen a person at the prompt is asked and a script fails with `source_required` (exit status 2, `available` lists them).
- **What the plugin adds on top of the server command:** the interactive console and the pickers, rich tables and paging, the masking tag and the restriction hint, the confirmation prompt, `--file` and `--out` through the terminal's file system, `export` downloads, `relations --format mermaid|dot` (a Mermaid `erDiagram` or a Graphviz graph to paste into a document or a prompt), `use`, typed `--param name:type=value` parsing (passed on as the server command's own `--param`), `--raw`, `--output ndjson|csv` (CSV neutralises spreadsheet formulas), `--fields`, `--all` and `--max-rows`. Options the server command does not know (`--source`, `--server`, `--output`, `--fields`, `--format` of `relations`, `--yes`, `--file`, `--out`, `--raw`) stay in the plugin and are never forwarded.
- **The contract of a command:** `--json` (or `--output json`) prints one line, the server's answer as sent (64-bit integers and decimals stay the strings the server sent), with no colours, spinners or banners; a failure is `{ "success": false, "error": "...", "errorCode": "..." }`; exit status `0` ok, `1` failed, `2` the command needs a confirmation it was not given (or the line is wrong). Every command takes `--server`, `--source`/`-s` and `--output`/`-o`.
- **Nothing is asked unless a person typed the line** at the prompt with plain output. A write on a writable source is not run by the server on the first call: it answers exit 2 with the statements and a token. Without `--yes` the plugin stops with status 2 and prints them; with `--yes` it makes the two calls itself (the second runs the server command again with `--confirm=<token>`; the plugin never sends `--yes` to the server, `confirmed` or `confirmWrites` on this path, and does not loop on a refused token); a person at the prompt is asked `Run? (y/N)`. `saved run` works the same and `saved delete` needs `--yes` too. Typed parameters: `--param name=text`, `name:number=5` (sent exactly as written, so `id:number=9007199254740993` keeps every digit), `name:bool=true`, `name:null`, `name:json=[1,2]`, or `--params '<json object>'`. Query text comes from the words, `--file <path>` or a pipe. Ctrl+C aborts and the server cancels the command; the plugin also sends `POST /cancel` for the run; `--request-id` names a run so `cancel <id>` can stop it from elsewhere.
- **Paging, export, saved queries:** `--page`, `--size`, `--cursor` (a Redis cursor is kept as exact text), `--all [--max-rows]` to follow to the end; `export` writes `--out <path>`, prints with `--stdout` (up to 10,000 rows through the server command) or exports a whole object with `--object`; the download and the console's `\export` keep streaming through the HTTP export route, for large exports. `saved` lists, shows, saves (private, `--shared`, `--any-source --language`), updates with `--expected-version <n>` (`--version` still works: the plugin sends whichever the server lists), deletes and runs by id or by exact name (`show`, `update`, `delete` and `run` never act on a name that only contains the text you typed). `saved show <name>` on the server answers `not_found` (it said "Unknown saved query" without a code).
- **Masking and restrictions:** a source with masking rules shows its mode (`masked (strict)`, `masked (results only)`, `masking off`) in `sources`, once in `use` and in the console banner; a refusal that comes from a restriction of the source (`masked_column`, `object_not_allowed`) is followed by a hint to write the query in a simpler form (`restricted_hint`).
- **Relations and access:** `relations` lists the foreign keys between the objects of a relational source as a table, as `--format mermaid` or `--format dot`; `access` shows who the source connects as and what that account may do (`read`, `write`, `ddl`, `admin`, the two layers, the per-object privileges, the grants, and `grantsHidden` when the caller lacks `data:manage`).
- **The interactive console is a workbench too:** `\objects [filter]`, `\describe <object>`, `\browse <object> [sort <field> [desc]]`, `\count`, `\explain [query]`, `\saved`, `\save <name>`, `\run <name>`, `\unsave <name>` and `\export <csv|json|ndjson> [file]`, with nouns taken from the source (`3 collections`, `key`, `index`), several result sets, exact big numbers, two columns with the same name, binary values as `<binary 4.2 KB>`, a plan as a tree, a write confirmation (`Run? (y/N)` with the estimated rows), Ctrl+C that cancels the run on the server, and everything a server sends shown with control characters removed. A command the source cannot honour says so in one line. A console over the server command is covered by specs.
- **Older servers keep working, and writes stay guarded:** a server without `capabilities` in `GET /sources` keeps queries, `\schema`, `\format`, templates and history; the new commands answer `not_supported`. Such a server does not preview writes, so `query` and `saved run` protect the person themselves before anything is sent: a text that is not clearly a read (a small conservative check for SQL, the MongoDB shell, Redis, Elasticsearch, GraphQL and JSON) needs `--yes`, or an answer at the prompt, and the message says the server does not preview writes. `explain` and `export` are refused on such a server.
- **Ten languages:** the commands, options, help and every message of the automation commands are translated in the ten language packs (`lang-de`, `-es`, `-fr`, `-it`, `-ja`, `-ko`, `-pt`, `-ro`, `-ru`, `-zh`; the command texts under `cli.data.*`, the messages under `cli.data-explorer.messages.*`). `errorCode`, option names, `--json` and `@name` stay in English, and so does the server command's own help. The translations were not reviewed by native speakers. The result renderer's footers ("N rows", "(results truncated)") and the interactive console's own texts are still English.
- **Verified against a live server:** a smoke run of the plugin against a running Node server (read, a write at the prompt with yes and no, `--yes`, relations, access, export, a stale `saved update` version) with 0 failures; the fallback path and the REPL over the command are covered by specs only. The Python and .NET servers were not tried with the plugin (their `data` command is tested through their own execute routes). The plugin has 488 specs.

### Core and engine: call a command from code (`@qodalis/cli-core`, `@qodalis/cli`)

- **`run()`:** `context.run(command, options)` and `executor.run(command, options, context?)` (also `CliTestHarness.run`) call a command and return `{ exitCode, data, output, error }` instead of typing a line and scraping the terminal. It never rejects. A string is parsed like a typed line. The object form `{ command, args, options }` is not parsed at all: `command` is the full path as a string or an array of words, every word must name a command or sub-command (an unknown word is exit 127 and named in the message), `args` are positionals taken one by one and `options` arrive as given (`'0042'` stays text; a `repeatable` option always arrives as an array). Each call has its own process scope (data, exit code, abort signal, writer), so concurrent calls never overwrite each other or the caller's `context.process`, `$?` or last result. `data` is only what the command returned through `process.output`; what it printed is `output`. `error` is `{ message, code?, name? }`: `name` is the name of the error a command threw (`TypeError`), `code` is `aborted`, `timeout`, `not_found`, `prompt`, `interactive` or the command's own `errorCode`.
  - **Options:** `signal`, `timeoutMs`, `capture` (default `true`), `interactive` (default `false`), `input` (piped data) and `inContext` (default `false`: commands are resolved from the root, not from the REPL the person is in).
  - **When a run stops:** a command is cancelled only by the caller's `signal`, by `timeoutMs`, or, for a run started inside a command, by that command's own signal. A signal that is already aborted never starts the command (exit 130, `error.code: 'aborted'`, the command is not invoked); an abort or timeout during guards or hooks is seen before the command runs. After an abort or timeout the run's process entries are marked killed. Esc or Ctrl+C at the idle prompt does not cancel a non-interactive run started from code.
  - **A non-interactive run never takes over the terminal:** prompts reject with `error.code: 'prompt'`; full screen, entering a context processor, `submitCommand` and subscribing to the terminal's keys are refused with `error.code: 'interactive'` (exit 1); `terminal.write` is captured. A non-interactive run stops after 60,000 ms unless `timeoutMs` is given (`0` is no timeout; an interactive run has no default).
  - Exit codes `130` aborted, `124` timed out, `127` command not found. New types `CliRunCommand`, `CliRunOptions`, `CliCommandResult`, `CliRunExitCode`; `executeCommand` gained an optional `input`; `runCommand(context, command, options?)` in core is the helper a command uses to call another.
- **No lossy option coercion:** `CliProcessCommand.rawArgs` has the text of every option value by name and alias (a list for a repeated option, also when it is given once). A parameter declared `type: 'string'` is never converted to a number or boolean. Everything else parses as it always did: an undeclared option, or one with another type, converts as before (an integer beyond 2^53 is a rounded number, its text is in `rawArgs`; declare the option `string` to receive it whole). `repeatable` is honoured by the parser: repeated values give an array in `args` (one element when given once); a non-repeatable option keeps the last value.
- **Describe and help as JSON:** `registry.describe({ command?, includeHidden?, locale? })` returns every command, sub-command and parameter (`name`, `aliases`, `type`, `required`, `default`, `description`, `allowedValues`, `examples`, `repeatable`) as JSON, and `help --json` / `help <command> --json` print it as one line. The output is deterministic (commands, sub-commands, options and aliases sorted by name; a `default` that is not plain JSON is left out), and `describe({ locale })` reads another language without switching the translator's locale. Processors may set `longDescription`, `examples` and `supportsJsonOutput`; parameters `repeatable`.
- **JSON output helpers:** `CLI_JSON_OPTION`, `isJsonOutput(args, { output?: boolean })` (`{ output: false }` for a command that has its own `--output`), `writeJsonResult(context, data, { text?, exitCode? })` and `escapeJsonForTerminal` (the convention of the new commands: `--json`, one line, data through `process.output`); `CapturingTerminalWriter.getCapturedText()`.
- **A file system in core:** `ICliFileSystem` (promise-based, UTF-8 text and bytes, `cwd`, `resolve`, `readText`, `readBytes`, `writeText`, `writeBytes` with `{ mode: 'overwrite' | 'create' | 'append' }`, `exists`, `stat`, `list`, `mkdir`, `remove`, `rename`, optional `flush`), `CliFileSystemError` with codes, `ICliFileSystem_TOKEN`, `ICliFileSystem.home()` (the home directory, what `~` means), `isCliFileSystemError(error, code?)` (it checks a brand, so it works across the `pkg add` bundles), `getFileSystem(context)`, `requireFileSystem(context)`, `CliMemoryFileSystem` for tests and `runCliFileSystemContract` to check an implementation (exported from `@qodalis/cli`, with the testing helpers). The contract defines the edges: `''`, `..` above the root, trailing slashes, listing a file, appending without a parent, binary values (a round trip or `unsupported`), the `path` of an error as given. The files plugin registers it over its own service (`FilesCliFileSystem`) in every host (`filesModule` from npm and the `pkg add` bundle); its `IFileSystemService` is unchanged.
- **Translatable option descriptions:** command descriptions, long descriptions, examples, option descriptions, option examples and choice labels are looked up in the language packs under keys derived from the command path (`cli.<path>.options.<name>.description`, inherited from parent commands, most specific wins), then the descriptor's optional `descriptionKey`, then the English text. `help`, `help <command>`, the missing-parameter message, `registry.describe()` and `help --json` use it. The translation service has an optional `tIn(locale, key, default, params?)` and `translatorForLocale(...)` reads another language without switching the current one. Option keys that differ per command live on that command (shared ones such as `server`, `source`, `output`, `json`, `raw`, `request-id` and `file` stay at the root). The engine's own messages (`cli.run.*`, `cli.validation.missing_required`, `cli.help.json_unsupported`, `cli.files.required`) are in the ten packs.
- **A plugin can put its own UI over a server command:** `CliProcessorMetadata.extendsServerCommand` (core, optional, default false). A server command is registered as `<server>:<command>` and, when no local command owns the bare name, also as `<command>`; a local processor that sets the flag takes the bare name in either order and `CliServerManager` no longer records or warns that the server's command is "hidden by a local command" (`<server>:<command>` stays the plain server command). Use it with a normal local processor that runs the server command through the engine (`context.run('<server>:<command> ... --json')`, finding the server's command list through the `cli-server-manager` service); not with `extendsProcessor`, which merges sub-commands into a local command. The AI guide's web plugins topic has the pattern.
- **The translation service no longer treats `$&` or `$1` in an interpolated value as a replacement pattern.**
- **Documentation:** the AI guide has the sections "Calling commands from code", "Files from a command", "Translating a plugin's commands and options" and "Data explorer from the terminal"; the core, cli, files and data explorer READMEs have the new API.

### Docs site

- The Data explorer plugin entry describes the plugin as the terminal UI of the server's `data` command and lists the commands and examples for SQL, MongoDB, Redis and Elasticsearch; the server plugin commands page lists the `data` command.

### Breaking changes

Two behaviours change on purpose (every addition to the core API is a new optional member or a new export):

1. **A `type: 'string'` parameter keeps its text.** A command that declared a parameter as `string` and received `--id 0042` used to get the number `42`; it now gets `'0042'`. Migration: none for correct code; if a command relied on the conversion, declare the parameter `type: 'number'`. (The unit spec "should pass through numeric values for string parameters" feeds `convertToRecord` a parsed value without its raw text and still passes; the engine always has the text.)

2. **The plugin's command is `data`, with one syntax (`@qodalis/cli-data-explorer`).** The command was `data-explorer`; it is now `data`, and `data-explorer` is a deprecated alias of the same tree (the description says "old name" and the console prints a one-line hint). What still works unchanged: every line that starts with `data-explorer` (`data-explorer`, `data-explorer query "select 1" --source main`, `data-explorer use main`, `--server`, `--json`, the old options and exit codes) because the alias runs the same tree. What changes: (a) the form `data <command> <source> <rest...>` is now the primary syntax, so **a first word that is the name of a source is read as the source**; to pass text that begins with a source's name, give `--source` (every word is then the rest); (b) with several sources and none chosen, `source_required` now exits with status 2 (it was 1); (c) the command texts of the language packs are under `cli.data.*` (they follow the command name; the message keys stay `cli.data-explorer.messages.*`), so a custom language pack that translated the command texts needs the new prefix. A key named `masked_hint` does not exist in the plugin or in the packs: the hint under a restriction refusal is `cli.data-explorer.messages.restricted_hint`, new in this release, so nothing is renamed for an existing pack. Migration: write `data` in new scripts, move custom translations to `cli.data.*`, and add `--source` where a query begins with a source's name.

The plugin runs with every server that has the data explorer, and uses the server's `data` command when it has it (servers 1.0.0-beta.58); against an older server it falls back to the REST routes and the new commands answer `not_supported` where the server lacks them.

## v2.14.1

### `qd` fixes

- `qd init --kind console` no longer ends with an error on pnpm 11 and newer: the generated project's own `pnpm install` stopped with `ERR_PNPM_IGNORED_BUILDS` (esbuild). Console and server projects now ship a `pnpm-workspace.yaml` that allows esbuild's build script, as web projects already did; the folder is its own workspace root, and npm is unaffected.
- A failed dependency install after `qd init` is a warning that names the command to run (`cd <dir> && pnpm install`), with exit code 0: the project exists. `--json` output has `installed`.
- The printed next steps use the package manager and the build script the generated project really has, for every kind: `pnpm build` or `npm run build` (web projects printed `pnpm tsup`).
- The opt-in real-build test (`QD_TEST_BUILD=1`) now also runs the install through `init` itself.

## v2.14.0

### `qd`, the Qodalis command-line tool

- New npm package **`qodalis`** (`packages/qodalis-cli`) with two commands that are one program: `qd` and `qodalis`. Install with `npm i -g qodalis` (Node 20.17 or newer; older versions stop with a clear message); run once with `npx qodalis <command>`.
- It is the plugin author's tool, in a terminal and in CI, with npm's vocabulary: `init` (alias `create`) scaffolds a web plugin, `login` / `logout` / `whoami` handle the sign-in to the plugin store, `publish` checks the package, runs `npm publish`, claims the scope or name when it is new and submits it to the store (one step), `search` / `view` browse the store, `ls` shows your plugins and their review status, `owner claim` / `owner code` / `owner ls` handle package claims, `ci github` writes a GitHub Actions workflow that publishes on a tag, `doctor` checks the setup, `config` reads and changes settings, and `completion` prints a shell completion script. Every command takes `--json`.
- `token create|ls|revoke` make no request: the store accepts a browser sign-in only for tokens, so they print the store's tokens page (`--open` opens it) and how to use the token as the CI secret `QODALIS_TOKEN`. Claims work with the same token: `qd publish` adds your claim code to `package.json` (asks first, or `--yes`), publishes, claims and submits; `owner claim <package>` claims by hand, `owner claim` without a package and `owner code` print your claim code, `owner ls` lists your claims. Only releasing a claim needs the browser.
- `init --kind console|server` is not available yet (it fails with `EUSAGE` that links the Console and server plugin guides). Outside the web-cli monorepo `init` never uses the reserved `@qodalis` scope: `--scope`, `--package` or the scope question (default: your `npm whoami` user) name the package, else it is `<name>-qodalis-plugin`.
- New docs section **Command-line tool (qd)** (`/docs/qd`): install, quick start, publishing, claiming a package, tokens and CI, a command reference generated from the tool's own command table (`pnpm run qd:reference`; a test fails when it is out of date), troubleshooting for each error code, and migration from `@qodalis/create-cli-plugin`. The create-plugin, publishing, plugins, home and AI pages lead with `qd init` and `qd publish`.
- The AI guide (`llms.txt`, `llms-full.txt`, read by `@qodalis/mcp-cli`) has `qd` topics; existing topic headings are unchanged.
- `qd init --kind console` and `--kind server` scaffold a Console page (`@scope/console-<name>`, built with `@qodalis/console-kit`, ships `dist/extension.js` and `extension.css`) and a server plugin (`@scope/server-plugin-<name>` for Node.js, always; `--platform node,python,dotnet`, repeated or comma-separated, adds a PyPI package `<scope>-qodalis-<name>` in `python/` and a NuGet package `<Scope>.Qodalis.<Name>` in `dotnet/`). Without a name and kind, in a terminal, `qd init` asks which kind first; `--kind` defaults to `web`. New flags `--platform`, `--title` and `--icon`. Names never collide with the reserved `@qodalis/*`, `qodalis-cli*` and `Qodalis.Cli*`. `qd publish` and `--dry-run` now check the `qodalis` block of both kinds against the store's rules (Console: `consoleApi`, `title`, `icon`, `serverPackages`, `config`, the built extension; server: `plugin`, `platforms`, `entry` built, `autoInstall`, `requires`, `optional`, `provides`, `config`) and, for a server plugin, say that the PyPI and NuGet packages are published with their own tools and found by the store through `qodalis.platforms`.
- `@qodalis/create-cli-plugin` becomes a thin wrapper that forwards its arguments to `qd init` and prints one notice; it will be deprecated on npm after a release or two. `pnpm run create-plugin` inside the monorepo is unchanged.

## v2.13.0

### Reports documentation

- New **Reports** section on the docs site (`/docs/reports/*`): overview and quick start, definitions, data providers (and writing your own, for Node, Python and .NET), the Console pages, exports and downloads, schedules and delivery, permissions, the API reference, the terminal and MCP, and recipes. The Reports plugin ships with the servers 1.0.0-beta.51 and Console 1.0.0-beta.43.
- The AI guide (`llms.txt`, `llms-full.txt`, read by `@qodalis/mcp-cli`) has a Reports topic.

### `server jobs`: a job holding its run slot shows as running

- `server jobs` uses the servers' `activeRuns` (servers 1.0.0-beta.51), so a job that holds its run slot no longer looks idle (cli-server-dotnet#166). Older servers keep the previous display.

## v2.12.2

### Collapsed panel no longer covers a host's bar

- With `--cli-panel-bottom-offset` set, the collapsed bottom panel kept its body painted below the header and covered the host's bottom bar; a collapsed bottom panel now clips to its header.

## v2.12.1

### Fixes

- Packages installed with `pkg` that extend a built-in command (`server-jobs`, `server-logs`: `server jobs`, `server logs`) kept working only until the page was reloaded: at boot they were restored before the built-in `server` command was registered, and the registry then replaced them. The registry now treats an extension that arrives first as a placeholder: the host takes its place and inherits the sub-commands of every extension merged so far (its own sub-commands win on clashes, sub-commands are re-parented to the host, `pkg remove` still removes exactly what each extension added).

### Package READMEs on npm

- The npm packages of the plugins, of `@qodalis/cli-core`, `@qodalis/cli` and the framework wrappers, and of `@qodalis/create-cli-plugin` now include their README, so the npm package page shows it (it showed "No README data found" before). Each package gets the README of its own source folder; the root libraries keep the repository README.
- The release workflow copies the READMEs with `tools/copy-readmes.js`, which fails the release when a publishable package would ship without one.

## v2.12.0

### Interactive sessions from a server command

- A server command can now open a live session in the terminal: it writes a `session` block (a `/ws/` path on the same server, query `params`, an optional title) and the terminal connects, goes full-screen and runs it like `ssh` (`stdin` and `resize` out; `ready`, `stdout`, `stderr`, `exit`, `error` in), then gives the prompt back. This is what `docker exec` uses. Needs server packages that support sessions; older servers never send the block.
- The terminal sends `sessions: true` with `/execute` and `/execute/stream` in an interactive terminal; servers answer other callers (scripts, pipes, MCP, older terminals) with an error that names the command and the version needed. Non-interactive terminals print `Interactive session: <title>`.
- A server command opens a session with `out.session(path, params?, { title })` (Node), `out.session(path, params=None, title=None)` (Python) or `out.Session(path, parameters, title)` (.NET).
- When the server refuses or closes a session, the terminal shows the reason it gave (for example `cross-site requests are refused`), with control characters escaped; the generic `forbidden`, `unauthorized` and `login required` keep their friendly texts.
- The shell session loop of `ssh` is now shared (`runShellSession`); `ssh` itself behaves as before.
- A session path that does not start with `/ws/`, or contains `://`, `..` or a line break, is refused.
- Docs: "Interactive sessions" on the server integration page and in the AI guide.
- Docs: the Docker server plugin (settings, permissions, commands, security rules, compose) in the AI guide, and its commands on the server plugin commands page.

## v2.11.0

### Rich output from server commands (output v2)

- Server commands can now send typed tables (status dots, sizes, durations, relative dates, ✓/✗, tags), rich text, headings, panels, trees, progress, highlighted code, diffs, sparkline and bar charts, callouts and links. The terminal formats them by the theme and the user's language. Needs server packages 1.0.0-beta.38; older servers render as before.
- A server command can ask a question while it runs (confirm, select, multi-select, input, password). Esc or Ctrl+C cancels it.
- Follow-up actions and table rows are numbered: typing the number right after the command runs it.
- Wide tables first cut their longest text columns with `…`; terminals under 60 columns get cards instead of a table.
- Tables marked interactive open in a full-screen pager (arrows, `n`/`p` for pages, `/` filter, `s` sort, Enter opens the row).
- Ctrl+C now really stops a streaming server command (the request kept running before).
- New engine option `asciiIcons` for terminals without Unicode icons.
- Docs: "Rich output (output v2)" on the server integration page and in the AI guide; the server plugin commands page lists the new plugin commands (`admin plugins show`, `info`, `--dry-run`, `admin updates`, `admin console config`).

## v2.10.1

### Plugin store

- The plugin marketplace is now called the **plugin store** in every text: the `pkg` command's help and output, the language packs, the docs site, the AI guide and the READMEs. URL paths, permissions, settings and option names (`packageSources.marketplace`, `marketplaceOnly`) keep their names.

## v2.10.0

### Qodalis Console

- The servers' admin UI is named **Qodalis Console** (it was "the dashboard"). `pkg add <name>` of a Console plugin now says "is a Console plugin, not a CLI plugin: install it from your server's Console (Plugins → Marketplace) or on the server with: admin console install <name>"; the hint for a server plugin says "from its Console". The marketplace kind `console` is accepted next to `dashboard`, and `@qodalis/console`, `@qodalis/console-kit` and `@qodalis/console-module-*` are never offered as CLI plugins.
- Docs: the page is `/docs/console` (`/docs/admin-dashboard` redirects), and the AI guide uses the new package and API names (`@qodalis/console`, `@qodalis/console-kit`, `@qodalis/console-module-<id>`, `addConsoleExtension`, `console:install`, `admin console ...`) with a note listing the old names, which keep working as deprecated aliases.

### Plugin dependencies (servers)

- Docs for the servers' plugin dependencies (server packages 1.0.0-beta.36): the manifest fields `requires`, `optional`, `requiresCapability` and `provides`, the version ranges, the `needs-dependencies` status, `context.provide` / `context.plugin`, installing a plugin with its dependencies, `admin plugins deps`, and the Console's Dependencies tab. In the AI guide ("Plugin dependencies" in the server plugins topic) and on the publishing, server commands and Console pages.

## v2.9.0

### `pkg add` under a Content-Security-Policy

- A package installed with `pkg add` runs from a `blob:` URL instead of an inline script, so pages with a Content-Security-Policy can allow it with `script-src blob:` without allowing inline scripts (the server dashboard's policy does). Where `blob:` is refused, it falls back to the inline script as before. `ScriptLoaderService.injectBodyScript` now returns a promise that resolves once the code has run.

### `pkg add` of a dashboard or server plugin

- `pkg add <name>` no longer falls back to npm for a name the marketplace lists as a dashboard or server plugin: it says it is not a CLI plugin and where it installs instead (the server's dashboard, Plugins → Marketplace, or `admin dashboard install <name>` / `admin plugins install <name>` on the server). It asks the marketplace's `/resolve` with `kind=all` only when no CLI plugin matched; a marketplace without dashboard and server plugins keeps today's "not listed" warning.

### Server jobs: runs, stats and deleting runs

- `server jobs runs [--job <name|id>] [--status <s>] [-n 20]` lists the latest runs of every job, newest first, with the job, short run ID, status, start, duration, retry attempt and error (`GET /api/v1/qcli/jobs/executions`). `-n` takes 1 to 100.
- `server jobs stats` prints the last 24 hours of runs: totals, outcomes, success rate, average and p95 duration, and a row per job that ran (`GET /api/v1/qcli/jobs/stats`).
- `server jobs history clear <name|id> [--status <s>]` deletes the finished runs of a job, or only those with the status; `server jobs history rm <name|id> <run-id>` deletes one run, by its ID or the short ID `history` prints. Both ask first unless `--yes` (`-y`), and need `jobs:manage` on a protected server.

### Users: approve a terminal link from the terminal

- `link approve <code>` shows another terminal's link request (`server add` there), asks, then approves it, creating an API token acting as you named `link <terminal>`; `--yes` skips the question. `link deny <code>` refuses it. The code is read in any case, with or without the dash. Server mode only; custom backends opt in with `getLinkRequest`, `approveLinkRequest` and `denyLinkRequest`.

## v2.8.0

### Panel: theme picker

- The panel's header has a theme button, and the ⋮ menu of a narrow panel a Theme group: **Auto** (follows the device, live), **Light**, **Dark**, **Custom** and, under "More themes", the terminal themes of `theme list`. A pick restyles the panel and every terminal in it, with arrow keys, Home/End and Escape as in the ⋮ menu (#235).
- **Custom** shows color pickers for the background, the text and the accent, starting from the current look and applied as they change. The colors are kept for the next time Custom is picked.
- The pick is remembered (`localStorage`) and restored on the next load over the host's `theme`, which stays the default until someone picks. When the host changes its `theme` (or calls `setTheme()`), that applies again and the pick is forgotten.
- The panel tells the host: `themeChange` output (Angular), `onThemeChange` prop (React), `theme-change` event (Vue), `onThemeChange` callback of `CliPanelController`, with `{ theme, scheme, colors? }`. `controller.pickTheme(name, colors?)` and `controller.setCustomThemeColor(key, color)` pick from code.
- The picker and the `theme` command share the command's saved state: a terminal theme picked in the panel is saved as `theme apply <name>` and Custom as custom colors (`theme current` reports them, other terminals and browser tabs follow), Auto/Light/Dark clear it as `theme reset` does. In the other direction `theme apply` checks that theme in the picker, `theme set` shows its colors under Custom, and `theme reset` returns the panel to the host's theme.
- `CliEngine.applyUserTheme(nameOrColors)` and `CliEngine.clearUserTheme()` apply or clear a theme as the `theme` command does, saved state included.
- `themePicker: false` (`CliPanelConfig`) hides the picker for panels with a fixed brand theme.
- The docs site's theme button and its panel follow each other.

### Panel: Send key, for the keys phones lack

- A keyboard button in the panel's header (Send key in the ⋮ menu of a narrow panel) lists Ctrl+C, Ctrl+L, the line editing shortcuts (Ctrl+A/E/U/K/W/Y/D), Esc, Tab, Shift+Tab and ↑/↓ for the history, each with what it does. While a full-screen command runs, its own keys come first (nano's Save, Exit, Find, ...).
- **Ctrl + key** gives the next letter typed on the on-screen keyboard Ctrl (any Ctrl shortcut); the button shows it until then.
- Keys are sent as real key presses to the active terminal, which keeps the focus, so the on-screen keyboard stays open. `sendKeys: false` (`CliPanelConfig`) hides it.
- The helpers are exported from `@qodalis/cli` for hosts with their own key bars: `sendTerminalKey`, `sendTerminalKeyPress`, `CLI_SEND_KEYS`, `CLI_KEY_PRESSES`, `ctrlLetterPress`, `CliStickyModifier`, `applyStickyCtrlToKeyboard`.

### Plugin marketplace (#230)

- `pkg` reads a plugin marketplace: a catalog that indexes plugins from npm, records which CLI API each version needs and the SHA-384 of its bundle, and lists a plugin after review. The built-in source `qodalis` (kind `marketplace`) is `https://plugins.qodalis.com/`; plugins stay on npm and bundles still come from unpkg/jsdelivr.
- `pkg browse` and the new **`pkg search <text>`** list marketplace plugins with the newest version that fits this CLI, the category, a ✓ for verified publishers and, for a plugin that does not fit, why (`needs CLI API 3`). Narrow terminals get one block per plugin, as before.
- New **`pkg info <name>`**: description, publisher, category, versions and which fit, links, and paired server packages with their install commands. Falls back to the npm registry document.
- **`pkg add`** resolves short names through the marketplace, so third-party plugins install by short name (an ambiguous name lists the candidates; `pkg add guid` still means `@qodalis/cli-guid`). It installs the newest listed version that fits, refuses a version that needs another CLI, or was flagged or unlisted, naming the newest one that works, and checks the downloaded bundle against the recorded hash before running it: a mismatch installs nothing.
- Installed packages keep the hash (`Package.integrity`); at startup the bundle loads with the `integrity` attribute, so a changed file is refused by the browser, reported and skipped while the CLI starts. Packages installed earlier load as before.
- A version fits only when its module API matches and its `@qodalis/cli-core` peer range accepts the running core (`^`, `~`, `>=`, `<`, x-ranges, `||`); requests send `apiVersion` and `coreVersion`, and a version that needs a newer core is refused with `needs CLI 2.9.0 or newer`.
- `pkg check` and `pkg update` take versions from the marketplace when it lists the package, never offer one that does not fit or is unlisted, and warn when the installed version was flagged.
- New **`pkg publish <name>`** submits an npm package to the marketplace for indexing and review (it does not publish to npm).
- Packages the marketplace does not list still install by full name, with a warning that they were not reviewed. Hosts set `packageSources.marketplaceOnly: true` to refuse them, `packageSources.marketplace` to the base URL of a private marketplace (any server implementing the marketplace HTTP API, whose public endpoints the publishing guide documents), or `false` to turn it off (no request to plugins.qodalis.com). `pkg source` shows the marketplace in use.
- Every marketplace request gives up after 4 s; `pkg` then prints `Marketplace unreachable, searching npm` once and works as before.
- `@qodalis/create-cli-plugin` writes the keyword `qodalis-cli-plugin` and a `qodalis` block (`apiVersion`, `category`) and links the publishing guide; every official web plugin carries the keyword.
- Docs: a [Publishing a plugin](https://cli.qodalis.com/docs/publishing-plugins) guide (with the marketplace API and why the core peer range must be honest), the marketplace options on the Configuration page, the new commands on Built-in commands, and the Plugins page lists the marketplace catalog (the static list stays when it does not answer). The AI guide has a "Publishing to the plugin marketplace" topic.

### Docs

- New **Admin dashboard** page (Server Integration): setting the dashboard up step by step on Node, .NET and Python (admin and users plugins, sign-in, the Jobs, Databases, Filesystem and Data explorer pages, groups and permissions, the Account page), with screenshots, and how to add pages of your own with the dashboard kit. The AI guide has the same in its server plugins topic.

### Fixes

- A host theme change (and a pick) now reaches a terminal that is still starting, e.g. while the users plugin's first-run wizard is open: the engine announces its terminal as soon as it exists (`qcli-terminal-ready`), instead of the panel learning about it only when `start()` resolves.

## v2.7.1

### Docs: connecting your own server from the app

- The guide is written for any server, wherever it runs: an https address from the hosting platform, a reverse proxy or a VPN service, instead of commands for specific tools. It has phone screenshots of every step (`server add`, the approval page, the linked server in use) and explains the `myserver:` prefix for commands the app also has.

### Fixes

- Select, multi-select, inline-select and file prompts no longer print a colon after a question mark (`How do you want to link it?`, not `…it?:`).

## v2.7.0

### Server connections are monitored

- Every enabled server gets a `server-health:<name>` background service (listed in `services`, with its log). While connected it pings `/api/qcli/versions` (every 30 s) and marks the server disconnected when it stops answering, even without the event WebSocket. While down it retries with backoff (5 s up to 60 s) and no attempt limit, so a server that was down at startup, or for any length of time, brings its commands back without a reload or `server reconnect`.
- A command that fails with a network error, the browser going `online` and the tab becoming visible trigger a check right away; nothing is polled while the tab is hidden or offline. A server that needs a sign-in is left to the auth layer.
- Configurable per server with `CliServerConfig.healthCheck` (`interval`, `retryDelay`, `maxRetryDelay`; `false` turns polling off). `server status` re-checks a server whose answer contradicts its state.

### Long commands on phones

- A command longer than the terminal row no longer repeats itself over several lines while typing, editing in the middle, moving the cursor, recalling history or completing with Tab. The prompt keeps track of the row the cursor is on, moves across rows with row-aware cursor movement, and Enter and Ctrl+C put what follows below the whole command.
- Below 60 columns a long user name is shortened in the prompt (`nicolae***@gmail.com`) and the home directory is written `~`, so the prompt leaves room for the command; wider terminals show both in full.

### pkg knows the app's own modules

- A module the host registers in code (`modules`, `resolveCliModuleProvider`, `engine.registerModule()`) counts as installed: `pkg add` fails with an error instead of loading a second copy, `pkg ls` lists it and `pkg browse` marks it `✅ built in`. It is never offered as an update (`pkg check` and `pkg update` skip it; it updates with the app), and `pkg remove` refuses to remove it. A copy installed with `pkg` before the module was built in is no longer loaded at startup, and removing it keeps the app's commands ([#229](https://github.com/qodalis-solutions/web-cli/issues/229)).
- `pkg ls`, `pkg browse` and `pkg check` are easier to read, above all on phones: short names (`guid`, not `@qodalis/cli-guid`), aligned version and source columns, descriptions wrapped at word boundaries, and, below 60 columns, one block per package (name and status, then version and source).

### Docs: the Android app

- New pages: [Android app](https://cli.qodalis.com/docs/android-app) and a step-by-step guide to [connecting your own server from it](https://cli.qodalis.com/docs/android-app/connect-your-server) (https address, allowed origins, `server add` sign-in options, troubleshooting). Linked from the home page, Getting started, Server integration and the AI guide.

### Panel header fits on phones

- A panel narrower than 480px (measured on the panel, so a narrow docked side panel counts too) shows only collapse/expand and a **⋮** button in its header. The ⋮ menu holds Maximize/Restore, the four positions, Hide (when hideable) and Close (when closable), with 44px touch targets. It renders outside the panel with the theme's colors, closes on an outside tap, Escape or a selection, and is keyboard reachable (`aria-haspopup="menu"`, `role="menu"`/`menuitem`, arrow keys). Same behaviour in the Angular, React and Vue panels (`CliPanelController.observePanelWidth`, `headerMenuItems`).
- A long panel title (`options.branding.name`) truncates with an ellipsis instead of pushing the buttons out; the tab bar scrolls sideways and never wraps.

## v2.6.0

### Pick a token's permissions from the server's list

- `token create <name> --select` opens a searchable multi-select of the permissions you hold, grouped and described as the server lists them (`GET /api/v1/qcli/permissions`), and limits the token to the ones you pick, in the server's order. Nothing chosen or Esc creates nothing; `--select` and `--permissions` cannot be combined.
- `token permissions` prints those permissions (group, name, description; host-application permissions marked `(host)`); `--all` (`-a`) lists every permission the server knows (needs `users:read`).
- `token list` marks host tokens with `(host)` after their scope.
- Needs servers 1.0.0-beta.29; against an older server both commands say so, and `token create --permissions=a,b` works as before. Custom backends opt in with `listPermissions`.

### Public API, docs and portal (server plugins)

- The servers gain three plugins (public-api, docs, portal) that publish a host's own REST API with `host` tokens, per-account quotas, usage per token, a public OpenAPI document, Swagger UI, markdown guides and a documentation site; see their READMEs and the AI guide's "Public API, docs and portal plugins" section. No web-cli package changes.

## v2.5.2

### `server add` knows servers it already has

- Adding a server the app already configures (the same URL, whatever the name) stops with `… is already configured by the app as '<name>'`.
- Adding a server that is already linked says `… is already linked as '<name>'` and links it again only when you confirm, replacing the old entry and its token (keeping its name when you give none). URLs are compared normalized (scheme and host case, a trailing slash).

### Data explorer shows the query the server ran

- When the server ran a query with a name quoted for its case (servers 1.0.0-beta.27 run `select * from Users` as `select * from "Users"` on PostgreSQL), `data-explorer` prints `Ran as: <query>` above the results.

## v2.5.1

### Panel scrolling on phones and over the panel chrome

- A finger drag over a terminal scrolls its scrollback and glides on after a swipe; the page behind no longer scrolls instead (xterm.js has no touch scrolling, so in the panel on a phone the page moved and the terminal never did). A tap still focuses the terminal and opens the keyboard; a scroll never opens it. Paused while a full-screen command runs. `CliEngineOptions.touchScroll: false` turns it off for hosts that scroll the terminal themselves.
- The mouse wheel over the panel header, icon strip and tab bar no longer scrolls the page; the tab bar and menus still scroll themselves.

## v2.5.0

### Job tags in `server jobs`

- `server jobs list --tag <tag>` (repeatable or comma-separated) lists only the jobs that have every tag, ignoring case. The tags go to the server as `?tag=`; the list is filtered in the CLI too, so a server without job tags lists nothing for a tag instead of every job.
- `list` shows a Tags column when a job has tags, `info` a Tags row, and `edit` asks for the tags (comma-separated, `-` clears them). Needs servers with job tags (the next server release).

### Server commands get the same help as web commands

- Server commands show their own documentation and examples in `help <command>`, keep their aliases, and are listed under their own module and icon. They need servers with command metadata (the next server release). Help names the server a command runs on. Commands from older servers look as before.
- `ICliCommandParameterDescriptor.allowedValues` (core) works for every command: help lists the values and Tab completes them after `--name ` and `--name=`. Server commands also refuse other values before sending, ignoring case.
- `ICliCommandParameterDescriptor.examples` (core): example values of a parameter, listed in help after its description (`e.g. Paris, New York`). Server commands get them from the servers' parameter `examples`.
- A server alias is added as a bare name only when no local command owns it. `node:<alias>` always works.

### Data explorer: read-only sources and export permission

- The `data-explorer` source list and header show `read-only` for sources the server marks read-only (servers from 1.0.0-beta.25 make every source read-only unless it sets `readOnly: false`).
- `\format json` and `\format csv` print `Export is not allowed on this source` when the server reports `canExport: false` for the user, and such a source starts in table output.
- Refused queries show the server's message (missing source permission, too many queries) instead of the HTTP status.
- A query that uses a masked column other than by its own name (`masked_column`) shows the server's message and the hint `Select masked columns by their own name, or use SELECT *`.

### Connect your own server: `server add`

- `server add [name] [url]` links a Node, .NET or Python server to the terminal in any app, kept across reloads. It checks the server (version, OS, shell), then links it by **browser approval** (the terminal prints and opens the server's `/qcli/admin/link?code=…` page; the user signs in, compares the code and approves; servers from 1.0.0-beta.25), a pasted **API token** (`--token` for scripts) or a **user and password** (an API token is created for the device and the session ends). `server edit <name> --url|--token`, `server remove <name>` and `server forget-all` change and unlink linked servers; `server list` has a Source column (`app` or `linked ••••abcd`).
- Tokens are kept apart from the server list, encrypted with AES-GCM by a non-extractable Web Crypto key in IndexedDB, never shown again, redacted from the command history (`--token ***`) and never put in WebSocket URLs. Hosts provide their own store (`ICliSecretStore_TOKEN`) for platform storage.
- Only https servers can be linked; http for localhost and private addresses after a confirmation, with a mixed-content warning. `CliOptions.userServers` turns linking off (`false`) or limits it to origins (`{ allowedOrigins }`); app servers cannot be removed, edited or replaced from the terminal.
- `CliServerManager.addServer` / `removeServer` connect and drop a server while the terminal runs.

## v2.4.2

### Stop the running command from the panel

- While a command runs, the panel's status shows a **Stop** button next to "running" (the compact side-position indicator stops it on a tap). It interrupts the command exactly as Ctrl+C does: a watch such as `events watch` ends, `Ctrl+C` is written and the prompt returns. Hosts on a phone browser had no way to send Ctrl+C; the Android app's `^C` key already did. Rendered by the Angular, React and Vue panels.
- `ICliExecutionContext.interrupt()` runs the same Ctrl+C path from code.

### The game plugins moved to their own repository

- `@qodalis/cli-2048`, `-minesweeper`, `-snake`, `-tetris`, `-wordle` and `-sudoku` are now built, tested and published from [qodalis-solutions/cli-games](https://github.com/qodalis-solutions/cli-games), with their history. The npm names, module exports and commands are unchanged; from 2.4.2 the games take `@qodalis/cli-core` as a peer dependency. The demos and the docs site install them from npm (`^2.4.2`). web-cli builds 34 plugins, so its builds and CI runs are shorter.

## v2.4.1

### Stop background services from the panel

- The panel's Background Services dropdown shows a **Stop** button on every running service. It stops the service the way `kill <pid>` does, the list updates in place and the dropdown stays open. On a phone, where there is no Ctrl+C, the services indicator opens the dropdown on a tap and the button is sized for touch. The button comes from the shared panel rows, so the Angular, React and Vue panels all have it.

### Fixes

- A skipped welcome banner (`once` or `daily` after the first time, `never`, or `welcome: false`) left two empty rows above the first prompt, and a shown banner started two rows down. The boot hid a spinner it had never shown, and the boot log replayed the clear-line control codes as output written during boot.

## v2.4.0

### Server events in the `events` command

- `events watch` and `events log` show the events of the connected servers next to the terminal's own: job runs, changes to users, groups, tokens and files, sign-ins and more. They match by the server's own type (`events watch job:*` follows the jobs of every server), and each line names the server and the time the server sent it, with the fields as `key=value`.
- `--server <name>` keeps one server's events, `--local` only the terminal's own. `server:*` still matches every server event.
- Server events stay wrapped in `server:event` on the bus, so a server's `user:*` or `session:*` events never reach plugins that listen for the terminal's own. Each server sends only the events the signed-in user may see (servers 1.0.0-beta.23).

### `server jobs`: max concurrent runs

- `server jobs info` shows a job's max concurrent runs and the runs going now (`2/3 running, 1 queued: <ids>`); `server jobs edit` asks for it (a whole number of at least 1). Servers 1.0.0-beta.23 run up to that many runs of a job at once; the overlap policy decides when they are all busy.
- Intervals and timeouts show as `30s`, `5m`, `1h` whatever form the server sends: Python sends spans such as `30s`, which `info`, `list` and `edit` showed as `30sms`.

## v2.3.0

### The `theme` command works with a host theme

- `theme apply`, `theme random`, `theme set` and `theme import` now work in a panel or terminal whose host sets a `theme`. In React the panel re-applied the host theme on every re-render, so the chosen theme was undone at the next status update.
- The host's theme is the default, and a theme the user applies wins over it: it is saved and restored on the next start, and the panel's header, tabs and menus take its colors. `theme reset` returns to the host's theme, which follows the host's light/dark setting again. Before, a host theme kept the saved theme from being restored.
- The panel picks up the user's saved theme as soon as the terminal opens; before, it waited until the terminal had connected to its servers.
- `theme` and `font-size` keep each terminal's own default. Both commands are shared by every terminal on a page, so `theme reset` and `font-size reset` could return to another terminal's theme or size. The `theme` command also repainted the background of every terminal on the page instead of only its own.

### A new look for the panel

- The header is one compact 48px bar: the terminal glyph sits on an accent tile, the status (run state, services, last command, servers, uptime) reads as one capsule, and the buttons are rounded squares; the close button turns red under the pointer.
- Tabs are chips: the active tab takes the terminal's background, and a tab's close button shows on the active tab and under the pointer. The `+` button is a plain icon button.
- The terminal has room to breathe: padding around the text, and xterm's black viewport no longer shows through it. The active pane is marked only when a tab is split.
- The panel has rounded corners on the side facing the page and a softer, deeper shadow; buttons and tabs show a focus ring for keyboard users.
- `--cli-panel-header-size` sets the header's height (its width when docked left or right); `--cli-panel-radius` defaults to 8px.

### A light theme that is easier on the eyes

- The `light` terminal theme and the light panel palette use a soft grey background (`#f7f8fa`) instead of pure white, slate text instead of near-black, and calmer colors; every color reads at 4.5:1 or more on the background, so yellow warnings and dim hints stay legible.

### Fixes

- The terminal no longer starts wider than its panel when a saved font size (`font-size set`) is restored: the terminal refits whenever its cells change size, also when a web font arrives late.
- React: the panel's `color-scheme` (light or dark scrollbars and form controls) is applied; React dropped the kebab-case style key with a warning.

## v2.2.0

### Panel themes: light, dark, auto and your own colors

- `theme` option on the panel (`CliPanelConfig.theme`) and on any terminal (`CliOptions.theme`): `'dark'` (default), `'light'`, `'auto'` (follows `prefers-color-scheme`, live), the name of a terminal theme (`'dracula'`, `'nord'`, ...; the panel's colors are derived from it) or a `CliPanelTheme`: a `base` palette with your own `colors` (background, header, border, text, secondary text, accent, hover, active, danger, shadow), `terminal` colors, `fontFamily` and corner `radius`. It styles the header, tabs, hide tab, dropdowns, context menu and every terminal in the panel.
- The host can change it at any time: a re-render (React), reactivity (Vue), a new `options` object (Angular) or `setTheme(theme)` on the panel ref (`ICliPanelRef.setTheme`) restyles the panel and its open terminals, so the panel follows an app's own light/dark setting. With a host theme, the theme saved with the `theme` command is not restored on start (the command still works for the session).
- New built-in terminal theme `light`, the counterpart of `default`; `CliEngine.setTheme(theme)` restyles one terminal.
- `resolvePanelTheme`, `derivePanelColors`, `CliPanelPalettes` and `colorSchemeOf` in `@qodalis/cli-core` for hosts that style other parts of the page to match.
- The default (dark) look is refreshed: the panel's background matches the terminal, quieter borders and secondary text. Every color, the chrome font (`--cli-panel-font`) and the corners (`--cli-panel-radius`) are CSS variables now, including the danger color and shadows; without a `theme` option, stylesheet overrides of the variables keep working.
- The context menu and the services/servers dropdowns, which render outside the panel, now take the panel's colors and font instead of staying dark.

### The panel on phones and tablets

- The panel resizes with touch: dragging the grip uses pointer events (it only listened to the mouse before), the grip is larger on touch screens and shows while the panel is open. Pane dividers work with touch too.
- With the on-screen keyboard open, the panel moves above it and fits the visible area (it follows `visualViewport`), so the prompt stays in view while typing. Before, browsers that open the keyboard over the page hid the bottom of the panel. In app WebViews that resize instead, the panel shrinks with the page.
- The panel is never taller than the space it has, and stays below the status bar of apps that draw under it (`safe-area-inset-top`).
- `--cli-panel-bottom-offset`: a host that docks the panel above its own bottom bar sets this variable (e.g. to the bar's height) instead of overriding `bottom`; the panel and its hide tab sit on the bar, move above the keyboard when it opens, and size to the space between. **Upgrading**: replace a `bottom` override of `.cli-panel-wrapper` / `.cli-panel-hide-tab` with the variable, or the panel can no longer avoid the keyboard.
- Up to 600px wide, the header shows only the run state next to the title, so the title is no longer squeezed by the other status items.
- A panel remounted with the same controller (React StrictMode) follows the viewport and the system color scheme again.

## v2.1.1

### The panel on phones and in apps that sign in

- A panel that starts hidden (`isHidden: true`) opens with its terminal on the first click of its tab; it used to open collapsed and needed a second click. A panel hidden after use still comes back the way it was.
- On screens up to 600px wide the panel header stays on one line: a long title ends in an ellipsis, the buttons are smaller and the position button is left out.
- The welcome banner wraps at words on a narrow terminal instead of breaking words at the edge, and the greeting typed after the prompt is cut to the line, so its backspaces no longer leave text behind on the next row.
- `welcome: { show: 'once' }` (and `'daily'`, `'never'`) works again: the default that `configure` stores, `'always'`, no longer overrides the host's option. A value chosen with `configure set system.welcomeMessage` still wins.
- A server that answers `/commands` with 401 or 403 before the app's sign-in has given the CLI a token is reported as "needs a sign-in" in the log, not as an unavailable server with a warning; its commands load once the users plugin reconnects with the token (`CliServerConnection.needsSignIn`).

## v2.1.0

### Your own name and icon on the CLI

- `branding` option (`CliBranding` in `@qodalis/cli-core`): the `name` and `icon` an application ships the CLI under (`{ name: 'RateBell CLI', icon: '/favicon.svg' }`). The name replaces "Web CLI" and the Qodalis CLI art in the welcome banner and the startup log, and "CLI" in the panel's header and hide tab (React, Vue, Angular); the icon (an image URL) replaces the panel's terminal glyph. The copyright line, the documentation link and `version` stay Qodalis CLI's; `version` adds the name as an `App` row. Without it nothing changes.

## v2.0.1

### Server WebSockets keep tokens out of URLs

- Server `headers` are no longer copied into WebSocket URLs as `_header_<name>` query parameters, where tokens ended up in access, proxy and CDN logs and in browser history. When no auth module handles the server, the client fetches a single-use ticket from `POST /api/v1/qcli/sessions/ws-ticket` with the headers and connects with `?ticket=`; a server without that endpoint gets an unauthenticated socket and a one-time console warning. Applies to server events, `ssh`, `server logs` and `server jobs` (`buildServerWebSocketUrl` in `@qodalis/cli-core`).
- **Upgrading**: a server that authorizes sockets from `_header_Authorization` (a shell token without the users plugin) needs `unsafeHeadersInWebSocketUrl: true` on its server entry. The option is deprecated; use the users plugin's tickets instead.

### Server commands hidden by local commands

- A server command whose name a local command or alias already has (the users module's `listusers`, alias `users`, hides a server `users`) is reported once: `Server command "users" from "ops" is hidden by local "listusers"; use "ops:users".` `server info <name>` lists the hidden commands, `help <command>` of the local command names them, and `CliServerManager.hiddenCommands` returns them.

### Paged server output

- Server tables can carry `page: { skip, take, total?, hasMore, truncated? }` (`CliServerTablePage` in `@qodalis/cli-core`). The terminal prints `Rows 51–100 of 1987 · next: <command> --skip 100` under a paged table, and a warning when the server cut a table from a command that does not page. Servers (Node, .NET, Python) add the `--skip` / `--take` convention, a paged table writer and a `maxTableRows` cap (default 200); see [Paging long results](https://cli.qodalis.com/docs/server-integration#paging).

## v2.0.0

The first stable release of the 2.0 line: the same packages as 2.0.0-rc.4. Upgrading from 1.x: see [Upgrading to 2.0](https://cli.qodalis.com/docs/migrations/v2). The sections below list every change since 1.0.39.

- **Framework-agnostic engine**: `@qodalis/cli` runs the terminal in any page (`CliEngine`); `@qodalis/angular-cli`, `@qodalis/react-cli` and `@qodalis/vue-cli` wrap it with a terminal and a collapsible panel, and `@qodalis/electron-cli` adds native dialogs, clipboard and file transfer.
- **Modules**: commands are registered through `ICliModule` (the `modules` input/prop, `resolveCliModuleProvider()` or `engine.registerModule()`), with lifecycle hooks, dependencies, configuration and translations; the deprecated processor-only APIs are gone.
- **Plugins**: 40 plugins as framework-free packages, among them a virtual file system with `nano`, users with groups, permissions and audit, a data explorer, server logs and jobs, games and 10 languages.
- **Servers**: Node, .NET and Python servers run commands remotely, stream output and shells, and expose an MCP endpoint and API tokens; `@qodalis/mcp-cli` connects Claude Code to a server and helps build plugins.
- **Touch screens**: full-screen commands declare their keys (`controls`) so phone apps show them as buttons.
- **Tooling and docs**: `@qodalis/create-cli-plugin`, a docs site with a playground, `llms.txt` for AI assistants and runnable starters for Angular, React, Vue and vanilla TypeScript.

## v2.0.0-rc.4

Keys for touch screens, tab completion after flag values, and a session lifetime option for local users.

### Command controls for touch screens

- `ICliCommandProcessor.controls` (`ICliCommandControls` in `@qodalis/cli-core`): the keys a full-screen command reads, each with a label, the data it sends to `onData`, its usual key and a description, plus whether the command reads typed text (`textInput`), what a tap sends (`tap`) and whether swipes send arrows (`swipe`). Hosts on touch screens show them as buttons; `CliKeyData` has the common key sequences and `ctrl(letter)`.
- Declared by every full-screen command: `nano` (Save, Exit, Find, Cut, Paste, Help, navigation), `htop`, `ssh`, `data-explorer`, `stopwatch` and its `timer`, and the games (tetris, snake, 2048, minesweeper, sudoku, wordle).

### Users (`@qodalis/cli-users`)

- `maxSessionLifetime` (local mode): how long a session lasts before signing in again, in ms; `0` keeps it until sign-out (default 12 hours, as before). Apps on a personal device, such as the phone app, can keep their owner signed in.

### Docs

- The privacy policy covers the phone app's local user account (stored on the device, password as a salted hash) and how to delete it (`#delete-account`), and lists its install-time permissions.
- The AI guide documents `controls` for full-screen commands.

### CLI engine (`@qodalis/cli`)

- Tab completion reads a line the way the executor does: the value of a flag (`--sides 6`, `-s 6`) is not taken for a sub-command, so `dice roll --sides 6 --` completes the flags of `dice roll` (the parent command's flags included) and `dice --seed 42 r` completes its sub-commands; both found nothing before. A flag's value is not completed with sub-command names.

## v2.0.0-rc.3

Dependency cleanup and build fixes; no changes to the packages' APIs.

- Unused dependencies removed: `@microsoft/signalr`, `@xterm/addon-webgl` and `@nx/js` from the workspace, and the Vite template ESLint packages from the React demos. `eslint-plugin-react-hooks` is declared where the ESLint config imports it.
- Electron 45 for `@qodalis/electron-cli` development and the Electron demo (the package still accepts `electron` >= 28); sass 1.106, concurrently 10.
- Builds: specs wait for the builds of the packages they import, and every app declares the `@qodalis` packages it imports, so building only affected projects (as CI does) no longer misses them. A files spec that depended on the order of the other specs is deterministic.

## v2.0.0-rc.2

Second release candidate: fixes found while testing rc.1, plugin-development help for AI assistants, and rewritten READMEs. No API removals.

### CLI engine (`@qodalis/cli`)

- `--flag value` works on sub-commands and on commands that take no value: `dice roll --sides 6` ran as "Command not found: dice roll 6", since the value was read as a sub-command (only `--sides=6` worked). Flags of the parent command are read on its sub-commands too (`dice --seed 5 roll`). A word after a flag that takes a value is now always that flag's value.

### Plugins

- `@qodalis/cli-password-generator`: passwords are drawn with `crypto.getRandomValues` (was `Math.random()`), without modulo bias.
- `@qodalis/cli-string`: `includes`, `startsWith` and `endsWith` fail with "--find is required" instead of matching the empty string; piped data that is not text (e.g. the array from `csv to-json`) is used as JSON instead of failing with "toUpperCase is not a function".
- `@qodalis/cli-encode`: `rot --shift=0` leaves the text unchanged (it fell back to 13).
- `@qodalis/cli-scp` and `upload` (`@qodalis/cli-files`): without a file transfer service they say so instead of throwing.

### Plugin scaffolding (`@qodalis/create-cli-plugin`)

- Standalone plugins depend on `@qodalis/cli-core` of the same version (was `^0.0.16`), install with pnpm 12 (a `pnpm-workspace.yaml` allows esbuild's build script), and publish their build: `main`/`module`/`types`/`umd` point into `dist/`, which is published (`files`). The UMD bundle is `umd/index.global.js`, as `package.json` says.
- Monorepo plugins are registered in `angular.json`, so `nx test <plugin>` runs, with the path alias `./dist/<name>`.
- Standalone plugins get an `AGENTS.md` for AI coding assistants; `--version` prints the package version.
- `@inquirer/prompts` 8.

### Build plugins with AI

- **llms.txt** and **llms-full.txt** at https://cli.qodalis.com: a plugin development reference for AI assistants (web plugins; Node, .NET and Python server plugins; recipes), generated from `docs/ai/*.md` at docs build time.
- Docs page **Build plugins with AI** (`/docs/ai-plugin-development`): the developer tools of `@qodalis/mcp-cli` 0.2 (docs search, API declarations, plugin scaffolding, prompts; no server needed), `llms.txt` and `AGENTS.md`.
- `AGENTS.md` in the repository for AI coding agents.

### Docs and READMEs

- The README links the runnable starters for Angular, React, Vue and vanilla TypeScript (StackBlitz, CodeSandbox, Gitpod).
- Every README rewritten against the current API: the root README (also the npm page of core, cli and the framework wrappers), the core packages, `create-cli-plugin`, all 40 plugins (16 had none, including the language packs) and a new one for `@qodalis/electron-cli`. Wrong commands fixed on the way (`server jobs`, `server logs`, `md`). `DEVELOPER.md` brought up to date.
- Docs: Encode plugin page; the Create a Plugin page lists the right build output (`dist/public-api.*`); `nano` is shown as the core command it is.

### Packaging and dependencies

- `@qodalis/electron-cli` is published to npm (its build was never copied into `dist/` for publishing).
- Security advisories closed: `electron` 44.9.1; overrides for `fast-uri` (>= 3.1.9), `serialize-javascript` (>= 7.1.3) and `body-parser` (1.20.9 / 2.4.0). `pnpm audit`: no known vulnerabilities.
- Nx 24.0.1, ng-packagr 22.2.5, jasmine-core 5.13; Dependabot skips `@types/node` majors (types follow the Node 22 runtime).

## v2.0.0-rc.1

Release candidate for 2.0.0: the API is frozen, only fixes go in until 2.0.0. Upgrading from 1.x or an earlier beta: see [Upgrading to 2.0](https://cli.qodalis.com/docs/migrations/v2).

### Breaking: deprecated APIs removed

- `@qodalis/cli-core`: `ICliUmdModule` (use `ICliModule`) and `bootUmdModule()` (use `bootCliModule()`; `window.cliCore.bootUmdModule` is gone too).
- `@qodalis/cli`: `CliEngine.registerProcessor()` / `registerProcessors()` (wrap the processors in a module and use `registerModule()`), `NumberInputOptions` (use `CliNumberOptions` from core), `CLi_Name_Art` (use `getCliNameArt(cols)`), and `processors` in `CliHostConfig` / `createCliEngine()`.
- `@qodalis/angular-cli`: `resolveCommandProcessorProvider()` (use `resolveCliModuleProvider()`), `CliCommandProcessor_TOKEN` (use `CliModule_TOKEN`), and the `processors` input of `<cli>` and `<cli-panel>`. `resolveCliModuleProvider()` now only provides the module; its processors are no longer also provided one by one.
- `@qodalis/react-cli` and `@qodalis/vue-cli`: the `processors` prop of `Cli`, `CliPanel`, `CliProvider` and `CliConfigProvider` (use `modules`).
- `CliEngine.registerService()` stays (no longer deprecated): it registers a service before any module boots, as the framework wrappers do.

### Docs site

- New page **Upgrading to 2.0** (`/docs/migrations/v2`): packages, registering commands through modules in each framework, every removed or renamed API with its replacement, and the server versions to use.
- READMEs register commands through modules and use the `welcome` option (they still showed `registerProcessors()`, the `processors` prop and the removed `welcomeMessage` option).

### Dependencies

- ESLint 10, ngx-translate 18 (the docs app uses `provideTranslateService` and the standalone pipe), xterm.js updates, Nx and Angular updates, commander 15.
- Overrides for open advisories: `dompurify` >= 3.4.17, and the `vite` of `@angular/build` ^8.3.3.
- `@qodalis/cli-core` specs run with the esbuild Karma builder.

## v2.0.0-beta.21

### Docs site

- **Playground** (`/docs/playground`): write a command processor or module in TypeScript in a Monaco editor (autocomplete and type errors from the real `@qodalis/cli-core` types) and the terminal next to it is rebuilt with your code after every change, then runs the commands you list. The page uses the full window width, and the editor keeps the keyboard while the terminal is rebuilt. Five starting points (a command, sub-commands, prompts, progress and cancelling, a module); code is kept in the browser and **Copy link** shares it in the URL. Runnable TypeScript examples in the docs get a **Playground** button that opens them there, with their missing `@qodalis/cli-core` imports added. The editor is loaded only on that page: other pages are unchanged.
- Code examples keep their own indentation (the beta.18 template migration had re-indented 97 of them); CI checks it (`tools/check-docs-code-blocks.js`).
- The `GreetProcessor` example on Command Processors works as written: it sets `acceptsRawInput` (without it `greet Ada` is "Command not found") and gives its parameter a `type`.

### CLI engine (`@qodalis/cli`)

- `CliEngine` option `welcome`: `false` starts with just the prompt, without the banner and the animated greeting (`start()` no longer waits about 4 seconds for the greeting to type out); an object configures the banner like `welcomeModule.configure()`.
- `CliEngine` option `autoFocus`: `false` leaves the keyboard where it is when the terminal starts (it always focused itself).

## v2.0.0-beta.20

### Users (`@qodalis/cli-users`)

- **`su` works like Unix: sessions nest.** `su bob` keeps your session open and switches to bob; `exit` (new, the same command as `logout`) ends bob's session and returns to you, with any number of levels. `login` still replaces every session (like `exec login`). The stack survives a reload, sessions under the current one are kept alive while you work, and ones that ended meanwhile (expired, kicked) are skipped on `exit`. Works in local mode and against the .NET, Node and Python servers, with no server changes.
- `su -c "<command>" <user>` runs one command as the user, switches back and exits with that command's status. `su - <user>` is accepted.
- `exit` and `logout` while signed out say `not logged in` instead of `login required`.

### CLI engine (`@qodalis/cli`)

- **Command history is per user**, like `~/.bash_history`: each signed-in user has their own, and `su`/`exit` switch to it. While nobody is signed in, and always without the users module, the shared history is used as before. The first user to sign in after upgrading takes over the existing history.
- **Line editing keys:** Home/End and Ctrl+A/E move to the start/end of the line, Ctrl+U and Ctrl+K cut to the start/end, Ctrl+W and Alt+Backspace cut the previous word, Ctrl+Y pastes the last cut, Delete and Ctrl+D delete the character under the cursor. They work at the prompt and in `readLine` prompts. Home, End, PageUp and other function keys no longer insert their escape sequences as text.
- `CliTestHarness`: `context.userSession` is live, so commands run by a command (`su -c`) see session changes, as in the engine.

### Files (`@qodalis/cli-files`)

- The saved current directory and home are only the signed-out ones: a signed-in user's directory is no longer left behind for whoever uses the browser next (or for an app without the users module).

## v2.0.0-beta.19

### CLI engine (`@qodalis/cli`)

- **Switching to a language pack installed at runtime works.** After `pkg add @qodalis/cli-lang-de`, `configure set system.language de` was refused ("Valid options: en"): the language choices were only refreshed by the interactive `configure` menu. They now come from the loaded language packs on every `configure` command; the choice applies at once and is kept after a reload.
- The descriptions of `--help`, `--version` and `--context` in help pages are translated (all 10 language packs).

### Docs site

- **Moving between plugin pages updates the page.** Going from one plugin to another (users → todo) changed the heading but kept the previous plugin's code blocks and try-it terminal. The browser tab title also follows in-app navigation (it kept the first page's title).
- Language packs: how to install one in a running terminal and switch to it (`pkg add @qodalis/cli-lang-es`, `configure set system.language es`), on the Language Packs page and on each language pack's page.

## v2.0.0-beta.18

### Repository

- ESLint works again: migrated to the ESLint 9 flat config (`eslint.config.mjs`), every project gets a `lint` target through `@nx/eslint`, and CI lints affected projects. Fixed the handful of real findings (`prefer-const`, useless regex escapes, `Function` types) and added `CONTRIBUTING.md`, `SECURITY.md`, a code of conduct, a PR template, Dependabot and `CODEOWNERS`.

### CLI engine (`@qodalis/cli`)

- **Typing ahead works.** Keys typed while a command is still running are held and replayed at the next prompt, in order, including Enter. They used to be echoed into the command's output and appended to the line just submitted (`/$ echo hi` then `help` showed `/$ echo hihelp`). Ctrl+C and Esc discard them, and they are dropped when the command takes over the terminal (games, `nano`).
- **Up arrow recalls the command you just ran.** After running a command, Up skipped it and showed the one before (and did nothing after the very first command).
- **Boot report.** While the CLI starts, the terminal lists each step (terminal and services, each server, each installed package, each module with its command count and setup time) with a thin progress bar and percentage below it. When boot completes the report is cleared and the regular terminal takes over; warnings and errors stay on screen, first-run setup prompts are cleared with the report. Keys typed while booting are kept and replayed at the first prompt. Configure it with `boot: { showLogs, keepLogs, slowStepMs }` in the options, or per user with `configure set system.bootLogs false` (shows the previous spinner). Plugins can add steps through the `CliBootLog_TOKEN` service.
- **Event bus.** Each terminal has a publish/subscribe bus (`context.events`, or the `ICliEventBus_TOKEN` service) that the system, plugins and commands use to talk to each other without importing each other. `on` / `once` / `events$` take an exact type, a namespace (`package:*`) or `*`, and are typed from `CliEventMap` (plugins add their events with declaration merging), with an explicit type (`on<T>()`), or untyped. Built-in events: `boot:completed`, `command:executed`, `module:loaded` / `module:unloaded`, `package:installed` / `package:updated` / `package:removed`, `server:connected` / `server:unavailable` / `server:disconnected` / `server:event`, `service:*` (background services), `config:changed` / `config:reset` and `session:changed`. Events are kept in memory only: the last 200 are available with `history()`, nothing is persisted. A failing handler is logged and never affects the emitter. The new `events` command watches (`events watch [pattern]`), lists (`events log`) and emits (`events emit <type> [json]`, permission `system:events`) events. The panel's status indicators now refresh on server and command events instead of waiting for the next poll.
- **`server` commands are easier to use.**
  - `server` alone shows the servers instead of a usage line; every sub-command has a help page with examples (`help server status`), and `ssh` too.
  - `server list` shows status with ● / ○, server version, API version, number of commands and shell access. `server status` without a name pings every server at once with the round-trip time; with a name it shows versions, OS, shell and streaming, and for an unreachable server what to check (running, URL, CORS origin, VPN or firewall).
  - New `server commands [name]`: the commands each server provides, with the name to type (`node:echo` when a local command has the same name) and which ones several servers share.
  - `server reconnect` without a name retries every unreachable server (`--all`: every server). `server default` is remembered across reloads and explains what it is for.
  - Aliases: `servers` / `srv`, `server ls`, `server ping` / `server info`, `server cmds`, `server rc` / `server connect`, `server use`, and `shell` for `ssh`. Server names are case-insensitive, and a mistyped name gets a suggestion (`Did you mean 'node'?`); tab completion covers the aliases.
  - `ssh` says why it cannot connect: unknown server, server unreachable, or shell not enabled on it (instead of "No servers with shell access are available"). Errors no longer end with "Process exited with code 1".
- **Saved state is no longer lost.**
  - `snippet save` after a reload replaced every saved snippet: the store was saved without being loaded first. Every command's store is now loaded before the command first runs (and at boot for commands with a `stateConfiguration`), and saving loads it first if needed.
  - Saved state is merged over `initialState`, so keys added in a later version are present for existing users. A store first read without defaults (the `configure` store, read by the boot report) gets its command's defaults when the command registers.
  - `getState()` returns a copy, as documented; `persist()` does nothing without storage instead of throwing.
- **State across terminals and tabs.** A store is still one saved state per browser, now safe to share: a save writes the keys this terminal changed (or changed in place), merged into what is saved under a cross-tab lock, so terminals changing different keys never overwrite each other; other terminals and tabs apply saved changes right away (`syncAcrossTabs`, on by default). New `scope: 'session'` for state that belongs to one terminal and is never saved.
- **State options:** `autoPersist` (save after every change), `version` + `migrate` (convert older saved state), `reload()`.
- **Atomic state changes.** `state.update(state => changes)` reads the latest saved state, applies the change and saves it under the cross-tab lock, so two tabs adding to the same list both keep their item. `todo`, `snippet`, `cron` and `alias` / `unalias` use it (adding a todo in two tabs at once used to lose one).
- **Per-user state.** New `scope: 'user'`: the store is saved separately for each user signed in to the terminal (users plugin) and switches when the user changes (`session:changed`). Signed out, it is shared like a global store.
- **Theme and font size follow other tabs.** `theme apply` and `font-size set` in one tab or terminal now change the others right away.
- **Unloading a plugin that adds sub-commands to another command** (`extendsProcessor`) removes only the sub-commands it added; the command itself stays. It used to remove the whole command, or nothing.
- **No more "Process exited with code 1" after an error message.** The line is shown only when a command fails without printing an error.
- **Help pages.** Over 40 more commands have a help page with usage and examples (`help grep`, `help cron`, `help server jobs stop`, …). On narrow terminals (phones) descriptions in `help` wrap at word boundaries instead of mid-word, and boxes (`writeBox`) wrap their content. The help helpers (`writeUsage`, `writeExamples`, `writeWrapped`, `writeHint`) are exported from `@qodalis/cli-core` for plugins.
- **Quotes and combined flags on the command line.** A quoted argument stays one argument (`grep "hello world" notes.txt`), keeps its spacing, and flags inside quotes are text (`echo "a --b"`). Values given after a flag lose their quotes (`find --name "my file.txt"`, `sort -t ','`). Short flags can be combined (`rm -rf dir`, `ls -la`) when each letter is a flag of the command.
- **Pipes and redirects show only the final output.** In `cat f | grep x` only grep's output appears, and `echo hi > f` prints nothing, as in a shell (every stage used to print). Errors and warnings of every stage are still shown. Tables, lists and key-value output are passed down a pipe as text, so `server list | grep node` works. A lone `-` is kept as an operand (`paste - b.txt`), `-n5` / `-f2` work like `-n 5`, and redirect targets can be quoted (`> "my dir/f.txt"`).
- **Cross-tab sync no longer loses a change.** A sync message from another tab that arrived late, or while this tab was saving, replaced the newer value in memory (saved data was right; the tab showed an old value until reloaded). Stores now read the saved state when another tab saves, and only this terminal's own edits count as unsaved.
- **Variables for the terminal, the user and everyone.** `NAME=value` is for this terminal only (as in a shell; it used to be saved), `export NAME=value` is saved for the signed-in user, and the new `export --global NAME=value` is shared by every user (permission `system:env:global` with the users plugin; admins have it). The terminal's value wins over the user's, the user's over the shared one. `export NAME` saves a terminal variable, `unset --global` removes a shared one, and `env` shows where each value comes from. Saving applies each change to the latest saved variables under the cross-tab lock: two tabs, or two users in two tabs, used to overwrite each other's variables. `CliEnvironment.onChange` now receives one change at a time (`applyEnvironmentChange` applies it).
- **Scripts with control flow.** `sh`, `source` and `./script.sh` support `if` / `elif` / `else`, `for … in`, `while`, `until`, `break` / `continue`, `exit`, `;` on one line and `\` line continuation, with syntax errors reported by line (`sh: line 4: syntax error: expected 'fi'`). New `test` / `[ … ]` (strings, numbers, `-e` / `-f` / `-d` paths), `true` (`:`) and `false`. Ctrl+C stops a script; a `while` stops after 10000 rounds. `grep` exits 1 when nothing matches (2 on errors) and has `-q`, so `if grep -q …` works.
- **Loops and conditions at the prompt.** A line starting with `if`, `for`, `while` or `until` runs like a one-line script (`for f in *.md; do wc -l $f; done`); a failing command does not stop the loop, as in an interactive shell.
- **`eval` gets the line as typed** (`literalInput` in a processor's metadata): `>`, `|`, `&&`, `$` and wildcards in its code are no longer treated as shell syntax.
- **Command substitution.** `$(command)` and backticks are replaced by the command's output (`echo "Today is $(date)"`, `COUNT=$(cat log | wc -l)`), nested too; not inside single quotes.
- **Brace expansion and `**`.** `touch app.{ts,html}`, `mkdir day{1..7}`, `{a..e}`, `{01..10}`, `{0..20..5}`; `cat **/*.md` matches at any depth (not inside dot folders).
- **Backslash escapes.** Outside quotes a backslash keeps the next character (`cat my\ notes.txt`, `echo \$HOME`); inside double quotes it escapes `"`, `\`, `$` and `` ` ``; operators after a backslash are text (`a\|b`).
- **Fixes found while moving commands to shell-split arguments:** `alias ll="ls -la"` works (it never reached the command); `history search <text>` searches (the query was always empty); `theme set` / `theme random` read their argument; `localStorage get` / `remove` read the right key and keep its case; `guid compare` / `validate` accept UUIDs containing `d`, `i`, `n`, `r` or `u` (they were stripped); `users adduser "carol"`, `snippet run k="a b"`, `events emit type '{"a":1}'` and `csv` / `chart` with quoted fields work. Unquoted extra spaces are collapsed as in a shell (`string length a   b` counts `a b`); quoted text keeps them. Core exports `unquoteRawArgument` for code and JSON arguments.
- **Commands get their arguments split like a shell:** `command.positionals` (`cat "a b.txt" c` gives `['a b.txt', 'c']`), so commands no longer each strip quotes their own way. Core exports `splitShellWords`, `joinShellWords` and `quoteShellWord`. The servers accept `positionals` too.
- **Wildcards.** With the files plugin, `*`, `?` and `[...]` in unquoted arguments become the matching paths (`rm *.log`, `cat docs/*.md`, `ls */`), as in a shell: dot files only for a pattern starting with `.`, a pattern without matches is kept as typed, quoted patterns are never expanded.
- **Variables and quotes.** `$VAR` is not expanded inside single quotes, and an apostrophe inside double quotes or without a pair (`echo "it's $HOME"`, `echo it's $USER`) no longer stops the expansion of the rest of the line.
- **`echo` prints its arguments like a shell:** `echo "a" "b"` prints `a b` (was `a" "b`), and words that look like flags are printed (`echo hello --world`, or a variable holding `--x`); they used to disappear. The servers' `echo` behaves the same.
- **Tab completion with spaces.** Paths with spaces are completed in quotes (`cat my` + Tab gives `cat "my notes.txt"`), also inside a quote already typed; path completion covers every file command (`sort`, `cut`, `du`, `sed`, …).
- Redirect errors name the target: `> /nope/f.txt: No such file or directory` (was `> failed: touch: /nope: ...`).
- An unreachable server is detected with one request instead of two, and logs one warning instead of two.
- `CliTestHarness` runs the processors' `initialize()` before the first `execute()`, links sub-commands to their command and gives each processor its own state store, as the engine does.
- **Redirects write whole lines.** `echo one > f.txt; echo two >> f.txt` gives two lines (it gave `onetwo`).
- **A server that stops is shown as disconnected at once** (`server:disconnected`, panel status, `server list`), instead of after about 30 seconds of event-socket retries.
- `diff` compares piped input: `echo "a" | diff --b "b"`.
- **`events` respects permissions.** `events log` and `events watch` show `user:*` events only to those with `audit:read`, and those events no longer carry the user's email or extra data. `events emit` refuses the system's own namespaces (`boot`, `command`, `config`, `module`, `package`, `server`, `service`, `session`, `user`), so `session:changed` can no longer be faked from the terminal.
- `isExecuting` no longer stays on when a nested command (a script or `$(…)`) finishes before the outer one.
- Translations for the `server`, `ssh` and `events` commands in all 10 language packs.
- **Services (DI):**
  - Unloading a module (`pkg remove`, `pkg update`) now removes everything it registered: its guards and permissions at once (a removed plugin's guards used to keep running, and ran twice after `pkg update`), then calls its `onDestroy` (it was only called when the whole terminal was destroyed), then removes its services. An overridden service becomes the previous one again. The users plugin also removes the services it registers at runtime.
  - `useClass` / `useFactory` providers are created on first use, so their `deps` can be registered after them; dependency cycles are reported.
  - Typed tokens: `createCliToken<T>(name)` makes `services.get(TOKEN)` typed without a type argument; the built-in tokens are typed. Plain string tokens still work.
  - `services.remove(token, provider?)`; created services with a `dispose()` method are disposed when the terminal is destroyed.
- **Boot completion is observable.** `CliEngine.isBooted` and `CliEngine.booted` (a promise), and `context.isBooted` for commands and plugins. Plugins loaded from scripts (`pkg`) are part of boot: the engine waits for them, setup prompts included (`CliModuleRegistry.whenIdle()`).
- **The greeting comes last.** The animated greeting is its own module and runs after every other `onAfterBoot` hook, so it no longer writes over setup or sign-in prompts, and stops by itself if other output appears.
- **Duplicated terminals look like the original.** Restoring a snapshot clears the terminal first; warnings printed by the new terminal's own boot no longer pile up above the restored screen.
- If boot fails, the error stays on screen and the terminal remains usable. `CliEngine.start()` is split into named phases and module boot into steps.
- **Typing right after the page loads works.** Keys typed while the welcome greeting animated (about 3 seconds) were silently dropped; typing now stops the greeting and is handled normally (`ICliTextAnimator.cancel()`).
- **Installing a plugin with a setup step no longer freezes the terminal.** After `pkg add users` finished its account setup, a spinner kept running and blocked all input; the boot spinner is now restored only when it was showing.
- **Sub-command aliases receive their value.** `pkg rm guid` (and any aliased sub-command that takes a value) failed with "Value required" because only the full command name was stripped from the input.
- **`pkg` command:**
  - `pkg remove` really unloads the plugin's commands, and `pkg update` loads the new version without a page reload. Both used to keep the old commands until the page was reloaded. Modules can now be unregistered through `CliModuleRegistry.unregister()` / `onModuleUnregister()`.
  - New aliases: `pkg rm` / `pkg uninstall`, `pkg install`, `pkg list`. `pkg add guid@<version>` installs a specific version.
  - `pkg check`, `pkg update` and `pkg browse` compare versions with semver including prerelease tags, so `2.0.0-beta.9` is older than `2.0.0-beta.18` and a newer installed version is never offered as an "update". `pkg update` with no name prints an updated / up-to-date / failed summary instead of always "All packages updated".
  - `pkg browse` probes all 40 official plugins (was 12) in parallel; `pkg check` checks packages in parallel; `pkg versions` uses the configured registry sources (e.g. Verdaccio) instead of always npmjs.org.
  - `pkg browse` no longer lists server packages (`@qodalis/cli-server-*`, the dashboard, the core library), which cannot be installed in the browser. Removing a plugin with protected commands (the users plugin) says that they disappear after a reload. Clearer errors for removing an uninstalled package and for unknown packages in `pkg versions`.
  - Extra spaces between names no longer produce an empty package name; help text columns are aligned. The processor is split into an installer, a search module and help helpers.

### Users (`@qodalis/cli-users`)

- User events (sign-in, sign-out, user and group changes) are also published on the event bus as `user:<type>` (`user:login`, `user:logout`, …), so other plugins can react without depending on the users plugin.

### Plugins

- **Typed tokens:** `IFileSystemService_TOKEN` (files), `IScpTransferService_TOKEN` (scp), `CliUsersModuleConfig_TOKEN` and `CliApiTokensService_TOKEN` (users) are created with `createCliToken`, so `services.get()` returns the right type.
- **Files** (`@qodalis/cli-files`), closer to Unix:
  - `cut -f 2` works (a plain number used to fail); `mv dir dir/sub` is refused instead of losing the directory; `echo "a > b"` prints the text instead of writing a file named `b`; `rmdir` removes directories (it always failed).
  - Quoted paths and patterns work everywhere (`cat "my file.txt"`, `grep "two words"`); combined flags (`rm -rf`, `ls -lah`, `cp -rf`, `grep -in`).
  - `tr` and `tee` read only piped input, as in Unix (`cat f | tr a-z A-Z`); a file operand is an error instead of being read.
  - `cat`, `rm`, `mkdir` (`-p`), `touch` and `rmdir` take several paths; `cat` and `paste` read piped input; `sort` sorts several files together; `du` defaults to the current directory; `cp` and `mv` take several sources into a directory.
  - `wc -l` counts lines like Unix (a final newline is not an extra line); `head` / `tail` no longer print a blank last line, `tail -n 0` prints nothing.
  - `find`: `--maxdepth` counts from the start path (0 = the path itself), `--name` is case-sensitive, new `--iname`.
  - `sed`: `-n` and `p`, `&` and `\1`…`\9` in replacements, `-E`, several `-e`, `;`-separated commands, address ranges, `!`, `q`; `$` is the real last line.
  - `awk` accepts an unquoted program (`awk {print $1} file`) and several files. `xargs` passes the inner command's flags (`xargs rm -r`). `tee` writes whole lines and passes its input through. `tr` never reads a set as a file name with piped input, and supports `\n`, `\t`, `-d` and `-s` together.
  - `xargs` quotes each input item, so items containing spaces, `;` or `*` are passed as one argument instead of becoming new commands or wildcards. `mv a a` is refused as the same file (it could delete a neighbouring entry). `echo a \> f` prints `a > f` instead of writing a file. `ls | wc -l` counts the entries (piped `ls` gives one name per line).
  - Every file command has a help page.
- **Markdown** (`@qodalis/cli-markdown`): `md "# Title"` renders (it was "Command not found"); `\n` makes new lines; piped input is rendered.
- **Todo:** `todo add "buy milk"` stores the text without the quotes.
- **Server jobs** (`@qodalis/cli-server-jobs`):
  - With several servers, actions (`trigger`, `pause`, `resume`, `stop`, `cancel`) and `info` / `history` / `logs` apply to every server that has the job (they stopped at the first), with a note naming the servers; `edit` asks for `--server` when the job is on several. A job found on none of them is reported instead of printing nothing.
  - `watch` stops on Ctrl+C and when the servers close the connection, and cleans up its subscriptions (it never ended). `edit` can be cancelled at every prompt, and nothing is sent.
  - `server jobs stop` says "stopped" (was "stoped"); usage messages say `server jobs …`. Help pages for every sub-command.
- Tests for server jobs, 2048, minesweeper, snake, tetris and wordle.

### Docs site

- State Management: `update()` and `scope: 'user'`. Services: the typed plugin tokens.
- New "Command Line" page under Core Concepts: quotes, flags, pipes and redirects, `&&` / `||` / `;`, variables, wildcards and tab completion.
- The Command Line page covers backslashes, command substitution, brace expansion and `**`, and scripts, and is translated into every language of the docs site.
- The markdown plugin is loaded in the React, Vue, Angular and vanilla demos.

- New "Using servers from the terminal" section on the Server Integration page (configuration, running remote commands, all `server` commands and aliases, troubleshooting); the Built-in Commands page lists the server commands.
- New "Event Bus" and "Services (DI)" pages under Core Concepts. The State Management page described storage that did not exist (`localStorage`, saving on every `updateState`); it now covers the options, several terminals and migrations.

### Angular (`@qodalis/angular-cli`)

- **Requires Angular 22 or later** (was 16.2). The package is built with Angular 22.2; Angular 19 is out of support and its security fixes (XSS sanitization bypasses, `HttpTransferCache` leaks, i18n XSS, router DoS) only ship for 20.3+, 21.2+ and 22.x.
- The panel works in zoneless apps, Angular's default since v21, as well as with zone.js. Its templates use the built-in `@if`/`@for` control flow.

### Security and tooling

- Patched every open Dependabot alert: the lockfile was regenerated, Electron moved from 35 to 44 (`@qodalis/electron-cli` and the desktop demo), Vite to 7.3.7, and `undici` under Nx and `uuid` under sockjs are overridden to their patched releases. Two stale npm lockfiles were removed.
- TypeScript 6.0, tsup 9 and TypeDoc 0.28 across the monorepo. tsconfig no longer uses the options TypeScript 6 deprecates (`baseUrl`, `downlevelIteration`, `node10` resolution): path mappings are relative and modules resolve with `bundler`.
- The Angular demo and the docs site run zoneless and no longer load zone.js.
- `nx serve demo-angular` and `nx serve docs` work again: an open-ended `path-to-regexp` override pulled version 8 into Express 4 (`pathRegexp is not a function`).
- Plugins created with `create-cli-plugin` point `umd`/`unpkg` at `umd/index.global.js`, the file the build actually writes (was `umd/index.js`).
- `@qodalis/cli-encode` and `@qodalis/cli-data-explorer` can be installed with `pkg add` again: their `unpkg` entry pointed at a file their build did not produce.
- The Electron demo starts again: tsup 9 writes `.cjs` files in an ESM package, and the demo now points at them. It also uses the mobile app's icon.

### Bundle size

- The docs site and the Angular demo load the language packs and the demo's plugins on demand: the docs' initial bundle went from 3.2 MB to 2.3 MB, the Angular demo's from 2.0 MB to 1.5 MB.

### Breaking changes

- `ICliStateStore.update()` is required: a custom state store must implement it.
- `grep` exits with status 1 when nothing matches (scripts and `&&` chains see it as a failure, as in Unix).
- `tr` and `tee` read only piped input; a file operand is an error.
- `sh` / `source` need the engine's script runner service (`ICliScriptRunner_TOKEN`), registered by `@qodalis/cli` 2.0.0-beta.18 or later.
- `NAME=value` sets a variable for this terminal only; use `export NAME=value` to save it.

### Panel (`@qodalis/cli`, `@qodalis/react-cli`, `@qodalis/vue-cli`, `@qodalis/angular-cli`)

- **One panel implementation for all three frameworks.** Tabs, split panes, collapse/hide/maximize, position, drag resizing, menus, theme sync and the status bar now live in a framework-agnostic `CliPanelController` in `@qodalis/cli`, with shared icons, class names, labels and status/dropdown models. The React, Vue and Angular `CliPanel` components only render it, with unchanged props, events and `ICliPanelRef` methods.
- **Same features everywhere.** Angular gains the server-connections dropdown; React and Vue gain Escape to close menus or cancel a rename, and select the tab title when renaming. Double-clicking a tab to rename it no longer loses focus to the terminal. Tab dots show each tab's own activity in every framework (React and Vue only tracked the active tab).
- **Angular uses the shared `cli-panel.css`.** The private `collapsable-content` component and its stylesheets are gone; the panel uses the same `cli-panel-*` classes as React and Vue. Apps already load the stylesheet through `@qodalis/angular-cli/src/assets/styles.css`.
- `createCliEngine()`, `resolveCliHostConfig()` and `mergeCliOptions()` in `@qodalis/cli` replace the engine set-up each wrapper repeated (framework service, services, modules, processors, snapshot). Angular now registers its modules before its processors, like React and Vue.

## v2.0.0-beta.17

### CLI engine (`@qodalis/cli`, `@qodalis/cli-core`)

- **Readable on phones.** The default terminal font is 14px on viewports up to 640px wide (20px elsewhere), so a 390px screen gets about 37 columns instead of 26. A host's own `terminalOptions.fontSize` is no longer overridden at startup by the `font-size` and `configure` defaults: both apply a size only after the user picks one, and `font-size reset` returns to the host's size.
- **Tables fall back to one block per row** (`KEY : value`) when the columns would be cut to a few letters or wrap (`listusers`, `audit`, `sessions`, `ps`, …); unlabelled columns such as `(current)` print as notes.
- `help`, `help <command>` and `theme list` put descriptions on their own line in narrow terminals instead of wrapping mid-word; `theme list` uses compact swatches there.
- **Environment variables work across the system**: `USER`, `HOME` and `PWD` follow the signed-in user and the current directory (they were fixed to `user`, `/home/user` and `/`); variables set with `export` or `NAME=value` and removals with `unset` are saved per user and restored on the next visit, and `su`/`login` switch to that user's variables; `export A=1 B="two words"` sets several at once and `unset A B` removes several; `~` and `~/…` expand to `$HOME` and `$?` to the last exit status.
- A yes/no prompt answered with Enter shows the default it took (`(Y/n): y`).
- Picker summaries read `✔ Groups: admin, users` (the colon was missing), and prompts that already end with `:` no longer show `::`.
- The collapsed panel tab is icon-only on phones so it covers less of the page.

### Users (`@qodalis/cli-users`)

- `adduser`: when no group is picked, it says the user joins the default group `users` (the summary used to say `none`).

### Docs site

- No page scrolls sideways on phones: wide tables and code blocks scroll inside themselves.
- The header fits on one line on phones, the sidebar button no longer covers the page title, and the live terminals have inner padding.
- The command lists and examples used commands that do not exist (`config set/get/list/delete`, `pkg list`, `theme set/get`); they now show `configure …`, `pkg ls`, `theme apply` and `theme current`.
- New "Environment variables" section on the Built-in Commands page.

## v2.0.0-beta.16

### CLI engine (`@qodalis/cli`, `@qodalis/cli-core`)

- **Select and multi-select prompts redraw in place in narrow terminals.** A row wider than the terminal (a long label or description, or the help bar) wrapped onto two rows, the redraw moved the cursor up too few rows, and every arrow key printed the prompt again (`? Groups:` repeated). Rows are now cut to the terminal width with `…` (`readSelect`, `readMultiSelect`, and the help/error lines of every prompt). New `truncateToWidth(text, width)` in core (ANSI- and wide-character-aware).

### Users (`@qodalis/cli-users`)

- `adduser` reports a taken user name or email as soon as it is entered (asked again interactively; a name given on the command line or a taken `--email` fails before the password), instead of after the password.
- The groups picker shows each group's description next to its name, and the summary line lists only the names.


### Docs site

- Consecutive code blocks (e.g. the npm and runtime install commands) have a gap between them.
- **Search engines see every docs page.** GitHub Pages answered deep links (`/docs/...`) from `404.html` with HTTP 404, so crawlers treated the pages as missing. The deploy now runs `apps/docs/scripts/generate-static-routes.mjs`, which writes a real page per route (HTTP 200) with its own title, description, canonical URL and Open Graph tags, a `noindex` 404 page for unknown URLs, and a `sitemap.xml` generated from the navigation and plugin list (replacing the hand-maintained one).

## v2.0.0-beta.15

### `@qodalis/cli-users`

- **`adduser` walks through every field**: run without `--email` (or with no arguments at all), it asks for the name, email, full name, groups (a multi-select of the existing groups, `users` preselected), home directory (default `/home/<name>`), whether the account is enabled, and the password. The email is checked before the password is asked for. `adduser <name> --email=..` is unchanged and only asks for the password, so scripts keep working.
- Invalid answers (name, email, passwords that break the policy or don't match) are asked again, up to 3 times like `passwd`, instead of ending the command. `passwd` gets the same password retries.
- **API tokens** (server mode): `token create <name> [--expires=<days>|never] [--permissions=a,b]` creates a long-lived, revocable bearer token for MCP clients, CI and scripts. It is printed once, with a ready-to-paste `claude mcp add --transport http qcli <server>/api/qcli/mcp --header "Authorization: Bearer <token>"` example. `token list [--all]` shows NAME, ID, EXPIRES, LAST USED and SCOPE (plus USER with `--all`); `token revoke <id>` revokes one. In local mode the commands explain that tokens need a server.
- `ICliUsersBackend` gains optional `listApiTokens`, `createApiToken` and `revokeApiToken` (implemented by the HTTP backend against the servers' `/api/v1/qcli/tokens`), and the module declares the `tokens:read` and `tokens:revoke` permissions.
- **Full name**: `adduser --full-name` / `usermod --full-name` store it in the user's `data.fullName`; `listusers` shows a FULL NAME column when any user has one.

### Docs

- Server integration: new **MCP endpoint** section, the main MCP documentation: enabling it on each server, the tools it exposes (`server_info`, command tools, `fs_*`, `data_*`, `jobs_*`, plugin-contributed tools) and their permissions, authentication with or without the users plugin, and a step-by-step guide for Claude Code (direct HTTP with a token, or the `@qodalis/mcp-cli` stdio proxy; curl check; troubleshooting with `claude mcp list` and `/mcp`). The main README links to it; the users plugin README now only covers API tokens.
- Opening another docs page starts at the top; Back/Forward return to the previous scroll position.

## v2.0.0-beta.14

### Users, permissions and security (`@qodalis/cli-users`)

- **Complete users module** in local (IndexedDB), server (`server: '<name>'`), embedded (`hostAuth`) and custom-backend (`backend`) modes, with identical commands and rules: users, groups as roles, `resource:action` permissions with wildcards, sessions, lockout and an audit log. See `packages/plugins/users/README.md`.
- **Command guards** in core: `requireAuth`, `requiredGroups` and `requiredPermissions` on processor metadata, global guards contributable from modules, and `cliAuthorize` / `cliCanAccess` helpers that allow everything when no auth module is loaded.
- Built-in `users` group grants `commands:execute` (matching the servers); core declares `system:*` and `shell:execute`.
- Server mode: WebSocket tickets instead of tokens in URLs, 401 handling, `session-kick`, server-side audit and events; servers reconnect on sign-in / sign-out and when a session is restored at reload.
- Signed-out prompt shows a dimmed `anonymous` label (`anonymousName`, `''` to hide).
- Files: the working directory leaves the user's home on sign-out and is re-checked like `cd` on restore.

### Remote shell (`ssh`)

- Requires `shell:execute` when the users module is loaded; shell tokens and custom authorizers are supported on servers without it.
- Readable messages for every shell close reason (login required, permission denied, disabled, timed out, too many sessions, session ended).
- One-shot commands keep flag-like arguments (`ssh node sh -c 'ls -la'`); no more `ProcessExitedError` from WebSocket callbacks.

### Fixes from the security review

- Permissions: a `*` that is not the last segment matches one segment (`*:read` no longer grants everything).
- Sub-commands merged from an extending module inherit the host command's access rules.
- Server commands accept a value (`node:hello world`); a 4401 `session ended` close stops event-socket retries.
- `ssh`: Ctrl+C/abort ends the command; per-call state; malformed messages ignored.
- Users: a new login is no longer signed out by a 401 for the old token; stale refreshes ignored; concurrent local logins are serialized (lockout cannot be bypassed); built-in audit events cannot be written by extensions; `requirePasswordOnBoot` ends the previous session.
- Files: `cp -r` checks read access on everything copied; ownership follows user renames and deleted users' files go to `root`.
- `server logs --server=<url>` sends no credentials to ad-hoc URLs.

### Servers and engine

- `cliDefaultServer(context)` and `ICliServerManager.preferredServer()`: commands without `--server` target a connected server (`server logs`, `data-explorer`, `scp`).
- `scp` and `data-explorer` send the signed-in user's token.
- Reconnects no longer unregister local commands that declare `requireServer`.
- `wasmUrl` engine option; the WebAssembly accelerator is first looked up next to the page.
- Validation failures (missing values, invalid arguments) end silently instead of printing `ProcessExitedError`.
- `context.notifier` replaces `setStatusText` / `clearStatusText`; panel status bars show notifications by level, with compact indicators for vertical panels.
- HTTP client service and constructor injection (`deps`) in the service container.

## v2.0.0-beta.1 to v2.0.0-beta.13 (2026-02-28 onwards)

The changes from 1.0.39 that opened the 2.0 line (this section was first headed v2.0.1, a version that was never published).

### Breaking Changes

- **Framework-agnostic CLI engine** — The core terminal engine has been extracted from `@qodalis/angular-cli` into a new `@qodalis/cli` package. All 26 built-in command processors, the command executor, processor registry, parsers, and utilities now live in the framework-agnostic layer.
- **Project rename** — `projects/cli` renamed to `projects/angular-cli`. The Angular wrapper now only contains Angular-specific components (terminal component, CLI panel, DI providers).
- **Module system** — `ICliUmdModule` is deprecated in favor of `ICliModule`. All plugins migrated to `bootCliModule()` and export module objects. `CliEngine` registers modules instead of raw processors.
- **Angular dependencies removed from plugins** — All plugin libraries are now pure TypeScript packages usable with any framework.
- **`allowUnlistedCommands` renamed to `acceptsRawInput`**.
- **`welcomeMessage` and `usersModule` removed from `CliOptions`** — Welcome message is now a module with boot priority. User management moved to `@qodalis/cli-users`.
- **User services extracted** — User processors and services moved from `@qodalis/cli` to `@qodalis/cli-users`.

### New Packages

- **`@qodalis/cli`** — Framework-agnostic CLI engine with all built-in commands, command executor, processor registry, and `CliEngine` class.
- **`@qodalis/react-cli`** — React wrapper with `Cli`, `CliPanel`, `CliProvider`, `CliConfigProvider` components and `useCli`, `useCliEngine`, `useCliConfig` hooks.
- **`@qodalis/vue-cli`** — Vue 3 wrapper with `Cli`, `CliPanel`, `CliProvider` components and `useCli`, `useCliEngine` composables.
- **`@qodalis/cli-users`** — User management plugin with 14 command processors, IndexedDB-backed stores, authentication, permissions, and groups.
- **`@qodalis/cli-files`** — Virtual filesystem plugin with tab completion and prompt path integration.
- **`@qodalis/cli-yesno`** — Yes/no confirmation utility plugin.

### Features

#### Multi-Framework Support
- React and Vue 3 wrappers with full feature parity to the Angular wrapper
- `CliPanel` collapsible panel component available in all three frameworks
- Demo applications for Angular, React (Vite), and Vue (Vite)
- Framework wrappers built with tsup for optimal bundling

#### Module System (`ICliModule`)
- New `ICliModule` interface with lifecycle hooks, dependency resolution, and configuration
- `bootCliModule()` helper for registering modules
- `CliModuleRegistry` for tracking and introspecting registered modules
- Type-safe module configuration via interface narrowing
- `onAfterBoot` lifecycle hook and boot priority ordering

#### Input System (`ICliInputReader`)
- New `ICliInputReader` interface with `readLine`, `readPassword`, `readConfirm`, `readSelect`, `readSelectInline`, `readMultiSelect`, `readNumber`
- Input mode state machine: `CommandLineMode`, `ReaderMode`, `RawMode`
- `CliTerminalLineRenderer` for prompt and line display
- `CliLineBuffer` reusable text buffer

#### Full-Screen Mode
- `enterFullScreenMode` / `exitFullScreenMode` on execution context
- `onData` raw input hook on `ICliCommandProcessor`
- Built-in `nano` text editor command

#### Command Pipeline
- Pipe operator (`|`) for chaining command output
- Quote-aware command parsing
- Auto-capture of terminal output as implicit pipeline data

#### Configure Command
- `CliConfigureCommandProcessor` for managing system and plugin configuration
- `ICliConfigurationOption` interface and `configurationOptions` property on processors
- `getConfigValue` utility with state store integration

#### Command Processor Extensions
- `extendsProcessor` for wrapping/extending existing command processors

#### Server Connection
- Server connection manager and proxy processors
- WebSocket proxy configuration for .NET backend integration

#### Users Plugin (`@qodalis/cli-users`)
- 14 command processors for user/group management
- IndexedDB-backed user and group stores
- Authentication with configurable `requirePassword` and `requirePasswordOnBoot`
- Permission system with group-based access control
- Session persistence with root fallback on logout

#### Debug & Diagnostics
- `debug` command processor for system diagnostics
- Service container and state store introspection
- Hidden processor support (filtered from help listing)

#### Terminal Output
- `writeList`, `writeKeyValue`, `writeColumns` output methods
- `readSelectInline`, `readMultiSelect`, `readNumber` input methods

### Bug Fixes

- Fixed `readSelect` redraw cursor drift causing duplicate options
- Fixed users auto-login as root when no session restored on boot
- Fixed `requirePasswordOnBoot` clearing persisted session
- Fixed `su` always requiring password when `requirePassword` is true
- Fixed welcome module to respect configure command's persisted setting
- Fixed bracket notation for Record index access in debug export
- Fixed statically-booted module tracking in `CliModuleRegistry`
- Fixed React and Vue demo build failures
- Clear current line before showing prompt on Ctrl+L
- Skip prompt/messages after entering full-screen mode

### CI/CD

- Deploy workflow updated to publish `@qodalis/react-cli` and `@qodalis/vue-cli`
- tsup build outputs copied into `dist/` before npm publish

### Documentation

- Rewritten README for multi-framework support
- Documentation site (`docs` project)

---

## [v1.0.26](https://github.com/qodalis-solutions/web-cli/compare/v1.0.22...v1.0.26) (2025-01-07)

- Supports add/remove multiple packages
- Moved processors to registry
- Added logger with min level
- Moved boot to separate service
- Customization for welcome message
- Support silent process exit
- Show icon on command version
- Expose executor execute command
- Support writer.writeln()
- Fix logical operators && and ||
- Supports dependency injection
- etc

## [v1.0.22](https://github.com/qodalis-solutions/web-cli/compare/v1.0.21...v1.0.22) (2025-01-04)

- fix: rename function
- feat: supports icons
- feat: progress supports text, fix progress bar on small screens
- fix: initializing packages
- feat: supports list users and add new user
- feat: group cli proc into folders
- feat: add options for users module
- feat: added processor metadata
- feat: add string library
- fix: improve help command, show welcome msg art, fix change command from history
- feat: update the git url

## [v1.0.21](https://github.com/qodalis-solutions/web-cli/tree/v1.0.21) (2025-01-03)

Initial changelog
