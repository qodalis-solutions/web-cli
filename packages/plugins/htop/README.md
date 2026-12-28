# @qodalis/cli-htop

The process and service monitor of the Qodalis CLI.

[![npm version](https://img.shields.io/npm/v/@qodalis/cli-htop.svg)](https://www.npmjs.com/package/@qodalis/cli-htop)
[![license](https://img.shields.io/npm/l/@qodalis/cli-htop.svg)](https://github.com/qodalis-solutions/web-cli/blob/main/LICENSE)

None of the commands has an `initialize()` or any effect before its first run, so all of them are lazy.
The code of the commands loads the first time one of them is used.

## Install

```bash
npm install @qodalis/cli-htop
```

Or install it at runtime in a running terminal:

```bash
pkg add htop
```

## Usage

Register `htopModule` with your terminal.

```typescript
import { htopModule } from '@qodalis/cli-htop';

// Angular (template)
// <cli [modules]="[htopModule]"></cli>

// Angular (DI, NgModule or application providers)
providers: [resolveCliModuleProvider(htopModule)];

// React
<Cli modules={[htopModule]} />

// Vue
<Cli :modules="[htopModule]" />

// Vanilla TypeScript (CliEngine from @qodalis/cli)
engine.registerModule(htopModule);
```

The processor classes are in the entry point `@qodalis/cli-htop/processors`; importing the module does not load them.

## Commands

| Command | Aliases | Description | Loads at startup |
|---|---|---|---|
| `htop` |  | Interactive process and service monitor | nothing |

All commands are lazy: the module registers stubs (name, aliases, description, parameters, sub-commands, examples, from
`src/lib/commands.manifest.ts`) and the real processors load on first use. Regenerate the manifest after changing a
command's declaration: `node tools/build-command-manifest.mjs packages/plugins/htop`.


## Development

```bash
pnpm nx build htop
pnpm nx test htop
```

## Build

Builds two outputs:
- **Module** (CJS + ESM, code split): `dist/htop/public-api.*`, `dist/htop/processors.*` and the commands chunk
- **IIFE bundle**: `dist/htop/umd/index.global.js` (for `pkg add`; one file, the commands inlined)
