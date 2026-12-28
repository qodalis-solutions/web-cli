# @qodalis/cli-preset-full

Every command that used to be built into the Qodalis CLI, in one import: the standard preset and the server commands.

[![npm version](https://img.shields.io/npm/v/@qodalis/cli-preset-full.svg)](https://www.npmjs.com/package/@qodalis/cli-preset-full)
[![license](https://img.shields.io/npm/l/@qodalis/cli-preset-full.svg)](https://github.com/qodalis-solutions/web-cli/blob/main/LICENSE)

Since 3.0 `@qodalis/cli` holds only the engine and a few core commands; the rest live in their own packages. This preset is one array of those modules, so one import brings the commands back. Importing it loads only the stubs of the commands (a few kilobytes); the code of each command loads the first time it is used.

It contains `standardPreset` and `serverModule`, so the modules of:

| Command | Package |
|---|---|
| `nano` | `@qodalis/cli-nano` |
| `htop` | `@qodalis/cli-htop` |
| `json, diff, lorem, random, seq, yes, string` | `@qodalis/cli-text` |
| `cal, time, timestamp` | `@qodalis/cli-datetime` |
| `convert, color` | `@qodalis/cli-convert` |
| `open, clipboard, capture, ping, eval` | `@qodalis/cli-browser` |
| `ps, kill, services, uname, uptime, screen` | `@qodalis/cli-system` |
| `debug, events, feedback` | `@qodalis/cli-debug` |
| `server, ssh` | `@qodalis/cli-server` |

## Install

```bash
npm install @qodalis/cli-preset-full
```

## Usage

```typescript
import { fullPreset } from '@qodalis/cli-preset-full';

// Angular (template)
// <cli [modules]="fullPreset"></cli>

// Angular (DI, NgModule or application providers)
providers: [...fullPreset.map(resolveCliModuleProvider)];

// React
<Cli modules={[...fullPreset]} />

// Vue
<Cli :modules="[...fullPreset]" />

// Vanilla TypeScript (CliEngine from @qodalis/cli)
fullPreset.forEach((module) => engine.registerModule(module));
```

Without it, a user who types a command that moved (for example `cal`) is told which package it is part of and how to install it (`pkg add datetime`).
