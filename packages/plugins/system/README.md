# @qodalis/cli-system

Processes and information about this terminal in the Qodalis CLI.

[![npm version](https://img.shields.io/npm/v/@qodalis/cli-system.svg)](https://www.npmjs.com/package/@qodalis/cli-system)
[![license](https://img.shields.io/npm/l/@qodalis/cli-system.svg)](https://github.com/qodalis-solutions/web-cli/blob/main/LICENSE)

None of the commands has an `initialize()` or any effect before its first run, so all of them are lazy.
The code of the commands loads the first time one of them is used. The one thing that must happen at boot, the
`uptime-tracker` daemon that `uptime` reads, is started by the module itself (`onInit`), not by the command.

## Install

```bash
npm install @qodalis/cli-system
```

Or install it at runtime in a running terminal:

```bash
pkg add system
```

## Usage

Register `systemModule` with your terminal.

```typescript
import { systemModule } from '@qodalis/cli-system';

// Angular (template)
// <cli [modules]="[systemModule]"></cli>

// Angular (DI, NgModule or application providers)
providers: [resolveCliModuleProvider(systemModule)];

// React
<Cli modules={[systemModule]} />

// Vue
<Cli :modules="[systemModule]" />

// Vanilla TypeScript (CliEngine from @qodalis/cli)
engine.registerModule(systemModule);
```

The processor classes are in the entry point `@qodalis/cli-system/processors`; importing the module does not load them.

## Commands

| Command | Aliases | Description | Loads at startup |
|---|---|---|---|
| `ps` |  | List running and recent processes | nothing |
| `kill` |  | Stop a running process by its PID | nothing |
| `services` |  | List, start, stop and restart background services (permission `system:services`) | nothing |
| `uname` | `sysinfo` | Print system and browser information | nothing |
| `uptime` |  | How long the terminal has been up | the module starts the `uptime-tracker` daemon (`onInit`) |
| `screen` |  | Screen, viewport and terminal dimensions | nothing |

All commands are lazy: the module registers stubs (name, aliases, description, parameters, sub-commands, examples, from
`src/lib/commands.manifest.ts`) and the real processors load on first use. Regenerate the manifest after changing a
command's declaration: `node tools/build-command-manifest.mjs packages/plugins/system`.

## History redaction

While the module is loaded, the command history keeps no value of a flag that looks like a secret: `--token`,
`--password`, `--secret` and `--api-key` / `--api_key`, written `--flag value` or `--flag=value`, quoted or not (a value with an unclosed quote keeps its tail). Text
inside quotes that is not such a flag's value (`git commit -m "--password is required"`) is left as typed. Only entries
added while the module is loaded are redacted: history saved earlier keeps what it has.


## Development

```bash
pnpm nx build system
pnpm nx test system
```

## Build

Builds two outputs:
- **Module** (CJS + ESM, code split): `dist/system/public-api.*`, `dist/system/processors.*` and the commands chunk
- **IIFE bundle**: `dist/system/umd/index.global.js` (for `pkg add`; one file, the commands inlined)
