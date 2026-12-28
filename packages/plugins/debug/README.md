# @qodalis/cli-debug

Look inside the Qodalis CLI and report a problem.

[![npm version](https://img.shields.io/npm/v/@qodalis/cli-debug.svg)](https://www.npmjs.com/package/@qodalis/cli-debug)
[![license](https://img.shields.io/npm/l/@qodalis/cli-debug.svg)](https://github.com/qodalis-solutions/web-cli/blob/main/LICENSE)

None of the commands has an `initialize()` or any effect before its first run, so all of them are lazy.
The code of the commands loads the first time one of them is used.

## Install

```bash
npm install @qodalis/cli-debug
```

Or install it at runtime in a running terminal:

```bash
pkg add debug
```

## Usage

Register `debugModule` with your terminal.

```typescript
import { debugModule } from '@qodalis/cli-debug';

// Angular (template)
// <cli [modules]="[debugModule]"></cli>

// Angular (DI, NgModule or application providers)
providers: [resolveCliModuleProvider(debugModule)];

// React
<Cli modules={[debugModule]} />

// Vue
<Cli :modules="[debugModule]" />

// Vanilla TypeScript (CliEngine from @qodalis/cli)
engine.registerModule(debugModule);
```

The processor classes are in the entry point `@qodalis/cli-debug/processors`; importing the module does not load them.

## Commands

| Command | Aliases | Description | Loads at startup |
|---|---|---|---|
| `debug` |  | Detailed diagnostics of the CLI (hidden from the help listing): `processors`, `modules`, `state`, `services`, `environment`, `history`, `health`, `export`, `servers` | nothing |
| `events` |  | Watch, list and emit events of the event bus (`events emit` needs the permission `system:events`) | nothing |
| `feedback` | `support` | Report a bug or request a feature or command on GitHub | nothing |

All commands are lazy: the module registers stubs (name, aliases, description, parameters, sub-commands, examples, from
`src/lib/commands.manifest.ts`) and the real processors load on first use. Regenerate the manifest after changing a
command's declaration: `node tools/build-command-manifest.mjs packages/plugins/debug`.

`debug` reads what only the engine knows (its version, the state stores, the container's services, the history, the time to prompt, the WebAssembly status)
from the diagnostics service (`ICliDiagnostics_TOKEN`, a snapshot), and the server connections from the optional server manager
(`ICliServerManager_TOKEN`): `debug servers` says "No server client installed." when there is none.

## Development

```bash
pnpm nx build debug
pnpm nx test debug
```

## Build

Builds two outputs:
- **Module** (CJS + ESM, code split): `dist/debug/public-api.*`, `dist/debug/processors.*` and the commands chunk
- **IIFE bundle**: `dist/debug/umd/index.global.js` (for `pkg add`; one file, the commands inlined)
