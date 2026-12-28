# @qodalis/cli-server

The server client of the Qodalis CLI: connects to Qodalis servers (.NET, Node.js, Python), makes their commands appear in the terminal, links servers the user adds, and opens shells on them.

[![npm version](https://img.shields.io/npm/v/@qodalis/cli-server.svg)](https://www.npmjs.com/package/@qodalis/cli-server)
[![license](https://img.shields.io/npm/l/@qodalis/cli-server.svg)](https://github.com/qodalis-solutions/web-cli/blob/main/LICENSE)

Until 2.x this code was part of `@qodalis/cli`. The engine no longer reads `CliEngineOptions.servers`: add `serverModule` to the modules and the servers in `servers` are connected as before. With `servers` set and no `serverModule`, the boot log shows one warning that names this package.

## Install

```bash
npm install @qodalis/cli-server
```

Or install it at runtime in a running terminal:

```bash
pkg add server
```

A terminal that already has `servers` in its options connects to them when the package is added.

## Usage

Register `serverModule` with your terminal, and configure the servers as before.

```typescript
import { serverModule } from '@qodalis/cli-server';

// Angular (template)
// <cli [modules]="[serverModule]" [options]="{ servers: [{ name: 'node', url: 'http://localhost:8047' }] }"></cli>

// Angular (DI, NgModule or application providers)
providers: [resolveCliModuleProvider(serverModule)];

// React
<Cli modules={[serverModule]} options={{ servers: [{ name: 'node', url: 'http://localhost:8047' }] }} />

// Vue
<Cli :modules="[serverModule]" :options="{ servers: [{ name: 'node', url: 'http://localhost:8047' }] }" />

// Vanilla TypeScript (CliEngine from @qodalis/cli)
engine.registerModule(serverModule);
```

Plugins that extend the `server` command (`@qodalis/cli-server-logs`, `@qodalis/cli-server-jobs`) and the `data` proxy (`@qodalis/cli-data-explorer`) declare `dependencies: ['@qodalis/cli-server']`: the boot skips them, with a message, when this module is missing.

The classes (`CliServerManager`, `CliServerConnection`, the proxy processors, the `server` and `ssh` processors, the output renderers) are the entry point `@qodalis/cli-server/internals`, for hosts and specs that imported them from `@qodalis/cli`. Importing the module does not load them. The manager is also reachable without this package through `ICliServerManager_TOKEN` of `@qodalis/cli-core`.

## Commands

| Command | Description | Loads at startup |
|---|---|---|
| `server` | List, add, edit, remove, reconnect and inspect servers; set the default; sign in | the stub |
| `ssh` | Open an interactive shell on a server, or run one command there | the stub |

`server` and `ssh` load on first use (with the shell session). What is eager is what connecting at boot needs: the module, the connection manager, the proxy commands of each server (their stubs come from the server's own command list), authentication, the history redactor for linked servers' tokens, and the server-name completion. The output renderers (tables, pager, live blocks) load the first time a server returns a block that needs them; plain text output needs none of them. If a renderer cannot be loaded, the command prints an error and the terminal stays usable.

The module declares the permission `shell:execute` (needed by `ssh` when the users plugin is loaded).

Regenerate the manifest of the commands after changing a command's declaration: `node tools/build-command-manifest.mjs packages/plugins/server`.

## Development

```bash
pnpm nx build server
pnpm nx test server
```

## Build

Builds two outputs:
- **Module** (CJS + ESM, code split): `dist/server/public-api.*`, `dist/server/internals.*` and the chunks of the commands, the shell session and the renderers
- **IIFE bundle**: `dist/server/umd/index.global.js` (for `pkg add`; one file, everything inlined)
