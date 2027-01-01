# Better visualization and UI: one output style, a refreshed look, overlays, images, task lists

Issue: web-cli#272. Reference state: web-cli 3.6.0 (designed on 3.5.0 `fb2597c4f`, rebased onto the 3.6.0 release on 2027-01-01; the release that carries this work is 3.7), `API_VERSION` 3. Branch `feature/ui-refresh`.

## Intent

Every command formats its own output, the welcome banner still carries the 1.x art and copyright line, and the terminal has no overlays, images or parallel progress. The owner wants the CLI to look like one product: the same tables, key/value lists, trees, badges and errors in `help`, `pkg`, server commands and plugins, a calmer default look, and the interactive helpers people expect from a modern terminal.

The issue reserved three items for 3.0 because they change what hosts and plugins see. 3.0 shipped without them, so everything here arrives in 3.x without breaking a host or a plugin.

## Goals

- One output style: shared helpers that commands call instead of padding strings by hand, used by every command in this repository.
- A refreshed default look (themes, welcome banner, prompt) that a host can turn off with one option.
- A written, tested styling contract for the panel, and a floating dock.
- A suggestion popover with descriptions, ghost text from history, a command palette (Ctrl+K) and history search (Ctrl+R).
- Real images in the terminal for charts and QR codes; links that open on click.
- Task lists with several progress bars.
- Stacked (top/bottom) panes in the panel and a status dot per tab that also shows failure.

## Non-goals

- No breaking change: `API_VERSION` stays 3, every existing writer method, context member, option, CSS variable and class keeps working and keeps its output.
- cli-games, pwa-cli, the Console, the examples and the servers are not changed here. They pick the new look up from npm; follow-ups are listed at the end.
- No prompt template language (PS1), no plugin API for custom overlays, no nested pane grids, no images from remote shell sessions (`ssh`), no `--output json` switch on the helpers.
- The data explorer's result grid keeps its own formatter (it pages and scrolls sideways); only its colours and rules follow the shared style.

## Anti-goals

- An eager core that grows freely. The owner raised the budget for this work on 2027-01-01, once: core from 77,824 B to 80,000 B gzip, and core-full by the same 2,176 B to 104,576 B (wrappers stay at 10,240 B). Everything new still loads through `import()`; only small stubs are eager.
- Output that arrives out of order because a helper loaded late.
- An overlay that steals a key people already use (Ctrl+K kills to the end of the line today), or that traps focus on a phone.
- A default look that fails contrast, or glyphs that render as boxes in common monospace fonts.

## Decisions (owner, 2027-01-01)

| | |
|---|---|
| Scope | All eight items of the issue, built in the issue's order on one feature branch |
| New look | The default from 3.7; the 3.6 look stays selectable |
| Size budget | Raised once for this work: core 80,000 B gzip (was 77,824). Making exported command classes lazy freed only about 500 B, because everything `@qodalis/cli` exports counts as eager |

Everything else below is my call unless marked otherwise.

## What exists already (found in 3.6.0)

- The writer has `writeTable` (folds into records on narrow screens), `writeKeyValue`, `writeList`, `writeBox`, `writeColumns`, `writeLink` (OSC 8). Many commands still pad columns by hand (106 `padEnd`/`padStart` calls in 56 files); 50 `writeTable` calls sit in 10 plugins.
- The panel ships one CSS file with documented variables (`--cli-panel-*`, `--cli-status-*`), docks on four sides, splits panes side by side and has a per-tab status dot (idle, running, last command failed).
- Ghost text exists for a single completion candidate. Completion providers return plain strings.
- Light themes exist; `theme: 'auto'` follows the system.
- No DOM overlay is in use (`OverlayAddon` is loaded but never shown), no image addon, one progress bar per context, no Ctrl+R.

## Approaches

**Where the new code lives**

1. **Interfaces in `@qodalis/cli-core`, implementations as lazy chunks of `@qodalis/cli` (chosen).** The pattern the help renderer and `pkg` use. Hosts install nothing new, the eager core gains only small stubs, and plugins get the helpers through the execution context.
2. A new package `@qodalis/cli-ui` that hosts add. Keeps the core untouched, but then `help` and `pkg` (core commands) could not use the helpers, which defeats "one output style".
3. Helpers in `@qodalis/cli-core` as plain functions each plugin bundles. No loading question, but every plugin bundle carries its own copy and the style cannot change in one place.

**How helpers that load late keep the output in order**

1. **Asynchronous helpers on a new context member (chosen).** `await context.view.table(...)`. Order is explicit, and the chunk is fetched in idle time after boot, so the wait is normally zero.
2. Synchronous helpers with a write queue inside the writer. No `await`, but every `write` then goes through a queue check, a command can return before its output is written, and the prompt must wait on it; 3.0.1 fixed a bug of exactly this kind in `help`.

**Images**

1. **`@xterm/addon-image` with the inline image protocol (chosen).** Images are part of the terminal buffer: they scroll, reflow and are cleared with it. Loaded on the first image.
2. DOM elements pinned with xterm decorations. Any element works, but resize, scrollback trimming and clearing must be handled by hand and break in ways the addon already solves.

## 1. One output style

### 1.1 The API

A new member of `ICliExecutionContext`, `view: ICliOutputView`, defined in cli-core:

```ts
interface ICliOutputView {
    table(columns: CliViewColumn[], rows: CliViewCell[][], options?: CliViewTableOptions): Promise<void>;
    keyValue(entries: [string, CliViewCell][] | Record<string, CliViewCell>, options?: { title?: string }): Promise<void>;
    tree(nodes: CliViewTreeNode[], options?: { title?: string }): Promise<void>;
    list(items: CliViewCell[], options?: { ordered?: boolean; title?: string }): Promise<void>;
    section(title: string): Promise<void>;
    error(message: string, options?: { detail?: string | string[]; hint?: string }): Promise<void>;
    hint(text: string): Promise<void>;
    /** Text of a badge, for use inside a cell or a line. Synchronous once the view is loaded; see `ready()`. */
    badge(status: CliViewStatus, label?: string): string;
    ready(): Promise<void>;
}

type CliViewStatus = 'success' | 'running' | 'pending' | 'warning' | 'error' | 'off';
type CliViewCell = string | number | null | undefined
    | { text: string; status?: CliViewStatus; link?: string; style?: CliViewStyle; plain?: string /* what programs receive when output is captured; default text */ };
type CliViewStyle = 'default' | 'muted' | 'accent' | 'strong';
interface CliViewColumn { header: string; align?: 'left' | 'right'; optional?: boolean; truncate?: 'end' | 'middle'; minWidth?: number }
interface CliViewTableOptions { title?: string; empty?: string; footer?: string }
interface CliViewTreeNode { label: CliViewCell; detail?: string; children?: CliViewTreeNode[] }
```

- A string column header is accepted where a `CliViewColumn` is (`table(['Name', 'Version'], rows)`).
- A cell with `status` is drawn as a badge; a cell with `link` is a clickable link.
- `badge()` is the one synchronous member. Before the chunk is loaded it returns the plain label; every `await view.*` call and `ready()` load it, so in practice it is called after one of them.
- `null`, `undefined` and `''` cells are drawn as a muted `–`.

The implementation is a lazy chunk in `packages/cli/src/lib/view/`, reached through a stub like `helpChunks`. The engine starts fetching it in idle time after the first prompt. If it fails to load, the stub writes the same data with the existing writer methods (`writeTable`, `writeKeyValue`, plain lines), so a command never loses output.

`CapturingTerminalWriter` contexts (pipes, `$(...)`, tests) and `@qodalis/cli-testing` get the same member. When the output is captured (a pipe, a file, `$(...)`, a captured run) the view writes text for programs, in the shapes the old writer methods captured, so `| wc -l`, `| grep` and scripts keep working:

- table: the title line if any, one line of headers, one line per row, the footer if any; cells joined by two spaces, not padded, empty cells empty; no rule, no blank lines, nothing truncated, dropped or folded. A status cell is its label alone (`active`, not `● active`).
- key/value: `key: value` lines. Tree: as drawn, without colour. List: the items, without bullets or numbers. Section: the title line alone.
- hint: nothing (a hint is advice for a person). Error: never captured; it goes through the error channel like `writeError`.

An object cell draws its `text` as given, also when it is empty; only a bare `null`, `undefined` or `''` gets the muted `–` (on a terminal).

The existing writer methods are unchanged, in behaviour and in look.

Where the members must exist: `CliExecutionContext`, `CliCommandExecutionContext` (it copies members one by one), the run scope (`createRunScope` swaps the writer when output is captured, so `view` and `tasks` read the context's current writer at call time and never hold the root's), the harness context of `@qodalis/cli-testing`, and for `writeImage` the three writers (`CliTerminalWriter`, `CapturingTerminalWriter`, the harness's `TestWriter`).

`view`, `tasks` and `writeImage` are required members of their interfaces, because the engine always provides them and plugin code should not have to guard every call. Code outside this repository that implements the whole interface by hand (a test double without a cast) must add them; the changelog says so. This is the one type-level change, together with `'floating'` joining `CliPanelPosition`.

The harness records what a command showed: `harness.views` holds `{ kind, args }` for every view call (`kind` is the method name, `args` its arguments), next to the existing `tables` and `lists`. Specs of moved commands assert on `views`.

The helpers' own words ("Try:", "waiting", "cancelled", the image placeholder, the overlay labels) are translation keys `cli.view.*`, `cli.tasks.*` and `cli.overlay.*` with English defaults, added to the ten language plugins.

### 1.2 The style

Colours are roles mapped to the 16 theme slots, so every theme works without new tokens: strong = bold, muted = bright black, accent = cyan, success = green, running = blue, warning = yellow, error = red.

Table: bold headers as given, a thin rule as wide as the table, two-space gutters, no vertical bars.

```
Name       Version  Status
────────────────────────────
cli-guid   3.7.0    ● loaded
cli-files  3.7.0    ○ lazy
cli-users  3.7.0    ✕ failed
3 packages
```

Key/value: muted keys, aligned values.

```
Server   local
URL      http://localhost:8047
Status   ● connected
Latency  12 ms
```

Tree:

```
server
├─ list              Linked servers
├─ add <name> <url>  Link a server
└─ health            Check every server
```

Badges: `● ` success (green), `◐ ` running (blue), `○ ` pending or off (muted), `▲ ` warning (yellow), `✕ ` error (red). The label is always written, so colour is never the only signal.

Error block, with an optional detail and a next step:

```
✕ Could not reach the server
  connect ECONNREFUSED localhost:8047
  → Try: server health local
```

Section heading: a bold line with a blank line before it. Hint: a muted line starting with `→ `.

### 1.3 Narrow screens, in one place

`table` fits the terminal width in this order: shrink columns marked `truncate` down to their `minWidth` (default 6); drop `optional` columns from the right; if it still does not fit, fold every row into a key/value record (what `writeTable` does today). `keyValue` wraps long values under their own column. `tree` shortens details before labels. Widths use the visible length and treat wide characters as two cells.

### 1.4 Moving the commands

Every command in this repository that draws a table, a key/value block, a tree, a status or an error block moves to `context.view`:

- Core: `help` (list, command page, tree), `pkg` (list, search, info, updates), `history`, `theme list/current`, `configure` summaries, `services`.
- Plugins: all 50 `writeTable` calls and the hand-padded output in server, server-jobs, server-logs, users, todo, debug, system, files (`ls -l`, `stat`), scp, speed-test, browser-storage, cron, data-explorer (colours and rules only).

Plain prose, single-line results (`guid new`), and anything a user pipes as raw text stay as they are. `writeSuccess`/`writeError`/`writeInfo`/`writeWarning` stay the way to report one line.

A plugin that uses `context.view` needs a host on 3.7 or later; each moved plugin raises its `@qodalis/cli-core` peer range to `^3.7.0`. `pkg add` through the Plugin store already picks a version whose core range fits the host. The npm/CDN fallback and the boot restore check only the API version, so a 3.6 host that installs an unlisted 3.7 plugin that way gets an error from the command; this is accepted, and 3.7 adds the peer-range check to the fallback path so later hosts refuse cleanly.

## 2. The refreshed default look

One option on `CliOptions`: `look?: 'modern' | 'legacy'`, default `'modern'` (a theme named `classic` already exists, so the old look is called legacy). `'legacy'` gives the 3.6 themes, banner and prompt exactly. The Angular, React and Vue wrappers pass it through; `configure` gets `system.look` so a user can switch too (the stored value wins over the host's, like `system.welcomeMessage`).

### 2.1 Themes

The names `default` and `light` get new palettes; the old ones stay in the lazy theme data as `legacy` and `legacyLight`. With `look: 'legacy'`, `default` and `light` resolve to the old palettes: `setupTerminal` awaits the theme chunk before the first paint (the path a host-named theme already takes), and `needsThemeChunk` counts `default` and `light` as needing it under legacy. A user who picked any other theme keeps it.

The look is known before the state store exists: it is cached in localStorage beside the first-paint theme cache, and that cache is keyed by look. A stored `system.look` that differs from the host's therefore costs one repaint on the first load only. A 3.6 user's first 3.7 load paints the cached old palette and then switches; that single flash is accepted.

| | Dark (`default`) | Light (`light`) |
|---|---|---|
| background / foreground | `#0d1117` / `#d7dde6` | `#fbfbfd` / `#1f2733` |
| cursor / selection | `#7aa2f7` / `#28344a` | `#2a68e0` / `#d5e3fb` |
| black / bright black | `#1b2230` / `#7d8799` | `#1f2733` / `#65707f` |
| red / bright | `#f47067` / `#ff938a` | `#c4302b` / `#a3211d` |
| green / bright | `#57c785` / `#7ee2a4` | `#1a7f43` / `#146535` |
| yellow / bright | `#e3b341` / `#f2cc60` | `#8a6100` / `#6f4e00` |
| blue / bright | `#6cb6ff` / `#96d0ff` | `#0b5cd6` / `#0848a8` |
| magenta / bright | `#c297ff` / `#dbb7ff` | `#7a3fd1` / `#5f2fa8` |
| cyan / bright | `#56d4dd` / `#8ae6ee` | `#0f7b85` / `#0b6169` |
| white / bright | `#c9d1d9` / `#f0f3f6` | `#57606e` / `#1f2733` |

`selectionForeground` is the foreground colour in both, so coloured text stays readable when selected. A spec checks contrast: every colour except black in the dark palette has at least 4.5:1 against its background, bright black (muted text) included. The values above were computed and pass (lowest: dark bright black 5.22, light cyan 4.85).

The exported constants `DefaultTheme` and `LightTheme` take the new values; `LegacyTheme` and `LegacyLightTheme` are exported from the lazy data.

The panel follows the look: `CliPanelConfig` gets the same `look` option and hands it to the engines of its panes. `CliPanelPalettes` is a public frozen constant and keeps its values (it is the legacy chrome); a new `CliPanelModernPalettes` matches the new themes, and `resolvePanelTheme` and the panel theme store choose between them by look.

### 2.2 Welcome banner

Modern, one line (wrapped at words when the terminal is narrower than the line), no art, no emoji, no copyright line:

```
Qodalis CLI 3.7.0 · type help to start
```

`branding.name` replaces "Qodalis CLI"; `help` is the accent colour. The docs link is dropped on purpose (`help` shows it). A host's custom `message` and the `show` setting work as before. The old text lines move to a lazy chunk loaded only for `look: 'legacy'`. The ASCII art stays eager: `getCliNameArt` and `branding.art` are synchronous public exports. Room for the new stubs comes instead from keeping exported command classes (`history`, `env`, `export`, `unset`) as thin shells whose bodies load on first use, as `help` does. The time-of-day greeting is unchanged.

### 2.3 Prompt

```
~ ❯                      signed out, home folder
~/projects ❯             with a path provider (files plugin)
nicolae ~ ❯              signed in (muted user name)
anonymous ~ ❯            signed out with a users module loaded (muted)
server ~ ❯               inside a context processor (accent, replaces the user name as today)
~ ❯                      red ❯ after a command that failed
```

The path is blue, `❯` green, and red when the last command's exit code was not 0. The exit code comes from `executor.exitStatus`, kept on the context as the last exit code and passed in the prompt options; Ctrl+C at a running command makes it red (130), an empty Enter leaves it as it was. The user name respects the users plugin's `hideUserName` and `anonymousName`. Under 60 columns the user name is dropped. `❯` is one cell wide under the Unicode 11 width table that is already loaded. The legacy look keeps `user:path$ `.

Specs and Playwright tests that look for `$ ` are updated to the new prompt, except those that test the legacy look.

## 3. Panel styling contract and floating dock

### 3.1 The contract

What a host may rely on, written in `docs/ai/01-overview.md`, a docs page and the header of `cli-panel.css`:

- The root element `.cli-panel-wrapper` with attributes `data-position` (`bottom|top|left|right|floating`, exists today), and the new `data-state` (`open|collapsed|maximized|hidden`; hidden is set on the wrapper while the separate hide tab is shown) and `data-theme` (`dark|light`). The classes `collapsed` and `maximized` stay.
- The existing variables (`--cli-panel-bg`, `-header-bg`, `-border`, `-text`, `-text-secondary`, `-accent`, `-danger`, `-shadow`, `-font`, `-radius`, `-header-size`, `-bottom-offset`, `--cli-btn-hover-bg`, `--cli-btn-active-bg`, `--cli-status-idle|running|error|neutral|glow`).
- New variables for what is hard-coded today: `--cli-panel-tab-bg`, `--cli-panel-tab-active-bg`, `--cli-panel-tab-text`, `--cli-panel-tab-active-text`, `--cli-panel-divider`, `--cli-panel-z-index`, `--cli-panel-overlay-bg`, `--cli-panel-focus-ring`. The builder audits the stylesheet; every remaining literal colour becomes one of the variables with the old value as its fallback, so nothing looks different.

Everything else (inner class names, markup, element order) is internal and says so. A spec parses the stylesheet and fails when a contract variable or attribute selector disappears; the three wrappers each have a spec that the root attributes are present.

### 3.2 Floating dock

`position: 'floating'`: a window with the header as drag handle and a resize grip, default 720 × 420 px at the bottom right with a 24 px margin. It stays inside the viewport (also after a window resize), remembers its rectangle in localStorage next to the stored position, and maximizes and collapses like a docked panel (collapsed = header only, in place). Below 640 px of viewport width it behaves as `bottom`. Geometry lives in the controller (`panel-geometry.ts`); the three wrappers add the drag and resize handlers and the position appears in the panel's position menu.

## 4. Suggestion popover and ghost text from history

### 4.1 Descriptions

`ICliCompletionProvider` gets an optional method:

```ts
getCompletionItems?(context: ICliCompletionContext): CliCompletionItem[] | Promise<CliCompletionItem[]>;
interface CliCompletionItem { value: string; description?: string; kind?: 'command' | 'option' | 'value' | 'file' | 'history' }
```

The engine calls it when present and `getCompletions` otherwise; the first provider with results still wins. The built-in providers for commands, sub-commands and options return descriptions (translated, from the processor metadata or the lazy manifest); the files plugin marks folders and files.

### 4.2 The popover

A DOM list positioned at the cursor cell, inside the terminal element, drawn by a lazy chunk (`packages/cli/src/lib/overlays/`) that injects its own small stylesheet once, so a plain `CliEngine` host needs no extra CSS. Colours come from the terminal theme through variables `--cli-overlay-bg`, `-text`, `-muted`, `-accent`, `-border`, `-selected-bg`, which a host may override.

```
~ ❯ pk
    ┌──────────────────────────────────────────────┐
    │ pkg        Install and manage packages       │
    │ pkill      Stop a running process            │
    └──────────────────────────────────────────────┘
```

- It opens on Tab when there is more than one candidate (instead of printing the candidates in columns), and by itself 120 ms after typing in a command, sub-command or option position. It does not open by itself for values and files.
- At most 8 rows, then it scrolls. It opens below the line, or above when there is no room; never wider than the terminal.
- Keys while open: Down/Up move the selection; Tab accepts the selected (or first) item; Enter accepts only when the user moved the selection, otherwise it runs the line as typed; Esc closes; typing filters. When it opened by itself and nothing is selected, Up still walks the history.
- Tap or click accepts. `role="listbox"`, the selected option is announced through `aria-activedescendant` on a live region.
- Setting `system.suggestions`: `popover` (default) or `list` (the 3.6 behaviour); host option `CliOptions.suggestions`. `look: 'legacy'` does not change it.

### 4.3 Ghost text

When no single completion candidate exists, the ghost text is the rest of the most recent history entry that starts with the typed text. Right arrow or End at the end of the line accepts it, as today. A completion candidate wins over history.

## 5. Command palette and history search

One lazy picker overlay (a filter line over a list, same list component and variables as the popover), centred over the terminal, at most 12 rows.

```
┌ History ─────────────────────────────────────────┐
│ ❯ serv                                           │
│ server health local                              │
│ server add local http://localhost:8047           │
│ services list                                    │
└───────────────────────── Enter insert · Esc close┘
```

- **Ctrl+R: history search.** Newest first; fuzzy filter (characters in order, consecutive and word-start matches rank higher; about 40 lines, no dependency). Enter puts the entry on the line for editing; it does not run it. Ctrl+R again moves to the next match.
- **Ctrl+K (Cmd+K on macOS): command palette**, only when the line is empty; with text on the line Ctrl+K still kills to the end of the line. Lists every command and sub-command with its description; Enter puts it on the line followed by a space. There is no `palette` command (it would cost eager bytes); on a phone the Send-key menu sends the keys.
- The mobile Send-key list keeps "Delete to the end" for Ctrl+K and gains Ctrl+R. The window listener that blocks browser defaults gets a Cmd branch for Cmd+K.
- Both keys are handled in `CommandLineMode.handleKeyEvent` with `preventDefault`, only while the terminal has focus and no full-screen program or input prompt is active.
- Esc or a click outside closes and returns focus to the terminal. On a phone the picker sits at the top of the visible viewport so the keyboard does not cover it.
- Labels ("History", "Commands", "No matches", the footer) are translation keys, added to the ten language plugins.

## 6. Inline images and clickable links

### 6.1 Images

```ts
// ICliTerminalWriter
writeImage(source: Blob | HTMLCanvasElement | string, options?: { alt?: string; width?: number; height?: number }): Promise<void>;
```

`source` is a blob, a canvas, or a `data:`/`blob:`/http(s) URL; `width` and `height` are in cells (default: natural size, at most the terminal width and 20 rows, aspect kept). The first call loads `@xterm/addon-image` (a new dependency of `@qodalis/cli`, imported dynamically, external in the build) and writes the image with the inline image protocol. Limits: 4 MB per image, the addon's storage limit set to 32 MB.

When the output is captured, the addon cannot load, or the terminal has no pixel size, it writes `[image: <alt>]` instead. The builder first confirms that addon-image 0.9 works with xterm 6; if it does not, approach 2 (decorations) is used behind the same `writeImage`.

- **chart**: `chart bar|line` draw on a canvas with the theme's colours (own drawing code, no chart library) and write it; `--text` gives today's character chart, which is also what a pipe receives. Sparklines stay text.
- **qr**: shows the code in the terminal; `--download` saves the PNG. Today it always downloads, so this changes the default; the result line says how to save.
- **text-to-image**: shows a preview and still downloads the file.

### 6.2 Links

One handler serves both kinds of link, the OSC 8 ones (`terminal.options.linkHandler`, replacing xterm's confirm dialog) and the plain URLs found by the web-links addon: http, https and mailto links open in a new tab with `noopener,noreferrer`; any other scheme is ignored. Hovering shows the real target in a small tooltip, because link text from a server cannot be trusted. `view` cells with `link` use it; `writeLink` is unchanged.

## 7. Task lists and several progress bars

Task lists are part of the output view (`context.view.tasks(...)`), implemented in the view's lazy chunk. They were first designed as a context member of their own (`context.tasks`); that needed an eager stub the size budget no longer had room for, and a task list is a view of work in progress, so it lives with the other helpers:

```ts
const list = await context.view.tasks({ title: 'Installing 3 packages' });
const t = list.add('cli-guid');          // pending
t.start('fetching');                      // running, spinner
t.progress(0.62);                         // running, bar
t.succeed('3.7.0'); t.fail('not found'); t.skip('already installed');
await list.done();                        // final frame, returns { succeeded, failed, skipped }
```

```
Installing 3 packages
✓ cli-guid       3.7.0
◐ cli-files      ████████░░░░░  62%
○ cli-users      waiting
```

- The block is redrawn in place, like the progress bar. When it is taller than the screen, finished tasks scroll into the normal output and only running and pending ones stay live.
- Captured output or a terminal narrower than 30 columns: one line per task when it finishes, no redraw.
- Ctrl+C marks running tasks as cancelled and ends the list. Input is ignored while a list is live, as with the progress bar. One live list per context; a nested `tasks()` call joins the current one.
- `progressBar`, `spinner` and `textAnimator` are unchanged.
- Used by `pkg add`/`pkg update`/`pkg remove` with several packages and the boot-time package restore when it reports, not by server-jobs: the builder found no command there that waits on several runs (each makes one call per server, `watch` streams events), so the plugin is unchanged.

## 8. Stacked panes and status per tab

- `CliPanelTab` gets `direction: 'row' | 'column'` (default `row`). `splitPane` takes a direction for the first split; the tab menu gets "Split down" next to "Split right" and "Rotate panes". Resizing follows the direction (`heightPercent` in a column). One direction per tab; grids are a non-goal.
- The status dot per tab exists (idle, running, failed). What changes: it reflects every pane of the tab, not only the first (running when any pane runs or holds a context processor; failed when the last command of any pane failed), and the failed state clears when the next command starts in that pane or the tab is selected. The polling in `panel-status.ts` stays as it is.

## Constraints for the builder

- Budget first: the first task installs, builds and records `pnpm size` for this branch. Each later task that touches the eager core reruns it. Known payers: the bodies of `history` and the env commands, the candidate column printer, and the eager `OverlayAddon` load (the class stays exported and deprecated; it is no longer instantiated).
- New context members (`view`, `tasks`) and `writeImage` are implemented in the engine context, the capturing writer and `@qodalis/cli-testing`.
- Tests are Jasmine on Karma ChromeHeadless; one spec file at a time (`--include`), never the full suite in parallel with another builder. Kill Karma and Chrome afterwards.
- Lint and the PR workflow's steps (`build.yml`: manifest check, plugin API check, sizes, Playwright time-to-prompt) run in a clean clone on Linux settings before the first push.
- Docs in the same commits: `docs/ai/*.md` (keep headings stable; add new ones), the docs site pages for output, theming, panel and keys, `CHANGELOG.md` under Unreleased. No version bump.

## Order

1. Budget baseline and the `look` option (themes, banner, prompt).
2. `context.view` and its style; then the commands, core first, plugins package by package.
3. Panel contract, then the floating dock.
4. Overlay list component, completion items, popover, ghost text from history.
5. Picker: Ctrl+R and the palette.
6. `writeImage`, link handler, chart, qr, text-to-image.
7. Task lists; `pkg`.
8. Stacked panes, tab status over all panes.
9. Docs, demos (every demo shows the new look; `demo-minimal` stays core only), a final size and e2e run.

Each step is one or more commits that build and pass on their own.

## Left to the builder

- Exact widths, spacing and glyph fallbacks, within the mock-ups above.
- Which eager code moves to pay for stubs, as long as behaviour is unchanged.

## Follow-ups outside this repository

- pwa-cli, the Console, cli-games and the examples: check the new look after the npm release; screenshots for the stores and the sites.
- mcp-cli `sync-docs` after the AI guide changes.
- Images from remote shells (`ssh`), a plugin API for pickers, nested pane grids: new issues if wanted.
