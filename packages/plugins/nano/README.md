# @qodalis/cli-nano

The text editor of the Qodalis CLI.

[![npm version](https://img.shields.io/npm/v/@qodalis/cli-nano.svg)](https://www.npmjs.com/package/@qodalis/cli-nano)
[![license](https://img.shields.io/npm/l/@qodalis/cli-nano.svg)](https://github.com/qodalis-solutions/web-cli/blob/main/LICENSE)

None of the commands has an `initialize()` or any effect before its first run, so all of them are lazy.
The code of the commands loads the first time one of them is used.

## Install

```bash
npm install @qodalis/cli-nano
```

Or install it at runtime in a running terminal:

```bash
pkg add nano
```

## Usage

Register `nanoModule` with your terminal.

```typescript
import { nanoModule } from '@qodalis/cli-nano';

// Angular (template)
// <cli [modules]="[nanoModule]"></cli>

// Angular (DI, NgModule or application providers)
providers: [resolveCliModuleProvider(nanoModule)];

// React
<Cli modules={[nanoModule]} />

// Vue
<Cli :modules="[nanoModule]" />

// Vanilla TypeScript (CliEngine from @qodalis/cli)
engine.registerModule(nanoModule);
```

The processor classes are in the entry point `@qodalis/cli-nano/processors`; importing the module does not load them.

## Commands

| Command | Aliases | Description | Loads at startup |
|---|---|---|---|
| `nano` | `edit` | Open the built-in text editor | nothing |

All commands are lazy: the module registers stubs (name, aliases, description, parameters, sub-commands, examples, from
`src/lib/commands.manifest.ts`) and the real processors load on first use. Regenerate the manifest after changing a
command's declaration: `node tools/build-command-manifest.mjs packages/plugins/nano`.

The editor highlights the file by its extension when the CLI offers the syntax highlighter registry (`ICliSyntaxHighlighterRegistry_TOKEN`),
and searches with the CLI's accelerator (`ICliWasmAccelerator_TOKEN`); without either it works, in plain colours and with its own JavaScript search.

## Development

```bash
pnpm nx build nano
pnpm nx test nano
```

## Build

Builds two outputs:
- **Module** (CJS + ESM, code split): `dist/nano/public-api.*`, `dist/nano/processors.*` and the commands chunk
- **IIFE bundle**: `dist/nano/umd/index.global.js` (for `pkg add`; one file, the commands inlined)
