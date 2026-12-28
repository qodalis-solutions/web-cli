# @qodalis/cli-convert

Units and colors in the Qodalis CLI.

[![npm version](https://img.shields.io/npm/v/@qodalis/cli-convert.svg)](https://www.npmjs.com/package/@qodalis/cli-convert)
[![license](https://img.shields.io/npm/l/@qodalis/cli-convert.svg)](https://github.com/qodalis-solutions/web-cli/blob/main/LICENSE)

None of the commands has an `initialize()` or any effect before its first run, so all of them are lazy.
The code of the commands loads the first time one of them is used.

## Install

```bash
npm install @qodalis/cli-convert
```

Or install it at runtime in a running terminal:

```bash
pkg add convert
```

## Usage

Register `convertModule` with your terminal.

```typescript
import { convertModule } from '@qodalis/cli-convert';

// Angular (template)
// <cli [modules]="[convertModule]"></cli>

// Angular (DI, NgModule or application providers)
providers: [resolveCliModuleProvider(convertModule)];

// React
<Cli modules={[convertModule]} />

// Vue
<Cli :modules="[convertModule]" />

// Vanilla TypeScript (CliEngine from @qodalis/cli)
engine.registerModule(convertModule);
```

The processor classes are in the entry point `@qodalis/cli-convert/processors`; importing the module does not load them.

## Commands

| Command | Aliases | Description | Loads at startup |
|---|---|---|---|
| `convert` | `conv` | Convert between units (length, weight, temperature, data) | nothing |
| `color` | `colour` | Convert and preview colors (hex, rgb, hsl) | nothing |

All commands are lazy: the module registers stubs (name, aliases, description, parameters, sub-commands, examples, from
`src/lib/commands.manifest.ts`) and the real processors load on first use. Regenerate the manifest after changing a
command's declaration: `node tools/build-command-manifest.mjs packages/plugins/convert`.

## Development

```bash
pnpm nx build convert
pnpm nx test convert
```

## Build

Builds two outputs:
- **Module** (CJS + ESM, code split): `dist/convert/public-api.*`, `dist/convert/processors.*` and the commands chunk
- **IIFE bundle**: `dist/convert/umd/index.global.js` (for `pkg add`; one file, the commands inlined)
