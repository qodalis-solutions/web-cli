## Server plugins

### How server commands reach the browser terminal

A server plugin registers command processors in a Qodalis CLI server (Node, .NET or Python); the browser terminal discovers them and proxies execution over HTTP.

- The host app lists servers in `CliOptions.servers`: `{ name: 'node', url: 'http://localhost:8047' }` (optional `headers`, `timeout`, `enabled`).
- At startup the terminal calls `GET /api/qd/versions` and `GET /api/v1/qd/commands`, then registers each root command as `<server>:<command>` (e.g. `node:weather`) and as the bare name (`weather`) unless a local web command already owns it. If several servers have the command, the bare name uses the default server (`server default <name>`) or asks.
- Running a command sends `POST /api/v1/qd/execute` with `{ command, chainCommands, rawCommand, value, positionals, args, data }`; the server resolves the processor and returns `{ exitCode, outputs: [...] }`. `POST /api/v1/qd/execute/stream` returns Server-Sent Events (`output`, `done`, `error`).
- Output types rendered by the browser: `text` (optional `style`: `success | error | info | warning`), `table` (`headers`, `rows`), `list` (`items`, `ordered?`), `json` (`value`), `key-value` (`entries: { key, value }[]`).
- In the browser, a server command that has sub-commands accepts only its sub-command words; a leaf command accepts positional text (`weather current Paris`).
- Exceptions thrown by a processor become exit code 1 with `Error executing command: <message>` (style `error`). Unknown commands return `Unknown command: <name>`.
- Servers: Node `@qodalis/server-node` (default port 8047 in the demos), .NET `Qodalis.Server` (8046), Python `qodalis-server` (8048).
- Users can link servers themselves with `server add [name] [url]`: browser approval (`POST /api/v1/qd/link`, the user approves at `/qd/admin/link?code=…`, the terminal polls `GET /api/v1/qd/link/{linkId}` and receives an API token), a pasted API token (`--token`), or a user and password (the terminal creates a token and signs out). Linked servers persist (IndexedDB), their tokens are encrypted (`IQdSecretStore`, Web Crypto by default) and redacted from the history. `server edit`, `server remove`, `server forget-all`. Hosts restrict it with `CliOptions.userServers` (`false` or `{ allowedOrigins }`). Server side: the users plugin's link routes, `setLinkApprovalUrl` (Node) / `LinkApprovalUrl` (.NET) / `link_approval_url` (Python) for a host's own approval page.

### Connecting a server from the Android app, the PWA or the docs site

A user links their own server to the Android app (`com.qodalis.cli`), the PWA or the docs terminal with `server add`; the server needs an https address and must allow the terminal's origin.

- The pages are served over https: the Android app from `https://localhost` (Capacitor WebView, `allowMixedContent: false`, no clear-text traffic), the PWA from `https://qodalis-solutions.github.io`, the docs from `https://cli.qodalis.com`. `server add` accepts `http://` for private addresses after a confirmation, but these pages block http requests and `ws://` sockets as mixed content, so a plain `http://192.168.x.x:8047` server fails with `Cannot reach … Failed to fetch`. `localhost` on a phone is the phone.
- Serve the server at an https address with a publicly trusted certificate, like any web application (self-signed certificates are rejected): behind the hosting platform's https, a reverse proxy or load balancer, or a VPN or tunnel service that issues certificates. The proxy must pass WebSocket upgrades through for the shell and events.
- Allow the origins (CORS and WebSocket upgrades): `https://localhost`, `https://qodalis-solutions.github.io`, `https://cli.qodalis.com`. Node `createQdServer({ allowedOrigins })` (demo and Docker image: `QD_ALLOWED_ORIGINS`, comma-separated, replaces the demo list); .NET `cli.SetAllowedOrigins(...)` (demo and image: `QD_ALLOWED_ORIGINS`, added to the demo list); Python `QdServerOptions(allowed_origins=[...])` (no environment variable).
- Run a server with the users and admin plugins (the demos and `ghcr.io/qodalis-solutions/server-{node,dotnet,python}` images have both; demo user `root`, password `root`) so browser approval works; then `server add https://…` and pick approve in the browser, paste a `token create` token, or user and password.
- On the phone the token is encrypted with a non-extractable Web Crypto key in IndexedDB unless the host provides `ICliSecretStore_TOKEN` (for example the Android Keystore). Troubleshooting: `server status <name>`, `server edit <name> --token` after an expired or revoked token, `server edit <name> --url`, `server remove <name>`, `server forget-all`.

```bash
docker run -p 8047:8047 \
  -e QD_ALLOWED_ORIGINS=https://localhost,https://qodalis-solutions.github.io,https://cli.qodalis.com \
  ghcr.io/qodalis-solutions/server-node
# served at https://cli.example.com by your hosting or reverse proxy; then, in the app:
server add https://cli.example.com
```

### Paging list output (all servers)

A command that can return many rows must page them: a terminal should never receive thousands of rows.

- Declare the parameters: `--skip` (default 0) and `--take` (default 50, at most 500). Node `QdPaging.parameters()`, .NET `QdPaging.Parameters()` (`Qodalis.Server.Abstractions.Helpers`), Python `QdPaging.parameters()`.
- Read the request: Node `QdPaging.from(command)`, .NET `QdPaging.From(command)`, Python `QdPaging.from_command(command)`. It gives `skip` and `take` for the query; missing or invalid values fall back to the defaults.
- Query those rows (and the total when it is cheap) and write it with the paged table writer: Node `writePagedTable(headers, rows, page, { total, hasMore })`, .NET `WritePagedTable(headers, rows, page, total, hasMore)`, Python `write_paged_table(headers, rows, page, total=None, has_more=None)`. Without a total, pass `hasMore` (query `take + 1` rows to find out).
- On the wire the table carries `page: { skip, take, total?, hasMore }`. The web terminal prints `Rows 51–100 of 1987 · next: <command> --skip 100` under it; MCP text output adds `(rows 51-100 of 1987; next: skip=100)`.
- Safety net: a table without a page that has more than the server's `maxTableRows` / `MaxTableRows` / `max_table_rows` rows (default 200, 0 = no limit) is cut to that many and marked `page.truncated`; the terminal says the command does not page. Do not rely on it: page instead.

.NET example:

```csharp
public override IEnumerable<ICliCommandParameterDescriptor>? Parameters { get; set; } = QdPaging.Parameters();

public async Task<ICliStructuredResponse?> HandleStructuredAsync(CliProcessCommand command, CancellationToken cancellationToken = default)
{
    var page = QdPaging.From(command);
    var total = await db.Orders.CountAsync(cancellationToken);
    var rows = await db.Orders.OrderBy(o => o.Id).Skip(page.Skip).Take(page.Take)
        .Select(o => new[] { o.Id.ToString(), o.Customer }).ToArrayAsync(cancellationToken);

    var builder = new CliResponseBuilder();
    builder.WritePagedTable(["Id", "Customer"], rows, page, total);
    return builder.Build();
}
```

### Rich output: output v2 (all servers)

Output v2 adds typed table columns, rich text, more blocks, questions (prompts), follow-up actions and live updates to server commands. It is additive: the web CLI asks for it (`outputVersion: 2` in the `/execute` and `/execute/stream` body); a client that does not ask (older terminals, MCP, jobs) gets the same output downgraded to v1 blocks by the server, so write a command once. `GET /capabilities` says `outputVersion: 2` and `prompts: true`. Spec: `docs/superpowers/specs/2026-12-03-server-output-v2-design.md`.

Write it with the output method (Node `handleOutputAsync(command, out, signal)`, Python `async def handle_output(self, command, out)`, .NET `HandleOutputAsync(command, output, ct)` via `ICliOutputCommandProcessor`). It wins over the stream, structured and text methods on every path; returning nothing means exit code 0. Names below are Node (Python snake_case, .NET PascalCase):

```typescript
async handleOutputAsync(command: CliProcessCommand, out: ICliOutput): Promise<number | void> {
    out.heading('Jobs', { icon: 'clock' });
    out.table(jobs, [
        col.text('Name'),
        col.status('State', { running: 'success', failed: 'error' }),
        col.bytes('Size'),
        col.duration('Took'),
        col.datetime('Last run'),                  // key: lastRun
        col.bool('Enabled'),
        col.tags('Tags'),
    ], { page, total, rowCommand: (job) => `jobs show ${job.name}`, interactive: true });
    out.actions([{ label: 'Restart', command: 'admin restart' }, { label: 'Logs', command: 'server logs' }]);

    if (!(await out.confirm('Delete 14 runs?', { default: false, flag: 'yes' }))) return 1;
    const bar = out.progress('Deleting', { total: 14 });
    for (let i = 1; i <= 14; i++) bar.update(i);
    bar.done('Deleted 14 runs');
}
```

- Blocks besides v1's `text`, `table`, `list`, `json`, `key-value`: `heading` (`level` 1 or 2, `icon`), `panel` (titled box of other blocks, `tone`), `badges`, `tree`, `progress` (spinner without a value, bar with `value`/`total`, `done: true` ends it), `code` (`language`, `title`; highlighted), `diff` (unified diff), `chart` (`sparkline` of `values` or `bar` of `items`, `unit`), `callout` (`tip`, `info`, `warning`, `danger`, `success`), `link`, `actions`, `session` (below). Every block may carry an `id`; writing a block with the same id again replaces it (`out.update(id, block)`).
- Rich text: `out.rich([span('2', { bold: true }), span(' failed', { tone: 'error' })])`. Span fields: `tone` (`success`, `error`, `warning`, `info`, `muted`, `accent`), `bold`, `dim`, `italic`, `underline`, `code`, `link` (URL), `command`, `icon`. Icons: `check`, `cross`, `warn`, `info`, `dot`, `arrow`, `folder`, `file`, `db`, `user`, `clock`, `lock`, `key`, `plug`, `server`, `star`, `play`, `pause`, `stop`, `refresh` (the terminal can draw them in ASCII: `CliOptions.asciiIcons`). The terminal shows escape sequences in any string as text, so color only with tones.
- Typed columns: rows hold raw values, the terminal formats them. `number` (grouped in the user's language), `bytes` (`1.5 MB`), `duration` in milliseconds (`5m 3s`), `datetime` ISO 8601 (`3 minutes ago`, a date after 30 days; `--absolute` shows dates), `bool` (✓/✗), `status` (a colored dot from `tones`), `link` (URL or `{ text, url }`), `code`, `tags` (string array), `text`. Numbers, bytes and durations align right. `null` is an empty cell. Without a key a column reads `title` in camelCase (`'Last run'` -> `lastRun`). Downgraded tables have the same cells as plain text (`1.0 MB`, `yes`, `a, b`).
- A table wider than the terminal first has its longest text columns cut with `…`. Under 60 columns, or when it still does not fit, it is printed as cards: the first column as the title, then `title: value` lines.
- `rowCommand` (`rowCommands` on the wire): the command that opens each row. Up to 20 rows are numbered; `interactive: true` opens a full-screen pager in an interactive terminal (arrows, `n`/`p` run the command again with `--skip` for the next page, `/` filters, `s` sorts, Enter runs the row's command, `q` prints the page).
- `actions`: printed as `1 Restart · 2 Logs`. Right after the command ends, typing only a number runs that action (and numbered rows share the numbering); the offer ends with the next command line.
- Prompts: `confirm(message, { default, flag })`, `select(message, options, { default })`, `multiSelect`, `input(message, { default, placeholder })`, `password(message)`. Only on `/execute/stream` when the terminal sent `interactive: true` (typed at the prompt: not piped, redirected, in a script or `$(...)`). The server sends `event: prompt` with `{ streamId, id, kind, message, default?, options?, placeholder? }`; the terminal asks and posts `{ streamId, id, value }` or `{ streamId, id, cancelled: true }` (Esc, Ctrl+C) to `POST <base>/execute/stream/answer`. A cancelled or timed-out confirm is `false`, other kinds `undefined`/`None`/`null`. `--yes` (the confirm's `flag`) answers `true` without asking. Not interactive: the `default`, or without one `CliPromptUnavailableError` (exit code 1, "This command needs an answer (..). Run it in an interactive terminal, or pass --yes"). Give destructive confirms a flag so scripts can run them. The server keeps prompts in memory: behind a load balancer, use sticky sessions.
- Interactive sessions: `session` asks the terminal to open a live session on one of the server's WebSockets (a command cannot hold a terminal; `docker exec` is the example). Node `out.session(path, params?, { title })`, Python `out.session(path, params=None, title=None)`, .NET `out.Session(path, parameters, title)`:

  ```typescript
  out.session('/ws/v1/qd/docker/exec', { host: 'local', container: 'web' }, { title: 'web' });   // last block, return 0
  ```

  `path` is on the same server and starts with `/ws/` (the terminal refuses `://`, `..` and line breaks); `params` are strings added to the query, and the terminal adds `cols`, `rows` and the ticket. It then runs the same session as `ssh` (full-screen; the socket must speak the shell protocol: it reads `stdin` and `resize`, sends `ready`, `stdout`, `stderr`, `exit` with the exit code, `error`; the shell's close codes apply). Write at most one, as the last block. Only web CLI 2.12+ in an interactive terminal sends `sessions: true` (`GET /capabilities` says `sessions: true`; `out.sessions` / `out.Sessions` tells). Otherwise the call throws `QdSessionUnavailableError` / `QdSessionUnavailableException` and the executor ends the command with the error "This command opens an interactive session (<title>). Run it in a web CLI terminal, version 2.12 or newer" (no ` (<title>)` without a title) and exit code 1, like an unavailable prompt. Downgraded to v1: the text `Interactive session: <title>` (`Interactive session` without a title).
- Live updates on `/execute/stream`: a block re-sent with its id is redrawn in place while it is the last output, else printed again below; running progress stays at the bottom until `done`. `/execute` returns only the last version of each id; v1 clients get the first version and progress only when done.

### Help for server commands (all servers)

A server command can carry the same help as a web command: examples, longer documentation, aliases, its own module and icon, and the allowed values of a parameter. All are optional; the web terminal shows them with `help <command>` and older servers simply send none.

- Command members: Node `aliases`, `examples` (`{ command, description? }[]`), `documentation`, `module`, `icon`; .NET `Aliases`, `Examples` (`new CliCommandExample("cmd", "what it does")`), `Documentation`, `Module`, `Icon`; Python properties `aliases`, `examples` (`CliCommandExample("cmd", "what it does")`), `documentation`, `module`, `icon`.
- Parameter member: Node `allowedValues` (7th constructor argument of `CliCommandParameterDescriptor`), .NET `AllowedValues`, Python `allowed_values`. The terminal lists them in help, completes them with Tab (`--format ` and `--format=`) and refuses other values before sending (ignoring case); MCP tools list them as an `enum`.
- Parameter examples: Node `examples` (8th constructor argument), .NET `Examples`, Python `examples`: example values shown in help after the description (`e.g. Paris, New York`) and as `examples` in MCP tool schemas.
- A parameter that takes a secret: the terminal masks its value in the history and in events when the parameter has `secret: true` or its `type` is `password` or `secret` (any case). Older servers send neither; `--token`, `--password`, `--secret` and `--api-key` are masked by name anyway.
- `documentation` is plain text; separate paragraphs with a blank line. Examples are command lines as the user types them.
- Aliases work on root commands and sub-commands, on the server too (execution and permission checks). In the terminal `node:base64` also answers to `node:b64`, and the bare alias `b64` is registered unless a local command owns that name.
- `module` and `icon` place the command in `help`'s list (default: the server's group, `Server (node)`, and 🖥); help still says which server the command runs on.
- Wire format in `GET /api/v1/qd/commands`: `aliases`, `examples`, `documentation`, `module`, `icon` on each command and `allowedValues` and `examples` on each parameter, left out when unset.

Node example:

```typescript
class ExportProcessor extends CliCommandProcessor {
    command = 'export';
    description = 'Exports the orders';
    aliases = ['exp'];
    module = 'orders';
    icon = '📦';
    documentation = 'Writes the orders of a day in the chosen format.\n\nLarge days are paged: see --skip and --take.';
    examples = [
        { command: 'export --format csv', description: "Today's orders as CSV" },
        { command: 'export --day 2026-11-01 --format json', description: 'One day as JSON' },
    ];
    parameters = [
        new CliCommandParameterDescriptor('format', 'Output format', false, 'string', ['f'], 'csv', ['csv', 'json']),
        new CliCommandParameterDescriptor('day', 'Day (YYYY-MM-DD), default today', false, 'string'),
    ];
    async handleAsync(command: CliProcessCommand): Promise<string> { /* ... */ }
}
```

.NET: `public override IEnumerable<CliCommandExample>? Examples { get; set; } = [new("export --format csv", "Today's orders as CSV")];` and `AllowedValues = ["csv", "json"]` in the parameter's object initializer. Python: `@property def examples(self): return [CliCommandExample("export --format csv", "Today's orders as CSV")]` and `allowed_values=["csv", "json"]`.

### Node: minimal server processor

A Node server command extends `CliCommandProcessor` from `@qodalis/server-abstractions` and returns its output text from `handleAsync`.

```typescript
import {
    CliCommandProcessor,
    CliProcessCommand,
    getPositionalText,
} from '@qodalis/server-abstractions';

export class CliGreetCommandProcessor extends CliCommandProcessor {
    command = 'greet';
    description = 'Greets someone';
    acceptsValue = true;          // optional positional value (valueRequired = true makes it mandatory)

    async handleAsync(command: CliProcessCommand, signal?: AbortSignal): Promise<string> {
        const name = getPositionalText(command) || 'world';
        return `Hello, ${name}!`;
    }
}
```

```typescript
import { createQdServer } from '@qodalis/server-node';

const { app } = createQdServer({
    configure: (builder) => builder.addProcessor(new CliGreetCommandProcessor()),
});
app.listen(8047);
```

- `ICliCommandProcessor` members: `command`, `description`, `author` (default `DefaultLibraryAuthor`), `version` (default `'1.0.0'`), `allowUnlistedCommands?`, `valueRequired?`, `acceptsValue?`, `processors?`, `parameters?`, `requiredPermissions?`, `aliases?`, `examples?`, `documentation?`, `module?`, `icon?` (see "Help for server commands"), `handleAsync(command, signal?) => Promise<string>`, `handleStructuredAsync?(command, signal?) => Promise<CliStructuredResponse>` (takes precedence when present).
- `CliProcessCommand`: `command`, `chainCommands: string[]`, `rawCommand`, `value?` (as typed), `positionals?: string[]` (shell-split; sent by current browsers), `args: Record<string, any>`, `rawArgs?: Record<string, string | string[]>` (option values as typed), `data?`. Helpers: `getPositionals(command)` (falls back to splitting `value`), `getPositionalText(command)`, `splitShellWords`, `joinShellWords`, `quoteShellWord`.
- `signal` is aborted when the HTTP client disconnects.
- Packages: `npm install @qodalis/server-abstractions` for plugins; `@qodalis/server-node` for the host.

### Node: parameters, sub-commands and modules

Node server commands declare flags with `CliCommandParameterDescriptor`, nest sub-commands in `processors`, and are grouped into a `CliModule` registered with `builder.addModule`.

```typescript
import {
    CliCommandParameterDescriptor,
    CliCommandProcessor,
    CliModule,
    CliProcessCommand,
    getPositionalText,
    ICliCommandProcessor,
} from '@qodalis/server-abstractions';

// constructor order: (name, description, required = false, type = 'string', aliases?, defaultValue?)
const locationParam = new CliCommandParameterDescriptor(
    'location', 'City name', false, 'string', ['-l'], 'London',
);

function location(command: CliProcessCommand): string {
    return command.args?.location ? String(command.args.location) : getPositionalText(command) || 'London';
}

class WeatherCurrentProcessor extends CliCommandProcessor {
    command = 'current';
    description = 'Current conditions';
    parameters = [locationParam];
    acceptsValue = true;
    async handleAsync(command: CliProcessCommand): Promise<string> {
        return `Sunny in ${location(command)}`;
    }
}

class CliWeatherCommandProcessor extends CliCommandProcessor {
    command = 'weather';
    description = 'Weather information';
    parameters = [locationParam];
    processors: ICliCommandProcessor[] = [new WeatherCurrentProcessor()];
    async handleAsync(command: CliProcessCommand): Promise<string> {
        return `Sunny in ${location(command)}`;
    }
}

export class WeatherModule extends CliModule {
    name = 'weather';
    version = '1.0.0';
    description = 'Weather commands';
    processors: ICliCommandProcessor[] = [new CliWeatherCommandProcessor()];
}

// host: createQdServer({ configure: (builder) => builder.addModule(new WeatherModule()) });
```

- Dispatch: root by `command` (case-insensitive), then each `chainCommands` word against `processors`. If a word matches no child, the current processor handles it only when `allowUnlistedCommands` is true; otherwise `Unknown command`. Only the resolved processor runs.
- Registering a second processor with the same command replaces the first.
- `QdBuilder` (all chainable): `addProcessor(p)`, `addModule(m)`, `addMcpToolProvider(provider)`, `setFileStorageProvider(...)`, `addDataExplorerProvider(...)`, `addFileSystem(options)`.
- `createQdServer(options)` options: `basePath` (default `'/api/qd'`), `cors`, `allowedOrigins`, `enableShell`, `shell`, `trustProxy`, `auth`, `mcp` (`boolean | QdMcpOptions`), `configure(builder)`. Returns `{ app, registry, builder, executor, eventSocketManager, logSocketManager, mountPlugin, setAuth, mcp }`.

### Node: structured and streaming output

Node processors return tables, lists, JSON and key-value output from `handleStructuredAsync`, or stream outputs over SSE with `handleStreamAsync`.

```typescript
import {
    CliCommandProcessor,
    CliProcessCommand,
    CliStructuredOutput,
    CliStructuredResponse,
    ICliStreamCommandProcessor,
} from '@qodalis/server-abstractions';

export class CliUsersCommandProcessor extends CliCommandProcessor implements ICliStreamCommandProcessor {
    command = 'users';
    description = 'Lists users';

    async handleAsync(): Promise<string> {
        return 'use the structured output';
    }

    async handleStructuredAsync(command: CliProcessCommand): Promise<CliStructuredResponse> {
        return {
            exitCode: 0,
            outputs: [
                { type: 'text', value: '2 users', style: 'info' },
                { type: 'table', headers: ['Name', 'Role'], rows: [['ada', 'admin'], ['bob', 'user']] },
                { type: 'key-value', entries: [{ key: 'Total', value: '2' }] },
            ],
        };
    }

    async handleStreamAsync(
        command: CliProcessCommand,
        emit: (output: CliStructuredOutput) => void,
        signal?: AbortSignal,
    ): Promise<number> {
        for (const name of ['ada', 'bob']) {
            if (signal?.aborted) return 1;
            emit({ type: 'text', value: name });
        }
        return 0;                                        // exit code
    }
}
```

- `CliStructuredOutput` = `text` (`value`, `style?`) | `table` (`headers`, `rows`, `page?`) | `list` (`items`, `ordered?`) | `json` (`value`) | `key-value` (`entries`). Import these types from `@qodalis/server-abstractions` (the server package re-exports them as `CliServerOutput` / `CliServerResponse`).
- `CliResponseBuilder` (from `@qodalis/server-node`): `writeText(text, style?)`, `writeTable(headers, rows)`, `writePagedTable(headers, rows, page, { total?, hasMore? })`, `writeList(items, ordered?)`, `writeJson(value)`, `writeKeyValue(record)`, `setExitCode(code)`, `build()`.
- `/execute/stream` prefers `handleStreamAsync`, then `handleStructuredAsync` (each output emitted), then `handleAsync`.

### Node: permissions and MCP tools

Node processors declare `requiredPermissions`; every command automatically becomes an MCP tool when MCP is on, and plugins can add custom tools with an `McpToolProvider`.

```typescript
import { createQdServer, mcpError, mcpObjectSchema, McpToolProvider } from '@qodalis/server-node';

class CliDeployCommandProcessor extends CliCommandProcessor {
    command = 'deploy';
    description = 'Deploys the app';
    requiredPermissions = ['deploy:run'];        // plus commands:execute; enforced when the server is protected
    async handleAsync(): Promise<string> { return 'deployed'; }
}

const statusTools: McpToolProvider = {
    name: 'status',
    getTools: () => [
        {
            name: 'status_ping',                     // ^[a-z0-9_-]{1,64}$
            description: 'Ping a host',
            inputSchema: mcpObjectSchema({ host: { type: 'string', description: 'Host name' } }, ['host']),
            requiredPermissions: [],
            annotations: { readOnlyHint: true },
            call: async (args, context) =>
                args.host ? { text: `pong ${args.host}`, isError: false } : mcpError('host required'),
        },
    ],
};

createQdServer({
    mcp: { instructions: 'Deployment server tools' },   // or mcp: true; endpoint POST /api/qd/mcp
    configure: (builder) => builder.addProcessor(new CliDeployCommandProcessor()).addMcpToolProvider(statusTools),
});
```

- Permissions are enforced only when an auth provider protects the server (the users plugin): `/execute` requires `commands:execute` plus every `requiredPermissions` along the root-to-sub-command chain.
- Command tools: a processor becomes a tool when it has no sub-processors, declares parameters or takes a value; name = command path joined with `_` (`weather_current`); input schema = parameters (+ `value`).
- `QdMcpOptions`: `enabled?`, `tools?` (allow-list, trailing `*` = prefix), `exclude?`, `token?` (static bearer, only without an auth provider), `instructions?`, `readOnly?` (list and accept only tools with `readOnlyHint`), `shell?` (default false: offer the `shell_*` tools on the endpoint).
- Say what a command does: `readOnly = true` on a processor that only reads, `destructive = true` on one that deletes or cannot be undone (unmarked: a change; never both; sub-commands inherit). A tool may add `classify(args, context)` (`'read'`, `'change'` or `'destructive'`; else the annotations decide) and `preview(args, context)` (a dry run answering `{ blocks }`, shown to the person before the AI assistant's call and never sent to the model). `McpToolResult.blocks` carries the output blocks behind `text` and is ignored by the endpoint. See "Tools for the assistant".
- `McpTool.call(args, context)` gets pre-validated args and `{ auth?, signal, request }`; return `McpToolResult` `{ text, structured?, isError }` (helpers `mcpError(message)`, `mcpJson(value, text?)`). Also `server.mcp.addProvider(provider)` after creation.

### Node: testing server processors

Node server processors are tested with Vitest, by calling `handleAsync` directly or through the HTTP API with Supertest.

```typescript
import { describe, it, expect } from 'vitest';
import request from 'supertest';
import { createQdServer } from '@qodalis/server-node';
import { CliGreetCommandProcessor } from '../greet';

describe('greet', () => {
    it('greets directly', async () => {
        const result = await new CliGreetCommandProcessor().handleAsync({
            command: 'greet', chainCommands: [], rawCommand: 'greet Ada', value: 'Ada', args: {},
        });
        expect(result).toBe('Hello, Ada!');
    });

    it('greets over HTTP', async () => {
        const { app } = createQdServer({ configure: (b) => b.addProcessor(new CliGreetCommandProcessor()) });
        const res = await request(app)
            .post('/api/v1/qd/execute')
            .send({ command: 'greet', chainCommands: [], rawCommand: 'greet Ada', value: 'Ada', args: {} })
            .expect(200);
        expect(res.body.exitCode).toBe(0);
        expect(res.body.outputs[0]).toEqual({ type: 'text', value: 'Hello, Ada!' });
    });
});
```

### .NET: minimal server processor

A .NET server command derives from `Qodalis.Server.CliCommandProcessor` (interface `ICliCommandProcessor` in `Qodalis.Server.Abstractions`) and returns text from `HandleAsync`.

```csharp
using Qodalis.Server;
using Qodalis.Server.Abstractions;
using Qodalis.Server.Abstractions.Helpers;

public class CliGreetCommandProcessor : CliCommandProcessor
{
    public override string Command { get; set; } = "greet";
    public override string Description { get; set; } = "Greets someone";
    public override bool? AcceptsRawInput { get; set; } = true;

    public override Task<string> HandleAsync(CliProcessCommand command, CancellationToken cancellationToken = default)
    {
        var name = QdValueHelpers.GetPositionalText(command);
        return Task.FromResult($"Hello, {(string.IsNullOrWhiteSpace(name) ? "world" : name)}!");
    }
}
```

```csharp
// Program.cs
builder.Services
    .AddControllers()
    .AddQd(cli =>
    {
        cli.AddProcessor<CliGreetCommandProcessor>();     // built by DI (constructor injection)
    });

var app = builder.Build();
app.UseWebSockets();
app.MapControllers();
app.UseQd();                                            // after UseWebSockets()
app.Run();
```

- `ICliCommandProcessor`: `Command`, `Description`, `Author` (default `DefaultLibraryAuthor.Instance`), `AllowUnlistedCommands`, `ValueRequired`, `AcceptsRawInput`, `Version` (default `"1.0.0"`), `Processors`, `Parameters`, `RequiredPermissions`, `HandleAsync(command, cancellationToken)`, default-implemented `HandleStructuredAsync(command, cancellationToken)` (return `null` to fall back to `HandleAsync`).
- `CliProcessCommand`: `Command`, `Data`, `ChainCommands`, `RawCommand`, `Value`, `Positionals` (may be `null` from old clients), `Args: Dictionary<string, object>`. Helpers in `QdValueHelpers`: `GetPositionals`, `GetPositionalText`, `SplitShellWords`, `JoinShellWords`, `QuoteShellWord`.
- The base classes `CliCommandProcessor` and `CliModule` live in the `Qodalis.Server` package (namespace `Qodalis.Server`); reference it, not only `Qodalis.Server.Abstractions`.
- The cancellation token is the HTTP request's `RequestAborted`.

### .NET: parameters, sub-commands and modules

.NET server commands declare flags with `CliCommandParameterDescriptor` object initializers, nest sub-commands in `Processors`, and group them in a `CliModule` registered with `cli.AddModule`.

```csharp
using Qodalis.Server;
using Qodalis.Server.Abstractions;
using Qodalis.Server.Abstractions.Helpers;

public class CliWeatherCommandProcessor : CliCommandProcessor
{
    public override string Command { get; set; } = "weather";
    public override string Description { get; set; } = "Weather information";
    public override bool? AcceptsRawInput { get; set; } = true;

    public override IEnumerable<ICliCommandParameterDescriptor>? Parameters { get; set; } =
    [
        new CliCommandParameterDescriptor
        {
            Name = "location",                       // required member
            Description = "City name",               // required member
            Aliases = ["-l"],
            Type = CommandParameterType.String,      // String | Number | Boolean | Array | Object
            DefaultValue = "London",
        },
    ];

    public override IEnumerable<ICliCommandProcessor>? Processors { get; set; } = [new WeatherCurrentProcessor()];

    public override Task<string> HandleAsync(CliProcessCommand command, CancellationToken cancellationToken = default)
        => Task.FromResult($"Sunny in {Location(command)}");

    internal static string Location(CliProcessCommand command) =>
        command.Args.TryGetValue("location", out var loc) ? loc.ToString()!
        : QdValueHelpers.GetPositionalText(command) is { Length: > 0 } text ? text : "London";
}

internal class WeatherCurrentProcessor : CliCommandProcessor
{
    public override string Command { get; set; } = "current";
    public override string Description { get; set; } = "Current conditions";
    public override bool? AcceptsRawInput { get; set; } = true;

    public override Task<string> HandleAsync(CliProcessCommand command, CancellationToken cancellationToken = default)
        => Task.FromResult($"Sunny in {CliWeatherCommandProcessor.Location(command)}");
}

public class WeatherModule : CliModule
{
    public override string Name => "weather";
    public override string Version => "1.0.0";
    public override string Description => "Weather commands";
    public override IEnumerable<ICliCommandProcessor> Processors { get; } = [new CliWeatherCommandProcessor()];
}

// Program.cs: .AddQd(cli => cli.AddModule(new WeatherModule()));
```

- Dispatch: root by `Command` (case-insensitive), then each chain word against `Processors`; at the first word that matches no child the deepest matched processor handles the command (so `weather Paris` runs `weather`).
- The last registration of a command name wins.
- `QdBuilder` (in `AddQd(cli => ...)`): `AddProcessor<T>()` (DI-built), `AddProcessor(instance)`, `AddProcessorsFromAssembly(assembly)`, `AddModule(module)` (module-created instances, no DI), `AddMcp(o => ...)`, `EnableShell(...)`, `SetAllowedOrigins(...)`, `AddFileSystem(...)`, `AddDataExplorerProvider(...)`, `AddApplicationPart(assembly)`, `Services` (the `IServiceCollection`). Plugins add their own `QdBuilder` extension methods (e.g. `cli.AddJob<T>(...)`).
- Packages: `dotnet add package Qodalis.Server` (brings `Qodalis.Server.Abstractions`); targets .NET 10.

### .NET: structured and streaming output

.NET processors return structured output by explicitly implementing `ICliCommandProcessor.HandleStructuredAsync` with `CliResponseBuilder`, and stream with `ICliStreamCommandProcessor`.

```csharp
using Qodalis.Server;
using Qodalis.Server.Abstractions;
using Qodalis.Server.Models;
using Qodalis.Server.Services;

public class CliUsersCommandProcessor : CliCommandProcessor, ICliStreamCommandProcessor
{
    public override string Command { get; set; } = "users";
    public override string Description { get; set; } = "Lists users";

    public override Task<string> HandleAsync(CliProcessCommand command, CancellationToken ct = default)
        => Task.FromResult(string.Empty);

    // The base class does not declare HandleStructuredAsync: implement the interface member explicitly
    Task<ICliStructuredResponse?> ICliCommandProcessor.HandleStructuredAsync(CliProcessCommand command, CancellationToken ct)
    {
        var builder = new CliResponseBuilder();
        builder.WriteText("2 users", "info");
        builder.WriteTable(["Name", "Role"], [["ada", "admin"], ["bob", "user"]]);
        builder.WriteKeyValue(new Dictionary<string, string> { ["Total"] = "2" });
        return Task.FromResult<ICliStructuredResponse?>(builder.Build());
    }

    public async Task<int> HandleStreamAsync(CliProcessCommand command, Func<object, Task> emit, CancellationToken ct = default)
    {
        foreach (var name in new[] { "ada", "bob" })
        {
            ct.ThrowIfCancellationRequested();
            await emit(new TextOutput { Value = name });
        }
        return 0;                                    // exit code
    }
}
```

- `ICliResponseBuilder`: `WriteText(text, style?)`, `WriteTable(headers, rows)`, `WritePagedTable(headers, rows, page, total?, hasMore?)`, `WriteList(items, ordered = false)`, `WriteJson(value)`, `WriteKeyValue(dictionary)`, `SetExitCode(code)`, `Build()` -> `CliServerResponse { ExitCode, Outputs }`.
- Output classes (`Qodalis.Server.Models`): `TextOutput { Value, Style }`, `TableOutput { Headers, Rows, Page? }`, `ListOutput { Items, Ordered }`, `JsonOutput { Value }`, `KeyValueOutput { Entries: KeyValueEntry[] }`.
- The executor uses the structured result only if it is a `CliServerResponse`; an empty `HandleAsync` string produces no output.

### .NET: permissions and MCP tools

.NET processors declare `RequiredPermissions`; with `cli.AddMcp()` every command is an MCP tool, and plugins add tools by registering an `IMcpToolProvider`.

```csharp
using System.Text.Json.Nodes;
using Qodalis.Server.Mcp;

public class CliDeployCommandProcessor : CliCommandProcessor
{
    public override string Command { get; set; } = "deploy";
    public override string Description { get; set; } = "Deploys the app";
    public override IEnumerable<string>? RequiredPermissions { get; set; } = ["deploy:run"];
    public override Task<string> HandleAsync(CliProcessCommand command, CancellationToken ct = default)
        => Task.FromResult("deployed");
}

internal sealed class StatusMcpToolProvider : IMcpToolProvider
{
    public Task<IReadOnlyList<McpToolDefinition>> GetToolsAsync(McpToolContext context, CancellationToken cancellationToken) =>
        Task.FromResult<IReadOnlyList<McpToolDefinition>>(
        [
            new McpToolDefinition
            {
                Name = "status_ping",
                Description = "Ping a host",
                InputSchema = McpSchema.Object(new JsonObject { ["host"] = McpSchema.Property("string", "Host name") }, "host"),
                Annotations = McpToolAnnotations.ReadOnly,
                CallAsync = (args, ctx, ct) => Task.FromResult(McpToolResult.Ok($"pong {McpSchema.GetString(args, "host")}")),
            },
        ]);
}

// Program.cs
.AddQd(cli =>
{
    cli.AddProcessor<CliDeployCommandProcessor>();
    cli.Services.AddMcpToolProvider<StatusMcpToolProvider>();
    cli.AddMcp(o => o.Instructions = "Deployment server tools");   // POST /api/qd/mcp
});
```

- Permissions are checked only when the server requires authentication (users plugin): `commands:execute` plus the `RequiredPermissions` of every processor from the root to the resolved sub-command (401 without a principal, 403 when missing).
- `McpOptions`: `Enabled`, `Tools` (allow-list, trailing `*`), `Exclude`, `Token`, `Instructions`. Command tools: name = command path joined with `_`; schema from `Parameters` (+ `value`).
- `McpToolResult.Ok(text, structured?)` / `McpToolResult.Error(text)`; `McpToolContext` has `Principal`, `Services`, `HttpContext`. Plugin tools win name collisions over command tools.

### .NET: testing server processors

.NET server processors are tested with xUnit by building a `CliCommandRegistry` and `CliCommandExecutorService` directly.

```csharp
using Microsoft.Extensions.Logging.Abstractions;
using Qodalis.Server.Abstractions;
using Qodalis.Server.Models;
using Qodalis.Server.Services;

public class GreetTests
{
    [Fact]
    public async Task Greets()
    {
        var registry = new CliCommandRegistry(NullLogger<CliCommandRegistry>.Instance);
        var executor = new CliCommandExecutorService(registry, NullLogger<CliCommandExecutorService>.Instance, Array.Empty<ICliProcessorFilter>());
        registry.Register(new CliGreetCommandProcessor());

        var response = await executor.ExecuteAsync(new CliProcessCommand { Command = "greet", Value = "Ada" });

        Assert.Equal(0, response.ExitCode);
        Assert.Equal("Hello, Ada!", Assert.IsType<TextOutput>(response.Outputs[0]).Value);
    }
}
```

- Or call `processor.HandleAsync(new CliProcessCommand { ... })` directly. Integration tests use `Microsoft.AspNetCore.Mvc.Testing` / `TestServer`.

### Python: minimal server processor

A Python server command subclasses `CliCommandProcessor` from `qodalis_server_abstractions` and returns text from `async handle_async(command, cancellation_event=None)`.

```python
import asyncio

from qodalis_server_abstractions import (
    CliCommandProcessor,
    CliProcessCommand,
    get_positional_text,
)


class CliGreetCommandProcessor(CliCommandProcessor):
    @property
    def command(self) -> str:
        return "greet"

    @property
    def description(self) -> str:
        return "Greets someone"

    @property
    def value_required(self) -> bool | None:
        return False  # False = optional positional value, True = required, None = no value

    async def handle_async(
        self,
        command: CliProcessCommand,
        cancellation_event: asyncio.Event | None = None,
    ) -> str:
        return f"Hello, {get_positional_text(command) or 'world'}!"
```

```python
import uvicorn
from qodalis_server import QdServerOptions, create_qd_server

result = create_qd_server(
    QdServerOptions(configure=lambda builder: builder.add_processor(CliGreetCommandProcessor()))
)
uvicorn.run(result.app, host="0.0.0.0", port=8048)
```

- `ICliCommandProcessor` properties: `command` and `description` (abstract), `author` (default `DEFAULT_LIBRARY_AUTHOR`), `version` (`"1.0.0"`), `allow_unlisted_commands`, `value_required`, `processors`, `parameters`, `required_permissions`; methods `handle_async(command, cancellation_event=None) -> str` (abstract) and `handle_structured_async(command, cancellation_event=None)`.
- `CliProcessCommand` dataclass: `command`, `raw_command`, `value`, `args: dict`, `chain_commands: list[str]`, `data`, `positionals: list[str] | None`. Helpers: `get_positionals`, `get_positional_text`, `split_shell_words`, `join_shell_words`.
- Packages: `pip install qodalis-server-abstractions` (plugins), `qodalis-server` (host, import `qodalis_server`). Python >= 3.10.
- Poll `cancellation_event.is_set()` in long loops when it is given; `/execute` passes `None`.

### Python: parameters, sub-commands and modules

Python server commands declare flags with `CliCommandParameterDescriptor`, nest sub-commands in `processors`, and are grouped into a `CliModule` registered with `builder.add_module`.

```python
import asyncio

from qodalis_server_abstractions import (
    CliCommandParameterDescriptor,
    CliCommandProcessor,
    CliModule,
    CliProcessCommand,
    ICliCommandParameterDescriptor,
    ICliCommandProcessor,
    get_positional_text,
)

_location = CliCommandParameterDescriptor(
    name="location", description="City name", required=False,
    type="string", aliases=["-l"], default_value="London",
)


def _get_location(command: CliProcessCommand) -> str:
    return str(command.args.get("location") or get_positional_text(command) or "London")


class _WeatherCurrentProcessor(CliCommandProcessor):
    @property
    def command(self) -> str:
        return "current"

    @property
    def description(self) -> str:
        return "Current conditions"

    @property
    def parameters(self) -> list[ICliCommandParameterDescriptor]:
        return [_location]

    async def handle_async(self, command: CliProcessCommand, cancellation_event: asyncio.Event | None = None) -> str:
        return f"Sunny in {_get_location(command)}"


class _CliWeatherCommandProcessor(CliCommandProcessor):
    @property
    def command(self) -> str:
        return "weather"

    @property
    def description(self) -> str:
        return "Weather information"

    @property
    def parameters(self) -> list[ICliCommandParameterDescriptor]:
        return [_location]

    @property
    def processors(self) -> list[ICliCommandProcessor]:
        return [_WeatherCurrentProcessor()]

    async def handle_async(self, command: CliProcessCommand, cancellation_event: asyncio.Event | None = None) -> str:
        return f"Sunny in {_get_location(command)}"


class WeatherModule(CliModule):
    @property
    def name(self) -> str:
        return "weather"

    @property
    def version(self) -> str:
        return "1.0.0"

    @property
    def description(self) -> str:
        return "Weather commands"

    @property
    def processors(self) -> list[ICliCommandProcessor]:
        return [_CliWeatherCommandProcessor()]


# host: create_qd_server(QdServerOptions(configure=lambda b: b.add_module(WeatherModule())))
```

- `CliCommandParameterDescriptor(name, description, required=False, type="string", aliases=None, default_value=None, allowed_values=None)`.
- Dispatch: root by `command.lower()`, then each `chain_commands` word against `processors`; if a word matches no child, the current processor handles it only when `allow_unlisted_commands` is truthy, else `Unknown command`. Only the resolved processor runs.
- `QdBuilder` (chainable): `add_processor`, `add_module`, `set_file_storage_provider`, `add_data_explorer_provider`, `add_filesystem` (legacy). Registering the same command twice replaces the first.
- `QdServerOptions`: `base_path` (`"/api/qd"`), `cors`, `cors_origins`, `allowed_origins`, `enable_shell`, `shell`, `mcp` (`True`, dict or `QdMcpOptions`), `configure`. `create_qd_server` returns `QdServerResult` with `app`, `registry`, `builder`, `executor`, `mcp`, `mount_plugin(plugin)`, ...

### Python: structured and streaming output

Python processors return structured output by overriding `handle_structured_async` with `CliResponseBuilder`, and stream by also implementing `ICliStreamCommandProcessor`.

```python
import asyncio
from typing import Any, Callable

from qodalis_server import CliResponseBuilder
from qodalis_server_abstractions import (
    CliCommandProcessor,
    CliProcessCommand,
    ICliStreamCommandProcessor,
)


class CliUsersCommandProcessor(CliCommandProcessor, ICliStreamCommandProcessor):
    @property
    def command(self) -> str:
        return "users"

    @property
    def description(self) -> str:
        return "Lists users"

    async def handle_async(self, command: CliProcessCommand, cancellation_event: asyncio.Event | None = None) -> str:
        return "ada, bob"

    async def handle_structured_async(
        self, command: CliProcessCommand, cancellation_event: asyncio.Event | None = None
    ) -> Any:
        builder = CliResponseBuilder()
        builder.write_text("2 users", "info")
        builder.write_table(["Name", "Role"], [["ada", "admin"], ["bob", "user"]])
        builder.write_key_value({"Total": "2"})
        return builder.build()

    async def handle_stream_async(
        self,
        command: CliProcessCommand,
        emit: Callable[[dict[str, Any]], None],
        cancellation_event: asyncio.Event | None = None,
    ) -> int:
        for name in ("ada", "bob"):
            emit({"type": "text", "value": name})
        return 0  # exit code
```

- Keep the `cancellation_event` parameter in every override: the executor always passes two arguments.
- Return `self._STRUCTURED_NOT_IMPLEMENTED` from `handle_structured_async` to fall back to `handle_async`.
- `CliResponseBuilder`: `write_text(text, style=None)`, `write_table(headers, rows)`, `write_paged_table(headers, rows, page, total=None, has_more=None)`, `write_list(items, ordered=False)`, `write_json(value)`, `write_key_value(dict)`, `set_exit_code(code)`, `build()` -> `CliServerResponse`. Output models (`qodalis_server.models`): `CliServerTextOutput`, `CliServerTableOutput`, `CliServerListOutput`, `CliServerJsonOutput`, `CliServerKeyValueOutput`.

### Python: permissions and MCP tools

Python processors declare `required_permissions`; with `mcp=True` every command is an MCP tool, and plugins add tools by registering an `IMcpToolProvider` on `result.mcp`.

```python
from qodalis_server import QdMcpOptions, QdServerOptions, McpTool, McpToolResult, create_qd_server
from qodalis_server.mcp import object_schema


class StatusToolProvider:
    name = "status"

    async def get_tools(self, context):
        async def ping(args, ctx):
            return McpToolResult(text=f"pong {args['host']}")

        return [
            McpTool(
                name="status_ping",
                description="Ping a host",
                input_schema=object_schema({"host": {"type": "string"}}, ["host"]),
                call=ping,
                annotations={"readOnlyHint": True},
            )
        ]


result = create_qd_server(
    QdServerOptions(configure=configure, mcp=QdMcpOptions(instructions="Deployment server tools"))
)
result.mcp.add_provider(StatusToolProvider())   # endpoint POST /api/qd/mcp
```

- Declare permissions on a processor with `@property def required_permissions(self) -> list[str] | None: return ["deploy:run"]`; enforced (403) only when the users plugin protects the server, together with `commands:execute`, along the whole command chain.
- `QdMcpOptions(enabled=True, tools=None, exclude=None, token=None, instructions=None, read_only=False, shell=False)`. Command tools: name = command path joined with `_`; schema from `parameters` (+ `value` when `value_required` is not `None`). A parent command that only holds sub-commands sets `value_required = None` and is not a tool of its own.
- Say what a command does: `read_only = True` on a processor that only reads, `destructive = True` on one that deletes or cannot be undone (unmarked: a change; never both; sub-commands inherit). A tool may add `classify(args, context)` (`"read"`, `"change"` or `"destructive"`; else the annotations decide) and `preview(args, context)` (a dry run answering `{"blocks": [...]}`, shown to the person before the AI assistant's call and never sent to the model). `McpToolResult.blocks` carries the output blocks behind `text` and is ignored by the endpoint. See "Tools for the assistant".
- `McpToolResult(text, structured=None, is_error=False)`, `McpToolResult.error(message)`; a plugin object with `on_mount(self, server)` can call `server.mcp.add_provider(...)` when mounted with `result.mount_plugin(plugin)`.

### Python: testing server processors

Python server processors are tested with pytest (`asyncio_mode = "auto"`), calling `handle_async` directly or through `CliCommandExecutorService`.

```python
from qodalis_server import CliCommandExecutorService, CliCommandRegistry
from qodalis_server_abstractions import CliProcessCommand


async def test_greet_direct():
    command = CliProcessCommand(command="greet", raw_command="greet Ada", value="Ada")
    assert await CliGreetCommandProcessor().handle_async(command) == "Hello, Ada!"


async def test_greet_executor():
    registry = CliCommandRegistry()
    registry.register(CliGreetCommandProcessor())
    result = await CliCommandExecutorService(registry).execute_async(CliProcessCommand(command="greet", value="Ada"))
    assert result.exit_code == 0
    assert result.outputs[0].value == "Hello, Ada!"
```

- HTTP tests: `from fastapi.testclient import TestClient`; `with TestClient(create_qd_server(QdServerOptions(configure=...)).app) as client: client.post("/api/v1/qd/execute", json={...})`.

### .NET: jobs that run elsewhere

The jobs API (`/api/v1/qd/jobs`), the `jobs_*` MCP tools, `server jobs` and the Console's jobs page work on an `IQdJobManager` (`Qodalis.Server.Abstractions.Jobs`). The default runs the jobs registered with `AddJob` in the server's process; a host whose jobs run elsewhere implements the interface and registers it with `cli.SetJobManager<T>()` (scoped).

- Implement `GetJobsAsync` (each `QdJobInfo` with `Id`, `Name`, `Status`, `LastRunAt`, `LastRunStatus` and `Actions`, such as `["trigger", "pause", "resume"]`), `TriggerAsync`, `PauseAsync`, `ResumeAsync`, `GetExecutionsAsync` and `GetExecutionAsync`.
- `StopAsync`, `CancelAsync` and `UpdateAsync` default to `NotSupportedException` (HTTP `501`, `NOT_SUPPORTED`); the Console shows only the actions in `Actions`.
- Throw `KeyNotFoundException` for an unknown job (`404`) and `InvalidOperationException` when the job's state refuses the action (`409`).

### Jobs: inside a job (all servers)

A job's execution context gives each run its log lines, `properties` (the run's own values, saved with the execution and returned by the API as `properties`, e.g. `items=32`) and `discard()` (leaves a completed run that found nothing to do out of the history; failed runs are always kept).

- .NET: `context.Properties["synced"] = 12`, `context.Discard()`, and `context.Services`, a DI scope created for the run (for a `DbContext`).
- Node: `context.properties.synced = 12`, `context.discard()`.
- Python: `context.properties["synced"] = 12`, `context.discard()`.
- Job ids are stable: the `id` option (`Id`, `id`), or the job's name (`-2`, `-3`, ... for duplicate names). The API, the history and a saved pause use the id, so keep it the same across releases. Ids may not contain `/`, `\`, `?` or `#`.
- A saved pause or stop survives a restart; disabling a job in code (`Enabled = false`, `enabled: false`, `enabled=False`) always keeps it stopped.
- `RunOnStart` / `runOnStart` / `run_on_start` runs a job when the server starts; an interval job keeps its rhythm across restarts (the next run is the last run plus the interval).
- Run a job from the host's own code through the scheduler interface: `IQdJobScheduler.TriggerAsync(id)` (.NET, resolve the interface), `scheduler.triggerAsync(id)` (Node), `await scheduler.trigger(id)` (Python).
- `GET /api/v1/qd/jobs/executions?job=a,b&group=&status=&since=&limit=&offset=` lists the runs of several jobs (or every job), newest first. Job storage can delete old runs: `PruneAsync(before)` (.NET), `prune(before)` (Node, Python).

```csharp
public class SyncOrdersJob : IQdJob
{
    public async Task ExecuteAsync(IQdJobExecutionContext context, CancellationToken cancellationToken)
    {
        var synced = await context.Services.GetRequiredService<IOrderSync>().SyncAsync(cancellationToken);
        if (synced == 0) { context.Discard(); return; }
        context.Properties["synced"] = synced;
    }
}

builder.Services.AddControllers().AddQd(cli => cli
    .AddJob(new SyncOrdersJob(), o => { o.Id = "sync-orders"; o.Interval = TimeSpan.FromMinutes(5); o.RunOnStart = true; })
    // history and state in your database (Qodalis.Server.Plugin.Jobs.EfCore)
    .AddEfCoreJobStorage(o => o.UseNpgsql(connectionString)));
```

- .NET only: `AddEfCoreJobStorage` keeps the history in any EF Core database and creates its tables (`job_executions`, `job_states`) even in a database that already has others; call `modelBuilder.ApplyJobStorageModel()` to keep them in your own migrations. Database stores return `properties` values as JSON values.

### Audit log plugin (all servers)

The audit log is a plugin of its own (.NET `Qodalis.Server.Plugin.Audit`, Node `@qodalis/server-plugin-audit`, Python `qodalis-server-plugin-audit`): it keeps the entries and serves `GET /api/v1/qd/audit?event=&username=&actor=&limit=&offset=` (`audit:read`; newest first, 100 without a `limit`, at most 1000) and `DELETE /api/v1/qd/audit` (`audit:clear`; records `audit_cleared` with who did it), read by the web CLI's `audit` and the Console's Audit page, and listed on its Plugins page. The users plugin adds it and records sign-ins, failed sign-ins, user, group, token and shell events there; a host can add it alone: .NET `cli.AddAudit()`, Node `new QdAuditBuilder().build()` mounted with `mountPlugin` (pass it to the users plugin with `setAuditPlugin` to share it), Python `QdAuditBuilder().build()` mounted with `mount_plugin` (the users plugin joins a mounted one).

- An entry has `event`, `actor`, `username` (the user it is about), `target` (what else it is about, e.g. `group:admins`), `metadata` and `properties` (the host's own values).
- A host writes its own entries to the same log through the audit store: `IAuditStore.LogAsync` (.NET, `Qodalis.Server.Abstractions.Audit`), `auditStore.log(...)` (Node), `await audit_store.log(...)` (Python).
- Another store: `cli.SetAuditStore<T>()` (.NET), `QdAuditBuilder.setStore(store)` (Node), `QdAuditBuilder().set_store(store)` (Python); the users plugin's audit-store option still works and does the same. The contract (`AuditEntry`, `AuditQueryOptions`, the store interface) is in each server's abstractions package. Old entries: `PruneAsync(before)` (.NET), `prune(before)` (Node; Python takes Unix milliseconds).
- .NET only: `cli.AddEfCoreAuditStore(o => o.UseNpgsql(connectionString))` (`Qodalis.Server.Plugin.Audit.EfCore`) keeps the log in a database (table `audit_entries`; `modelBuilder.ApplyAuditStorageModel()` for your own migrations). It keeps every entry, failed sign-ins included: prune it from a daily job.

### Permission catalog and host tokens (all servers)

Servers 1.0.0-beta.29 keep a permission catalog: entries `{ name, description, group, surface }`, `surface` `cli` or `host`, registered at startup only (core's 11 route permissions such as `files:read`, `jobs:manage`, `audit:read`, then the users plugin's 12 `users:*`, `groups:*`, `sessions:*`, `tokens:*`). An invalid or duplicate entry fails startup (`invalid permission entry: <name>`, `permission already registered: <name>`), also when the host registers a name a plugin owns. The catalog is for choosing: `cli` tokens still accept any permission, wildcards included.

- Host entries: .NET `cli.AddPermissions(p => p.Group("Rates").Add("rates:read", "Official exchange rates"))`, Node `builder.addPermissions([{ name: 'rates:read', description: 'Official exchange rates', group: 'Rates' }])`, Python `builder.add_permissions([QdPermission(name="rates:read", description="Official exchange rates", group="Rates")])`.
- `GET /api/v1/qd/permissions` (users plugin) lists the entries the caller holds, `cli` entries first, then `host` entries; `?all=true` lists every entry (needs `users:read`, else 403 `permission denied: users:read`). The Console's and the web CLI's pickers (`token create <name> --select`, `token permissions [--all]`) read it.
- Tokens have an `audience`: `cli` (default; every token created through `POST /tokens`) or `host`. A stored audience that is not exactly `cli` counts as `host`. `POST /tokens` refuses `"audience": "host"` (400 `host tokens can only be created by the host application`).
- `host` tokens are refused with 403 `forbidden: host tokens cannot use CLI routes` on every CLI route and socket, whether or not the server is protected; only the host's own guarded routes accept them: .NET `[QdAuthorize]` / `.RequireQdAuthorization(...)`, Node `usersPlugin.requirePermission(...)`, Python `users_plugin.require_permission(...)`.
- The host issues them through the token manager: .NET `IApiTokenManager` (`CreateAsync(userId, new ApiTokenCreateOptions { Name = "rates-app", Audience = "host", Permissions = ["rates:read"] })`, `ListAsync`, `RevokeAsync`, `GetGrantablePermissionsAsync`), Node `usersPlugin.apiTokens` (`create`, `list`, `revoke`, `grantablePermissions`), Python `users_plugin.api_tokens` (same, snake_case). It applies the routes' validation, limits, audit entries and events; a `host` token needs permissions, each a `host` catalog entry (400 `not a host permission: <p>`) the user holds (403 `forbidden: cannot grant <p>`).

### Public API, docs and portal plugins (all servers)

Three plugins publish a host's own REST API with `host` tokens: **public-api** (guard, quotas, usage, the public OpenAPI document and Swagger UI), **docs** (markdown guides served as JSON) and **portal** (the prebuilt site `@qodalis/server-portal` showing both). Each works alone; the portal shows the sections it is given.

- .NET: `cli.AddPublicApi(o => o.UseQuotaResolver<PlanQuotaResolver>())` + `app.UseQodalisPublicApi()` (publishes the host's `services.AddOpenApi("public")` document), `cli.AddDocs(o => o.AddFolder("docs"))` + `app.UseQodalisDocs()`, `cli.AddPortal(o => o.Path = "/")` + `app.UseQodalisPortal()`; shared counters: `cli.AddEfCorePublicApiUsageStore(o => o.UseNpgsql(cs))`.
- Node: `new QdPublicApiBuilder().setUsers(users).setQuota(resolver).setOpenApi('public.json').build()`, `new QdDocsBuilder().addFolder('docs').build()`, `new QdPortalBuilder().addSection(docs).addSection(publicApi).build()`, each mounted with `cli.mountPlugin(...)`.
- Python: `QdPublicApiBuilder().set_users(users).set_quota(resolver).set_openapi(router).build()`, `QdDocsBuilder().add_folder("docs").build()`, `QdPortalBuilder().add_section(docs).add_section(public_api).build()`, each mounted with `result.mount_plugin(...)`.
- Guard: .NET `app.MapGet("/v1/rates", ...).RequirePublicApi("rates:read")` (route groups too) or `[RequirePublicApi("rates:read")]`; Node `app.get('/v1/rates', publicApi.guard('rates:read'), handler)`; Python `Depends(public_api.guard("rates:read"))` (returns the caller). The handler reads the caller (`userId`, `userName`, `tokenId`, `audience`, `permissions`) with `HttpContext.GetQdCaller()`, `req.qdCaller` or `request.state.qd_caller`; it is set only on admitted requests.
- Checks in order, the first failure answers `{ "error": ... }` and nothing is counted: authentication (the users guard's 401/403 texts), not a `host` token (403 `forbidden: a host token is required`), the permission (403 `forbidden: missing permission <p>`), the quota resolver throws (500 `internal server error`, text never sent), a limit of 0 (403 `forbidden: no API access`), the day (429 `quota exceeded: <n> requests per day`) and the minute (429 `too many requests: <n> per minute`), both with `Retry-After`.
- Quota resolver: .NET `IPublicApiQuotaResolver.GetQuotaAsync(QdCaller caller, CancellationToken ct)` returning `PublicApiQuota(long? RequestsPerDay, long? RequestsPerMinute)` (or `o.UseQuotaResolver((caller, services, ct) => ...)`), Node `setQuota((caller) => ({ requestsPerDay, requestsPerMinute }))`, Python `set_quota(lambda caller: PublicApiQuota(requests_per_day=..., requests_per_minute=...))`; `null` is unlimited, no resolver means unlimited (still counted).
- Limits are **per account**: counted per token, checked against the sum over every token of the user (revoked ones included) for the UTC day and minute. Answers that passed the permission check carry `X-RateLimit-Limit`, `X-RateLimit-Remaining`, `X-RateLimit-Reset` (the daily limit when set, else the minute's; none when unlimited). Stacked guards count a request once.
- With the plugin, the users plugin's token views (`GET /api/v1/qd/tokens`, the token manager's list, the Console) end with `usage` (`today`, `last30Days`, 30 `days`); the host's own pages use .NET `IPublicApiUsage.GetAccountUsageAsync(userId)`, Node `publicApi.usage.account(userId)`, Python `public_api.usage.account(user_id)`.
- Routes (no sign-in, credentials ignored): `GET /qd/api/openapi.json` (the host's document plus the `qdToken` bearer scheme, `security`, `servers` and, where the server knows the guard, `x-required-permission` / `x-host-token-only`; Node hosts write those in their document) and `/qd/api/swagger`; `GET /qd/docs/pages` and `/qd/docs/pages/<slug>` (404 `page not found`); the portal at `/qd/portal` (`/`, `/guides/<slug>`, `/reference`, `/reference/<tag>`, `/portal.json`, `/assets/*`), which at `/` never shadows the host's routes. Paths are set with .NET `BasePath` / `Path`, Node `setBasePath` / `setPath`, Python `set_base_path` / `set_path`.
- The users plugin's host-token-only guards (`[QdAuthorize("p", HostTokenOnly = true)]`, `.RequireQdAuthorization("p", hostTokenOnly: true)`, `usersPlugin.requireHostToken('p')`, `users_plugin.require_host_token("p")`) also refuse sessions and `cli` tokens and set the caller, but have no quota and count nothing: use the public-api guard for counted routes.
- A second service that only serves the API turns the CLI off and validates tokens over the shared stores: .NET `cli.WithoutQdRoutes()` + `o.UseGuardOnly()`, Node `createQdServer({ cliRoutes: false })` + `new QdUsersBuilder().setGuardOnly()`, Python `QdServerOptions(qd_routes=False)` + `QdUsersBuilder().set_guard_only()`. Guard-only with the CLI routes on fails at startup (`guard-only needs WithoutQdRoutes()`, `guard-only needs cliRoutes: false`, `guard-only needs qd_routes=False`). Create and revoke tokens from one service only.
- The portal's branding is a config provider, `portal`: section `branding` (`name` 1-80 characters, `logoUrl` an http(s) URL, root-relative path or `data:image` URL, `''` for none, `themeMode` `system|light|dark`, `footerLinks` a JSON list of at most 20 `{ label, url }`), whose defaults are the builder's values and whose changes (`config set portal.branding.<key> <value>`, `PATCH /api/v1/qd/config/portal/branding`, the Console's Settings) apply to the next `/portal.json` without a restart; the read-only section `site` shows `path`, `siteFound` and `sections`. The theme's colour tokens stay in code. The `portal` command (`config:read`) prints the mount, the site and where it came from, the sections and the branding.
- The portal's mount must not hold or sit inside the CLI's routes (`/api`, `/ws`, `/api/v1`, `/api/v1/qd/...`): refused with `invalid portal path: <path>`.
- .NET: the public-api plugin brings Microsoft.OpenApi 2 (`Microsoft.AspNetCore.OpenApi` 10); a host that also uses Swashbuckle needs Swashbuckle 10 or later.

### Data explorer sources: permissions, read-only, masking (all servers)

Each data explorer source takes these options besides `timeout` and `maxRows` (Node and JSON names; .NET PascalCase, Python snake_case):

- `readOnly` (default **true**): only queries that read are accepted (`SELECT`/`WITH`/`EXPLAIN`/`SHOW`..., MongoDB `find`/`aggregate`..., Redis read commands, Elasticsearch `GET` and `_search`), and SQL providers run them in a read-only transaction (MySQL sets the session read-only first). Set it to false for a source that must write. A read-only source refuses every `SET` and `DECLARE`. On a writable source a statement that only assigns or declares its own `@name` variables is not a write (every other `SET` is), and a `SELECT` that calls a function the checks list as reaching outside the query (`pg_sleep`, `SLEEP`, `WAITFOR`, `set_config`, `nextval`, advisory locks, `dblink`, ...) or ends in `FOR UPDATE` is asked about as a possible write; a function that is not on the list counts as a read.
- `requiredPermissions`: permissions the caller needs besides `data:query`; other users do not see the source (403 on `schema`/`execute`).
- `allowedObjects`: glob patterns of the tables (`schema.table` or `table`), collections, Redis keys or indices the source shows and accepts.
- `maskColumns` (values shown as `***`) and `dropColumns` (removed from results and schema): glob patterns of column or field names.
- `masking` (`MaskingMode` / `Masking` on .NET, `masking` on Python): `strict` (default), `results` or `off`. `strict` also refuses query text the checks cannot read (see "Data explorer: the security model"); `results` only masks and drops result columns by name and never refuses a text because of a mask (an alias or an expression returns the real value: a convenience, not protection); `off` applies no mask or drop rule. `GET /sources` and `data_sources` report the effective mode of a source that has rules.
- `rateLimit` `{ maxQueries, windowSeconds }`: per user and source; more answer 429.
- `audit` (default true): every execute is written to the audit log as `data_query` with the source, the query (first 2000 characters), success, row count and duration.
- `exportPermissions`: `GET /sources` reports `canExport`, `POST /export` answers 403 without them, and the web CLI's `data` refuses `\format json|csv` and `--output json|ndjson|csv` on rows when it is false.

The object filter and the read-only check are a convenience: give the source a database account that can only read what its users may see (see "Data explorer: the security model").

### Data explorer: the workbench routes and capabilities (all servers)

Besides `/sources`, `/schema` and `/execute`, every server serves the same workbench routes under `/api/qd/data-explorer`, all needing `data:query` plus the source's `requiredPermissions`, all going through the executor that applies allowed objects, masks, read-only rules, rate limit, timeout, row cap and audit:

| Route | Does |
|---|---|
| `GET /objects?source=&namespace=&q=&page=&size=` or `&cursor=` | A page of the source's objects (`{ source, items, total?, nextCursor? }`, an item is `{ name, namespace?, label, type, subtype?, rows? }`) |
| `GET /objects/describe?source=&object=` | Fields, indexes, references, properties and a sample of one object |
| `POST /objects/browse` `{ source, object, page?, size?, cursor?, sort?: { field, descending? }, requestId? }` | A page of rows (`size` 1 to 200) |
| `POST /objects/count` `{ source, object }` | `{ count, estimated }` |
| `POST /explain` `{ source, query, parameters?, parameterTypes?, requestId? }` | A plan tree or text; the statement never runs |
| `POST /cancel` `{ requestId }` | 204 when the caller's own running request was stopped, else 404 |
| `POST /export` `{ source, query? or object?, format: 'csv' \| 'json' \| 'ndjson', parameters?, parameterTypes?, requestId? }` | A download of at most `exportMaxRows` rows (header `X-Qd-Export-Max-Rows`); only a read can be exported, a refusal is a JSON body |
| `GET /relations?source=&namespace=&q=&limit=` | The objects of a relational source with their fields and the foreign keys among them (for a diagram) |
| `GET /access?source=&q=&page=&size=&refresh=` | Who the source connects as and what that account may do: `summary` (`read`, `write`: `all`, `some`, `none`, `unknown`; `ddl`, `admin`: `yes`, `no`, `unknown`), per-object privileges, and with `data:manage` the roles and the engine's own grants (`grantsHidden: true` says they were left out) |
| `GET/POST /saved-queries`, `GET/PUT/DELETE /saved-queries/{id}` | Saved queries: private, or shared with everyone who may use the source (sharing and changing a shared one need `data:manage`); an update carries the `version` it read, a stale one is a 409 with the current query |

`POST /execute` also takes `requestId`, `statement` (`'all'` or the number of a statement of a script), `parameterTypes` and `confirmationToken`. **A request from the API or MCP that holds a statement that changes data is never run on its first call**: the answer is `success: false`, `errorCode: "confirmation_required"` and `confirmation` (`statements`: the statement, its kind, the object, the estimated rows; and a `token`), and the caller sends the request again, identical in source, text and parameters (and `parameterTypes`), with `confirmationToken: "<token>"`. `confirmed: true` and `confirmWrites` are ignored (a request that sends only them gets a fresh question); a token is opaque, single use, valid for 5 minutes and bound to the caller, source, exact statements and parameters; a plugin that calls the data explorer service in process is trusted and is not asked; a statement that only assigns the statement's own `@name` variables (`SET @x := 2`) is not a write, every other `SET` is; several copies of a server need the same plugin setting `confirmationSecret`. A write is therefore two calls, and a client written against the earlier draft of this release (`confirmWrites`, then `confirmed: true`) has to be changed:

```bash
curl -s -X POST "$SERVER/api/qd/data-explorer/execute" -H "Authorization: Bearer $QD_TOKEN" -H 'Content-Type: application/json' \
  -d '{"source":"crm","query":"DELETE FROM orders WHERE status = @s","parameters":{"s":"void"}}'
# -> { "success": false, "errorCode": "confirmation_required", "confirmation": { "statements": [{ "statement": "...", "kind": "delete", "object": "orders", "estimatedRows": 12 }], "token": "v1.m5k2x9ab...." } }
# after the person agreed: the same body plus "confirmationToken": "v1.m5k2x9ab...."
```

A number a double cannot hold (an integer beyond 2^53, a decimal with more than 15 significant digits) is sent as a string with `parameterTypes: { name: 'integer' | 'decimal' | 'number' }` (also `text`, `boolean`, `date`, `datetime`, `null`, `json`, which change nothing) and is bound as an exact numeric; a bad literal is `invalid_parameter`. The row cap bounds what a server reads (cursors, streams, Redis commands rewritten to `SCAN` forms, 1 MiB per Redis string) and a request body is limited to 1 MB; error messages are scrubbed of credentials. A script (up to 20 statements) answers `results`, one set per statement; the top-level `columns` and `rows` mirror the first. SQL rows are arrays with `columns` (two columns may share a name), every result has `columnTypes`, integers beyond 2^53 and decimals are exact strings, dates are ISO 8601 in UTC, bytes are `{ "$binary", "size" }`. A query text may have at most 100,000 characters (`query_too_long`).

`GET /sources` tells a client what each source can do: `kind` (`relational`, `document`, `keyvalue`, `search`, `other`), `terms` (what it calls its objects and fields), `maxRows` and `capabilities`: `objects`, `describe`, `browse` (`false`, `'page'`, `'cursor'`), `browseSort`, `count`, `explain`, `cancel` (`'database'` stops the query in the database, `'request'` only stops waiting), `multipleResults`, `parameters`, `export` (the caller may), `savedQueries`, `manageSavedQueries`, `relations`, `access`. Show only what works.

Error codes a client handles: `forbidden` (403), `unknown_source` and `unknown_object` (404), `rate_limited` (429), `duplicate_request` (409), `query_too_long` (413 on `/explain` and `/export`), and, on the POST routes as `success: false`, `read_only`, `object_not_allowed`, `masked_column`, `missing_parameter`, `single_statement`, `not_supported`, `confirmation_required`, `invalid_parameter`, `cancelled`, `timeout`. A script that fails reports every statement after the failure as a result set with `error: "Not run: an earlier statement failed"`.

With the MCP endpoint on, the data explorer is 18 tools: `data_sources`, `data_schema`, `data_query`, `data_objects`, `data_describe`, `data_browse`, `data_count`, `data_explain`, `data_relations`, `data_access`, `data_cancel`, `data_export` and, while the server keeps saved queries, `data_saved_list`, `data_saved_get`, `data_saved_create`, `data_saved_update`, `data_saved_delete`, `data_saved_run`. **A write through MCP needs a second call with the token of the first answer**: `data_query` and `data_saved_run` answer `confirmation_required` (text starting `NOT EXECUTED`, with `confirmation.token` in the structured content) and run only when called again with the same arguments and `confirmationToken`, after a person agreed (`confirmed` is deprecated and ignored). **Data queries run by the AI assistant are classified per statement** (see "AI assistant: approvals, the shell and restarts"): a statement that only reads (a `SELECT`, or any statement on a read-only source) is a read and runs; one that inserts, or updates or deletes with a condition, is a change and asks the person; a `DROP`, `TRUNCATE`, a `DELETE` or `UPDATE` without a `WHERE`, several statements, a routine call or a text the server cannot check is destructive and always asks.

### Data explorer: configuring a source (all servers)

A source is a provider plus options. The built-in providers (SQLite, PostgreSQL, MySQL, SQL Server, MongoDB, Redis, Elasticsearch) have a plugin each; the options below are the same everywhere (Node and JSON camelCase, .NET PascalCase, Python snake_case). Besides the options in the section "Data explorer sources: permissions, read-only, masking": `timeout` (ms, default 30000), `maxRows` (default 1000; trusted plugin calls are not capped unless the source or the call sets it, except on MongoDB, which keeps 1000 for every caller), `exportMaxRows` (default 100000), `kind`, `terms`, `relations` and `access` (`false` switches one off), `fixNameCase`, `dialect` (`postgres`, `mssql`, `mysql`, `sqlite`: a SQL source with `postgres` or `mssql` names its namespace `schema`).

```typescript
// Node: read-only is the default; a source that must write says so
builder.addDataExplorerProvider(provider, {
    name: 'billing', description: 'Billing database', language: DataExplorerLanguage.Sql,
    defaultOutputFormat: DataExplorerOutputFormat.Table,
    readOnly: false, requiredPermissions: ['data:billing'], allowedObjects: ['public.invoices', 'public.customers'],
    maskColumns: ['email', '*phone*'], dropColumns: ['password_hash'], exportPermissions: ['data:export'],
    rateLimit: { maxQueries: 30, windowSeconds: 60 }, maxRows: 500, timeout: 15000,
});
```

```csharp
// .NET
cli.AddDataExplorerPostgres(connectionString, o =>
{
    o.Name = "billing"; o.Description = "Billing database";
    o.ReadOnly = false; o.RequiredPermissions = ["data:billing"]; o.AllowedObjects = ["public.invoices", "public.customers"];
    o.MaskColumns = ["email", "*phone*"]; o.DropColumns = ["password_hash"]; o.ExportPermissions = ["data:export"];
    o.RateLimit = new DataExplorerRateLimit { MaxQueries = 30, WindowSeconds = 60 }; o.MaxRows = 500; o.Timeout = 15000;
});
```

```python
# Python
builder.add_data_explorer_provider(provider, DataExplorerProviderOptions(
    name="billing", description="Billing database",
    read_only=False, required_permissions=["data:billing"], allowed_objects=["public.invoices", "public.customers"],
    mask_columns=["email", "*phone*"], drop_columns=["password_hash"], export_permissions=["data:export"],
    rate_limit=DataExplorerRateLimit(max_queries=30, window_seconds=60), max_rows=500, timeout=15000,
))
```

Sources created at run time (the Console's *Add data source…*, `data sources add`) are stored records that name a connection; see "Data explorer sources on connections". The options above are the same for them, except `readOnly` which a stored source has on by default.

Saved queries: the data explorer plugin's setting `savedQueries` picks the store: `auto` (Node and Python: the database named in the setting `database`, else a JSON file `saved-queries.json` in the plugin's data directory; .NET: the EF Core store when `Qodalis.Server.Plugin.DataExplorer.EfCore` is added, else the JSON file), `json`, `database`, `memory` or `off`. Two copies of a server behind a proxy need `database`. The permission `data:manage` (administrators have it through `*`) shares and changes shared saved queries and shows `roles` and `grants` of `/access`.

### Data explorer: writing a provider for a new kind of data (Node, .NET, Python)

A provider is the only code a new kind of data needs: the server's routes, permissions, masks, row cap, timeout, cancel, export, confirmation, audit, the Console page, the web CLI commands and the MCP tools come with it. The two required members are `executeAsync` (run a query) and, optionally, `getSchemaAsync` (list objects with their columns). Everything else is optional: a provider that has none of it keeps working, and the executor fills in what it can.

| Member (Node; .NET PascalCase; Python `snake_case_async`) | If it is missing |
|---|---|
| `executeAsync(context)` (required) | |
| `readOnlyQueries` (property) | `false`: the server applies its read-only checks to the query text of a read-only source; `true` says the provider can only read, whatever the text |
| `getSchemaAsync(options)` | No schema; the tree and describe come from `listObjectsAsync` or are empty |
| `capabilities` | Derived from the members the provider has; `cancel` is `request`. Set it for `browse` (`page` or `cursor`), `browseSort`, `cancel: database` and `parameters` |
| `listObjectsAsync(request, context)` | Objects come from `getSchemaAsync` (name, namespace, type), filtered by `q`, sorted by name and paged; no schema means no objects |
| `resolveObjectAsync(name, context)` | The executor looks the name up in `listObjectsAsync` (asked with `q` = the name) or in the schema; give it when listing every object is expensive (Redis keys) |
| `describeObjectAsync(object, context)` | Fields from the schema entry, no indexes, references or properties |
| `browseObjectAsync(object, request, fields, context)` | `not_supported`, capability `browse: false` |
| `countObjectAsync(object, context)` | `not_supported`, `count: false` |
| `explainAsync(context)` | `not_supported`, `explain: false` |
| `executeBatchAsync(context, statements)` | A script of several statements answers `single_statement`. To fail after some statements, throw (Python raise, .NET `DataExplorerBatchException(message, results)`) an error whose `results` holds the sets that completed |
| `exportRowsAsync(context, onRows)` | One `executeAsync` with `maxRows = exportMaxRows` |
| `listRelationsAsync(request, context)` | `not_supported`, `relations: false`; one catalog query per kind of thing, never one per object; answer everything unfiltered |
| `describeAccessAsync(request, context)` | `not_supported`, `access: false`; a catalog call that fails becomes `unknown` plus a note, not an error |

What the executor does for you, so the provider does not: checks permissions, the rate limit, the read-only rules, allowed objects and masks on the query text, the query length, the statement splitting and the write confirmation; resolves an object a client names against the source's own list (a name is never trusted: the provider receives only an object it listed, and must quote names itself and never splice a client string into a query); applies the row cap (the provider reads at most `context.maxRows + 1` rows, the executor cuts the rest and sets `truncated`), the column policy (masked values become `***`, dropped columns disappear) and the value rules (it turns 64-bit integers and decimals into exact strings, dates into UTC ISO 8601, bytes into `{ "$binary", "size" }`, and names column types); runs the timeout and the cancel (`context.signal` is an `AbortSignal` in Node, a `CancellationToken` in .NET, an `asyncio.Event` in Python: honour it as far as the driver allows); pages the listing, caches `/access` for 60 seconds and applies `data:manage` to `grants`.

A minimal provider for a new kind of data (a read-only "people" list that has a schema, objects and browse; the capability table is declared, not derived):

```typescript
// Node: implements IDataExplorerProvider from '@qodalis/server-abstractions'
import {
    IDataExplorerProvider, DataExplorerExecutionContext, DataExplorerResult, DataExplorerSchemaResult, DataExplorerProviderOptions,
    DataExplorerObjectsRequest, DataExplorerOperationContext, DataExplorerObject, DataExplorerObjectsPage,
    DataExplorerBrowseRequest, DataExplorerBrowseResult, DataExplorerLanguage, DataExplorerOutputFormat,
} from '@qodalis/server-abstractions';

const PEOPLE = [{ id: 1, name: 'Ada' }, { id: 2, name: 'Grace' }];

class PeopleProvider implements IDataExplorerProvider {
    readonly readOnlyQueries = true;
    readonly capabilities = { browse: 'page' as const, browseSort: false, cancel: 'request' as const, parameters: false };

    async executeAsync(context: DataExplorerExecutionContext): Promise<DataExplorerResult> {
        const started = Date.now();
        const needle = context.query.trim().toLowerCase();
        const rows = PEOPLE.filter((p) => p.name.toLowerCase().includes(needle)).slice(0, (context.maxRows ?? 1000) + 1).map((p) => [p.id, p.name]);
        return {
            success: true, source: context.options.name, language: context.options.language,
            defaultOutputFormat: context.options.defaultOutputFormat, executionTime: Date.now() - started,
            columns: ['id', 'name'], columnTypes: ['integer', 'text'], rows, rowCount: rows.length, truncated: false, error: null,
        };
    }

    async getSchemaAsync(options: DataExplorerProviderOptions): Promise<DataExplorerSchemaResult> {
        return { source: options.name, tables: [{ name: 'people', type: 'table', columns: [
            { name: 'id', type: 'integer', nullable: false, primaryKey: true },
            { name: 'name', type: 'text', nullable: false, primaryKey: false },
        ] }] };
    }

    async listObjectsAsync(_request: DataExplorerObjectsRequest, _context: DataExplorerOperationContext): Promise<Omit<DataExplorerObjectsPage, 'source'>> {
        return { items: [{ name: 'people', label: 'people', type: 'table', rows: PEOPLE.length }], total: 1 };
    }

    async browseObjectAsync(_object: DataExplorerObject, request: DataExplorerBrowseRequest, _fields: string[] | undefined, _context: DataExplorerOperationContext): Promise<DataExplorerBrowseResult> {
        const size = request.size ?? 50, page = request.page ?? 1;
        const rows = PEOPLE.slice((page - 1) * size, page * size).map((p) => [p.id, p.name]);
        return { columns: ['id', 'name'], columnTypes: ['integer', 'text'], rows, rowCount: rows.length, truncated: false, executionTime: 0, page, size, total: PEOPLE.length };
    }
}

createQdServer({
    configure: (builder) => builder.addDataExplorerProvider(new PeopleProvider(), {
        name: 'people', description: 'People', language: DataExplorerLanguage.Json,
        defaultOutputFormat: DataExplorerOutputFormat.Table, kind: 'other', terms: { object: 'object', field: 'field' },
    }),
});
```

```csharp
// .NET: implements IDataExplorerProvider (Qodalis.Server.Abstractions.DataExplorer); the optional members are default interface members
public sealed class PeopleProvider : IDataExplorerProvider
{
    private static readonly (int Id, string Name)[] People = [(1, "Ada"), (2, "Grace")];

    public bool ReadOnlyQueries => true;
    public DataExplorerCapabilityHints? Capabilities => new() { Browse = DataExplorerBrowseMode.Page, BrowseSort = false, Cancel = DataExplorerCancelMode.Request, Parameters = false };

    public Task<DataExplorerResult> ExecuteAsync(DataExplorerExecutionContext context, CancellationToken cancellationToken = default)
    {
        var rows = People.Where(p => p.Name.Contains(context.Query.Trim(), StringComparison.OrdinalIgnoreCase))
            .Take(context.MaxRows + 1).Select(p => (object)new object?[] { p.Id, p.Name }).ToList();
        return Task.FromResult(new DataExplorerResult
        {
            Success = true, Source = context.Options.Name, Language = context.Options.Language,
            DefaultOutputFormat = context.Options.DefaultOutputFormat,
            Columns = ["id", "name"], ColumnTypes = ["integer", "text"], Rows = rows, RowCount = rows.Count,
        });
    }

    public Task<DataExplorerSchemaResult?> GetSchemaAsync(DataExplorerProviderOptions options, CancellationToken cancellationToken = default)
        => Task.FromResult<DataExplorerSchemaResult?>(new DataExplorerSchemaResult
        {
            Source = options.Name,
            Tables = [new DataExplorerSchemaTable { Name = "people", Type = "table", Columns = [
                new DataExplorerSchemaColumn { Name = "id", Type = "integer", PrimaryKey = true },
                new DataExplorerSchemaColumn { Name = "name", Type = "text" },
            ] }],
        });

    public Task<DataExplorerObjectListing?> ListObjectsAsync(DataExplorerObjectsRequest request, DataExplorerOperationContext context, CancellationToken cancellationToken = default)
        => Task.FromResult<DataExplorerObjectListing?>(new DataExplorerObjectListing
        {
            Items = [new DataExplorerObject { Name = "people", Label = "people", Type = "table", Rows = People.Length }], Total = 1,
        });

    public Task<DataExplorerBrowseResult?> BrowseObjectAsync(DataExplorerObject obj, DataExplorerBrowseRequest request, IReadOnlyList<string>? fields, DataExplorerOperationContext context, CancellationToken cancellationToken = default)
    {
        var size = request.Size ?? 50; var page = request.Page ?? 1;
        var rows = People.Skip((page - 1) * size).Take(size).Select(p => (object)new object?[] { p.Id, p.Name }).ToList();
        return Task.FromResult<DataExplorerBrowseResult?>(new DataExplorerBrowseResult
        {
            Columns = ["id", "name"], ColumnTypes = ["integer", "text"], Rows = rows, RowCount = rows.Count, Page = page, Size = size, Total = People.Length,
        });
    }
}

// cli.AddDataExplorerProvider(new PeopleProvider(), o => { o.Name = "people"; o.Description = "People"; o.Language = DataExplorerLanguage.Json; o.Kind = DataExplorerKind.Other; });
```

```python
# Python: subclasses IDataExplorerProvider (qodalis_server_abstractions); override only the members you have
import time
from qodalis_server_abstractions import (
    IDataExplorerProvider, DataExplorerExecutionContext, DataExplorerResult, DataExplorerSchemaResult, DataExplorerSchemaTable,
    DataExplorerSchemaColumn, DataExplorerObject, DataExplorerObjectsPage, DataExplorerBrowseResult,
    DataExplorerProviderOptions, DataExplorerLanguage, DataExplorerOutputFormat,
)

PEOPLE = [(1, "Ada"), (2, "Grace")]

class PeopleProvider(IDataExplorerProvider):
    read_only_queries = True
    capabilities = {"browse": "page", "browse_sort": False, "cancel": "request", "parameters": False}

    async def execute_async(self, context: DataExplorerExecutionContext) -> DataExplorerResult:
        started = time.monotonic()
        needle = context.query.strip().lower()
        rows = [[i, n] for i, n in PEOPLE if needle in n.lower()][: (context.max_rows or 1000) + 1]
        return DataExplorerResult(
            success=True, source=context.options.name, language=context.options.language,
            default_output_format=context.options.default_output_format, execution_time=int((time.monotonic() - started) * 1000),
            columns=["id", "name"], rows=rows, row_count=len(rows), truncated=False, error=None, column_types=["integer", "text"],
        )

    async def get_schema_async(self, options: DataExplorerProviderOptions) -> DataExplorerSchemaResult:
        return DataExplorerSchemaResult(source=options.name, tables=[DataExplorerSchemaTable(name="people", type="table", columns=[
            DataExplorerSchemaColumn(name="id", type="integer", nullable=False, primary_key=True),
            DataExplorerSchemaColumn(name="name", type="text", nullable=False),
        ])])

    async def list_objects_async(self, request, context) -> DataExplorerObjectsPage:
        return DataExplorerObjectsPage(source=context.options.name, items=[DataExplorerObject(name="people", label="people", type="table", rows=len(PEOPLE))], total=1)

    async def browse_object_async(self, obj, request, fields, context) -> DataExplorerBrowseResult:
        size, page = request.size or 50, request.page or 1
        rows = [[i, n] for i, n in PEOPLE[(page - 1) * size : page * size]]
        return DataExplorerBrowseResult(
            columns=["id", "name"], rows=rows, row_count=len(rows), truncated=False, execution_time=0,
            column_types=["integer", "text"], size=size, page=page, total=len(PEOPLE),
        )

# builder.add_data_explorer_provider(PeopleProvider(), DataExplorerProviderOptions(name="people", description="People", language=DataExplorerLanguage.JSON, kind="other"))
```

Rules a provider follows: quote every name it puts into a query itself (the server only gives it names from its own listing, and `quoteName` / `QuoteName` / `quote_name` is the quoting the server uses when it fixes the case of a name), bind values instead of pasting them, read at most `maxRows + 1` rows, answer SQL rows as arrays with `columns` and document rows as objects with `columns: null`, raise or throw for a failed run only when the caller aborted (an ordinary failure is an answer with `success: false`, `error` and, for a coded refusal, `errorCode`), and never put a connection string or a stack trace in a message. Test a provider through the server's own routes with a source that uses it, as the servers' tests do for their fake providers.

### Data explorer: the security model (all servers)

The data explorer lets people type queries, so be exact about what protects what. **The database account of the source is the boundary.** Everything the server does on top is a filter over query text and cannot be more reliable than a filter: it is useful (it keeps honest people inside their tables, shows clear messages, keeps the audit), but a denylist over text misses what a database or an extension adds later.

What the server does: only people with `data:query` and the source's `requiredPermissions` see a source (an open server without users allows everyone); a source is read-only unless it says otherwise, and read-only means the query text is checked and the SQL providers also run it in a read-only transaction; `allowedObjects` hides tables, collections, keys and indices from the lists and refuses a query that names another; `maskColumns` and `dropColumns` change what a result shows; `rateLimit`, `timeout`, `maxRows` and `exportMaxRows` bound a run; a write on a writable source needs a second, explicit call (`confirmationToken` of the first answer); every run, export and saved query change is audited without the query text of saved queries; names a client sends are checked against the list the source gave and quoted by the provider; a query text over 100,000 characters is refused; the MongoDB provider reads query arguments as data and never evaluates them.

**Restricted SQL sources are read by a recogniser.** On a SQL source with `allowedObjects`, or with `maskColumns` or `dropColumns` in `strict` masking, a text is accepted only when one small grammar parses all of it under every reading of the source's dialect; anything it cannot follow is refused with the construct and its position (`cannot follow <construct> at position N`) and runs nowhere. A source with no `dialect` must pass the grammars of all four dialects, so set `dialect` (the plugins do). Accepted: one statement (`SELECT`, `WITH`, `VALUES`, set operations; on a writable source also `INSERT`, `UPDATE` and `DELETE` on an allowed target), the usual FROM forms and joins, every expression form of the dialect, subqueries, and fixed lists of table hints and `OPTION` hints. Refused: a second statement, `SELECT ... INTO`, `FOR UPDATE`, `FOR JSON`, `SHOW`, `DESCRIBE`, `TABLE x`, a text that starts with `EXPLAIN` (use the explain operation), functions in `FROM`, JSON operators and readers on a source that masks columns, `NATURAL JOIN`, a masked column anywhere but as a plain item of the outermost select list, names with characters outside printable ASCII (databases fold them in ways a spelling check cannot follow; a rule may spell such a name itself, and a schema that uses them needs exact rules or `masking: 'results'`), and nesting deeper than 64 levels. **This refuses ordinary reads:** on about 100 reporting queries per dialect roughly 5 to 10% on a source with allowed objects only and up to about 15% with masks as well; the refusal says what to write instead (name the columns). A function a query names reads what it reads, and the check of masks does not know the real column list (on a masked PostgreSQL table `u.count` is refused even when `count` is a column). On SQL Server (and a source with no dialect) a reserved word as an unquoted name or alias is a write (`[open]`), only `SELECT` and `WITH` start a read, and unclassifiable characters (Unicode spaces, zero-width characters, ...) are refused on read-only and restricted sources. **These options are a best-effort filter over query text and not a security boundary.**

What it cannot stop (the list is in each server's data explorer README and is the same on all three): functions and procedures run code the checks cannot read; views, synonyms, inheritance children, foreign tables and Elasticsearch aliases read what they point at; a bare table pattern (`orders`) matches that table in any schema, database or linked server; filters on a masked field are allowed in MongoDB and Elasticsearch; catalogs and listings show names; administrator functions are not all listed; a SQL mask works by the name of a result column; writes on a writable restricted source can reach other tables through cascades and triggers; Redis `KEYS` and `SCAN` patterns of many `*` are slow before 7.0.9.

So: **give the source a database account that cannot read or change what must be protected** (a read-only user, a view that leaves the secret columns out, column grants, a replica), never an administrator account, keep `readOnly` on unless the source must write, grant `data:manage` and `EXECUTE` sparingly, and use qualified patterns (`public.orders`) in `allowedObjects`. The checks are tested with more than 7,400 shared policy vectors and with end-to-end suites that run the real executor and providers on PostgreSQL 17, MySQL 8.4, SQLite and SQL Server (Azure SQL Edge), attacked in four rounds and fixed, and they still are not a sandbox. All three SQL Server providers were run against Azure SQL Edge 15.0 with their own integration suites (`DX_IT_MSSQL`); the Node driver reads decimals and money wider than 15 digits as numbers, so a free query on Node is exact only up to 15 significant digits (cast the column in the query for more).

### Data explorer: running the server `data` command from a script or an agent (all servers)

For a script, a CI job or an AI agent that can run **server commands** but has no browser plugin: the server's data explorer plugin registers the command `data` (Node, Python and .NET; whenever the plugin is installed, nothing to set up). It is the same operations as the 18 MCP tools and the REST routes, through one implementation, as the calling user: permissions (`data:query` and the source's `requiredPermissions`), allowed objects, masks, read-only rule, row cap, rate limit and audit are the routes'. Run it through `POST /api/v1/qd/execute`:

| Field of the request body | What to put in it |
|---|---|
| `command` | `"data"` |
| `chainCommands` | the sub-command path, in order: `["query"]`, `["describe"]`, `["saved", "update"]` |
| `positionals` | the words after the path, quotes removed: `["crm", "select id from users where id = @id"]` (source first, then the query text as one word) |
| `args` | the options by name, without dashes: `{ "json": true, "max-rows": "50", "confirm": "<token>" }` (a flag without a value is `true`; values are text) |
| `rawCommand` | the whole line as typed (`data query crm "select ..." --param id:integer=7 --json`). It is where a repeated `--param` is read from, so always send it; keep it equal to the other fields |
| `outputVersion` | optional; leave it out (text blocks) |

The answer is `{ "exitCode": 0, "outputs": [ { "type": "text", "value": "..." } ] }`. **With `--json` (`"json": true`) `outputs[0].value` is a string that holds the JSON text of the matching REST route's answer**: parse it a second time. Without `--json` the outputs are tables and text for a person; scripts should always pass `--json`. A caller without `data:query` never reaches the command: the HTTP status is 403 with the permission text of the REST routes.

```bash
BASE=http://localhost:8047/api/v1/qd      # 8046 .NET, 8047 Node, 8048 Python
run() { curl -s -X POST "$BASE/execute" -H "Authorization: Bearer $QD_TOKEN" -H 'Content-Type: application/json' -d "$1"; }

# A read. `jq -r '.outputs[0].value | fromjson'` turns the answer into the REST route's JSON.
run '{"command":"data","chainCommands":["query"],
      "rawCommand":"data query crm \"select id, email from users where id = @id\" --param id:integer=9007199254740993 --json",
      "positionals":["crm","select id, email from users where id = @id"],
      "args":{"json":true,"param":"id:integer=9007199254740993"}}' | jq '{exitCode, answer: (.outputs[0].value | fromjson)}'
# -> { "exitCode": 0, "answer": { "success": true, "columns": ["id","email"], "columnTypes": ["int8","text"], "rows": [["9007199254740993","a@b.c"]], "rowCount": 1, "truncated": false, ... } }
```

**Reading `--json`.** A success has `success: true`, `columns`, `columnTypes` (the database's type names, `null` where unknown), `rows` (arrays, in the order of `columns`; documents are objects with `columns: null`), `rowCount`, `truncated` (the row cap cut the rows), `affectedRows` for a write, `messages`, and `results` (one set per statement) for a script; 64-bit integers and decimals are strings and dates are ISO 8601 in UTC. A failure has `success: false`, `error` (scrubbed of credentials) and an `errorCode`: `forbidden`, `unknown_source`, `unknown_object`, `not_found`, `read_only`, `object_not_allowed`, `masked_column`, `missing_parameter`, `invalid_parameter`, `invalid_argument`, `single_statement`, `not_supported`, `query_too_long`, `rate_limited`, `duplicate_request`, `version_conflict`, `cancelled`, `timeout`, `query_failed` (the database's own error), `internal_error`. Branch on `exitCode` first: **0** done; **1** failed or refused (read `errorCode`); **2** the request changes data and was **not run** (`errorCode: "confirmation_required"`), or the command line is wrong (`errorCode: "usage"` or `"invalid_argument"` and a usage text). Check `errorCode`, not just the number, to tell the two kinds of 2 apart.

**A write is two calls.** The first call runs nothing; it answers exit 2 with the statements it would run and a token. Show them to the person (or apply your own rule), then repeat the **same** source, text and parameters with `--confirm <token>` (in `args.confirm` and in `rawCommand`). The token is opaque, single use, valid for 5 minutes and bound to the caller, the source, the exact text and the parameters; another text, another caller, a used or an expired token is refused with a new `confirmation_required`. There is no `--yes` on the server (it is a usage error), and nothing makes a write run without a token. A second call that fails for another reason (a missing table, say) answers exit 1 with that error.

```bash
Q='update orders set status = '"'"'void'"'"' where id = @id'
# call 1: nothing runs, exit 2
run "$(jq -n --arg q "$Q" '{command:"data",chainCommands:["query"],
  rawCommand:("data query crm \"" + $q + "\" --param id:integer=12 --json"),
  positionals:["crm",$q], args:{json:true,param:"id:integer=12"}}')" \
  | tee /tmp/first.json | jq '{exitCode, answer: (.outputs[0].value | fromjson | {errorCode, confirmation})}'
# -> { "exitCode": 2, "answer": { "errorCode": "confirmation_required",
#      "confirmation": { "statements": [ { "statement": "update orders ...", "kind": "update", "object": "orders", "estimatedRows": 1 } ], "token": "v1...." } } }
TOKEN=$(jq -r '.outputs[0].value | fromjson | .confirmation.token' /tmp/first.json)
# call 2, after the person agreed: the same request plus the token
run "$(jq -n --arg q "$Q" --arg t "$TOKEN" '{command:"data",chainCommands:["query"],
  rawCommand:("data query crm \"" + $q + "\" --param id:integer=12 --json --confirm " + $t),
  positionals:["crm",$q], args:{json:true,param:"id:integer=12",confirm:$t}}')" | jq '{exitCode, answer: (.outputs[0].value | fromjson | {success, affectedRows})}'
# -> { "exitCode": 0, "answer": { "success": true, "affectedRows": 1 } }
```

Other sub-commands take the same shape: `data sources`, `data schema <source>`, `data objects <source> [--search t] [--page n] [--size n] [--cursor c]`, `data describe <source> <object>`, `data count <source> <object>`, `data browse <source> <object> [--sort f] [--desc] [--page n] [--size n]`, `data explain <source> <text>`, `data export <source> (<text> | --object o) [--format csv|json|ndjson] [--max-rows n]` (up to 10,000 rows as text; large exports belong to `POST /api/qd/data-explorer/export`), `data relations <source>`, `data access <source>`, `data cancel <requestId>` (a run started with `--request-id <id>` by the same caller) and `data saved list|show|create|update|delete|run`. `saved update <id> ... --expected-version <n>` is the version you read (`--version` is an alias); a stale one fails with `version_conflict` and holds the current query. `--param name[:type]=value` is repeatable (types `text integer decimal number boolean date datetime null json`; `integer`, `decimal` and `number` are bound exactly, beyond 2^53 or 15 digits too); give each name once. Help is English only: `data --help` and `help data query` list every option.

### Data explorer from the terminal: the server `data` command and its terminal UI (web CLI `data`)

When the server's data explorer plugin is installed it registers a **`data` command** on the server (Node, Python and .NET alike: `data sources|schema|objects|describe|count|browse|query|explain|cancel|export|relations|access|saved ...`, each also with `--json`, which prints exactly what the REST route answers). It runs from any terminal connected to that server, with or without a browser plugin: `data query main "select 1"`, `node:data sources` (the server named), `data query main "update ..." --confirm <token>`. A write is never run by the first call: it answers exit code 2 with the statements and a single-use token, and the same line with `--confirm <token>` runs it (there is no `--yes` on the server). Exit codes: 0 ok, 1 failure, 2 confirmation needed or a usage error.

`@qodalis/cli-data-explorer` **extends that command**: it registers `data` locally (the old name `data-explorer` is a deprecated alias of the same tree) and, for every operation the server command covers, runs the server command as `<server>:data <path> ... --json` through the engine and renders the answer with its own UI: the interactive console and pickers, rich tables and paging, the confirmation prompt (exit code 2 shows the statements and asks; yes re-runs with `--confirm <token>`; `--yes` does both calls without asking; a script without `--yes` stops with exit 2), `--file`/`--out` through the terminal's file system, `relations --format mermaid|dot`, `use <source>` and the remembered source, typed `--param` parsing, `--raw`, the masking tag and the restriction hint. Options the server command does not know (`--source`, `--server`, `--output`, `--fields`, `--format` of `relations`, `--yes`, `--file`, `--out`, `--raw`) stay in the plugin and are never forwarded. One syntax: type the server's form `data <command> <source> <rest...>`; the plugin adds `--source <name>` and the default source of `data use <name>` (the source word may then be left out). The first word is the source when `--source` is not given and it names a source of the server; else all words are the rest and the source is the default or the only one, and with several and none chosen a script fails with `source_required` (exit 2). `saved update` takes `--expected-version <n>` (`--version` works too). A server **without** the `data` command (older, or the plugin not installed) is detected from its command list: the plugin falls back to the REST routes it used before (including its own guard for servers that do not preview writes), and says plainly when the data explorer is not installed at all. Large exports (`\export`, `export` without `--stdout`/`--out`) still stream through the HTTP export route into a file; `export --stdout|--out` use the command (at most 10,000 rows). Several connected servers: `--server <name>` picks the server, otherwise the CLI's preferred one (as for any server command); `<server>:data ...` is always the plain server command.

Every operation of the data explorer API is a command that runs without a person, for scripts, `sh` files and other plugins (an AI plugin included). The server must be a workbench server (`GET /sources` sends `kind`, `terms`, `capabilities`); an older one answers `errorCode: "not_supported"` for what it lacks.

**Contract**

- `--json` (= `--output json`) prints one line: the server's answer as sent (response text untouched, 64-bit integers and decimals stay the strings the server sent, `columnTypes` names them), no colours, spinners or banners. `--output ndjson` is one JSON value per line (rows as objects, or list items), `--output csv` the rows as CSV (`query`, `browse`, `saved run`), `--output table` (default) is for people. Answers the plugin builds (`--all`, `--fields`, `--max-rows`) are written from the parsed values.
- A failure in a machine mode is one JSON line `{ "success": false, "error": "...", "errorCode": "..." }` (the server's own `success: false` answer is printed as it came; `confirmation`, `current`, `available`, `matches` are added where the code has them). Exit status: `0` ok, `1` failed, `2` `confirmation_required` (needs `--yes`).
- Nothing is asked unless a person typed the line at the prompt with plain output. A line run by `context.executor.executeCommand(line, context)`, a script or a pipe never prompts. Read the result from `context.process.data` (the parsed answer or failure object) and `context.process.exitCode`, or use `context.executor.capture(line, context)` for the JSON text. A command piped into another gives it the parsed answer as `command.data`.
- Build the line with `quoteShellWord(text)` from `@qodalis/cli-core`: a query with quotes, newlines, `$`, `{}`, `|`, `>` or backslashes then arrives exactly as written. Query text may also come from `--file <path>` (virtual file system, files plugin) or from piped input (a string, or an object with a `query` field).
- Every command takes `--server <name|url>`, `--source`/`-s <name>`, `--output`/`-o`, `--json`. Source: `--source`, else the one `data use <name>` remembered (per server, `use --clear` forgets), else the only source; several and none chosen is `source_required` (`available`) in a script. Unknown options are `usage` errors.
- A source's `canExport: false` refuses `json`, `ndjson` and `csv` on rows and `export` (`forbidden`).

**Commands** (names of objects and saved queries with spaces: quote them or write several words)

| Command | Options | `--json` answer |
|---|---|---|
| `sources [name]` | | the sources (or the one named) with `kind`, `terms`, `capabilities`, `maxRows`, `canExport` |
| `use [name]` | `--clear` | `{ success, server, source }` |
| `schema [object]` | | `{ source, tables: [{ name, type, columns }] }` (the route every server has) |
| `objects [filter]` (`ls`) | `--q`, `--namespace`, `--page`, `--size` (1-100, default 50), `--cursor`, `--all`, `--max-rows` | `{ source, items: [{ name, namespace?, label, type, subtype?, rows? }], total?, nextCursor? }`; `--all`: `{ source, items, total, nextCursor?, capped }` |
| `describe <object>` | | `{ source, object, fields, indexes, references, properties, sample? }` |
| `count <object>` | | `{ source, object, count, estimated }` |
| `browse <object>` | `--page`, `--size` (1-200), `--cursor`, `--sort field[:desc]`, `--fields a,b`, `--all`, `--max-rows`, `--request-id` | `{ success, source, columns, columnTypes, rows, rowCount, truncated, executionTime, page?, size, total?, nextCursor? }`; `--all` adds `pages`, `capped` |
| `query [text]` (`run`) | `--file`, `--param`, `--params`, `--statement all\|n`, `--request-id`, `--yes`, `--max-rows`, `--raw` | the execute answer: `success, source, columns, columnTypes?, rows, rowCount, truncated, error, errorCode?, results?, messages?, affectedRows?, confirmation?` |
| `explain [text]` | `--file`, `--param`, `--params`, `--request-id` | `{ source, format: 'tree'\|'text', plan?, text?, raw }` |
| `cancel <requestId>` | | `{ success, requestId, cancelled }` |
| `export [text]` | `--file`, `--param`, `--params`, `--object`, `--format csv\|json\|ndjson`, `--out <path>`, `--stdout`, `--request-id` | `{ success, format, rows, maxRows?, limitReached, out \| download \| content }` |
| `relations` (`diagram`) | `--namespace`, `--q`, `--limit` (1-500, default 200), `--format table\|mermaid\|dot` | `{ source, truncated, total?, objects: [{ name, namespace?, label, type, fields: [{ name, type, key?, nullable? }], moreFields? }], relations: [{ name?, from: { object, fields }, to: { object, fields }, onDelete?, onUpdate? }] }` |
| `access` | `--q`, `--page`, `--size` (1-100, default 50), `--refresh` | `{ source, account, roles?, server, readOnlySource, summary: { read, write, ddl, admin }, objects: { items: [{ object, namespace?, privileges }], total }, grants?, grantsHidden?, notes }` |
| `saved [list] [filter]` | `--source`, `--scope mine\|shared\|all`, `--q`, `--page`, `--size`, `--all`, `--max-rows` | `{ items, total }` |
| `saved show\|save\|update\|delete\|run <name\|id>` | `save`: `--description`, `--shared`, `--any-source --language`; `update`: `--name`, `--description`, `--shared/--no-shared`, `--clear-params`, `--expected-version` (`--version` works too); `delete`: `--yes`; `run`: `--param`, `--params`, `--yes`, `--statement`, `--max-rows`, `--raw` | the saved query `{ id, name, description, source, language, query, parameters?, shared, ownerId, ownerName, createdAt, updatedAt, version }`; `delete`: `{ success, id, name, deleted }`; `run`: the execute answer |

- Parameters: `--param name=value` (text), `name:number=5`, `name:integer=…`, `name:decimal=…`, `name:bool=true`, `name:date=…`, `name:datetime=…`, `name:null`, `name:json=[1,2]` (repeatable): the typed form also sends `parameterTypes: { name: type }`, and a number a double cannot hold (an integer beyond 2^53, a decimal with more than 15 significant digits) travels as its text typed `integer` or `decimal`, so `id:number=9007199254740993` keeps every digit (`decimal` always travels as text, keeping its scale; untyped `name=value` is text and sends no type); the server's `invalid_parameter` is reported with exit status 1, naming the parameter, or `--params '{"id":5}'`; `--param` wins. SQL binds `@name`; a missing one is `missing_parameter`.
- Paging: page sources use `--page`/`--size`; cursor sources (Redis) use `--cursor` with the previous `nextCursor` (exact text). `--all` follows to the end or to `--max-rows` (default 10000, max 1000000) and says `capped: true` when it stopped early. `--fields` is applied after the server answered (the API has no such parameter).
- Writes: through the server's `data` command the plugin needs nothing more than the command's own flow; on the REST fallback (a server without `data`) the first call carries `confirmWrites: true`. The server answers a write with `confirmation_required` and `confirmation.token` (exit 2 of the server command); without `--yes` a script stops with exit status 2 and prints the details (`--json`: the server's answer) and nothing has run; with `--yes` (or after a person at the prompt says yes, shown the statements) the command sends the request again with `confirmationToken` (over the server's `data` command: runs it again with `--confirm=<token>`; the same source, text and parameters; `saved run` is the same; a token the server no longer accepts is reported, never looped on). `saved delete` needs `--yes` too. **An older server** (a source without `capabilities`) ignores `confirmWrites` and would run a DELETE at once, so the command protects the person itself: a query that is not clearly a read for the source's language (a small, strict classifier: `SELECT`/`SHOW`/`DESCRIBE`/`EXPLAIN` without `ANALYZE`/`VALUES` for SQL, a Redis read command, a MongoDB filter without write keys, an Elasticsearch search, a GraphQL `query`; everything else counts as a write) needs `--yes` or the person's answer BEFORE anything is sent, and the message says the server does not preview writes (exit status 2).
- Saved queries are found by id or by exact name (the same case first, then any case); `delete`, `update` and `run` never act on a name that only contains the text: several exact names (`ambiguous`) or none (`not_found`, with similar names) is an error that lists the candidates. `--params` is merged by member text, so a 64-bit integer keeps its digits.
- `--output csv` neutralises spreadsheet formulas as the server's export does (text starting with `=`, `+`, `-`, `@`, a tab or a carriage return gets a leading `'`; numbers stay); `--raw` writes the cells as they are.
- Cancel: Ctrl+C aborts the call and sends `POST /cancel`; name a run with `--request-id <id>` and stop it from elsewhere with `data cancel <id>`.
- Export: `--out <path>` writes to the virtual file system, `--stdout` prints the data (with `--json` wrapped as `{ ..., content }`), else the host downloads it; `--object <name>` exports a whole object.
- Relations: for relational sources (`capabilities.relations`). `--format mermaid` prints an `erDiagram` and `--format dot` a Graphviz graph (key fields and the fields relations use), plain text a person or an AI can paste; `--json` is the server's answer (`total` says how many objects matched before `--limit` cut the list; absent on older servers). Not supported on MongoDB, Redis, Elasticsearch.
- Access: `capabilities.access`. `grantsHidden: true` means roles or grants exist but the caller lacks `data:manage` (field absent: nothing hidden, or an older server); `--refresh` bypasses the server's 60 second cache.

**Error codes**: `usage`, `no_server`, `unknown_server`, `connection_failed`, `unauthorized`, `forbidden`, `rate_limited`, `not_supported`, `no_sources`, `unknown_source`, `source_required`, `unknown_object`, `unknown_field`, `unknown_request`, `not_found`, `ambiguous`, `read_only`, `object_not_allowed`, `masked_column`, `single_statement`, `query_too_long`, `missing_parameter`, `confirmation_required`, `declined`, `duplicate_request`, `timeout`, `cancelled`, `version_conflict`, `files_unavailable`, `file_not_found`, `file_error`, `bad_request`, `conflict`, `server_error`, `failed`.

```bash
# SQL
data query shop "SELECT id, name FROM customers WHERE country = @c" --param c=Romania --json
data query shop "UPDATE customers SET plan = 'pro' WHERE id = @id" --param id:number=7 --yes --json
# MongoDB (text untouched)
data query 'db.customers.find({ "address.city": { "$in": ["Oslo", "Riga"] } }).limit(5)' --source docs --json
# Redis (cursor paging)
data objects cache --size 100 --json         # { items, nextCursor }
data objects cache --cursor 18446744073709551615 --json
# Elasticsearch
data query 'GET products/_search
{ "query": { "match": { "name": "tool" } }, "size": 5 }' --source search --json
# Relations (diagram) and access
data relations shop --format mermaid
data access shop --json
# Saved queries and export
data saved run "active users" --param id:number=7 --json
data export shop "SELECT * FROM orders" --format csv --out /home/orders.csv --json
```

```typescript
import { quoteShellWord } from '@qodalis/cli-core';
// Preferred: run() gives the result back and never touches your own context.process (see "Calling commands from code")
const result = await context.run({ command: 'data query', args: [sql], options: { source: 'shop', json: true } }, { signal });
const answer = result.data;                 // the parsed answer, or { success: false, error, errorCode, ... }
const ok = result.exitCode === 0;           // 2: needs --yes

// Or build a typed line:
await context.executor.executeCommand(`data query shop ${quoteShellWord(sql)}  --json`, context);
const same = context.process.data;          // read straight after, one slot per context
```

### Server logs and Seq (.NET)

The Console's Logs page reads `GET /api/v1/qd/logs?level=&search=&service=&from=&to=&limit=&offset=` (`logs:read`; `level` is one level or a comma list of `DEBUG`, `INFO`, `WARN`, `ERROR`; `from`/`to` ISO 8601; at most 500 per page) and tails `/ws/v1/qd/logs` live. By default the history is the admin plugin's in-memory buffer: the latest 1000 entries of that process, gone on restart.

- .NET: `cli.AddSeqLogs(seq => { seq.ServerUrl = "http://seq:5341"; seq.ApiKey = ...; seq.ServiceName = "my-api"; })` (`Qodalis.Server.Plugin.Logs.Seq`) sends every log entry to Seq as CLEF, tagged `Service`, and makes Seq the history: it survives restarts and holds every service that writes there, filtered by service, level, text and time. A service that only writes (a worker without the admin plugin) sets `seq.ReadHistory = false`. Logging never waits for Seq or fails because of it.
- Node and Python: the same plugin exists as `@qodalis/server-plugin-logs-seq` (Node) and `qodalis-server-plugin-logs-seq` (Python): it sends the server's logs to Seq and makes Seq the history, as in .NET.
- The answer carries `store` (`memory`, `seq`), `persistent`, `services` and `hasMore`; `total` is null when the store cannot count (Seq). 502 with `{ error }` when the store is unreachable.
- Another store: implement `ILogStore` (`Qodalis.Server.Abstractions.Logs`) and register it as a singleton.

### Server plugin templates: command and cache-store (all servers)

`qd init <name> --kind server --template command|cache-store [--platform node,python,dotnet]` scaffolds a server plugin. `command` (default) adds a command; `cache-store` provides the server's cache store: an in-memory store behind the real contract (`IQdCacheStore`), so the project builds and its tests pass as generated, with `BACKEND:` marks where the author talks to their backend, an entry that hands the store to the server (`cacheStore` on the result in Node and Python, `services.AddQdCacheStore` in .NET), the settings `connectionString` (secret) and `keyPrefix`, the `qodalis` block of `cache-redis` and a README on how to mount it. What a store must do, `shared` and the health `ping` are in the topic "Server cache". Further templates (a config store, an event transport) will use the same option.

### Installed plugins (all servers)

`GET /api/v1/qd/plugins/installed` (admin plugin) lists the server plugins the host installed (users, admin, jobs, storage providers, ...) with their package id, version and description; the Console's Plugins page shows them above the command modules. The built-in plugins list themselves; a plugin of your own registers with `cli.AddInstalledPlugin(assembly)` (.NET), `builder.addInstalledPlugin(...)` (Node) or `builder.add_installed_plugin(...)` (Python).

### Plugin dependencies

A server plugin declares the plugins (or capabilities) it needs. The server loads them first, and a plugin whose dependencies are missing is not loaded (it does not fail at runtime). The plugin store installer installs a plugin's dependencies with it and protects the plugins that need them. The contract is the same on the Node, Python and .NET servers.

**Declaring.** Four fields:

| Field | Meaning |
|---|---|
| `requires` | `{ pluginId: range }`. Hard: the plugin is not loaded without them |
| `optional` | `{ pluginId: range }`. Loaded first when present and in range; never blocks |
| `requiresCapability` | Capability names. Hard: any loaded plugin that provides one satisfies it |
| `provides` | Capabilities the plugin provides (its own id is always provided) |

Keys are plugin store ids (`users`, `data-explorer-postgres`). A capability matches `^[a-z0-9][a-z0-9._-]{0,63}$` (`messaging.email`) and is, by convention, the name of the service the provider shares. The range `before:<range>` (`before:*`) means the plugin extends the other one and loads **before** it (`users-postgres` gives `users` its stores); presence and version are checked the same way. An invalid declaration (bad id or capability, an unreadable range, a plugin requiring itself) never throws: the dependency is `invalid`.

Node: in the `qodalis` block of `package.json` (what the plugin store indexes) and/or the entry's `plugin`; a field on the entry wins.

```ts
export const plugin: QdPluginEntryInfo = {
    id: 'store',
    package: '@acme/server-plugin-store',
    requires: { contacts: '>=1.2', users: 'before:*' },
    optional: { search: '*' },
    requiresCapability: ['messaging.email'],
    provides: ['store'],
};
```

```json
"qodalis": { "kind": "server", "plugin": "store", "entry": "./dist/plugin.js", "requires": { "contacts": ">=1.2" } }
```

Python: the same fields in snake_case on the entry module's `plugin` (`QdPluginEntryInfo`); in JSON and on the wire they stay camelCase (`requiresCapability`). The plugin store reads them from the plugin's Node package and the installer copies them into `installed.json`; a field on the entry wins over the record's.

```python
plugin = QdPluginEntryInfo(
    id="store",
    package="acme-server-plugin-store",
    requires={"contacts": ">=1.2", "users": "before:*"},
    optional={"search": "*"},
    requires_capability=["messaging.email"],
    provides=["store"],
)
```

.NET: four default-implemented, nullable properties of `IQdPluginEntry` (null: none), so an entry declares only what it needs: `Requires` and `Optional` are `IReadOnlyDictionary<string, string>?`, `RequiresCapability` and `Provides` are `IReadOnlyList<string>?`. In JSON, `before:*` can also be written `{ "range": "*", "order": "before" }`. A plugin installed from the plugin store also has the declarations of its version record (copied to `installed.json`); a property of its entry wins.

```csharp
[assembly: QdPlugin(typeof(StorePluginEntry), Id = "store")]

public sealed class StorePluginEntry : IQdPluginEntry
{
    public IReadOnlyDictionary<string, string>? Requires => new Dictionary<string, string>
    {
        ["contacts"] = ">=1.2", ["users"] = "before:*",
    };
    public IReadOnlyDictionary<string, string>? Optional => new Dictionary<string, string> { ["search"] = "*" };
    public IReadOnlyList<string>? RequiresCapability => ["messaging.email"];
    public IReadOnlyList<string>? Provides => ["store"];

    public void Register(QdPluginContext context) { /* ... */ }
}
```

A package the host installed without an entry counts as a loaded plugin with an id derived from its package name: Node (`mountPlugin`/`addModule`) drops the scope and the `server-plugin-` prefix (`@qodalis/server-plugin-users` is `users`); Python (`mount_plugin`/`add_module`) drops `qodalis-server-plugin-`; .NET (`AddModule`) drops `Qodalis.Server.Plugin.`, lower-cases and turns dots into dashes (`Qodalis.Server.Plugin.Users.EfCore` is `users-efcore`).

**Version ranges.** One small grammar. Comparators are separated by spaces and all must hold. There is no `||` and no `x`.

| Range | Means |
|---|---|
| `*` or empty | any version |
| `>=1.2`, `>1.0`, `<2`, `<=1.2.3`, `=1.2.3` | comparison |
| `1.2.3` | exactly that version |
| `1.2` | a prefix: `>=1.2.0 <1.3.0` |
| `^1.2` | `>=1.2.0 <2.0.0` (`^0.3` is `>=0.3.0 <0.4.0`) |
| `~1.2` | `>=1.2.0 <1.3.0` |
| `>=1.2 <2` | both comparators |

A comparator without a prerelease tag compares the release only, so `1.0.0-beta.35` satisfies `>=1.0`; one with a tag uses semver precedence (`>=1.0.0-beta.36` refuses `1.0.0-beta.35`). Versions are normalized first (Python's `1.0.0b35` is `1.0.0-beta.35`; a leading `v` and `+build` are dropped); a version that cannot be read satisfies only `*`. The helper is `satisfiesPluginVersionRange(version, range)` (Node abstractions), `satisfies_plugin_version_range` (Python abstractions; not PEP 440 specifiers) and `QdPluginDependencyResolver.Satisfies` (.NET, `Qodalis.Server.Abstractions.Plugins`).

**Statuses.** A plugin with a hard dependency that is `missing`, `incompatible` (outside the range), `invalid` or in a `cycle` gets the status `needs-dependencies`: it registers nothing and startup goes on. So does a plugin whose dependency did not load at its turn (failed, needs configuration, needs dependencies itself): that dependency is `not-loaded`. The log says `store needs dependencies: contacts (missing), messaging >=1.2 (found 1.1.0)`, and a notification (`plugin.needs-dependencies:<id>`, "Plugin store needs other plugins") stays until the plugin loads. `GET /api/v1/qd/plugins/installed` and the plugin states (`serverPlugins.states()` on Node, `result.server_plugins.states()` on Python, `QdServerPlugins.States()` on .NET) carry `requires`, `optional`, `requiresCapability`, `provides`, `dependencies` (each with `kind`, `id`, `range`, `status`, `version`, `providedBy`, `message`) and `dependents`; the installed-plugins record keeps `unmetDependencies`. Load order: dependencies first, then the usual plugin order; a plugin takes the lowest order of the plugins that require it.

**Services between plugins.** The plugin context's services stay. `provide(name, value)` shares a service and remembers its provider (a warning when another plugin replaces it); `plugin(id)` describes a plugin or host package of this start, `{ id, version, status }` (Python `QdPluginInfo(id, status, version)`; .NET `{ Id, Version, Status }`; nothing when it is absent or loads later), which is how a plugin checks an optional dependency. Put the interface of a shared service in a small `*-abstractions` package versioned with its provider, and name the capability like the service (a convention, not enforced).

```ts
// provider (Node): context.provide('contacts', new ContactStore());
// consumer:
const contacts = context.services.get('contacts') as ContactStore;
if (context.plugin?.('search')?.status === 'loaded') { /* use the optional plugin */ }
```

Python: `context.provide("contacts", store)` and `info = context.plugin("search")` (`if info and info.status == "loaded"`). .NET: `context.Provide("contacts", store)` and `context.Plugin("search")?.Status == "loaded"` (the shared services are also `builder.PluginServices` and `QdPluginServices`).

**Installing.** The admin plugin's server plugin store (`/api/v1/qd/server/marketplace`) reads the four fields from the plugin store's version records (an older plugin store without them: no dependencies).

- `install` installs what the plugin requires first (dependencies before dependents, each with its integrity checked, marked `auto: true`), then the plugin. `--no-deps` (REST: `dependencies: false`) installs it alone; it then shows `needs-dependencies`. A capability nobody present provides is never installed automatically: the conflict names the plugin store's providers.
- `update` installs what the new version requires and refuses when an installed plugin requires a range the new version leaves (`breaks-dependents`).
- `remove` refuses while installed or loaded plugins require the plugin, or a capability only it provides (`has-dependents`).
- `--force` (REST: `force=true`) overrides the update and remove protection.

Optional dependencies are listed in the plan but never installed.

**Command.** `admin plugins deps [id] [--json]` (permission `admin:access`): what a plugin requires (a status per line) and what requires it; without an id, every plugin with dependencies and the problems. `admin plugins install <name> [--no-deps]`, `admin plugins remove|update <name> [--force]`.

**REST** (admin plugin):

| Request | Answer |
|---|---|
| `GET /api/v1/qd/server/marketplace/plan?action=install\|update\|remove&name=<id>&version=<v>` | What the change does: `install` and `update` (plugins installed or updated with it, the newest version in range this server can install), `satisfied`, `optional`, `capabilities`, `conflicts` (`missing`, `incompatible`, `invalid`, `needs-setup`, `blocked`, `capability`, `breaks-dependent`), `dependents`, `ok` |
| `GET /api/v1/qd/plugins/dependencies` | The graph: `nodes` (`id`, `package`, `version`, `status`, `source`, `provides`) and `edges` (`from`, `to`, `kind`, `range`, `order`, `capability`, `status`, `version`, `message`); a dependency nobody has is a node with status `missing` |

The install, update and remove endpoints answer `409` with `code` `dependency-conflict` and the `plan`, `breaks-dependents` and the `plan`, or `has-dependents` and the `dependents`; a failure part-way answers `dependency-failed` with `failed` and `installed`.

**Official plugins.** The store that gives `users` its persistence requires `users` (`before:*`) where it exists: `users-postgres` on Node, `users-efcore` on .NET; Python has neither. The data explorer sources declare `data-explorer` as optional (a source works without it; with it, its rules apply), `public-api` declares `users` optional and `portal` declares `docs` and `public-api` optional. The filesystem storage plugins (on .NET also the other stores and the database drivers) declare nothing; each storage refuses to load when another storage is set.

### Setup wizard for Plugin store plugins (all servers)

After a server plugin is installed from the Plugin store, Qodalis Console opens a wizard that asks for what the plugin needs. The server builds the wizard from the settings the plugin already declares, plus an optional `setup` block in its manifest. Spec: `docs/superpowers/specs/2026-12-30-plugin-setup-wizard-design.md`. Only server plugins get a wizard. Console plugins and plugins mounted from code do not.

**When a plugin has a wizard.** It has one when at least one of these is true:

- a declared setting is `required` and its default is empty;
- a declared setting has type `connection` or `secret`, or is `sensitive`;
- the manifest has a `setup` block with an `intro` (or `intros`) or at least one permission.

Otherwise the plugin installs as before: no wizard and no `setup` field in any response.

**Steps.** The server derives them in this fixed order and leaves out an empty one:

| Step | Holds |
|---|---|
| `connections` | every `connection` setting |
| `secrets` | every `secret` or `sensitive` setting |
| `settings` | all other settings: `required` first, then the rest, `advanced` last |
| `permissions` | the `setup.permissions` the caller may grant |

A finish page always closes the wizard. A setting is in exactly one step. The Console hides settings whose `visibleWhen` is false. The person can skip the wizard. A plugin whose setup is `pending` or `skipped` shows "Continue setup" on the Plugins page. The state is stored on the plugin's record: `pending`, `skipped` or `done`.

**The `setup` block.** Optional, next to `config`. Unknown fields are ignored. A malformed block is ignored as a whole and logged. It never fails an install.

```json
"setup": {
  "intro": "Weather needs a default place. It needs no account or API key.",
  "intros": { "ro": "..." },
  "docs": "https://example.com/weather/setup",
  "permissions": [
    { "name": "weather:read", "description": "See the weather page", "groups": ["users"] }
  ]
}
```

- `intro`: plain text, at most 500 characters. `intros`: the same per language, each at most 500 characters.
- `docs`: an `https` link, shown as "Setup guide".
- `permissions`: at most 20. Each has `name` (like `weather:read`), `description` (at most 200 characters) and `groups`, the groups preselected in the wizard. A group that does not exist on the server is dropped.

**Where the manifest lives.** The server reads it before the plugin has ever loaded, so it must be in the package.

| Platform | File | Made by |
|---|---|---|
| Node | `qodalis` in `package.json` | `npm run sync:plugin-config` writes `config` |
| Python | `qodalis.json` inside the import package, shipped in the wheel | `python scripts/sync_plugin_config.py` |
| .NET | `qodalis.json` at the root of the `.nupkg` | `scripts/sync-plugin-manifests.sh` |

`qodalis.json` holds `{ "order"?, "config": { "entries": [...], "needsConfiguration"? }, "setup"? }`. The scripts write `config` and `order` from the settings declared in code and keep a hand-written `setup` block. A test fails when a file is behind its code (`tests/test_plugin_config_manifest.py` in Python, `PluginManifestFilesTests` in .NET). On .NET `plugins/Directory.Build.props` packs the file when it sits next to the project. A file over 256 KiB or one that is not valid is ignored and logged. A package without the file has no wizard and behaves as before.

**Behaviour to know.**

- Answers given before the plugin first loads are kept in `server-plugins/setup-answers.json` and applied when the plugin loads, inside its `context.settings(...)` call. The person restarts once, not twice.
- A kept answer goes to whichever `context.settings(...)` call of that plugin declares its key. A key no call declares, or one two sections declare, is dropped and logged. An answer that no longer validates is dropped and logged.
- A secret typed as a value goes to the vault at once as `setup:<plugin id>:<key>`, owned by the plugin. It moves into the setting when the plugin loads. A read-only vault answers 409 `vault-read-only`.
- A plugin that loads at order 20 or lower (users, their stores, `config-redis`) takes no answers before its first load: a `PUT` with values answers 409 `needs-load` until it has loaded once.
- Permissions are granted through the users plugin's groups as the caller. The caller needs `groups:update` and must hold each permission. They are added to a group, never removed, and never to `admin`. Without the users plugin, without `groups:update`, or when the host manages groups (`readOnlyGroups`), there is no permissions step; a `PUT` that carries grants then answers 501.
- Routes, under `/api/v1/qd/server/marketplace`, all need `plugins:install`: `GET /installed/{name}/setup` (404 `no-setup` for a plugin without setup), `PUT /installed/{name}/setup` (answers and grants of one step; `finish: true` marks it done, or answers 400 `setup-incomplete` with `missing`) and `POST /installed/{name}/setup/skip`.
- Every save is audited as `server.plugin.setup` (the keys, never the values). Removing the plugin deletes its kept answers and `setup:` secrets.

### Console statistics endpoints (all servers)

Since 1.0.0-beta.19 every server answers read-only endpoints the Console (Qodalis Console, 1.0.0-beta.15) charts; the JSON is the same on .NET, Node and Python. Times are ISO 8601 (no offset = UTC), durations milliseconds; a range is `[since, until)` cut into `buckets` equal columns (1-200, default 24; the default range is the last 24 hours) and a start not before its end answers 400.

- `GET /api/v1/qd/jobs/stats?since=&until=&buckets=&job=&group=` (jobs plugin): runs per column by result (`succeeded`, `failed` incl. timed out, `cancelled`, `running`), `totals` (`successRate` = succeeded / (succeeded + failed), `avgDuration`, `p95Duration`, `maxDuration`, `lastFailureAt`) and per job (`jobs[]` with the same totals and its 12 latest runs in `recent`). Counted over every run in the range through the store's execution query, so it works with any jobs store.
- `GET /api/v1/qd/logs/histogram?from=&to=&buckets=&level=&search=&service=` (admin plugin): entries per level (`DEBUG`, `INFO`, `WARN`, `ERROR`) and column with the filters of `GET /logs`, from the in-memory history or, on .NET, Seq (`ILogStore.HistogramAsync`, with a default that pages `QueryAsync`).
- `GET /api/v1/qd/status/history?minutes=` (admin plugin, 1-1440, default 60): the status sampled every 15 seconds for 24 hours (`memoryMb`, `cpuPercent` of one core, `activeWsConnections`, `activeShellSessions`), oldest first; in memory, gone on restart.
- `GET /api/v1/qd/commands/stats` (core, same access as `GET /commands`): executions, failures (non-zero exit, exception, unknown command), average duration and last run of each root command since the server started; `known` is false for commands the registry does not have.
- `GET /api/v1/qd/audit` takes `from` and `to` (ISO 8601 or epoch ms); a custom audit store applies them from `AuditQueryOptions`.

### Qodalis Console: pages, plugin pages and extensions (all servers)

The admin plugin serves the Qodalis Console ("the Console", the servers' admin UI) at `/qd/admin` (the URL did not change). Its own pages: Overview, Commands, Plugins, Terminal, Events, Logs, System (tabs Server, Configuration at `/system/config`, Health, Cache; the old `/config` redirects to it). Every other page is a module (`@qodalis/console-module-<name>`, built in the qodalis-console repo, formerly `cli-server-dashboard`) embedded in the plugin that owns its API, served at `/qd/modules/<id>` and registered when the plugin is mounted, so a server shows the page only when it has the plugin:

| Page | Plugin | Permission |
|---|---|---|
| Jobs (`/x/jobs`; also jobs defined at runtime: New job, Code view, Test run, Versions) | jobs | `jobs:read` (`jobs:edit` to create and edit runtime jobs, `jobs:manage` to start and test) |
| Flows (`/x/flows`, group Operations; tabs Flows, Runs, Tasks, Actions, Sources) | flows | `flows:read` (`flows:edit`, `flows:publish`, `flows:run`, `flows:tasks`, `flows:admin` for the actions of each tab) |
| Audit (`/x/audit`) | audit (the users plugin adds it) | `audit:read` |
| Filesystem (`/x/filesystem`) | core, with the filesystem enabled | `files:read` |
| Data explorer (`/x/data-explorer`) | core, with data explorer sources | `data:query` |
| Databases (`/x/databases`, served at `/qd/databases`) | databases | `databases:read` |
| Users (`/x/users`: users, groups, sessions) | users | `users:read` |
| API tokens (`/x/tokens`) | users | none |
| Account (`/x/account`, in the account menu: profile, password, permissions) | users | none |

- Renamed from "the dashboard" (the Console). Since 3.1 the old names are gone, they no longer work as aliases: packages `@qodalis/cli-server-dashboard`, `@qodalis/cli-server-dashboard-kit`, `@qodalis/cli-dashboard-module-<id>`; `addDashboardExtension` and the other `*Dashboard*` identifiers; the permission `dashboard:install` (use `console:install`); `admin dashboard ...` and the `dashboard` command alias (use `admin console ...`); the routes `/api/v1/qd/dashboard/*`; the manifest `qodalis.kind` is `"console"` and the keyword `qodalis-console-plugin`. Plugin store Console plugins install with `admin console install <name>`; `pkg add` of one says so.
- Sign-in: with the users plugin, the user's own account and `admin:access`; without it, the admin plugin's single account. With an auth adapter (the host signs users in, `GET /api/v1/qd/auth/mode` answers `external`) the Console links to the host's sign-in and takes its `#token=`; the Users and Account pages then only show (no password forms, no edits), as with read-only user and group stores. A login answer with `mustChangePassword: true` asks for a new password (`PUT /api/v1/qd/users/<name>/password` with `currentPassword`) before the Console opens.
- Another build of a page, or none: Node `builder.setConsoleModuleDir('filesystem' | 'data-explorer', dir | false)` and the plugins' own options (`setUsersConsoleDir(false)`, ...); .NET `cli.ConfigureConsoleModule(id, fileProvider | null)`; Python `QdServerOptions(console_pages={"filesystem": dir | False})` and the plugins' options (`set_users_console_dir(False)`).
- Your own page: register a Console extension and serve its ES module. Node `builder.addConsoleExtension({ id, title, titles, icon, group, order, permission, entry, styles, widgets, search })`, .NET `cli.AddConsoleExtension(new QdConsoleExtension { Id = ..., Entry = ... })`, Python `builder.add_console_extension({...})`; listed by `GET /api/v1/qd/console/extensions`. `group` is a sidebar section (`overview`, `operations`, `data`, `access`, `system`, the default) or `account` (the account menu); `permission` hides the page from users without it; `widgets: ["overview"]` lets the module add Overview cards (`stat`, `half`, `full`) and attention items, `["palette"]` command palette entries, `["menu"]` a count next to the menu entry (the module exports `menuBadge(context)`, a number or `null`/`0` for nothing, and `menuBadgeEvents`, event patterns such as `task:*` that ask again; asked at once, every 30 seconds and on an event at most every 2 seconds, never for a person without the module's `permission`, a failing badge only leaves its number out; a pill in the sidebar and the phone menu, `99+` above 99); `search: "/?q="` adds "Search <title> for …" to the palette. The page is mounted at `/x/<id>` with the Console's context (user, permissions, theme, language, routing, `fetch` with the session, notices, confirm dialog, server events).
- Build pages with `@qodalis/console-kit`: the Console's components, theme (Tailwind preset), texts in 11 languages, `defineExtension(App, { overview: { cards, attention }, palette, menuBadge, menuBadgeEvents })`, `useConsole`, `useApi`, `useTranslations`/`defineMessages`, hooks (`useAsync`, `useQueryParams`, `usePaging`, `useLiveReload`) and test helpers (`@qodalis/console-kit/testing`). Styles are scoped by the extension id: the Tailwind config sets `important: extensionScope('<id>')` (from `@qodalis/console-kit/tailwind-preset`, the id the server registers the extension under; an array for a build registered under several ids) and `corePlugins: { preflight: false }`, so the rules apply only inside the elements the Console mounts the extension into (`class="qd-extension"`, `data-qd-ext="<id>"`; the kit's modals and menus render into a body-level element with the same class and attribute); unscoped utility classes would override the Console's responsive layout on its other pages. Build the page for the Console's shared runtime (Console API 2, Console 3.7.0): the Vite config uses `qodalisConsoleRuntime({ ids: ['<id>'] })` from `@qodalis/console-kit/vite`, the same ids as `extensionScope`. The plugin leaves `react`, `react-dom` and `@qodalis/console-kit` out of `dist/extension.js` (the Console provides them, so the file holds only the page's own code) and the kit sets the attribute from those ids; set `qodalis.consoleApi` to 2. The page needs a Console at least as new as the kit it was built with, and says so when the Console is older. A page built the old way (its own React and kit, `define: { __QD_EXTENSION_IDS__: ... }`) still runs. Contract: qodalis-console `docs/extensions.md`.

### Qodalis Console: name and icon (all servers)

The Console is "Qodalis Console" with the Qodalis Solutions logo unless the admin plugin sets its branding: the name and icon (browser tab, sidebar, sign-in page) and the terminal's name in its welcome banner.

- .NET: `cli.AddAdmin(o => { o.Branding.Name = "RateBell"; o.Branding.IconUrl = "/favicon.svg"; o.Branding.QdName = "RateBell CLI"; })`
- Node: `new QdAdminBuilder().setBranding({ name: 'RateBell', iconUrl: '/favicon.svg', cliName: 'RateBell CLI' })`
- Python: `QdAdminBuilder().set_branding({"name": "RateBell", "icon_url": "/favicon.svg", "qd_name": "RateBell CLI"})`
- The icon is an absolute http(s) URL, a root-relative path or a base64 `data:image` URL; invalid values fail at startup. The values are served as `branding` in `/qd/admin/theme.json`.
- The filesystem API (`/api/qd/fs/*`) and the Console's Files page exist only when the server enables the filesystem (`AddFileSystem()` in .NET); otherwise the routes answer `404`.

### Configuration providers (all servers)

The server's settings are read and changed through **config providers** registered by the server, its plugins and the host: the Configuration tab of the Console's System page (`/system/config`), the core `config` command and the `config_*` MCP tools show them. Node, .NET and Python share the contract and the JSON. A provider has sections, a section has entries; a provider is read-only unless it also implements the writer, and each entry says whether it can change (`mutable`) and whether a change needs a restart. Writable values live in the server's **config store** and are applied again at startup.

- Contract (abstractions packages): `IQdConfigProvider` (`id` lower case letters, digits, `_`, `-`; `title`, `description?`, `order?` default 100, `requiredPermission?`, `getSections(context)`) and the optional `IQdConfigWriter` on the same object (`validate(sectionId, changes, context)`, `update(sectionId, changes, expectedVersion, context)` returning `{ applied, requiresRestart, version }`). A section: `id`, `title?`, `description?`, `entries`, `version?` (writable sections; a stale version gets 409), `allowCustomKeys?`. An entry: `key`, `label?`, `description?`, `type` (`string`, `number`, `boolean`, `string[]`, `enum`, `secret`, `json`, `duration` such as `30m`, `url`), `value`, `default`, `source` (`default`, `file`, `environment`, `database`, `runtime`), `mutable`, `requiresRestart`, `sensitive` (every `secret`; the value is never returned, only `isSet`), `validation` (`min`, `max`, `pattern`, `options`, `required`), `editor` (a UI hint: `tags`, `origins`, `textarea`, `cron`, `code`). `null` in `changes` resets a setting to its default. Writers throw `QdConfigConflictError(currentVersion)` and `QdConfigValidationError(errors)`.
- Settings described in code: `QdStoredConfigProvider` (`id`, `title`, `sections: [{ id, title, settings: [{ key, type, default, validation, mutable, value, apply }] }]`); the server attaches its store, calls `apply` with every stored value and after each change. Register it:
  - Node: `builder.addConfigProvider(new QdStoredConfigProvider({ id: 'billing', title: 'Billing', sections: [...] }))`, or a module's `configProviders`.
  - .NET: `cli.AddConfigProvider<BillingConfigProvider>()` or `cli.AddConfigProvider(new QdStoredConfigProvider(new QdStoredConfigProviderOptions { Id = "billing", Title = "Billing", Sections = [...] }))`, or `ICliModule.ConfigProviders`.
  - Python: `builder.add_config_provider(QdStoredConfigProvider(id="billing", title="Billing", sections=[QdConfigSectionDefinition(id="invoices", settings=[QdConfigSettingDefinition(key="dueDays", type="number", default=30)])]))`.
  - A provider registered under a built-in id replaces the built-in one.
- Stores (keep only values changed from their defaults, with a version per section): `InMemoryConfigStore` (default, source `runtime`, lost on restart), `JsonFileConfigStore(path)` (source `file`, one JSON file, mode 0600), `QdDatabaseConfigStore` (databases plugin, source `database`, table `QdConfig`, migration source `qd-config`). Set it with `builder.setConfigStore(store)` (Node), `cli.SetConfigStore(...)` (.NET), `builder.set_config_store(store)` (Python); Node waits with `await server.config.ready()` before listening.
- Built-in providers (order): `server` (0, runtime facts, read-only), `auth` (10, admin plugin, read-only), `host` (20, options and an allowlist of environment variables: `QD_*`, `NODE_ENV`, `PORT`, `HOST`, `TZ`, `LANG`, extended with `config.environment.allow` (Node `createQdServer({ config: { environment: { allow: ['APP_*'] } } })`), secrets masked, read-only), `cors` (30, `allowedOrigins` writable), `mcp` (40, writable when MCP is on), `filesystem` (50, `maxUploadBytes`), `jobs` (60, jobs plugin: history retention), `users` (70, users plugin: `sessions` and `security` writable, `access` read-only), `logs` (80, admin plugin: buffer capacity and lowest level), `custom` (1000, free keys).
- API (admin plugin, behind the Console's sign-in): `GET /api/v1/qd/config` answers `{ "providers": [{ "id", "title", "description", "order", "writable", "sections": [{ "id", "title", "description", "mutable", "version", "allowCustomKeys", "entries": [{ "key", "label", "description", "type", "value", "default", "source", "mutable", "requiresRestart", "sensitive", "isSet"?, "validation"?, "editor"? }] }] }] }`; `GET /api/v1/qd/config/{provider}` one provider; `PATCH /api/v1/qd/config/{provider}/{section}` with `{ "changes": { "key": value }, "version": "3" }` answers 200 `{ "provider", "section", "applied": [...], "requiresRestart", "version" }`, 400 `{ "error": "validation failed", "errors": { key: message } }` (or a read-only provider or section), 403 `forbidden: missing permission config:write`, 404 unknown provider or section, 409 `{ "error": "version conflict", "version": "4" }`.
- Entry types include `connection` (a select of the server's connections) and `secret` (kept in the vault); a setting can carry `choices` (a select fed by a choice provider) and form hints. See "Connections: the `connection` setting for plugin authors", "Choice providers: settings that pick from a list" and "Secrets for plugin authors".
- Permissions (catalog group `Config`): `config:read` to see providers (secrets stay hidden), `config:write` to change them, plus a provider's own `requiredPermission`. An open server allows everything.
- Audit: every change writes `config.update` (target `config:<provider>.<section>`, details `<provider>.<section>: key1, key2`, properties `{ provider, section, version, via, changes: [{ key, old, new }] }`, secrets as `***`) to the users plugin's audit log, or `builder.setConfigAuditStore(store)`.
- Event: `config:changed` `{ provider, section, keys, version, requiresRestart, user }` (audience `config:read`, never values); open Consoles reload the provider.
- MCP (when on): `config_list` and `config_get` (`provider`, `section?`, `key?`) need `config:read` and are read-only; `config_set` (`provider`, `section`, `changes`, `version?`) needs `config:write` and is hidden by `QD_READ_ONLY` and the endpoint's `readOnly`.
- Terminal: `config list`, `config get <provider>[.<section>[.<key>]]` (`config:read`), `config set <provider>.<section>.<key> <value> [--expected-version v]`, `config reset <provider>.<section>.<key>` (`config:write`). Values are read as the setting's type (`a,b,c` or a JSON array for lists); secrets are accepted and never printed. Node leaves the command out with `createQdServer({ config: { command: false } })`.

### Docker plugin (all servers)

Containers, images, compose stacks, volumes and networks of one or more Docker hosts, through the Docker Engine API. Package: Node `@qodalis/server-plugin-docker`, Python `qodalis-server-plugin-docker` (module `qodalis_server_docker`), .NET `Qodalis.Server.Plugin.Docker`. It has a Console page (`@qodalis/console-module-docker`, group Operations, `docker:read`, with an Overview card, served at `/qd/modules/docker`), the `docker` terminal commands (output v2), structured MCP tools, a REST API at `/api/v1/qd/docker` and an interactive exec WebSocket at `/ws/v1/qd/docker/exec`. The contract is `web-cli/docs/superpowers/specs/2026-12-04-docker-plugin-design.md`; each server's plugin README has the full command, route and message reference.

The plugin is opt-in and has no default endpoint: the Docker socket is root-equivalent, so the server's owner names the engine. Without an `endpoint` the plugin is `needs-configuration` and registers nothing.

- Node: `builder.addPlugin(dockerPluginEntry, { endpoint: 'unix:///var/run/docker.sock', protect: ['postgres*'] })` (`import { dockerPluginEntry } from '@qodalis/server-plugin-docker'`), or `new QdDockerBuilder().setSettings(() => ({ endpoint, ... })).setAudit(fn).build()` mounted with `mountPlugin`.
- Python: `builder.add_plugin(docker, {"endpoint": "unix:///var/run/docker.sock"})` (`from qodalis_server_docker import plugin as docker`), or `QdDockerBuilder().set_settings(lambda: DockerSettings(endpoint=...)).set_audit(fn).build()` mounted with `mount_plugin`.
- .NET: `cli.AddDocker(o => o.Settings = () => new DockerSettings { Endpoint = "unix:///var/run/docker.sock" })`, or through the plugin loader `cli.AddPlugin<DockerPluginEntry>(new { endpoint = "...", protect = new[] { "postgres*" } })`.
- Settings (config provider `docker`, section `settings`; `config set docker.settings.<key> <value>`; read on every call, only hosts and TLS files apply to new connections): `endpoint` (required: `unix:///var/run/docker.sock`, `tcp://host:2375`, `tcp://host:2376`, `https://host:2376`), `tlsCa`, `tlsCert`, `tlsKey`, `tlsVerify` (true), `hosts` (more named hosts, `local` is the default host's name), `readOnly`, `hide`, `protect`, `timeoutSeconds` (1-120, 15), `composeRoots` (absolute folders, none: no compose feature), `composeCommand` (`docker compose`, or `docker-compose`), `composeHosts` (`["local"]`), `composeEnv` (names of the server's environment variables the compose CLI may see), `composeTimeoutSeconds` (10-3600, 900), `allowUnprotected` (false). That is 16 settings. `hide` and `protect` take container names with `*` wildcards or `label:<key>[=<value>]`. Every route takes `?host=<name>`, every command `--host <name>`.
- Permissions: `docker:read` (see everything, logs, stats), `docker:manage` (start, stop, restart containers and stacks, pull), `docker:exec` (commands inside containers, over REST, terminal, MCP and the exec socket), `docker:admin` (remove containers and images, prune, create and remove volumes and networks, take stacks down, compose files).
- Commands: `docker` (hosts and a summary), `docker hosts`, `ps [--all] [--stack]`, `inspect`, `logs [--tail] [--since] [--timestamps] [--follow]`, `stats [--watch]`, `start|stop|restart|kill|pause|unpause`, `rm`, `exec [-i] [-t] [-it] [-u|--user] [-w|--workdir] [--timeout] [--host] <container> [command...]` (all options go before the container, as in the docker CLI; everything after the container is the command, flags included; `-it` opens an interactive session in a terminal that supports sessions), `images [prune]`, `pull`, `rmi`, `stacks [show|start|stop|restart|pull|up [--file] [--pull]|down [--volumes]|rm]` (alias `compose`: `docker compose up shop`), `volumes [inspect|create|rm|prune]`, `networks [inspect|create|rm|prune]`, `system info|df|events`. `--json` where data is printed; destructive commands ask first (`--yes`).
- MCP: the commands plus `docker_list_containers`, `docker_inspect_container`, `docker_logs`, `docker_stats`, `docker_list_images`, `docker_list_stacks`, `docker_system_info` (`docker:read`), `docker_start`, `docker_stop`, `docker_restart` (`docker:manage`), `docker_exec` (`docker:exec`). No remove or prune tool.
- Rules that hold for routes, commands, the socket and MCP alike: the endpoint needs a signed-in caller (403 `the Docker plugin needs a protected server (sign-in); see its allowUnprotected setting`; the exec socket closes 4401 `login required`) unless `allowUnprotected` is on; a signed-in caller always needs the permission, also on a server the users plugin does not protect; with `allowUnprotected`, a call without a signed-in caller that changes something (a non-GET route, the exec socket) is refused as cross-site (403, socket close 4403 `cross-site requests are refused`) when its `Origin` host differs from the request's `Host`; `readOnly` refuses every change including exec; hidden containers do not exist (404, left out of lists, counts, stacks and events); protected containers can be read but not changed (409 `container <name> is protected`; a protected container refuses `stacks down` of its stack whole); every change is audited as `docker.<object>.<action>` (the command of an exec is recorded, its output is not); nothing the plugin answers contains TLS key paths, registry credentials or unmasked secret-like environment values.
- Compose (create, update and remove stacks from a compose file) runs the `docker compose` CLI on the server's machine, so the CLI must be installed there (for example in the server's container image). The files must be under `composeRoots` (no root, no compose feature, 409): the file of stack `<name>` is `<root>/<name>/compose.yaml` (or `compose.yml`, `docker-compose.yml`, `docker-compose.yaml`), the folder must be a real folder (not a link) directly under a root, and a file in the root itself, one level deeper or through a link is refused (`file must be a compose file under composeRoots`). Compose is on for the host `local` only unless `composeHosts` lists more (compose reads `env_file`, build contexts and secrets from the server's disk; on another host a change is 409 `compose is not enabled for host <name>`). The CLI gets a minimal environment (`PATH`, `HOME`, `USER`, `LANG`, `TMPDIR`) plus the names in `composeEnv`, never the server's other variables. `stacks up` is an operation whose log and last line are shown only to `docker:admin` (a caller without sign-in sees them only with `allowUnprotected`), because compose output can quote values; the deploy log is also left out of the operation events other callers get. `stacks rm` deletes the compose file of a stack that is down; the audit records `docker.stack.up|down|compose.write|compose.remove`, never the file's content.

### Plugin commands (all servers)

Plugins are fully managed from the terminal: everything the Console's plugin pages do has a command (`admin plugins ...`, `admin console ...`, `admin updates`, `config` for settings, `admin restart`). A plugin that adds a Console page or REST endpoints should also register a command group for the same operations, with the same permission checks, `--json` for scripts, and a confirm (flag `yes`) on destructive ones. Commands that change or remove something ask first; a script, MCP or an older client passes `--yes`.

Every server plugin can be used from the terminal, either through **server-side commands** (processors of the plugin, the same on Node, .NET and Python, run on the server with `commands:execute` plus their permission, checked along the command chain) or through a **web-cli package** that calls the plugin's REST API. The full list with every flag is on the docs site's "Server plugin commands" page (`/docs/server-plugin-commands`).

| Plugin | Commands | Permission | Runs |
|---|---|---|---|
| core config | `config list\|get\|set\|reset` | `config:read`, `config:write` for set/reset | server |
| admin | `admin status [--history] [--minutes 1-1440] [--json]`, `admin plugins [list] \| show <id> \| enable <id> \| disable <id> \| deps [id] \| search [query] \| info <name> \| installed \| install\|update\|remove <name> [--dry-run] [--yes]`, `admin updates [check]`, `admin console list\|search\|info\|config\|install\|update\|remove`, `admin restart [status] [--yes]`, `admin clients`, `admin logs [--level] [--search] [--service] [--since] [-n 1-1000]` | `admin:access`; `admin logs` also `logs:read` | server |
| admin (live logs) | `server logs [--level] [--pattern] [--file]` | `logs:read` | `@qodalis/cli-server-logs` |
| audit | `audit`, `audit clear`, `last [user]` | `audit:read`, `audit:clear` | `@qodalis/cli-users` |
| aws | `aws configure\|status\|s3\|ec2\|lambda\|cloudwatch\|sns\|sqs\|iam\|dynamodb\|ecs ...` | `aws:read` on every command; also `aws:write` on `aws configure set`, `s3 cp/rm/mb/rb`, `ec2 start/stop/reboot`, `lambda invoke`, `sqs send/purge`, `sns publish` | server |
| data-explorer | `data [--server]` (query console; `data-explorer` is the deprecated name; the terminal UI of the server's `data` command); scriptable: `data sources\|use\|schema\|objects\|describe\|count\|browse\|query\|explain\|cancel\|export\|relations\|access\|saved ...` (see "Data explorer from the terminal: automation") | `data:query` (+ the source's) | `@qodalis/cli-data-explorer` |
| databases | `databases [list]` (alias `db`), `databases stats\|migrations [<db>]`, `databases up\|down [<db>] [--to] [--dry-run]`, `databases runs [<db>] [-n 1-100]` | `databases:read`; up/down `databases:migrate` | server |
| docker | `docker [hosts\|ps\|inspect\|logs\|stats\|start\|stop\|restart\|kill\|pause\|unpause\|rm\|exec\|images\|pull\|rmi\|stacks\|compose\|volumes\|networks\|system] ...` | `docker:read` on the root and every read; `docker:manage` start/stop/restart/kill/pause/unpause, `pull`, `stacks start/stop/restart/pull`; `docker:exec` `exec`; `docker:admin` `rm`, `rmi`, prunes, `volumes`/`networks` create/rm, `stacks up/down/rm` | server |
| docs | `docs list [--group]`, `docs read <slug>` (aliases `show`, `cat`) | none | server |
| filesystem | `scp ls\|cat\|stat\|download\|upload\|mkdir\|rm <server> <path>` | `files:read`, `files:write` | `@qodalis/cli-scp` |
| jobs | `server jobs [list\|info\|trigger\|pause\|resume\|stop\|cancel\|edit\|history\|logs\|runs\|stats\|watch]`, `server jobs history clear <job>`, `server jobs history rm <job> <run-id>` (clear/rm ask unless `--yes`) | `jobs:read`; actions, edit and deleting runs `jobs:manage` | `@qodalis/cli-server-jobs` |
| portal | `portal [status] [--json]` (path, site found and where from, sections, branding); branding changed with `config set portal.branding.name\|logoUrl\|themeMode\|footerLinks <value>` (live in `/portal.json`) | `config:read`; `config set` `config:write` | server |
| public-api | `api usage [--days 1-30] [--user <name\|id>] [--json]` (there is no `api routes`: the guarded routes are the host's) | none for your own usage; `tokens:read` with `--user` | server |
| users | `login`, `su`, `whoami`, `adduser`, `usermod`, `userdel`, `groupadd`, `sessions`, `token create\|list\|revoke\|permissions`, `link approve <code> [--yes]`, `link deny <code>`, ... | per command (`users:*`, `groups:*`, `sessions:*`, `tokens:*`) | `@qodalis/cli-users` |
| weather | `weather [current\|forecast] [location]` | none | server |

A plugin can also serve WebSockets and write audit entries (servers 1.0.0-beta.38; `docker exec` uses the first, every Docker change the second). Node: the mountable plugin's `sockets` (`QdPluginSocket`: `path` `/ws/v1/qd/<plugin>/<name>`, `permission?`, `handle(...)`) and `context.audit(entry)` on the plugin entry's `QdPluginContext` (and `eventPersonalizers` to reduce an event per socket, as `docker:operation` does for the deploy log); .NET `cli.AddSocket(new QdPluginSocket { Path, Permission, Handle })` (`Handle` gets a `QdPluginSocketConnection`), and a plugin audits through the server's `IAuditStore` service (`services.GetService<IAuditStore>()`, null without an audit log); Python has no socket registry: `context.audit(entry)` (an async function of the entry dict), and a mounted plugin object with an `on_mount(server)` method adds its socket itself as a FastAPI WebSocket route (`app.add_api_websocket_route`) and may expose `event_personalizers`. The server attaches a plugin socket next to its own, versioned and unversioned, with the shell socket's origin check (HTTP 403) and ticket handling (closes 4401 `login required`, 4403 `forbidden`); a plugin's own refusal is an `error` message and a normal close, because a browser cannot read the status of a refused upgrade. A plugin socket cannot take the server's own paths (`events`, `shell`, `logs`). `audit` writes to the server's audit log and is a no-op without one; it never fails the plugin.

The data explorer providers, the filesystem storage providers and `users-postgres` have no commands: use the commands of the plugin they serve. A new server plugin adds its commands as processors in its module (see "Node: permissions and MCP tools" for `requiredPermissions`) and documents them in its README's `## Terminal commands` section.
