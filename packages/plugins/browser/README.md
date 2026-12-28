# @qodalis/cli-browser

What the browser does for the terminal in the Qodalis CLI: tabs, clipboard, downloads, requests, JavaScript.

[![npm version](https://img.shields.io/npm/v/@qodalis/cli-browser.svg)](https://www.npmjs.com/package/@qodalis/cli-browser)
[![license](https://img.shields.io/npm/l/@qodalis/cli-browser.svg)](https://github.com/qodalis-solutions/web-cli/blob/main/LICENSE)

None of the commands has an `initialize()` or any effect before its first run, so all of them are lazy. `eval` is disabled unless the host sets `allowEval: true`, and needs the permission `system:eval` when an auth module is loaded; the module declares that permission (`browserModule.permissions`), it used to be declared by the engine.
The code of the commands loads the first time one of them is used.

## Install

```bash
npm install @qodalis/cli-browser
```

Or install it at runtime in a running terminal:

```bash
pkg add browser
```

## Usage

Register `browserModule` with your terminal.

```typescript
import { browserModule } from '@qodalis/cli-browser';

// Angular (template)
// <cli [modules]="[browserModule]"></cli>

// Angular (DI, NgModule or application providers)
providers: [resolveCliModuleProvider(browserModule)];

// React
<Cli modules={[browserModule]} />

// Vue
<Cli :modules="[browserModule]" />

// Vanilla TypeScript (CliEngine from @qodalis/cli)
engine.registerModule(browserModule);
```

The processor classes are in the entry point `@qodalis/cli-browser/processors`; importing the module does not load them.

## Commands

| Command | Aliases | Description | Loads at startup |
|---|---|---|---|
| `open` |  | Open a URL in a new browser tab | nothing |
| `clipboard` | `cb`, `pbcopy` | Copy to or paste from the clipboard | nothing |
| `capture` | `export-output` | Export terminal output to a downloadable file | nothing |
| `ping` |  | Send ICMP-like pings to a host | nothing |
| `eval` | `calc`, `js` | Evaluate a JavaScript expression | nothing |

All commands are lazy: the module registers stubs (name, aliases, description, parameters, sub-commands, examples, from
`src/lib/commands.manifest.ts`) and the real processors load on first use. Regenerate the manifest after changing a
command's declaration: `node tools/build-command-manifest.mjs packages/plugins/browser`.

## Development

```bash
pnpm nx build browser
pnpm nx test browser
```

## Build

Builds two outputs:
- **Module** (CJS + ESM, code split): `dist/browser/public-api.*`, `dist/browser/processors.*` and the commands chunk
- **IIFE bundle**: `dist/browser/umd/index.global.js` (for `pkg add`; one file, the commands inlined)
