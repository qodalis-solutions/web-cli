import { mdText } from '../escape';
import { CACHE_STORES_DOCS_URL, DOCS_URL } from '../versions';
import type { ServerVars } from '../vars';
import { CONNECTION_KEY, PREFIX_KEY, camelName, connectionEnv } from './shared';

const fence = '`'.repeat(3);

const platformNames = (v: ServerVars): string => ['Node.js', v.hasPython ? 'Python' : '', v.hasDotnet ? '.NET' : ''].filter(Boolean).join(', ');

/** What every store must do for the rest of the server to work: the same table in the three READMEs. */
const CONTRACT = `| What the server needs | Method |
|---|---|
| Read and write an entry, with its life (\`staleUntil\`) | \`get\`, \`set\` |
| Delete one key; by tag; by key prefix (the empty prefix deletes everything of the store) | \`delete\`, \`deleteByTag\`, \`deleteByPrefix\` |
| List keys for the Cache page: sorted, filtered, paged from 1, with the total | \`keys\` |
| Count entries and bytes, per namespace (the text of a key before its first \`:\`) | \`stats\` |
| Say whether the backend answers; the health entry \`cache\` is \`ok\` only after it did | \`ping\` (called once after \`start\`) |
| Say what the store is, in the health list and on the Cache page (never a connection string) | \`name\`, \`describe\` |
| Say whether other copies of the server see the same entries | \`shared\` |`;

const SHARED_NOTE = (v: ServerVars) => `## Shared or not

\`shared\` is \`false\` here: the entries live in this process. Set it to \`true\` only when your backend is the same for **every copy** of the server (Redis, a database, a cache cluster).

- **Not shared** (the default): each copy has its own entries. With an event transport that is shared (\`events-database\`, \`events-rabbitmq\`) the server announces every delete, tag delete and clear with the internal event \`cache:invalidated\`, and the other copies apply it to their own store. With the memory transport there is nothing to tell.
- **Shared**: the backend is the one truth, so nothing is announced between copies. Implement the lock too (\`lock\` / \`LockAsync\`): the single flight of \`getOrCreate\` takes it so that only one copy runs the factory.

Whatever you choose, who a caller is never comes from the store: the users plugin keeps principals in each server's own memory (\`cache.local\`), so a shared backend cannot sign anyone in. Keep \`${v.name}\` for what is safe to share, and give every deployment that shares one backend its own \`QCLI_DEPLOYMENT_ID\` (it is part of the default key prefix).`;

const BACKEND_NOTE = `## Make it yours

The store keeps its entries in memory so the plugin builds, runs and passes its tests as generated. Every place where you talk to your backend is marked \`BACKEND:\` in the code (search for it). Replace those bodies, then run the tests again: they are written against the store contract, so they must pass with your backend too (point \`make\` at a test instance of it).`;

const CONFIG_NOTE = (v: ServerVars) => `## Settings

| Setting | Default | |
|---|---|---|
| \`${CONNECTION_KEY}\` (secret) | the environment variable \`${connectionEnv(v)}\` | how to reach your backend; never returned by the API |
| \`${PREFIX_KEY}\` | \`qcli:cache:<id>:\` (the deployment id is \`default\` when not set) | prepended to every key |

Edit them on the Console's Config page, or with \`config set ${v.name}.settings.${CONNECTION_KEY} <value>\` in the web terminal (they apply after a restart). A host that adds the plugin in code gives them as the options of \`addPlugin\`; a saved setting overrides them. Keep \`qodalis.config\` of \`package.json\` in step with the settings the entry declares.

\`QCLI_CACHE_BACKEND\`: leave it unset (a mounted store plugin wins, else memory) or set \`memory\` (the server ignores the plugin). \`redis\` and \`hybrid\` make the server fail the start unless the store is named like that, which belongs to \`cache-redis\`.`;

/** The root README.md: also the npm package's README. */
export function cacheStoreRootReadme(v: ServerVars, prog: string): string {
    const layout = [`- \`package.json\`, \`src/\`, \`tests/\`: the **Node.js** package \`${v.packageName}\` (this folder is what \`${prog} publish\` publishes and what the Plugin store lists)`];
    if (v.hasPython) layout.push(`- \`python/\`: the **Python** package \`${v.pythonPackage}\` (module \`${v.pythonModule}\`), see [python/README.md](python/README.md)`);
    if (v.hasDotnet) layout.push(`- \`dotnet/\`: the **.NET** package \`${v.dotnetPackage}\`, see [dotnet/README.md](dotnet/README.md)`);
    const others =
        v.hasPython || v.hasDotnet
            ? `
## Other platforms

The same store is written for ${[v.hasPython ? 'Python' : '', v.hasDotnet ? '.NET' : ''].filter(Boolean).join(' and ')} too. Each lives in its own folder with its own README (run, test, publish). PyPI and NuGet packages are published with their own tools; the Plugin store finds them through \`qodalis.platforms\` of the npm package's \`package.json\`, so the **npm package must be published and submitted with \`${prog} publish\`** for the others to be listed. Keep the platforms in step: a copy of the server on each platform must see the same entries when \`shared\` is \`true\`, so use one key layout in every backend client, and raise the version in each (\`package.json\`${v.hasPython ? ', `python/pyproject.toml`' : ''}${v.hasDotnet ? ', the `.csproj`' : ''}).
`
            : '';
    return `# ${mdText(v.title)}

${mdText(v.description) || `A cache store for the Qodalis CLI server.`}

A [Qodalis CLI](https://cli.qodalis.com) server plugin that provides the server's **cache store**: the core's cache (JSON values, namespaces, tags, single flight, stale-while-revalidate, counters, the Cache page and the \`cache\` command) keeps its entries in it. Platforms: ${platformNames(v)}. Guides: ${CACHE_STORES_DOCS_URL} and ${DOCS_URL}

## Layout

${layout.join('\n')}
- \`src/${v.name}-store.ts\`: the store (the contract \`ICliCacheStore\`); \`src/plugin.ts\`: the entry that hands it to the server

${BACKEND_NOTE}

## What a store must do

${CONTRACT}

\`start\` and \`stop\` open and close what the backend needs; \`lock\` is for a shared store (below). The core's cache already does the rest: JSON, namespaces, expiry rules, single flight, counters.

${SHARED_NOTE(v)}

## Mount it

${fence}bash
npm install
npm run build
${fence}

- **A server built in code** (\`@qodalis/cli-server-node\`): install the package next to the server and add the plugin entry (it reads the settings below), or set the store directly.

${fence}typescript
import { createCliServer } from '@qodalis/cli-server-node';
import { ${camelName(v.name)}PluginEntry, ${v.pascal}Store } from '${v.packageName}';

const { app } = createCliServer({
    configure: (builder) => {
        builder.addPlugin(${camelName(v.name)}PluginEntry, { ${CONNECTION_KEY}: 'your-backend://host' });
        // or: builder.setCacheStore(new ${v.pascal}Store({ connectionString: 'your-backend://host' }));
    },
});
app.listen(8047);
${fence}

- **Installed at runtime**: once published and listed, install it from the Console's Plugin store or with \`admin plugins install ${v.name}\` in the web terminal. The server loads \`dist/plugin.js\` (\`qodalis.entry\`) on its next start. Only one plugin may provide the store: a second one fails the mount, naming both.

${CONFIG_NOTE(v)}

## Health

The server registers the health entry \`cache\` itself (Console, System, Health). It is \`ok\` once \`ping\` answered after \`start\`, and \`failing\` (with the message) when \`ping\` rejects; the cache then behaves as empty: \`get\` misses, \`set\` does nothing and \`getOrCreate\` runs the factory. Nothing the store throws reaches a caller.

## Test

${fence}bash
npm test
${fence}

The tests in \`tests/${v.name}-store.test.ts\` cover the contract: get and set with expiry, delete by key, tag and prefix, keys (sorted, filtered, paged), stats, ping, eviction, and the plugin entry.

## Publish

${fence}bash
${prog} login
${prog} publish
${fence}

\`${prog} publish\` checks \`package.json\` (the \`qodalis\` block: \`kind\`, \`plugin\`, \`entry\`, \`order\`, \`config\`, \`platforms\`), publishes to npm and submits the plugin to the Plugin store. Raise \`version\` first.
${others}`;
}

export function cacheStorePythonReadme(v: ServerVars, prog: string): string {
    return `# ${mdText(v.pythonPackage)}

The Python package of the \`${v.name}\` Qodalis CLI server plugin: the server's **cache store**${v.description ? ` (${mdText(v.description)})` : ''}. The Node.js package (\`${v.packageName}\`) is at the project root; the Plugin store lists this package through its \`qodalis.platforms\`, so publish the npm package with \`${prog} publish\` too. Guides: ${CACHE_STORES_DOCS_URL} and ${DOCS_URL}

${BACKEND_NOTE.replace('(search for it)', `(search for it in \`${v.pythonModule}/store.py\`)`)}

## What a store must do

${CONTRACT}

\`start\` and \`stop\` open and close what the backend needs; \`lock\` is for a shared store. The method names are the Python ones (\`delete_by_tag\`, \`delete_by_prefix\`).

${SHARED_NOTE(v)}

## Run it against a server

${fence}bash
python3 -m venv .venv && . .venv/bin/activate
pip install -e ".[test]"
${fence}

- **A server built in code** (\`qodalis-cli-server\`): add the plugin entry (it reads the settings below).

${fence}python
from qodalis_cli import CliServerOptions, create_cli_server
from ${v.pythonModule} import plugin as ${v.pythonModule}_plugin

result = create_cli_server(CliServerOptions(configure=lambda builder: builder.add_plugin(${v.pythonModule}_plugin, {"${CONNECTION_KEY}": "your-backend://host"})))
${fence}

- **Installed**: \`pip install ${v.pythonPackage}\` in the server's environment; the server finds it through the \`qodalis_cli.plugins\` entry point of \`pyproject.toml\` (\`${v.pythonModule}.plugin:create_plugin\`) and loads it on its next start. Only one plugin may provide the store: a second one fails the mount, naming both.

${CONFIG_NOTE(v)}

## Health

The server registers the health entry \`cache\` itself. It is \`ok\` once \`ping\` answered after \`start\`, and \`failing\` when \`ping\` raises; the cache then behaves as empty.

## Test

${fence}bash
pytest
${fence}

## Publish

${fence}bash
pip install build twine
python -m build
twine upload dist/*
${fence}

PyPI packages are published with their own tools, not \`${prog}\`. Raise \`version\` in \`pyproject.toml\` first.
`;
}

export function cacheStoreDotnetReadme(v: ServerVars, prog: string): string {
    return `# ${mdText(v.dotnetPackage)}

The .NET package of the \`${v.name}\` Qodalis CLI server plugin: the server's **cache store**${v.description ? ` (${mdText(v.description)})` : ''}. The Node.js package (\`${v.packageName}\`) is at the project root; the Plugin store lists this package through its \`qodalis.platforms\`, so publish the npm package with \`${prog} publish\` too. Guides: ${CACHE_STORES_DOCS_URL} and ${DOCS_URL}

${BACKEND_NOTE.replace('(search for it)', `(search for it in \`${v.pascal}Store.cs\`)`)}

## What a store must do

${CONTRACT}

\`start\` and \`stop\` are \`StartAsync\` and \`StopAsync\`; \`ping\` is \`PingAsync\`, \`describe\` is \`Describe\`. \`LockAsync\` (with \`CanLock\`) is for a shared store.

${SHARED_NOTE(v)}

## Run it against a server

${fence}bash
dotnet build
${fence}

- **A server built in code** (\`Qodalis.Cli\`): reference the package (or this project) and add the plugin entry (it reads the settings below), or register the store.

${fence}csharp
builder.Services.AddControllers().AddCli(cli => cli.AddPlugin<${v.dotnetNamespace}.${v.pascal}PluginEntry>(new { ${CONNECTION_KEY} = "your-backend://host" }));
// or: builder.Services.AddCliCacheStore(new ${v.dotnetNamespace}.${v.pascal}Store(new() { ConnectionString = "your-backend://host" }));
${fence}

- **Installed**: \`${v.dotnetPackage}\` is loaded through the \`[assembly: CliPlugin(...)]\` entry in \`${v.pascal}PluginEntry.cs\` (from the Console's Plugin store). Only one plugin may provide the store: a second one is an error that names both.

${CONFIG_NOTE(v)}

## Health

The server registers the health entry \`cache\` itself. It is \`ok\` once \`PingAsync\` completed after \`StartAsync\`, and \`failing\` when it throws; the cache then behaves as empty.

## Test

${fence}bash
dotnet test tests
${fence}

## Publish

${fence}bash
dotnet pack -c Release
dotnet nuget push bin/Release/${v.dotnetPackage}.*.nupkg --api-key <key> --source https://api.nuget.org/v3/index.json
${fence}

NuGet packages are published with their own tools, not \`${prog}\`. Raise \`Version\` in the \`.csproj\` first.
`;
}

/** AGENTS.md: a short guide for AI coding assistants. */
export function cacheStoreAgentsMd(v: ServerVars, prog: string): string {
    const rows = [
        `| \`src/${v.name}-store.ts\` | \`${v.pascal}Store\`: the cache store (contract \`ICliCacheStore\`); \`BACKEND:\` marks where the backend is talked to |`,
        '| `src/plugin.ts` | `createPlugin(context)`: the entry a server loads (`qodalis.entry`); returns `{ cacheStore }` |',
        '| `package.json` | the `qodalis` block (`kind: "server"`, `plugin`, `entry`, `order`, `config`, `platforms`): do not drop it, the Plugin store reads it |',
    ];
    if (v.hasPython) rows.push(`| \`python/${v.pythonModule}/\` | the same store for Python servers (\`store.py\`, \`plugin.py\`) |`);
    if (v.hasDotnet) rows.push(`| \`dotnet/\` | the same store for .NET servers (\`${v.pascal}Store.cs\`, \`${v.pascal}PluginEntry.cs\`) |`);
    return `# AGENTS.md

\`${v.packageName}\` is a Qodalis CLI server plugin that provides the server's cache store: ${mdText(v.description) || `the \`${v.name}\` store`}. Platforms: ${platformNames(v)}.

API reference for server plugins and the cache, with examples: https://cli.qodalis.com/llms-full.txt (topics "Server plugins" and "Server cache"); guides ${CACHE_STORES_DOCS_URL} and ${DOCS_URL}

## Commands

${fence}bash
npm install
npm run build        # tsc -> dist/ (dist/plugin.js is the entry)
npm test             # vitest
${prog} login && ${prog} publish
${fence}
${v.hasPython ? `\nPython (in \`python/\`): \`pip install -e ".[test]"\`, \`pytest\`, \`python -m build\`, \`twine upload dist/*\`.\n` : ''}${v.hasDotnet ? `\n.NET (in \`dotnet/\`): \`dotnet build\`, \`dotnet test tests\`, \`dotnet pack -c Release\`, \`dotnet nuget push\`.\n` : ''}
## Structure

| Path | Purpose |
|---|---|
${rows.join('\n')}

## Rules

- A store only keeps entries: the core's cache does JSON, namespaces, expiry rules, single flight and counters. Keep to the contract: an entry lives until \`staleUntil\` (it is stale, not gone, after \`expiresAt\`); \`deleteByPrefix('')\` deletes everything of the store; \`keys\` is sorted, paged from 1 and answers the total; \`delete\` answers whether the key was there.
- \`shared\` is \`true\` only when every copy of the server sees the same entries; then implement \`lock\`. Never put who a caller is in a shared store (the server keeps it in \`cache.local\`).
- Never put the connection string in \`describe()\`, a log line or an error message.
- Import from \`@qodalis/cli-server-abstractions\` (Python \`qodalis_cli_server_abstractions\`, .NET \`Qodalis.Cli.Abstractions.Cache\`), never from the host server's internals.
- Keep the platforms in step, and every version (\`package.json\`${v.hasPython ? ', `pyproject.toml`' : ''}${v.hasDotnet ? ', the `.csproj`' : ''}) the same release number.
- \`python/\` and \`dotnet/\` are never part of the npm package (\`files\` in \`package.json\` lists only \`dist\` and the README).
- Build and test before you report a change as done.
`;
}
