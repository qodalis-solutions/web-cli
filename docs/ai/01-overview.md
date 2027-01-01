## Overview

### Web plugins vs server plugins

A Qodalis CLI command is either a web plugin running in the browser or a server plugin running in a CLI server; the user types both in the same terminal.

- **Web plugin**: a TypeScript package exporting an `ICliModule` (from `@qodalis/cli-core`) whose `processors` implement `ICliCommandProcessor`. It runs in the page, writes to the xterm.js terminal through `context.writer`, can prompt (`context.reader`), keep state, call HTTP APIs, go full screen, run background services. Use it for anything that can run in the browser: tools, formatters, games, UIs over a REST API, interactive prompts. A plugin does not have to live in web-cli: the six game plugins (`@qodalis/cli-2048`, `-minesweeper`, `-snake`, `-tetris`, `-wordle`, `-sudoku`) are built and published from their own repository, [qodalis-solutions/cli-games](https://github.com/qodalis-solutions/cli-games), with `@qodalis/cli-core` as a peer dependency; it is a complete example of an external plugin repository (tsup build, Jasmine/Karma tests, npm publish on push to `main`).
- **Server plugin**: a processor/module for a Qodalis CLI server (`@qodalis/server-abstractions` for Node, `Qodalis.Server.Abstractions` for .NET, `qodalis-server-abstractions` for Python). It runs on the server, receives the parsed command over HTTP and returns text or structured output (`text`, `table`, `list`, `json`, `key-value`). Use it when the command needs server resources: the filesystem, databases, secrets, OS processes, private networks. Server commands are also exposed as MCP tools when the server enables MCP.
- The browser terminal discovers server commands at startup (`GET /api/v1/qd/commands`) and registers a proxy for each one as `<server>:<command>` (e.g. `node:weather`) plus the bare name (`weather`) when no local command owns it.
- Rule of thumb: no secrets and no server-only resources -> web plugin; otherwise server plugin. Both can coexist (a web command can call a server through `context.http`).

### Packages

The npm, NuGet and PyPI packages a plugin author uses, by role.

| Package | Role |
|---|---|
| `@qodalis/cli-core` | Web plugin API: `ICliModule`, `ICliCommandProcessor`, `ICliExecutionContext`, `CliProcessCommand`, `API_VERSION`, `DefaultLibraryAuthor`, `bootCliModule`, colors, tokens. The only runtime dependency of a web plugin. |
| `@qodalis/cli` | Framework-agnostic engine: `CliEngine` and the shell commands (`help`, `echo`, `alias`, `export`, `pkg`, `configure`, `theme`, ...). Since 3.0 it holds only these; a plugin never depends on it. |
| `@qodalis/cli-panel` | The tabbed, resizable panel (`CliPanelController`, the stylesheet `@qodalis/cli-panel/assets/cli-panel.css`). A peer dependency of the three wrappers. |
| `@qodalis/cli-testing` | `CliTestHarness` and `runCliFileSystemContract`, for plugin tests (a dev dependency). |
| `@qodalis/cli-nano`, `-htop`, `-text`, `-datetime`, `-convert`, `-browser`, `-system`, `-debug`, `-server` | The commands that were built into the 2.x engine, one package per group (`pkg add nano`, `pkg add text`, ...). Each exports `<name>Module`; classes are at `@qodalis/cli-<name>/processors` (`@qodalis/cli-server/internals`). `cli-server` is the server client (`serverModule`). |
| `@qodalis/cli-preset-standard`, `-full` | `standardPreset` (the eight packages that need no server) and `fullPreset` (standard plus `serverModule`, the 2.x command set): arrays of modules, spread into `modules`. |
| `@qodalis/angular-cli` | Angular wrapper: `CliModule`, `<cli>`, `<cli-panel>`, `resolveCliModuleProvider`. Needs `@qodalis/cli-panel` installed too (peer dependency); its all-in-one `src/assets/styles.css` imports the panel stylesheet. |
| `@qodalis/react-cli` | React wrapper: `Cli`, `CliPanel`, `CliProvider`, `CliConfigProvider`. Needs `@qodalis/cli-panel` installed too (peer dependency); `styles.css` imports the panel stylesheet. |
| `@qodalis/vue-cli` | Vue 3 wrapper: `Cli`, `CliPanel`, `CliConfigProvider`. Needs `@qodalis/cli-panel` installed too (peer dependency); `styles.css` imports the panel stylesheet. |
| `qodalis` | The `qd` / `qodalis` command-line tool: scaffold (`qd init`), sign in, publish to npm and the plugin store (`npm i -g qodalis`). |
| `@qodalis/cli-<name>` | Published web plugins (`@qodalis/cli-guid`, `@qodalis/cli-todo`, ...). Each exports `<name>Module`. |
| `@qodalis/server-abstractions` (npm) | Node server plugin API. Server: `@qodalis/server-node`. |
| `Qodalis.Server.Abstractions` (NuGet) | .NET server plugin API. Server: `Qodalis.Server`. |
| `qodalis-server-abstractions` (PyPI, import `qodalis_server_abstractions`) | Python server plugin API. Server: `qodalis-server` (import `qodalis_server`). |
| `@qodalis/mcp-cli` | MCP server for AI assistants: docs search, API lookup, plugin scaffolding, and (with `QD_URL`) driving a CLI server. |

### Minimal core and plugins

Since 3.0 the engine is small and everything else is a plugin. The engine `@qodalis/cli` has the shell and the commands every script needs (`help`, `clear`, `echo`, `history`, `version`, `alias`, `unalias`, `export`, `unset`, `env`, `test`, `true`, `false`, `sleep`, `hotkeys`; `pkg`, `configure`, `theme`, `font-size`, `snippet` load on first use). The other commands live in packages (`nano`, `htop`, `text`, `datetime`, `convert`, `browser`, `system`, `debug`, `server`) that a host lists in `modules` (or installs at run time with `pkg add <name>`); the presets `standardPreset` and `fullPreset` are ready-made lists.

- **A plugin depends on `@qodalis/cli-core` only, never on `@qodalis/cli`.** What it needs from the engine it gets at run time through a token and an interface from cli-core. An engine import would put a second engine in the page, because a `pkg add` bundle inlines its dependencies.
- **Commands load on first use.** A module registers stubs (name, aliases, description, parameters, no command code); `help` and completion read the stubs, and the first run of a command imports the package's chunk once. Boot work (restoring a theme, connecting to servers) stays in the module's `onInit` or an eager service. `help`, `test` / `[`, glob expansion, the built-in themes other than the default and light ones, the WebAssembly helper and the version-range reader load on demand too.
- **`servers` needs the server module.** The engine no longer reads `CliEngineOptions.servers`; add `serverModule` from `@qodalis/cli-server` (or use `fullPreset`). The module has `bootPriority: -100`, so servers are connected before other modules start. `bootPriority` (lower first, default 0, dependencies win) orders boot; `priority` orders only `onAfterBoot`.
- **A moved command that is not installed** prints which package has it (`cal: command not found. It is part of @qodalis/cli-datetime. Install it for this browser:  pkg add datetime`).
- **Plugin API 3.** `API_VERSION` is 3. A module built for 2 is refused at boot (`Plugin "<name>" was built for CLI 2. Install a version for CLI 3.`), and `pkg add` and `pkg update` refuse it too. The shape of the API did not change: raise `apiVersion` to 3, accept cli-core `^3.0.0` (and `requiredCoreVersion: '>=3.0.0 <4.0.0'`) and republish.
- `engine.bootMetrics` has the time to the first prompt and each boot step; the `debug` command shows it.

### Shipping the CLI under your own name

`CliOptions.branding` sets the name and icon an application ships the CLI under. Anything left out keeps Qodalis CLI's.

```tsx
<CliPanel options={{ branding: { name: 'RateBell CLI', icon: '/favicon.svg' }, servers: [...] }} />
```

- `name` replaces "Web CLI" in the welcome banner and the startup log (under `look: 'legacy'` also the Qodalis CLI art), and "CLI" in the panel's header and hide tab (React, Vue, Angular).
- `icon` (an image URL: http(s), a path, or a `data:image` URL) replaces the panel's terminal glyph.
- The copyright line and the documentation link of the legacy banner, and `version`, stay Qodalis CLI's; `version` adds the name as an `App` row.

### The look

`look` (on `CliOptions`, and on `CliPanelConfig`, the wrappers' `CliPanelOptions`, for every pane) is `'modern'` (default) or `'legacy'`, the 3.6 look. Hosts pass it like any option: `options={{ look: 'legacy' }}`.

- **Themes:** `default` and `light` have new palettes. The 3.6 ones are the themes `legacy` and `legacyLight` (listed under the modern look); under `look: 'legacy'`, `default` and `light` are the 3.6 palettes. `DefaultTheme` and `LightTheme` (cli-core) hold the new values. The themes `legacy` and `legacyLight` come from `loadBuiltInThemes()` (they are not package exports); `themeForName(name, look, themes)` gives the colors of a built-in name under a look. `CliPanelModernPalettes` sits beside `CliPanelPalettes` (unchanged, the legacy chrome), and `resolvePanelTheme(theme, prefersDark, look)` takes the look; under the legacy look it needs `await loadBuiltInThemes()` first for `default`, `light`, `dark` and `auto` too. The cached first-paint theme is kept per look: a cache from 3.6 is not used under the modern look.
- **Welcome banner:** one line, `Qodalis CLI <version> · type help to start` (the host's `branding.name` replaces "Qodalis CLI"). `look: 'legacy'` writes the 3.6 banner. `welcome.message` and `show` are unchanged.
- **Prompt:** `path ❯`. The user name is muted and dropped under 60 columns, a context processor is shown in the accent colour, and `❯` is red after a failed command (130 after Ctrl+C or Esc). `look: 'legacy'` keeps `user:path$ `. A test or script that waits for `$ ` must wait for `❯`, or set `look: 'legacy'`.
- **User setting:** `configure set system.look modern|legacy` wins over the host's option and applies on reload. Unset shows `(host default)`. The resolved look is `engine.look` and `context.options.look`.

### Panel and terminal themes

`theme` (on `CliPanelOptions`, and on `CliOptions` for a plain `<Cli>`) sets the look of the panel and of every terminal in it:

| Value | Result |
|---|---|
| `'dark'` (default) | Built-in dark palette, terminal theme `default` |
| `'light'` | Built-in light palette, terminal theme `light` |
| `'auto'` | Light or dark, following the system's `prefers-color-scheme`, live |
| a terminal theme name (`'dracula'`, `'nord'`, `'solarizedLight'`, ... see `theme list`) | That terminal theme; the panel's colors are derived from it |
| a `CliPanelTheme` object | `base` (`'light'`/`'dark'`/`'auto'`), `terminal` (name or xterm colors), `colors` (any of `background`, `headerBackground`, `border`, `text`, `textSecondary`, `accent`, `hoverBackground`, `activeBackground`, `danger`, `shadow`), `fontFamily`, `radius` |

Pass the host's own setting through, and the panel follows when it changes (React re-render, Vue reactivity, a new `options` object in Angular, or `panelRef.setTheme(theme)`):

```tsx
const { dark } = useAppSettings();
<CliPanel options={{
    theme: {
        base: dark ? 'dark' : 'light',
        colors: { accent: dark ? '#4f9be0' : '#2a6bba', headerBackground: dark ? '#13212f' : '#ffffff' },
        fontFamily: 'Onest Variable, sans-serif',
    },
}} />
```

- The host's `theme` is the default. A theme the user applies with the `theme` command (`theme apply dracula`, `theme set`, `theme import`) wins over it, is saved, and restyles the panel too; `theme reset` returns to the host's theme, which follows the host again from then on. Without a host `theme`, the terminals keep the user's saved theme and the panel uses the dark palette (or, with `syncTheme: true`, colors derived from the terminal).
- **Theme picker**: the panel's header has a theme button (a Theme group in the ⋮ menu of a narrow panel) with Auto, Light, Dark, Custom and, under "More themes", the terminal themes. A pick restyles the panel and all its terminals, is remembered in `localStorage` and wins over the host's `theme` on the next load; the host's next `theme` change (or `setTheme()`) applies again and forgets it. **Custom** shows color pickers for background, text and accent (starting from the current look, kept for the next time). The picker and the `theme` command share the command's saved state: a terminal theme is saved as `theme apply <name>`, Custom as custom colors, Auto/Light/Dark clear it as `theme reset` does; `theme apply` checks that theme in the picker, `theme set` shows its colors under Custom, `theme reset` returns the panel to the host's theme. The panel reports a pick as `{ theme, scheme, colors? }`: `(themeChange)` in Angular, `onThemeChange` in React, `@theme-change` in Vue, `callbacks.onThemeChange` on `CliPanelController` (`controller.pickTheme(name, colors?)` and `setCustomThemeColor(key, '#rrggbb')` pick from code). The host's own theme changes do not fire it. `themePicker: false` hides the picker.
- **Send key** (phones): the panel's keyboard button (Send key in the ⋮ menu of a narrow panel) lists the keys phone keyboards lack: Ctrl+C, Ctrl+L, Ctrl+A/E/U/K/R/W/Y/D (Ctrl+K deletes to the end, or opens the command palette on an empty line; Ctrl+R searches the history), Esc, Tab, Shift+Tab, ↑/↓ (history), and "Ctrl + key" (the next letter typed gets Ctrl; the button shows it). The keys of the full-screen command running (its `controls.keys`, e.g. nano's Save and Exit) come first. Keys are sent as real keydowns to the active terminal, which keeps the focus. `sendKeys: false` hides it. The same helpers are exported for hosts with their own key bars: `sendTerminalKey`, `sendTerminalKeyPress`, `CLI_SEND_KEYS`, `CLI_KEY_PRESSES`, `ctrlLetterPress`, `CliStickyModifier`, `applyStickyCtrlToKeyboard`.
- The dropdowns and the context menu use the theme too. Stylesheets can override the CSS variables (`--cli-panel-bg`, `--cli-panel-accent`, `--cli-panel-font`, `--cli-panel-radius`, ... listed at the top of `@qodalis/cli-panel/assets/cli-panel.css`).
- **Floating dock**: `position: 'floating'` (`CliPanelConfig.position`, also in the panel's position menu and `setPosition('floating')`) makes the panel a window: drag it by the bare header (not from a button, tab or menu), resize it from the grip in the bottom-right corner, 720 × 420 px at the bottom right with a 24 px margin at first (`floating: { width, height }` sets the initial size). The rectangle is remembered in `localStorage` (`cli-panel-floating-rect`, next to `cli-panel-position`), clamped to the viewport (also after a window resize; a corrupt or oversized saved rectangle is clamped or ignored). Collapse shows the header only, in place; maximize covers the viewport and restore returns to the rectangle. Under 640 px of viewport width it behaves as `bottom`. `CliPanelSnapshot.position` keeps `'floating'`, `effectivePosition` says where the panel is laid out, `floatingRect` is its rectangle. The position cycle is bottom, right, top, left, floating. `'floating'` joins the type `CliPanelPosition`: code that switches over every position needs a case.
- **Stacked panes**: a tab's panes are side by side (`row`, the default) or stacked (`column`), one direction per tab (no grids). The tab menu has `Split Right`, `Split Down` and `Rotate Panes`; in code `splitPane(tabId, 'column')` (the direction counts only for the first split, later splits follow the tab) and `rotatePanes(tabId)` (flips the direction, each pane keeps its share). `getState()` reports `CliPanelTabState.direction` and `CliPanelPaneState.heightPercent`. The tab's dot covers every pane: running when any pane runs, red when the last command of any pane failed (`CliPanelTabStatus.failed`); the red stays until the next command starts in that pane, or until the tab is selected or left.
- **Styling contract** (what a host may rely on; everything else in the stylesheet, such as class names, markup and element order, is internal and may change in any release): the variables `--cli-panel-bg`, `-header-bg`, `-border`, `-text`, `-text-secondary`, `-accent`, `-danger`, `-shadow`, `-font`, `-radius`, `-header-size`, `-bottom-offset`, `--cli-btn-hover-bg`, `--cli-btn-active-bg`, `--cli-status-idle|running|error|neutral|glow`, and the newer `--cli-panel-tab-bg`, `-tab-text`, `-tab-active-bg`, `-tab-active-text` (tabs), `--cli-panel-divider` (separators inside the panel), `--cli-panel-overlay-bg` (menus and dropdowns), `--cli-panel-focus-ring`, `--cli-panel-z-index` (panel and hide tab; menus sit 100 above) and `--cli-status-glow-tint`. An unset new variable falls back to what the panel used before (the tab text to `--cli-panel-text-secondary`, the divider to `--cli-panel-border`, ...). The root element `.cli-panel-wrapper` carries `data-position` (`bottom|top|left|right|floating`; a floating panel on a viewport under 640 px wide is docked at the bottom and reads `bottom`), `data-state` (`open|collapsed|maximized|hidden`; the wrapper stays in the page, hidden, while the hide tab shows) and `data-theme` (`dark|light`); `panelRootAttributes(snapshot)` of `@qodalis/cli-panel` returns them, and the Angular, React and Vue panels bind it. Menus, dropdowns, the context menu and the hide tab are rendered outside `.cli-panel-wrapper`, so a variable set only on the wrapper does not reach them: set it on `:root` (or on the whole selector list of the stylesheet header). Example: `:root { --cli-panel-tab-active-bg: #1f2937; --cli-panel-tab-active-text: #fff; --cli-panel-divider: transparent; --cli-panel-z-index: 5000; }` and `.cli-panel-wrapper[data-state='collapsed'] { opacity: .9; }`. Inline theme values win over a stylesheet.
- `resolvePanelTheme(theme, prefersDark, look?)` and `CliPanelModernPalettes` / `CliPanelPalettes` (modern and legacy look; from `@qodalis/cli-core`) give the resolved CSS variables and terminal theme, for hosts that style other parts of the page to match. Only the default and light themes ship in the first download: `await loadBuiltInThemes()` (cli-core) before `resolvePanelTheme` resolves any other built-in name, and `getBuiltInThemes()`, `BuiltInThemeNames` and `DefaultTheme`/`LightTheme` replace the removed `DefaultThemes`/`DefaultThemeInfos`. The last applied theme's colours are cached in `localStorage`, so a saved theme shows from the first paint.

### Panel tabs

The panel's tabs drag to reorder, reopen after closing (`Reopen Closed Tab`, the last 10) and, when they do not fit, scroll with a `⌄` button that lists them all. Three props of `CliPanel` / `<cli-panel>` (not part of `options`) control them: `persistTabs` (default `false`) restores the tabs (titles, order, active tab, pane layout) after a reload from `localStorage` (`qodalis-cli-panel:tabs:<panelId>`; running commands and the scrollback are not kept), `panelId` (default `default`) names the panel in that key so several panels on one page keep their own tabs, and `tabShortcuts` (default `true`) turns on the keys while focus is in the panel: Alt+1…8 activate a tab, Alt+9 the last one, Alt+T opens a tab, Alt+W closes the active one, Alt+Shift+T reopens the last closed one, Alt+Shift+←/→ move the active tab. Each is read once, at mount.

```tsx
<CliPanel persistTabs panelId="main" options={{ position: 'bottom' }} />
```

### Phones

The panel resizes with touch (pointer events on the grip, a bigger grip on touch screens), stays above the on-screen keyboard (it follows `visualViewport`, so the prompt stays visible while typing), is never taller than the visible area and stays below the status bar of apps that draw under it (`safe-area-inset-top`). On screens up to 600px wide the header keeps the title, the run state and the buttons on one line.

An app with its own bottom bar docks the panel above it with a CSS variable, never by overriding `bottom` (that would stop the panel from moving above the keyboard):

```css
:root { --cli-panel-bottom-offset: var(--tab-bar-height, 0px); }
```
