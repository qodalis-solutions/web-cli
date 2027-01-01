# @qodalis/cli

The framework-agnostic engine of [Qodalis CLI](https://github.com/qodalis-solutions/web-cli): terminal, command line, executor, built-in commands and package manager. The Angular, React, Vue and Electron packages are thin wrappers around it.

[![npm](https://img.shields.io/npm/v/@qodalis/cli.svg)](https://www.npmjs.com/package/@qodalis/cli)
[![Build](https://github.com/qodalis-solutions/web-cli/actions/workflows/build.yml/badge.svg?branch=develop)](https://github.com/qodalis-solutions/web-cli/actions/workflows/build.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://github.com/qodalis-solutions/web-cli/blob/main/LICENSE)

## Install

```bash
npm install @qodalis/cli @qodalis/cli-core
```

Use it directly in plain TypeScript, or in a framework without a wrapper. For Angular, React or Vue, install [`@qodalis/angular-cli`](https://www.npmjs.com/package/@qodalis/angular-cli), [`@qodalis/react-cli`](https://www.npmjs.com/package/@qodalis/react-cli) or [`@qodalis/vue-cli`](https://www.npmjs.com/package/@qodalis/vue-cli) instead.

## Usage

```typescript
import '@qodalis/cli/assets/styles.css';
import { CliEngine } from '@qodalis/cli';
import { guidModule } from '@qodalis/cli-guid';

const engine = new CliEngine(document.getElementById('terminal')!, {
    welcome: { message: 'Welcome to My App', show: 'daily' },
    terminalOptions: { fontSize: 14 },
});

engine.registerModule(guidModule);
await engine.start();
```

| `CliEngine` member | Purpose |
| --- | --- |
| `new CliEngine(container, options?)` | Creates the engine on a container element (`CliEngineOptions`) |
| `registerModule(module)`, `registerModules(modules)` | Adds commands, services and translations from an `ICliModule` (before `start()`) |
| `registerService(token, value)` | Provides a service to commands (before `start()`) |
| `start()` | Boots the modules and opens the terminal |
| `execute(command)` | Runs a command line as if typed |
| `focus()`, `getTerminal()`, `getContext()` | Focus, the xterm.js `Terminal`, the execution context |
| `setTheme(theme)` | Restyles the terminal (xterm colors) and the background around it |
| `snapshot()` | Captures the terminal state (restore it with the `snapshot` option) |
| `destroy()` | Disposes the terminal, background services and listeners |

Tests can run commands without a browser terminal through `CliTestHarness` (package `@qodalis/cli-testing`, a dev dependency).

## Since 3.0: a small engine

The engine has the shell and the commands every script needs; the other built-in commands are packages (`@qodalis/cli-nano`, `-htop`, `-text`, `-datetime`, `-convert`, `-browser`, `-system`, `-debug`, `-server`). Register `...standardPreset` (`@qodalis/cli-preset-standard`) or `...fullPreset` (`@qodalis/cli-preset-full`, the same command set as 2.x) with `engine.registerModules([...])` (the wrappers take them as `modules`), or install one with `pkg add <name>`. A command that moved and is not installed says which package has it. See [Architecture](https://cli.qodalis.com/docs/architecture) and [Migrating to 3.0](https://cli.qodalis.com/docs/migrations/v3).

## What is in it

- `run()` (`context.run`, `executor.run(command, options, context)`): call a command from code and get `{ exitCode, data, output, error }` back, each call in its own process scope (it leaves the person's `$?` alone), with an `AbortSignal`, `timeoutMs` (a non-interactive run stops after 60,000 ms unless given, `0` = none), captured output and, unless `interactive`, no prompts and no way to take over the terminal (full screen, a context processor and the prompt line are refused with `error.code: 'interactive'`). `data` is only what the command returned with `process.output`, its text is `output`. Both forms resolve from the root commands (`inContext: true` for the person's context). The object form `{ command, args, options }` passes values verbatim: `command` is the full path (a string or an array of words, an unknown word is exit 127), `args` are positionals one by one, a `repeatable` option is always an array. An abort that is already there, or lands during guards or hooks, stops the command before it runs. `registry.describe()` (sorted by name) and `help --json` list every command and parameter as JSON. `CliTestHarness.run` does the same in tests, and the testing helper `runCliFileSystemContract` checks an `ICliFileSystem`.
- `registry.describe({ locale })` and `help --json` return translated descriptions (current language by default, `'en'` for English); `help` translates options, sub-commands, long descriptions, examples and choice labels from the language packs (`cli.<path>.options.<name>.description`). `CliTestHarness` has a `translator` and `run()`.
- `runCliFileSystemContract` (from `@qodalis/cli-testing`, not in core's runtime bundle) checks an `ICliFileSystem` implementation against the shared contract (`''`, `..` above the root, trailing slashes, listing a file, appending without a parent, binary round trips or `unsupported`); `CliMemoryFileSystem` and the files plugin's adapter both pass it.
- The refreshed look (`look: 'modern'`, the default; `'legacy'` keeps the 3.6 one) and `context.view`, the output helpers commands use: `table`, `keyValue`, `tree`, `list`, `section`, `error`, `hint`, `badge`, `tasks` and `tabs` (drawn on the alternate screen like a pager; closing prints the tab that was showing). Captured output (pipes, files, `$(...)`) gets plain text.
- Input controls on `context.reader`: `readLine` (validation, suggestions, `maxLength`), `readPassword` (`reveal`), `readSelect`/`readMultiSelect` (paging, `min`/`max`), `readNumber` (`step`, `slider`), `readDate`, `readFile`, `readText`, `readSearch`, `readForm` (fields with a `section` show as tabs: `tab next · pgdn section · ctrl+s submit · esc cancel`) and `readSteps`.
- Command line with history, completion, readline shortcuts, `&&`, `||`, `;`, pipes and `>`/`>>` redirects.
- Commands in the engine: `help`, `clear`, `echo`, `history`, `version`, `alias`, `unalias`, `export`, `unset`, `env`, `test`, `true`, `false`, `sleep`, `hotkeys`, and (loaded on first use) `pkg`, `configure`, `theme`, `font-size`, `snippet`. The other commands (`json`, `diff`, `cal`, `convert`, `ps`, `htop`, `nano` and more) are in the packages of the presets ([full list](https://cli.qodalis.com/docs/built-in-commands)).
- `pkg`: installs plugins from npm at runtime; `pkg browse`/`search`/`info` read the plugin store (`packageSources.marketplace`: a private one's URL, or `false`), and installs from it are checked for fit and against the bundle's recorded SHA-384.
- Server connections (`servers` option, read by the server module of `@qodalis/cli-server`, so add `serverModule` or `fullPreset`): remote commands, streamed output, `ssh` shell sessions.
- The dockable panel with tabs and split panes used by the wrappers (the package `@qodalis/cli-panel`, since 3.0 not part of this one): light, dark, `auto` and custom themes (`theme` option), touch resizing, and it stays above the on-screen keyboard on phones.
- `theme` option: `'dark'`, `'light'`, `'auto'`, a terminal theme name or a `CliPanelTheme`; it is the default, and a theme the user applies with the `theme` command wins over it until `theme reset`. The panel's theme picker (`themePicker`, on by default) offers Auto, Light, Dark, Custom colors and the terminal themes, shares the `theme` command's saved state, remembers the pick and reports it through `onThemeChange`. On phones, its Send key menu (`sendKeys`) sends Ctrl, Esc, Tab and the arrows the on-screen keyboard lacks.

## Documentation

- [Engine API](https://cli.qodalis.com/docs/engine-api) and [Configuration](https://cli.qodalis.com/docs/configuration)
- [Core concepts](https://cli.qodalis.com/docs/core-concepts) and [creating a plugin](https://cli.qodalis.com/docs/create-plugin)
- [Migrating to 2.0](https://cli.qodalis.com/docs/migrations/v2)

## License

[MIT](https://github.com/qodalis-solutions/web-cli/blob/main/LICENSE)
