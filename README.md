<h1 align="center">Qodalis CLI</h1>

<p align="center">The terminal for your web app: a command line you embed in Angular, React, Vue or plain TypeScript, extend with plugins, and connect to a server (Node.js, .NET or Python). By Qodalis.</p>

<div align="center">

[![npm](https://img.shields.io/npm/v/@qodalis/cli.svg?label=%40qodalis%2Fcli)](https://www.npmjs.com/package/@qodalis/cli)
[![npm](https://img.shields.io/npm/v/@qodalis/angular-cli.svg?label=angular)](https://www.npmjs.com/package/@qodalis/angular-cli)
[![npm](https://img.shields.io/npm/v/@qodalis/react-cli.svg?label=react)](https://www.npmjs.com/package/@qodalis/react-cli)
[![npm](https://img.shields.io/npm/v/@qodalis/vue-cli.svg?label=vue)](https://www.npmjs.com/package/@qodalis/vue-cli)
[![Build](https://github.com/qodalis-solutions/web-cli/actions/workflows/build.yml/badge.svg?branch=develop)](https://github.com/qodalis-solutions/web-cli/actions/workflows/build.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://github.com/qodalis-solutions/web-cli/blob/main/LICENSE)

[Documentation](https://cli.qodalis.com/docs) &middot;
[Live demo](https://cli.qodalis.com/) &middot;
[Playground](https://cli.qodalis.com/docs/playground) &middot;
[Migrating to 2.0](https://cli.qodalis.com/docs/migrations/v2)

</div>

**Qodalis CLI** is a terminal for web applications: a command line you embed in Angular, React, Vue or plain TypeScript, extend with plugins, and connect to a server (Node.js, .NET or Python) to run commands there. It also works with no server at all.

Its parts:

- **The terminal engine** (`@qodalis/cli`) and the **Angular, React and Vue components** put the terminal in your app.
- **Plugins** add commands: install them with `pkg add` or bundle them.
- **The CLI servers** (Node.js, .NET, Python, the same API on all three) run commands on a machine behind your app, with their own server plugins.
- **`qd`** is the developer tool: scaffold, publish and check plugins.

Qodalis Console is the web interface for the same servers. It is a separate product by Qodalis with its own documentation at [console.qodalis.com](https://console.qodalis.com).

![Qodalis CLI 3.7 terminal showing the services and ps tables and a command not found error with hints](https://raw.githubusercontent.com/qodalis-solutions/web-cli/main/assets/look-output.png)

Tables, status badges and errors with a hint, as the 3.7 terminal draws them.

**This repository is the terminal**: the engine, the Angular, React and Vue components, the plugins and the docs site. Qodalis CLI renders an [xterm.js](https://xtermjs.org/) terminal in your app with a shell-like command line, built-in commands, themes and a runtime package manager. You add commands as **modules** (`ICliModule`): the 40 official plugins (34 here, 6 games in [cli-games](https://github.com/qodalis-solutions/cli-games)), your own commands, or packages installed at runtime with `pkg add`. It can also connect to a Qodalis CLI server (Node.js, .NET or Python) to run server-side commands.

## Try it online

Starter projects for each framework, using the published npm packages:

| Framework | StackBlitz | CodeSandbox | Gitpod | Repository |
|---|---|---|---|---|
| **Angular** | [![Open in StackBlitz](https://developer.stackblitz.com/img/open_in_stackblitz.svg)](https://stackblitz.com/github/qodalis-solutions/qodalis-cli-angular-example) | [![Open in CodeSandbox](https://codesandbox.io/static/img/play-codesandbox.svg)](https://codesandbox.io/p/github/qodalis-solutions/qodalis-cli-angular-example) | [![Open in Gitpod](https://gitpod.io/button/open-in-gitpod.svg)](https://gitpod.io/#https://github.com/qodalis-solutions/qodalis-cli-angular-example) | [source](https://github.com/qodalis-solutions/qodalis-cli-angular-example) |
| **React** | [![Open in StackBlitz](https://developer.stackblitz.com/img/open_in_stackblitz.svg)](https://stackblitz.com/github/qodalis-solutions/qodalis-cli-react-example) | [![Open in CodeSandbox](https://codesandbox.io/static/img/play-codesandbox.svg)](https://codesandbox.io/p/github/qodalis-solutions/qodalis-cli-react-example) | [![Open in Gitpod](https://gitpod.io/button/open-in-gitpod.svg)](https://gitpod.io/#https://github.com/qodalis-solutions/qodalis-cli-react-example) | [source](https://github.com/qodalis-solutions/qodalis-cli-react-example) |
| **Vue** | [![Open in StackBlitz](https://developer.stackblitz.com/img/open_in_stackblitz.svg)](https://stackblitz.com/github/qodalis-solutions/qodalis-cli-vue-example) | [![Open in CodeSandbox](https://codesandbox.io/static/img/play-codesandbox.svg)](https://codesandbox.io/p/github/qodalis-solutions/qodalis-cli-vue-example) | [![Open in Gitpod](https://gitpod.io/button/open-in-gitpod.svg)](https://gitpod.io/#https://github.com/qodalis-solutions/qodalis-cli-vue-example) | [source](https://github.com/qodalis-solutions/qodalis-cli-vue-example) |
| **Vanilla TypeScript** | [![Open in StackBlitz](https://developer.stackblitz.com/img/open_in_stackblitz.svg)](https://stackblitz.com/github/qodalis-solutions/qodalis-cli-vanilla-example) | [![Open in CodeSandbox](https://codesandbox.io/static/img/play-codesandbox.svg)](https://codesandbox.io/p/github/qodalis-solutions/qodalis-cli-vanilla-example) | [![Open in Gitpod](https://gitpod.io/button/open-in-gitpod.svg)](https://gitpod.io/#https://github.com/qodalis-solutions/qodalis-cli-vanilla-example) | [source](https://github.com/qodalis-solutions/qodalis-cli-vanilla-example) |

Or try the terminal and write your own commands in the [docs playground](https://cli.qodalis.com/docs/playground).

## Install

| Framework  | Package                                                                    | Install                               |
| ---------- | -------------------------------------------------------------------------- | ------------------------------------- |
| Angular    | [`@qodalis/angular-cli`](https://www.npmjs.com/package/@qodalis/angular-cli) | `npm install @qodalis/angular-cli @qodalis/cli-panel`    |
| React      | [`@qodalis/react-cli`](https://www.npmjs.com/package/@qodalis/react-cli)     | `npm install @qodalis/react-cli @qodalis/cli-panel`      |
| Vue 3      | [`@qodalis/vue-cli`](https://www.npmjs.com/package/@qodalis/vue-cli)         | `npm install @qodalis/vue-cli @qodalis/cli-panel`        |
| Vanilla TS | [`@qodalis/cli`](https://www.npmjs.com/package/@qodalis/cli)                 | `npm install @qodalis/cli @qodalis/cli-core` |
| Electron   | [`@qodalis/electron-cli`](https://www.npmjs.com/package/@qodalis/electron-cli) | `npm install @qodalis/electron-cli` (with a wrapper above) |

Plugins are separate packages, for example `npm install @qodalis/cli-guid`.

Since 3.0 the engine is small: it has the shell commands (`help`, `echo`, `alias`, `export`, `pkg`, `theme`, ...) and nothing else. The other built-in commands are packages. Add them all with a preset, or one package at a time:

| Preset | Install | What it adds |
| --- | --- | --- |
| `standardPreset` | `npm install @qodalis/cli-preset-standard` | nano, htop, text, datetime, convert, browser, system, debug: every command that needs no server |
| `fullPreset` | `npm install @qodalis/cli-preset-full` | the standard preset and the server client (`@qodalis/cli-server`): the command set of 2.x |

```typescript
import { fullPreset } from '@qodalis/cli-preset-full';
// <Cli modules={[...fullPreset, guidModule]} />
```

Plugins (and the command packages) depend on `@qodalis/cli-core` only. See [Architecture](https://cli.qodalis.com/docs/architecture) and, when upgrading, [Migrating to 3.0](https://cli.qodalis.com/docs/migrations/v3).

## Quick start

Each example shows a terminal with the `guid` plugin. Pass any number of modules.

### Angular

Angular 22 or later. Add the stylesheet to `angular.json`:

```json
"styles": ["node_modules/@qodalis/angular-cli/src/assets/styles.css"]
```

```typescript
import { Component } from '@angular/core';
import { CliModule } from '@qodalis/angular-cli';
import { ICliModule } from '@qodalis/cli-core';
import { guidModule } from '@qodalis/cli-guid';

@Component({
    selector: 'app-root',
    imports: [CliModule],
    template: `<cli [modules]="modules" height="100vh" />`,
})
export class AppComponent {
    modules: ICliModule[] = [guidModule];
}
```

`<cli-panel>` is a collapsible panel docked to the page. To register modules app-wide through DI instead of the `modules` input, add `resolveCliModuleProvider(guidModule)` to your providers.

### React

React 18 or 19.

```tsx
import '@qodalis/react-cli/styles.css';
import { Cli } from '@qodalis/react-cli';
import { guidModule } from '@qodalis/cli-guid';

export function App() {
    return <Cli modules={[guidModule]} style={{ height: '100vh' }} />;
}
```

### Vue

```vue
<script setup lang="ts">
import '@qodalis/vue-cli/styles.css';
import { Cli } from '@qodalis/vue-cli';
import { guidModule } from '@qodalis/cli-guid';
</script>

<template>
    <Cli :modules="[guidModule]" :style="{ height: '100vh' }" />
</template>
```

React and Vue also export `CliPanel`, and `CliConfigProvider` to share `modules` and `options` with every terminal below it.

### Vanilla TypeScript

```typescript
import '@qodalis/cli/assets/styles.css';
import { CliEngine } from '@qodalis/cli';
import { guidModule } from '@qodalis/cli-guid';

const engine = new CliEngine(document.getElementById('terminal')!);
engine.registerModule(guidModule);
await engine.start();
```

## Your own commands

A command is an `ICliCommandProcessor`; a module groups processors (and optional services, translations and lifecycle hooks):

```typescript
import {
    API_VERSION,
    CliProcessCommand,
    ICliCommandProcessor,
    ICliExecutionContext,
    ICliModule,
} from '@qodalis/cli-core';

class GreetCommandProcessor implements ICliCommandProcessor {
    command = 'greet';
    description = 'Greet someone by name';
    valueRequired = true;

    async processCommand(command: CliProcessCommand, context: ICliExecutionContext): Promise<void> {
        context.writer.writeSuccess(`Hello, ${command.value}!`);
    }
}

export const greetModule: ICliModule = {
    apiVersion: API_VERSION,
    name: 'my-app-commands',
    processors: [new GreetCommandProcessor()],
};
```

Register it like any plugin: the `modules` input/prop, `resolveCliModuleProvider(greetModule)` in Angular, or `engine.registerModule(greetModule)`. To publish a reusable plugin, scaffold it with [`qd init`](https://cli.qodalis.com/docs/qd) (`npm i -g qodalis`; `qd` is also `qodalis`) and publish it with `qd publish`. See [Core concepts](https://cli.qodalis.com/docs/core-concepts) and [Create a plugin](https://cli.qodalis.com/docs/create-plugin).

## Output and input

Since 3.7 the terminal has a refreshed look (`look: 'legacy'` keeps the 3.6 one). A command draws its output through `context.view`: tables, key/value blocks, trees, lists, sections, errors with a hint, badges, live task lists and tabs. Captured output (a pipe, a file, `$(...)`) gets the same data as plain text, so scripts keep working. Always `await` a call.

```typescript
async processCommand(command: CliProcessCommand, context: ICliExecutionContext): Promise<void> {
    await context.view.table(
        ['Name', { header: 'Size', align: 'right' }],
        [['core', 12], ['cli', { text: '80 KB', status: 'success' }]],
        { title: 'Packages' },
    );
    await context.view.keyValue({ Version: '3.7.0', Look: 'modern' }, { title: 'Engine' });
}
```

`context.reader` asks for input: `readLine` (with `validate`, `validateOnType`, `suggestions`, `maxLength`), `readPassword` (`reveal`, `validate`), `readConfirm`, `readSelect` and `readMultiSelect` (paging, `min`/`max`), `readNumber` (`step`, `slider`), `readDate`, `readFile`, `readText` (several lines), `readSearch` (results from a source as you type), `readSteps` (Esc goes back a step) and `readForm`, which asks for several values on one screen and shows fields with a `section` as tabs:

```typescript
const values = await context.reader.readForm('New server', [
    { name: 'name', label: 'Name', kind: 'text', required: true },
    { name: 'url', label: 'URL', kind: 'text', placeholder: 'http://localhost:8047' },
    { name: 'secure', label: 'Require sign-in', kind: 'confirm', default: true },
]);
if (values === null) return; // cancelled
```

![A New user form in the terminal with the Account, Access and Notes sections as tabs and a row of key hints](https://raw.githubusercontent.com/qodalis-solutions/web-cli/main/assets/look-controls.png)

`readForm` shows fields with a `section` as tabs, with a row of key hints below.

![A full-screen tabbed view with the Overview, Rows and Slow tabs, the Rows tab selected and scrolled](https://raw.githubusercontent.com/qodalis-solutions/web-cli/main/assets/look-tabs.png)

A tabbed view switches between tabs with the arrow keys and scrolls long ones.

See [Core concepts](https://cli.qodalis.com/docs/core-concepts) for every view method and control.

## Configuration

Options go to the `options` input/prop or the `CliEngine` constructor:

```typescript
import { CliEngineOptions } from '@qodalis/cli';

const options: CliEngineOptions = {
    welcome: { message: 'Welcome to My App', show: 'daily' }, // or false
    servers: [{ name: 'node', url: 'http://localhost:8047' }],
    terminalOptions: { fontSize: 14 },
};
```

All options are listed in [Configuration](https://cli.qodalis.com/docs/configuration).

## Features

- **Shell-like command line**: `&&`, `||`, `;`, pipes, `>`/`>>` redirects, aliases, history search, tab completion and readline shortcuts (`hotkeys` lists them).
- **Built-in commands**: `help`, `theme`, `pkg`, `history`, `alias` in the engine; `json`, `diff`, `random`, `timestamp`, `convert`, `color`, `clipboard`, `ps`/`kill`, `htop` and more in the packages of the presets, loaded on first use. See [Built-in commands](https://cli.qodalis.com/docs/built-in-commands).
- **Runtime packages**: `pkg add guid` installs a plugin from npm (unpkg or jsdelivr) without rebuilding the app. `pkg browse`, `pkg search` and `pkg info` read the [plugin store](https://plugins.qodalis.com), which checks that a version fits the CLI and pins the hash of its bundle; [publish yours](https://cli.qodalis.com/docs/publishing-plugins) with `pkg publish`.
- **Output view**: `context.view` draws tables, key/value blocks, trees, lists, errors with a hint, task lists and tabs in one style.
- **Interactive input**: line, password, confirm, select, multi-select, number, date, file, multi-line text and search prompts, multi-field forms (with sections as tabs) and step-by-step questions, progress bars, spinners and a full-screen mode for editors and games.
- **Themes**: 29 built-in themes, custom colors and fonts.
- **Panel**: a dockable panel with tabs, split panes, resizing and maximize. Tabs drag to reorder, reopen after closing, have keyboard shortcuts (Alt+T, Alt+W, Alt+1…9) and a list of all tabs, and can be restored after a reload (`persistTabs`).
- **Users and permissions** (users plugin): login, `su`, groups, permissions and per-user history.
- **Server integration**: run commands on a backend, stream output, open a remote shell, browse the server filesystem, query databases with the data explorer.
- **i18n**: 10 language packs.

## Plugins

Install from npm and pass the module, or run `pkg add <name>` in the terminal.

| Package | Module | Commands |
| --- | --- | --- |
| [`@qodalis/cli-browser-storage`](https://www.npmjs.com/package/@qodalis/cli-browser-storage) | `browserStorageModule` | `local-storage`, `cookies` |
| [`@qodalis/cli-chart`](https://www.npmjs.com/package/@qodalis/cli-chart) | `chartModule` | `chart` |
| [`@qodalis/cli-cron`](https://www.npmjs.com/package/@qodalis/cli-cron) | `cronModule` | `cron` |
| [`@qodalis/cli-csv`](https://www.npmjs.com/package/@qodalis/cli-csv) | `csvModule` | `csv` |
| [`@qodalis/cli-curl`](https://www.npmjs.com/package/@qodalis/cli-curl) | `curlModule` | `curl` |
| [`@qodalis/cli-data-explorer`](https://www.npmjs.com/package/@qodalis/cli-data-explorer) | `dataExplorerModule` | `data-explorer` (SQL, MongoDB, Redis, Elasticsearch via a server) |
| [`@qodalis/cli-debug`](https://www.npmjs.com/package/@qodalis/cli-debug) | `debugModule` | `debug`, `events`, `feedback` |
| [`@qodalis/cli-encode`](https://www.npmjs.com/package/@qodalis/cli-encode) | `encodeModule` | `base64`, `hex`, `url`, `jwt`, `hash`, `rot`, `morse`, `binary` |
| [`@qodalis/cli-files`](https://www.npmjs.com/package/@qodalis/cli-files) | `filesModule` | `ls`, `cd`, `cat`, `nano`, `mkdir`, `touch`, `rm`, `cp`, `grep`, `tree` |
| [`@qodalis/cli-guid`](https://www.npmjs.com/package/@qodalis/cli-guid) | `guidModule` | `guid` |
| [`@qodalis/cli-htop`](https://www.npmjs.com/package/@qodalis/cli-htop) | `htopModule` | `htop` |
| [`@qodalis/cli-markdown`](https://www.npmjs.com/package/@qodalis/cli-markdown) | `markdownModule` | `md` |
| [`@qodalis/cli-nano`](https://www.npmjs.com/package/@qodalis/cli-nano) | `nanoModule` | `nano` |
| [`@qodalis/cli-password-generator`](https://www.npmjs.com/package/@qodalis/cli-password-generator) | `passwordGeneratorModule` | `generate-password` |
| [`@qodalis/cli-qr`](https://www.npmjs.com/package/@qodalis/cli-qr) | `qrModule` | `qr` |
| [`@qodalis/cli-regex`](https://www.npmjs.com/package/@qodalis/cli-regex) | `regexModule` | `regex` |
| [`@qodalis/cli-scp`](https://www.npmjs.com/package/@qodalis/cli-scp) | `scpModule` | `scp` |
| [`@qodalis/cli-server`](https://www.npmjs.com/package/@qodalis/cli-server) | `serverModule` | `server`, `ssh` (and the connection to Qodalis CLI servers) |
| [`@qodalis/cli-server-jobs`](https://www.npmjs.com/package/@qodalis/cli-server-jobs) | `jobsModule` | `server jobs` |
| [`@qodalis/cli-server-logs`](https://www.npmjs.com/package/@qodalis/cli-server-logs) | `serverLogsModule` | `server logs` |
| [`@qodalis/cli-speed-test`](https://www.npmjs.com/package/@qodalis/cli-speed-test) | `speedTestModule` | `speed-test` |
| [`@qodalis/cli-stopwatch`](https://www.npmjs.com/package/@qodalis/cli-stopwatch) | `stopwatchModule` | `stopwatch` |
| [`@qodalis/cli-system`](https://www.npmjs.com/package/@qodalis/cli-system) | `systemModule` | `ps`, `kill`, `services`, `uname`, `uptime`, `screen` |
| [`@qodalis/cli-text`](https://www.npmjs.com/package/@qodalis/cli-text) | `textModule` | `string`, `json`, `diff`, `lorem`, `random`, `seq`, `yes` |
| [`@qodalis/cli-text-to-image`](https://www.npmjs.com/package/@qodalis/cli-text-to-image) | `textToImageModule` | `text-to-image` |
| [`@qodalis/cli-todo`](https://www.npmjs.com/package/@qodalis/cli-todo) | `todoModule` | `todo` |
| [`@qodalis/cli-users`](https://www.npmjs.com/package/@qodalis/cli-users) | `usersModule` | `login`, `su`, `whoami`, `adduser`, `perms`, `sessions`, ... |
| [`@qodalis/cli-wget`](https://www.npmjs.com/package/@qodalis/cli-wget) | `wgetModule` | `wget` |
| [`@qodalis/cli-yesno`](https://www.npmjs.com/package/@qodalis/cli-yesno) | `yesnoModule` | `yesno` |

**Games** ([cli-games](https://github.com/qodalis-solutions/cli-games), same `@qodalis/cli-<game>` names): [`@qodalis/cli-2048`](https://www.npmjs.com/package/@qodalis/cli-2048) (`game2048Module`), [`@qodalis/cli-minesweeper`](https://www.npmjs.com/package/@qodalis/cli-minesweeper), [`@qodalis/cli-snake`](https://www.npmjs.com/package/@qodalis/cli-snake), [`@qodalis/cli-sudoku`](https://www.npmjs.com/package/@qodalis/cli-sudoku), [`@qodalis/cli-tetris`](https://www.npmjs.com/package/@qodalis/cli-tetris), [`@qodalis/cli-wordle`](https://www.npmjs.com/package/@qodalis/cli-wordle).

**Language packs**: `@qodalis/cli-lang-<code>` for `de`, `es`, `fr`, `it`, `ja`, `ko`, `pt`, `ro`, `ru`, `zh` (`langDeModule`, ...).

Details and examples for each plugin: [Plugins](https://cli.qodalis.com/docs/plugins).

## Ecosystem

The other parts of Qodalis live in their own repositories:

| Repository | What it is |
| --- | --- |
| [cli-games](https://github.com/qodalis-solutions/cli-games) | The game plugins (`@qodalis/cli-2048`, `-minesweeper` and the others) |
| [server-node](https://github.com/qodalis-solutions/server-node) | Qodalis CLI server for Node.js (`@qodalis/server-node`): server commands, shell, filesystem, data explorer, jobs, MCP |
| [server-dotnet](https://github.com/qodalis-solutions/server-dotnet) | The Qodalis CLI server for ASP.NET Core (NuGet `Qodalis.Server`) |
| [server-python](https://github.com/qodalis-solutions/server-python) | The Qodalis CLI server for FastAPI (PyPI `qodalis-server`) |
| [qodalis-console](https://github.com/qodalis-solutions/qodalis-console) | Qodalis Console, the web interface of a server, served at `/qd/admin` ([documentation](https://console.qodalis.com)) |
| [mcp-cli](https://github.com/qodalis-solutions/mcp-cli) | `@qodalis/mcp-cli`: MCP server for Claude Code and other AI clients |
| [pwa-cli](https://github.com/qodalis-solutions/pwa-cli) | The terminal as an installable PWA and an [Android app](https://play.google.com/store/apps/details?id=com.qodalis.cli) |
| [Angular](https://github.com/qodalis-solutions/qodalis-cli-angular-example), [React](https://github.com/qodalis-solutions/qodalis-cli-react-example), [Vue](https://github.com/qodalis-solutions/qodalis-cli-vue-example) and [vanilla](https://github.com/qodalis-solutions/qodalis-cli-vanilla-example) examples | Starter apps using the npm packages ([try them online](#try-it-online)) |

Connecting a server: [Server integration](https://cli.qodalis.com/docs/server-integration).

## AI-assisted development

- **[`@qodalis/mcp-cli`](https://www.npmjs.com/package/@qodalis/mcp-cli)** gives Claude Code (or any MCP client) the docs, the published API declarations and the plugin scaffolder, with no server needed:

  ```bash
  claude mcp add qd -- npx -y @qodalis/mcp-cli
  ```

  Set `QD_URL` (and `QD_TOKEN`) to also expose a running server's commands, filesystem and data sources as MCP tools.
- **[llms.txt](https://cli.qodalis.com/llms.txt)** and **[llms-full.txt](https://cli.qodalis.com/llms-full.txt)**: the plugin API guide for language models.

See [AI plugin development](https://cli.qodalis.com/docs/ai-plugin-development).

## Development

This repository is a pnpm 12 + Nx 24 monorepo (Node 22):

```bash
pnpm install
pnpm run build                # all packages, in dependency order
pnpm exec nx test <project>   # Jasmine + Karma (ChromeHeadless), e.g. nx test guid
pnpm run lint
pnpm run serve:docs           # docs site on http://localhost:4300
pnpm run serve:angular-demo   # also serve:react-demo, serve:vue-demo, serve:vanilla-demo
pnpm run qd init <name> --description "<desc>" --processor-name <Name>
```

| Path | Contents |
| --- | --- |
| `packages/core` | `@qodalis/cli-core`: interfaces, models, themes, utilities |
| `packages/cli` | `@qodalis/cli`: the engine and built-in commands |
| `packages/angular-cli`, `react-cli`, `vue-cli`, `electron-cli` | Framework wrappers |
| `packages/qodalis-cli` | `qodalis`: the `qd` command-line tool (scaffold, sign in, publish plugins) |
| `packages/plugins/*` | The 34 plugins (the games live in [cli-games](https://github.com/qodalis-solutions/cli-games)) |
| `apps/` | Docs site and demo apps |

[CONTRIBUTING.md](https://github.com/qodalis-solutions/web-cli/blob/main/CONTRIBUTING.md) covers branches and pull requests, [DEVELOPER.md](https://github.com/qodalis-solutions/web-cli/blob/main/DEVELOPER.md) the architecture and build details.

## License

[MIT](https://github.com/qodalis-solutions/web-cli/blob/main/LICENSE)
