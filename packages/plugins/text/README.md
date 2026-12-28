# @qodalis/cli-text

Produce, change, format and compare text in the Qodalis CLI.

[![npm version](https://img.shields.io/npm/v/@qodalis/cli-text.svg)](https://www.npmjs.com/package/@qodalis/cli-text)
[![license](https://img.shields.io/npm/l/@qodalis/cli-text.svg)](https://github.com/qodalis-solutions/web-cli/blob/main/LICENSE)

Replaces `@qodalis/cli-string` (the `string` command) and takes `json`, `diff`, `lorem`, `random`, `seq` and `yes`
out of the engine. The code of the commands (and `lodash`) loads the first time one of them is used.

## Install

```bash
npm install @qodalis/cli-text
```

Or install it at runtime in a running terminal:

```bash
pkg add text
```

## Usage

Register `textModule` with your terminal.

```typescript
import { textModule } from '@qodalis/cli-text';

// Angular (template)
// <cli [modules]="[textModule]"></cli>

// Angular (DI, NgModule or application providers)
providers: [resolveCliModuleProvider(textModule)];

// React
<Cli modules={[textModule]} />

// Vue
<Cli :modules="[textModule]" />

// Vanilla TypeScript (CliEngine from @qodalis/cli)
engine.registerModule(textModule);
```

The processor classes (`CliStringCommandProcessor`, `CliJsonCommandProcessor`, `computeDiff`, ...) are in the entry
point `@qodalis/cli-text/processors`; importing the module does not load them.

## Commands

| Command | Aliases | Description | Loads at startup |
|---|---|---|---|
| `string` | `str` | String manipulation commands (case, slug, trim, repeat, `wc`, truncate, ...) | nothing |
| `json` | | Format, minify, or validate JSON | nothing |
| `diff` | | Show colored diff between two text inputs | nothing |
| `lorem` | `lipsum` | Generate lorem ipsum placeholder text | nothing |
| `random` | `rand` | Generate random values (number, string, uuid, coin, dice) | nothing |
| `seq` | `sequence` | Print a sequence of numbers | nothing |
| `yes` | | Output a string repeatedly | nothing |

None of the commands has an `initialize()` or any effect before its first run, so all of them are lazy: the module
registers stubs (name, aliases, description, parameters, sub-commands, examples, from `src/lib/commands.manifest.ts`)
and the real processors load on first use. Regenerate the manifest after changing a command's declaration:
`node tools/build-command-manifest.mjs packages/plugins/text`.

## Development

```bash
pnpm nx build text
pnpm nx test text
```

## Build

Builds two outputs:
- **Module** (CJS + ESM, code split): `dist/text/public-api.*`, `dist/text/processors.*` and the commands chunk
- **IIFE bundle**: `dist/text/umd/index.global.js` (for `pkg add`; one file, the commands inlined)
