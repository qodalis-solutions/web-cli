# @qodalis/cli-datetime

Dates and times in the Qodalis CLI.

[![npm version](https://img.shields.io/npm/v/@qodalis/cli-datetime.svg)](https://www.npmjs.com/package/@qodalis/cli-datetime)
[![license](https://img.shields.io/npm/l/@qodalis/cli-datetime.svg)](https://github.com/qodalis-solutions/web-cli/blob/main/LICENSE)

None of the commands has an `initialize()` or any effect before its first run, so all of them are lazy.
The code of the commands loads the first time one of them is used.

## Install

```bash
npm install @qodalis/cli-datetime
```

Or install it at runtime in a running terminal:

```bash
pkg add datetime
```

## Usage

Register `datetimeModule` with your terminal.

```typescript
import { datetimeModule } from '@qodalis/cli-datetime';

// Angular (template)
// <cli [modules]="[datetimeModule]"></cli>

// Angular (DI, NgModule or application providers)
providers: [resolveCliModuleProvider(datetimeModule)];

// React
<Cli modules={[datetimeModule]} />

// Vue
<Cli :modules="[datetimeModule]" />

// Vanilla TypeScript (CliEngine from @qodalis/cli)
engine.registerModule(datetimeModule);
```

The processor classes are in the entry point `@qodalis/cli-datetime/processors`; importing the module does not load them.

## Commands

| Command | Aliases | Description | Loads at startup |
|---|---|---|---|
| `cal` | `calendar` | Display a calendar | nothing |
| `time` | `date` | Display the current local and UTC time | nothing |
| `timestamp` | `ts`, `epoch` | Convert between Unix timestamps and dates | nothing |

All commands are lazy: the module registers stubs (name, aliases, description, parameters, sub-commands, examples, from
`src/lib/commands.manifest.ts`) and the real processors load on first use. Regenerate the manifest after changing a
command's declaration: `node tools/build-command-manifest.mjs packages/plugins/datetime`.

## Development

```bash
pnpm nx build datetime
pnpm nx test datetime
```

## Build

Builds two outputs:
- **Module** (CJS + ESM, code split): `dist/datetime/public-api.*`, `dist/datetime/processors.*` and the commands chunk
- **IIFE bundle**: `dist/datetime/umd/index.global.js` (for `pkg add`; one file, the commands inlined)
