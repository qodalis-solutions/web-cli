## Server plugins

### How server commands reach the browser terminal

A server plugin registers command processors in a Qodalis CLI server (Node, .NET or Python); the browser terminal discovers them and proxies execution over HTTP.

- The host app lists servers in `CliOptions.servers`: `{ name: 'node', url: 'http://localhost:8047' }` (optional `headers`, `timeout`, `enabled`).
- At startup the terminal calls `GET /api/qcli/versions` and `GET /api/v1/qcli/commands`, then registers each root command as `<server>:<command>` (e.g. `node:weather`) and as the bare name (`weather`) unless a local web command already owns it. If several servers have the command, the bare name uses the default server (`server default <name>`) or asks.
- Running a command sends `POST /api/v1/qcli/execute` with `{ command, chainCommands, rawCommand, value, positionals, args, data }`; the server resolves the processor and returns `{ exitCode, outputs: [...] }`. `POST /api/v1/qcli/execute/stream` returns Server-Sent Events (`output`, `done`, `error`).
- Output types rendered by the browser: `text` (optional `style`: `success | error | info | warning`), `table` (`headers`, `rows`), `list` (`items`, `ordered?`), `json` (`value`), `key-value` (`entries: { key, value }[]`).
- In the browser, a server command that has sub-commands accepts only its sub-command words; a leaf command accepts positional text (`weather current Paris`).
- Exceptions thrown by a processor become exit code 1 with `Error executing command: <message>` (style `error`). Unknown commands return `Unknown command: <name>`.
- Servers: Node `@qodalis/cli-server-node` (default port 8047 in the demos), .NET `Qodalis.Cli` (8046), Python `qodalis-cli-server` (8048).
- Users can link servers themselves with `server add [name] [url]`: browser approval (`POST /api/v1/qcli/link`, the user approves at `/qcli/admin/link?code=…`, the terminal polls `GET /api/v1/qcli/link/{linkId}` and receives an API token), a pasted API token (`--token`), or a user and password (the terminal creates a token and signs out). Linked servers persist (IndexedDB), their tokens are encrypted (`ICliSecretStore`, Web Crypto by default) and redacted from the history. `server edit`, `server remove`, `server forget-all`. Hosts restrict it with `CliOptions.userServers` (`false` or `{ allowedOrigins }`). Server side: the users plugin's link routes, `setLinkApprovalUrl` (Node) / `LinkApprovalUrl` (.NET) / `link_approval_url` (Python) for a host's own approval page.

### Connecting a server from the Android app, the PWA or the docs site

A user links their own server to the Android app (`com.qodalis.cli`), the PWA or the docs terminal with `server add`; the server needs an https address and must allow the terminal's origin.

- The pages are served over https: the Android app from `https://localhost` (Capacitor WebView, `allowMixedContent: false`, no clear-text traffic), the PWA from `https://qodalis-solutions.github.io`, the docs from `https://cli.qodalis.com`. `server add` accepts `http://` for private addresses after a confirmation, but these pages block http requests and `ws://` sockets as mixed content, so a plain `http://192.168.x.x:8047` server fails with `Cannot reach … Failed to fetch`. `localhost` on a phone is the phone.
- Serve the server at an https address with a publicly trusted certificate, like any web application (self-signed certificates are rejected): behind the hosting platform's https, a reverse proxy or load balancer, or a VPN or tunnel service that issues certificates. The proxy must pass WebSocket upgrades through for the shell and events.
- Allow the origins (CORS and WebSocket upgrades): `https://localhost`, `https://qodalis-solutions.github.io`, `https://cli.qodalis.com`. Node `createCliServer({ allowedOrigins })` (demo and Docker image: `QCLI_ALLOWED_ORIGINS`, comma-separated, replaces the demo list); .NET `cli.SetAllowedOrigins(...)` (demo and image: `QCLI_ALLOWED_ORIGINS`, added to the demo list); Python `CliServerOptions(allowed_origins=[...])` (no environment variable).
- Run a server with the users and admin plugins (the demos and `ghcr.io/qodalis-solutions/cli-server-{node,dotnet,python}` images have both; demo user `root`, password `admin` for Node/Python, `root` for .NET) so browser approval works; then `server add https://…` and pick approve in the browser, paste a `token create` token, or user and password.
- On the phone the token is encrypted with a non-extractable Web Crypto key in IndexedDB unless the host provides `ICliSecretStore_TOKEN` (for example the Android Keystore). Troubleshooting: `server status <name>`, `server edit <name> --token` after an expired or revoked token, `server edit <name> --url`, `server remove <name>`, `server forget-all`.

```bash
docker run -p 8047:8047 \
  -e QCLI_ALLOWED_ORIGINS=https://localhost,https://qodalis-solutions.github.io,https://cli.qodalis.com \
  ghcr.io/qodalis-solutions/cli-server-node
# served at https://cli.example.com by your hosting or reverse proxy; then, in the app:
server add https://cli.example.com
```

### Paging list output (all servers)

A command that can return many rows must page them: a terminal should never receive thousands of rows.

- Declare the parameters: `--skip` (default 0) and `--take` (default 50, at most 500). Node `CliPaging.parameters()`, .NET `CliPaging.Parameters()` (`Qodalis.Cli.Abstractions.Helpers`), Python `CliPaging.parameters()`.
- Read the request: Node `CliPaging.from(command)`, .NET `CliPaging.From(command)`, Python `CliPaging.from_command(command)`. It gives `skip` and `take` for the query; missing or invalid values fall back to the defaults.
- Query those rows (and the total when it is cheap) and write it with the paged table writer: Node `writePagedTable(headers, rows, page, { total, hasMore })`, .NET `WritePagedTable(headers, rows, page, total, hasMore)`, Python `write_paged_table(headers, rows, page, total=None, has_more=None)`. Without a total, pass `hasMore` (query `take + 1` rows to find out).
- On the wire the table carries `page: { skip, take, total?, hasMore }`. The web terminal prints `Rows 51–100 of 1987 · next: <command> --skip 100` under it; MCP text output adds `(rows 51-100 of 1987; next: skip=100)`.
- Safety net: a table without a page that has more than the server's `maxTableRows` / `MaxTableRows` / `max_table_rows` rows (default 200, 0 = no limit) is cut to that many and marked `page.truncated`; the terminal says the command does not page. Do not rely on it: page instead.

.NET example:

```csharp
public override IEnumerable<ICliCommandParameterDescriptor>? Parameters { get; set; } = CliPaging.Parameters();

public async Task<ICliStructuredResponse?> HandleStructuredAsync(CliProcessCommand command, CancellationToken cancellationToken = default)
{
    var page = CliPaging.From(command);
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
  out.session('/ws/v1/qcli/docker/exec', { host: 'local', container: 'web' }, { title: 'web' });   // last block, return 0
  ```

  `path` is on the same server and starts with `/ws/` (the terminal refuses `://`, `..` and line breaks); `params` are strings added to the query, and the terminal adds `cols`, `rows` and the ticket. It then runs the same session as `ssh` (full-screen; the socket must speak the shell protocol: it reads `stdin` and `resize`, sends `ready`, `stdout`, `stderr`, `exit` with the exit code, `error`; the shell's close codes apply). Write at most one, as the last block. Only web CLI 2.12+ in an interactive terminal sends `sessions: true` (`GET /capabilities` says `sessions: true`; `out.sessions` / `out.Sessions` tells). Otherwise the call throws `CliSessionUnavailableError` / `CliSessionUnavailableException` and the executor ends the command with the error "This command opens an interactive session (<title>). Run it in a web CLI terminal, version 2.12 or newer" (no ` (<title>)` without a title) and exit code 1, like an unavailable prompt. Downgraded to v1: the text `Interactive session: <title>` (`Interactive session` without a title).
- Live updates on `/execute/stream`: a block re-sent with its id is redrawn in place while it is the last output, else printed again below; running progress stays at the bottom until `done`. `/execute` returns only the last version of each id; v1 clients get the first version and progress only when done.

### Help for server commands (all servers)

A server command can carry the same help as a web command: examples, longer documentation, aliases, its own module and icon, and the allowed values of a parameter. All are optional; the web terminal shows them with `help <command>` and older servers simply send none.

- Command members: Node `aliases`, `examples` (`{ command, description? }[]`), `documentation`, `module`, `icon`; .NET `Aliases`, `Examples` (`new CliCommandExample("cmd", "what it does")`), `Documentation`, `Module`, `Icon`; Python properties `aliases`, `examples` (`CliCommandExample("cmd", "what it does")`), `documentation`, `module`, `icon`.
- Parameter member: Node `allowedValues` (7th constructor argument of `CliCommandParameterDescriptor`), .NET `AllowedValues`, Python `allowed_values`. The terminal lists them in help, completes them with Tab (`--format ` and `--format=`) and refuses other values before sending (ignoring case); MCP tools list them as an `enum`.
- Parameter examples: Node `examples` (8th constructor argument), .NET `Examples`, Python `examples`: example values shown in help after the description (`e.g. Paris, New York`) and as `examples` in MCP tool schemas.
- `documentation` is plain text; separate paragraphs with a blank line. Examples are command lines as the user types them.
- Aliases work on root commands and sub-commands, on the server too (execution and permission checks). In the terminal `node:base64` also answers to `node:b64`, and the bare alias `b64` is registered unless a local command owns that name.
- `module` and `icon` place the command in `help`'s list (default: the server's group, `Server (node)`, and 🖥); help still says which server the command runs on.
- Wire format in `GET /api/v1/qcli/commands`: `aliases`, `examples`, `documentation`, `module`, `icon` on each command and `allowedValues` and `examples` on each parameter, left out when unset.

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

A Node server command extends `CliCommandProcessor` from `@qodalis/cli-server-abstractions` and returns its output text from `handleAsync`.

```typescript
import {
    CliCommandProcessor,
    CliProcessCommand,
    getPositionalText,
} from '@qodalis/cli-server-abstractions';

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
import { createCliServer } from '@qodalis/cli-server-node';

const { app } = createCliServer({
    configure: (builder) => builder.addProcessor(new CliGreetCommandProcessor()),
});
app.listen(8047);
```

- `ICliCommandProcessor` members: `command`, `description`, `author` (default `DefaultLibraryAuthor`), `version` (default `'1.0.0'`), `allowUnlistedCommands?`, `valueRequired?`, `acceptsValue?`, `processors?`, `parameters?`, `requiredPermissions?`, `aliases?`, `examples?`, `documentation?`, `module?`, `icon?` (see "Help for server commands"), `handleAsync(command, signal?) => Promise<string>`, `handleStructuredAsync?(command, signal?) => Promise<CliStructuredResponse>` (takes precedence when present).
- `CliProcessCommand`: `command`, `chainCommands: string[]`, `rawCommand`, `value?` (as typed), `positionals?: string[]` (shell-split; sent by current browsers), `args: Record<string, any>`, `data?`. Helpers: `getPositionals(command)` (falls back to splitting `value`), `getPositionalText(command)`, `splitShellWords`, `joinShellWords`, `quoteShellWord`.
- `signal` is aborted when the HTTP client disconnects.
- Packages: `npm install @qodalis/cli-server-abstractions` for plugins; `@qodalis/cli-server-node` for the host.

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
} from '@qodalis/cli-server-abstractions';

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

// host: createCliServer({ configure: (builder) => builder.addModule(new WeatherModule()) });
```

- Dispatch: root by `command` (case-insensitive), then each `chainCommands` word against `processors`. If a word matches no child, the current processor handles it only when `allowUnlistedCommands` is true; otherwise `Unknown command`. Only the resolved processor runs.
- Registering a second processor with the same command replaces the first.
- `CliBuilder` (all chainable): `addProcessor(p)`, `addModule(m)`, `addMcpToolProvider(provider)`, `setFileStorageProvider(...)`, `addDataExplorerProvider(...)`, `addFileSystem(options)`.
- `createCliServer(options)` options: `basePath` (default `'/api/qcli'`), `cors`, `allowedOrigins`, `enableShell`, `shell`, `trustProxy`, `auth`, `mcp` (`boolean | CliMcpOptions`), `configure(builder)`. Returns `{ app, registry, builder, executor, eventSocketManager, logSocketManager, mountPlugin, setAuth, mcp }`.

### Node: structured and streaming output

Node processors return tables, lists, JSON and key-value output from `handleStructuredAsync`, or stream outputs over SSE with `handleStreamAsync`.

```typescript
import {
    CliCommandProcessor,
    CliProcessCommand,
    CliStructuredOutput,
    CliStructuredResponse,
    ICliStreamCommandProcessor,
} from '@qodalis/cli-server-abstractions';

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

- `CliStructuredOutput` = `text` (`value`, `style?`) | `table` (`headers`, `rows`, `page?`) | `list` (`items`, `ordered?`) | `json` (`value`) | `key-value` (`entries`). Import these types from `@qodalis/cli-server-abstractions` (the server package re-exports them as `CliServerOutput` / `CliServerResponse`).
- `CliResponseBuilder` (from `@qodalis/cli-server-node`): `writeText(text, style?)`, `writeTable(headers, rows)`, `writePagedTable(headers, rows, page, { total?, hasMore? })`, `writeList(items, ordered?)`, `writeJson(value)`, `writeKeyValue(record)`, `setExitCode(code)`, `build()`.
- `/execute/stream` prefers `handleStreamAsync`, then `handleStructuredAsync` (each output emitted), then `handleAsync`.

### Node: permissions and MCP tools

Node processors declare `requiredPermissions`; every command automatically becomes an MCP tool when MCP is on, and plugins can add custom tools with an `McpToolProvider`.

```typescript
import { createCliServer, mcpError, mcpObjectSchema, McpToolProvider } from '@qodalis/cli-server-node';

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

createCliServer({
    mcp: { instructions: 'Deployment server tools' },   // or mcp: true; endpoint POST /api/qcli/mcp
    configure: (builder) => builder.addProcessor(new CliDeployCommandProcessor()).addMcpToolProvider(statusTools),
});
```

- Permissions are enforced only when an auth provider protects the server (the users plugin): `/execute` requires `commands:execute` plus every `requiredPermissions` along the root-to-sub-command chain.
- Command tools: a processor becomes a tool when it has no sub-processors, declares parameters or takes a value; name = command path joined with `_` (`weather_current`); input schema = parameters (+ `value`).
- `CliMcpOptions`: `enabled?`, `tools?` (allow-list, trailing `*` = prefix), `exclude?`, `token?` (static bearer, only without an auth provider), `instructions?`.
- `McpTool.call(args, context)` gets pre-validated args and `{ auth?, signal, request }`; return `McpToolResult` `{ text, structured?, isError }` (helpers `mcpError(message)`, `mcpJson(value, text?)`). Also `server.mcp.addProvider(provider)` after creation.

### Node: testing server processors

Node server processors are tested with Vitest, by calling `handleAsync` directly or through the HTTP API with Supertest.

```typescript
import { describe, it, expect } from 'vitest';
import request from 'supertest';
import { createCliServer } from '@qodalis/cli-server-node';
import { CliGreetCommandProcessor } from '../greet';

describe('greet', () => {
    it('greets directly', async () => {
        const result = await new CliGreetCommandProcessor().handleAsync({
            command: 'greet', chainCommands: [], rawCommand: 'greet Ada', value: 'Ada', args: {},
        });
        expect(result).toBe('Hello, Ada!');
    });

    it('greets over HTTP', async () => {
        const { app } = createCliServer({ configure: (b) => b.addProcessor(new CliGreetCommandProcessor()) });
        const res = await request(app)
            .post('/api/v1/qcli/execute')
            .send({ command: 'greet', chainCommands: [], rawCommand: 'greet Ada', value: 'Ada', args: {} })
            .expect(200);
        expect(res.body.exitCode).toBe(0);
        expect(res.body.outputs[0]).toEqual({ type: 'text', value: 'Hello, Ada!' });
    });
});
```

### .NET: minimal server processor

A .NET server command derives from `Qodalis.Cli.CliCommandProcessor` (interface `ICliCommandProcessor` in `Qodalis.Cli.Abstractions`) and returns text from `HandleAsync`.

```csharp
using Qodalis.Cli;
using Qodalis.Cli.Abstractions;
using Qodalis.Cli.Abstractions.Helpers;

public class CliGreetCommandProcessor : CliCommandProcessor
{
    public override string Command { get; set; } = "greet";
    public override string Description { get; set; } = "Greets someone";
    public override bool? AcceptsRawInput { get; set; } = true;

    public override Task<string> HandleAsync(CliProcessCommand command, CancellationToken cancellationToken = default)
    {
        var name = CliValueHelpers.GetPositionalText(command);
        return Task.FromResult($"Hello, {(string.IsNullOrWhiteSpace(name) ? "world" : name)}!");
    }
}
```

```csharp
// Program.cs
builder.Services
    .AddControllers()
    .AddCli(cli =>
    {
        cli.AddProcessor<CliGreetCommandProcessor>();     // built by DI (constructor injection)
    });

var app = builder.Build();
app.UseWebSockets();
app.MapControllers();
app.UseCli();                                            // after UseWebSockets()
app.Run();
```

- `ICliCommandProcessor`: `Command`, `Description`, `Author` (default `DefaultLibraryAuthor.Instance`), `AllowUnlistedCommands`, `ValueRequired`, `AcceptsRawInput`, `Version` (default `"1.0.0"`), `Processors`, `Parameters`, `RequiredPermissions`, `HandleAsync(command, cancellationToken)`, default-implemented `HandleStructuredAsync(command, cancellationToken)` (return `null` to fall back to `HandleAsync`).
- `CliProcessCommand`: `Command`, `Data`, `ChainCommands`, `RawCommand`, `Value`, `Positionals` (may be `null` from old clients), `Args: Dictionary<string, object>`. Helpers in `CliValueHelpers`: `GetPositionals`, `GetPositionalText`, `SplitShellWords`, `JoinShellWords`, `QuoteShellWord`.
- The base classes `CliCommandProcessor` and `CliModule` live in the `Qodalis.Cli` package (namespace `Qodalis.Cli`); reference it, not only `Qodalis.Cli.Abstractions`.
- The cancellation token is the HTTP request's `RequestAborted`.

### .NET: parameters, sub-commands and modules

.NET server commands declare flags with `CliCommandParameterDescriptor` object initializers, nest sub-commands in `Processors`, and group them in a `CliModule` registered with `cli.AddModule`.

```csharp
using Qodalis.Cli;
using Qodalis.Cli.Abstractions;
using Qodalis.Cli.Abstractions.Helpers;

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
        : CliValueHelpers.GetPositionalText(command) is { Length: > 0 } text ? text : "London";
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

// Program.cs: .AddCli(cli => cli.AddModule(new WeatherModule()));
```

- Dispatch: root by `Command` (case-insensitive), then each chain word against `Processors`; at the first word that matches no child the deepest matched processor handles the command (so `weather Paris` runs `weather`).
- The last registration of a command name wins.
- `CliBuilder` (in `AddCli(cli => ...)`): `AddProcessor<T>()` (DI-built), `AddProcessor(instance)`, `AddProcessorsFromAssembly(assembly)`, `AddModule(module)` (module-created instances, no DI), `AddMcp(o => ...)`, `EnableShell(...)`, `SetAllowedOrigins(...)`, `AddFileSystem(...)`, `AddDataExplorerProvider(...)`, `AddApplicationPart(assembly)`, `Services` (the `IServiceCollection`). Plugins add their own `CliBuilder` extension methods (e.g. `cli.AddJob<T>(...)`).
- Packages: `dotnet add package Qodalis.Cli` (brings `Qodalis.Cli.Abstractions`); targets .NET 10.

### .NET: structured and streaming output

.NET processors return structured output by explicitly implementing `ICliCommandProcessor.HandleStructuredAsync` with `CliResponseBuilder`, and stream with `ICliStreamCommandProcessor`.

```csharp
using Qodalis.Cli;
using Qodalis.Cli.Abstractions;
using Qodalis.Cli.Models;
using Qodalis.Cli.Services;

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
- Output classes (`Qodalis.Cli.Models`): `TextOutput { Value, Style }`, `TableOutput { Headers, Rows, Page? }`, `ListOutput { Items, Ordered }`, `JsonOutput { Value }`, `KeyValueOutput { Entries: KeyValueEntry[] }`.
- The executor uses the structured result only if it is a `CliServerResponse`; an empty `HandleAsync` string produces no output.

### .NET: permissions and MCP tools

.NET processors declare `RequiredPermissions`; with `cli.AddMcp()` every command is an MCP tool, and plugins add tools by registering an `IMcpToolProvider`.

```csharp
using System.Text.Json.Nodes;
using Qodalis.Cli.Mcp;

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
.AddCli(cli =>
{
    cli.AddProcessor<CliDeployCommandProcessor>();
    cli.Services.AddMcpToolProvider<StatusMcpToolProvider>();
    cli.AddMcp(o => o.Instructions = "Deployment server tools");   // POST /api/qcli/mcp
});
```

- Permissions are checked only when the server requires authentication (users plugin): `commands:execute` plus the `RequiredPermissions` of every processor from the root to the resolved sub-command (401 without a principal, 403 when missing).
- `McpOptions`: `Enabled`, `Tools` (allow-list, trailing `*`), `Exclude`, `Token`, `Instructions`. Command tools: name = command path joined with `_`; schema from `Parameters` (+ `value`).
- `McpToolResult.Ok(text, structured?)` / `McpToolResult.Error(text)`; `McpToolContext` has `Principal`, `Services`, `HttpContext`. Plugin tools win name collisions over command tools.

### .NET: testing server processors

.NET server processors are tested with xUnit by building a `CliCommandRegistry` and `CliCommandExecutorService` directly.

```csharp
using Microsoft.Extensions.Logging.Abstractions;
using Qodalis.Cli.Abstractions;
using Qodalis.Cli.Models;
using Qodalis.Cli.Services;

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

A Python server command subclasses `CliCommandProcessor` from `qodalis_cli_server_abstractions` and returns text from `async handle_async(command, cancellation_event=None)`.

```python
import asyncio

from qodalis_cli_server_abstractions import (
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
from qodalis_cli import CliServerOptions, create_cli_server

result = create_cli_server(
    CliServerOptions(configure=lambda builder: builder.add_processor(CliGreetCommandProcessor()))
)
uvicorn.run(result.app, host="0.0.0.0", port=8048)
```

- `ICliCommandProcessor` properties: `command` and `description` (abstract), `author` (default `DEFAULT_LIBRARY_AUTHOR`), `version` (`"1.0.0"`), `allow_unlisted_commands`, `value_required`, `processors`, `parameters`, `required_permissions`; methods `handle_async(command, cancellation_event=None) -> str` (abstract) and `handle_structured_async(command, cancellation_event=None)`.
- `CliProcessCommand` dataclass: `command`, `raw_command`, `value`, `args: dict`, `chain_commands: list[str]`, `data`, `positionals: list[str] | None`. Helpers: `get_positionals`, `get_positional_text`, `split_shell_words`, `join_shell_words`.
- Packages: `pip install qodalis-cli-server-abstractions` (plugins), `qodalis-cli-server` (host, import `qodalis_cli`). Python >= 3.10.
- Poll `cancellation_event.is_set()` in long loops when it is given; `/execute` passes `None`.

### Python: parameters, sub-commands and modules

Python server commands declare flags with `CliCommandParameterDescriptor`, nest sub-commands in `processors`, and are grouped into a `CliModule` registered with `builder.add_module`.

```python
import asyncio

from qodalis_cli_server_abstractions import (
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


# host: create_cli_server(CliServerOptions(configure=lambda b: b.add_module(WeatherModule())))
```

- `CliCommandParameterDescriptor(name, description, required=False, type="string", aliases=None, default_value=None, allowed_values=None)`.
- Dispatch: root by `command.lower()`, then each `chain_commands` word against `processors`; if a word matches no child, the current processor handles it only when `allow_unlisted_commands` is truthy, else `Unknown command`. Only the resolved processor runs.
- `CliBuilder` (chainable): `add_processor`, `add_module`, `set_file_storage_provider`, `add_data_explorer_provider`, `add_filesystem` (legacy). Registering the same command twice replaces the first.
- `CliServerOptions`: `base_path` (`"/api/qcli"`), `cors`, `cors_origins`, `allowed_origins`, `enable_shell`, `shell`, `mcp` (`True`, dict or `CliMcpOptions`), `configure`. `create_cli_server` returns `CliServerResult` with `app`, `registry`, `builder`, `executor`, `mcp`, `mount_plugin(plugin)`, ...

### Python: structured and streaming output

Python processors return structured output by overriding `handle_structured_async` with `CliResponseBuilder`, and stream by also implementing `ICliStreamCommandProcessor`.

```python
import asyncio
from typing import Any, Callable

from qodalis_cli import CliResponseBuilder
from qodalis_cli_server_abstractions import (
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
- `CliResponseBuilder`: `write_text(text, style=None)`, `write_table(headers, rows)`, `write_paged_table(headers, rows, page, total=None, has_more=None)`, `write_list(items, ordered=False)`, `write_json(value)`, `write_key_value(dict)`, `set_exit_code(code)`, `build()` -> `CliServerResponse`. Output models (`qodalis_cli.models`): `CliServerTextOutput`, `CliServerTableOutput`, `CliServerListOutput`, `CliServerJsonOutput`, `CliServerKeyValueOutput`.

### Python: permissions and MCP tools

Python processors declare `required_permissions`; with `mcp=True` every command is an MCP tool, and plugins add tools by registering an `IMcpToolProvider` on `result.mcp`.

```python
from qodalis_cli import CliMcpOptions, CliServerOptions, McpTool, McpToolResult, create_cli_server
from qodalis_cli.mcp import object_schema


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


result = create_cli_server(
    CliServerOptions(configure=configure, mcp=CliMcpOptions(instructions="Deployment server tools"))
)
result.mcp.add_provider(StatusToolProvider())   # endpoint POST /api/qcli/mcp
```

- Declare permissions on a processor with `@property def required_permissions(self) -> list[str] | None: return ["deploy:run"]`; enforced (403) only when the users plugin protects the server, together with `commands:execute`, along the whole command chain.
- `CliMcpOptions(enabled=True, tools=None, exclude=None, token=None, instructions=None)`. Command tools: name = command path joined with `_`; schema from `parameters` (+ `value` when `value_required` is not `None`).
- `McpToolResult(text, structured=None, is_error=False)`, `McpToolResult.error(message)`; a plugin object with `on_mount(self, server)` can call `server.mcp.add_provider(...)` when mounted with `result.mount_plugin(plugin)`.

### Python: testing server processors

Python server processors are tested with pytest (`asyncio_mode = "auto"`), calling `handle_async` directly or through `CliCommandExecutorService`.

```python
from qodalis_cli import CliCommandExecutorService, CliCommandRegistry
from qodalis_cli_server_abstractions import CliProcessCommand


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

- HTTP tests: `from fastapi.testclient import TestClient`; `with TestClient(create_cli_server(CliServerOptions(configure=...)).app) as client: client.post("/api/v1/qcli/execute", json={...})`.

### .NET: jobs that run elsewhere

The jobs API (`/api/v1/qcli/jobs`), the `jobs_*` MCP tools, `server jobs` and the Console's jobs page work on an `ICliJobManager` (`Qodalis.Cli.Abstractions.Jobs`). The default runs the jobs registered with `AddJob` in the server's process; a host whose jobs run elsewhere implements the interface and registers it with `cli.SetJobManager<T>()` (scoped).

- Implement `GetJobsAsync` (each `CliJobInfo` with `Id`, `Name`, `Status`, `LastRunAt`, `LastRunStatus` and `Actions`, such as `["trigger", "pause", "resume"]`), `TriggerAsync`, `PauseAsync`, `ResumeAsync`, `GetExecutionsAsync` and `GetExecutionAsync`.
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
- Run a job from the host's own code through the scheduler interface: `ICliJobScheduler.TriggerAsync(id)` (.NET, resolve the interface), `scheduler.triggerAsync(id)` (Node), `await scheduler.trigger(id)` (Python).
- `GET /api/v1/qcli/jobs/executions?job=a,b&group=&status=&since=&limit=&offset=` lists the runs of several jobs (or every job), newest first. Job storage can delete old runs: `PruneAsync(before)` (.NET), `prune(before)` (Node, Python).

```csharp
public class SyncOrdersJob : ICliJob
{
    public async Task ExecuteAsync(ICliJobExecutionContext context, CancellationToken cancellationToken)
    {
        var synced = await context.Services.GetRequiredService<IOrderSync>().SyncAsync(cancellationToken);
        if (synced == 0) { context.Discard(); return; }
        context.Properties["synced"] = synced;
    }
}

builder.Services.AddControllers().AddCli(cli => cli
    .AddJob(new SyncOrdersJob(), o => { o.Id = "sync-orders"; o.Interval = TimeSpan.FromMinutes(5); o.RunOnStart = true; })
    // history and state in your database (Qodalis.Cli.Plugin.Jobs.EfCore)
    .AddEfCoreJobStorage(o => o.UseNpgsql(connectionString)));
```

- .NET only: `AddEfCoreJobStorage` keeps the history in any EF Core database and creates its tables (`job_executions`, `job_states`) even in a database that already has others; call `modelBuilder.ApplyJobStorageModel()` to keep them in your own migrations. Database stores return `properties` values as JSON values.

### Audit log plugin (all servers)

The audit log is a plugin of its own (.NET `Qodalis.Cli.Plugin.Audit`, Node `@qodalis/cli-server-plugin-audit`, Python `qodalis-cli-server-plugin-audit`): it keeps the entries and serves `GET /api/v1/qcli/audit?event=&username=&actor=&limit=&offset=` (`audit:read`; newest first, 100 without a `limit`, at most 1000) and `DELETE /api/v1/qcli/audit` (`audit:clear`; records `audit_cleared` with who did it), read by the web CLI's `audit` and the Console's Audit page, and listed on its Plugins page. The users plugin adds it and records sign-ins, failed sign-ins, user, group, token and shell events there; a host can add it alone: .NET `cli.AddAudit()`, Node `new CliAuditBuilder().build()` mounted with `mountPlugin` (pass it to the users plugin with `setAuditPlugin` to share it), Python `CliAuditBuilder().build()` mounted with `mount_plugin` (the users plugin joins a mounted one).

- An entry has `event`, `actor`, `username` (the user it is about), `target` (what else it is about, e.g. `group:admins`), `metadata` and `properties` (the host's own values).
- A host writes its own entries to the same log through the audit store: `IAuditStore.LogAsync` (.NET, `Qodalis.Cli.Abstractions.Audit`), `auditStore.log(...)` (Node), `await audit_store.log(...)` (Python).
- Another store: `cli.SetAuditStore<T>()` (.NET), `CliAuditBuilder.setStore(store)` (Node), `CliAuditBuilder().set_store(store)` (Python); the users plugin's audit-store option still works and does the same. The contract (`AuditEntry`, `AuditQueryOptions`, the store interface) is in each server's abstractions package. Old entries: `PruneAsync(before)` (.NET), `prune(before)` (Node; Python takes Unix milliseconds).
- .NET only: `cli.AddEfCoreAuditStore(o => o.UseNpgsql(connectionString))` (`Qodalis.Cli.Plugin.Audit.EfCore`) keeps the log in a database (table `audit_entries`; `modelBuilder.ApplyAuditStorageModel()` for your own migrations). It keeps every entry, failed sign-ins included: prune it from a daily job.

### Permission catalog and host tokens (all servers)

Servers 1.0.0-beta.29 keep a permission catalog: entries `{ name, description, group, surface }`, `surface` `cli` or `host`, registered at startup only (core's 11 route permissions such as `files:read`, `jobs:manage`, `audit:read`, then the users plugin's 12 `users:*`, `groups:*`, `sessions:*`, `tokens:*`). An invalid or duplicate entry fails startup (`invalid permission entry: <name>`, `permission already registered: <name>`), also when the host registers a name a plugin owns. The catalog is for choosing: `cli` tokens still accept any permission, wildcards included.

- Host entries: .NET `cli.AddPermissions(p => p.Group("Rates").Add("rates:read", "Official exchange rates"))`, Node `builder.addPermissions([{ name: 'rates:read', description: 'Official exchange rates', group: 'Rates' }])`, Python `builder.add_permissions([CliPermission(name="rates:read", description="Official exchange rates", group="Rates")])`.
- `GET /api/v1/qcli/permissions` (users plugin) lists the entries the caller holds, `cli` entries first, then `host` entries; `?all=true` lists every entry (needs `users:read`, else 403 `permission denied: users:read`). The Console's and the web CLI's pickers (`token create <name> --select`, `token permissions [--all]`) read it.
- Tokens have an `audience`: `cli` (default; every token created through `POST /tokens`) or `host`. A stored audience that is not exactly `cli` counts as `host`. `POST /tokens` refuses `"audience": "host"` (400 `host tokens can only be created by the host application`).
- `host` tokens are refused with 403 `forbidden: host tokens cannot use CLI routes` on every CLI route and socket, whether or not the server is protected; only the host's own guarded routes accept them: .NET `[QcliAuthorize]` / `.RequireQcliAuthorization(...)`, Node `usersPlugin.requirePermission(...)`, Python `users_plugin.require_permission(...)`.
- The host issues them through the token manager: .NET `IApiTokenManager` (`CreateAsync(userId, new ApiTokenCreateOptions { Name = "rates-app", Audience = "host", Permissions = ["rates:read"] })`, `ListAsync`, `RevokeAsync`, `GetGrantablePermissionsAsync`), Node `usersPlugin.apiTokens` (`create`, `list`, `revoke`, `grantablePermissions`), Python `users_plugin.api_tokens` (same, snake_case). It applies the routes' validation, limits, audit entries and events; a `host` token needs permissions, each a `host` catalog entry (400 `not a host permission: <p>`) the user holds (403 `forbidden: cannot grant <p>`).

### Public API, docs and portal plugins (all servers)

Three plugins publish a host's own REST API with `host` tokens: **public-api** (guard, quotas, usage, the public OpenAPI document and Swagger UI), **docs** (markdown guides served as JSON) and **portal** (the prebuilt site `@qodalis/cli-server-portal` showing both). Each works alone; the portal shows the sections it is given.

- .NET: `cli.AddPublicApi(o => o.UseQuotaResolver<PlanQuotaResolver>())` + `app.UseQodalisPublicApi()` (publishes the host's `services.AddOpenApi("public")` document), `cli.AddDocs(o => o.AddFolder("docs"))` + `app.UseQodalisDocs()`, `cli.AddPortal(o => o.Path = "/")` + `app.UseQodalisPortal()`; shared counters: `cli.AddEfCorePublicApiUsageStore(o => o.UseNpgsql(cs))`.
- Node: `new CliPublicApiBuilder().setUsers(users).setQuota(resolver).setOpenApi('public.json').build()`, `new CliDocsBuilder().addFolder('docs').build()`, `new CliPortalBuilder().addSection(docs).addSection(publicApi).build()`, each mounted with `cli.mountPlugin(...)`.
- Python: `CliPublicApiBuilder().set_users(users).set_quota(resolver).set_openapi(router).build()`, `CliDocsBuilder().add_folder("docs").build()`, `CliPortalBuilder().add_section(docs).add_section(public_api).build()`, each mounted with `result.mount_plugin(...)`.
- Guard: .NET `app.MapGet("/v1/rates", ...).RequirePublicApi("rates:read")` (route groups too) or `[RequirePublicApi("rates:read")]`; Node `app.get('/v1/rates', publicApi.guard('rates:read'), handler)`; Python `Depends(public_api.guard("rates:read"))` (returns the caller). The handler reads the caller (`userId`, `userName`, `tokenId`, `audience`, `permissions`) with `HttpContext.GetQcliCaller()`, `req.qcliCaller` or `request.state.qcli_caller`; it is set only on admitted requests.
- Checks in order, the first failure answers `{ "error": ... }` and nothing is counted: authentication (the users guard's 401/403 texts), not a `host` token (403 `forbidden: a host token is required`), the permission (403 `forbidden: missing permission <p>`), the quota resolver throws (500 `internal server error`, text never sent), a limit of 0 (403 `forbidden: no API access`), the day (429 `quota exceeded: <n> requests per day`) and the minute (429 `too many requests: <n> per minute`), both with `Retry-After`.
- Quota resolver: .NET `IPublicApiQuotaResolver.GetQuotaAsync(QcliCaller caller, CancellationToken ct)` returning `PublicApiQuota(long? RequestsPerDay, long? RequestsPerMinute)` (or `o.UseQuotaResolver((caller, services, ct) => ...)`), Node `setQuota((caller) => ({ requestsPerDay, requestsPerMinute }))`, Python `set_quota(lambda caller: PublicApiQuota(requests_per_day=..., requests_per_minute=...))`; `null` is unlimited, no resolver means unlimited (still counted).
- Limits are **per account**: counted per token, checked against the sum over every token of the user (revoked ones included) for the UTC day and minute. Answers that passed the permission check carry `X-RateLimit-Limit`, `X-RateLimit-Remaining`, `X-RateLimit-Reset` (the daily limit when set, else the minute's; none when unlimited). Stacked guards count a request once.
- With the plugin, the users plugin's token views (`GET /api/v1/qcli/tokens`, the token manager's list, the Console) end with `usage` (`today`, `last30Days`, 30 `days`); the host's own pages use .NET `IPublicApiUsage.GetAccountUsageAsync(userId)`, Node `publicApi.usage.account(userId)`, Python `public_api.usage.account(user_id)`.
- Routes (no sign-in, credentials ignored): `GET /qcli/api/openapi.json` (the host's document plus the `qcliToken` bearer scheme, `security`, `servers` and, where the server knows the guard, `x-required-permission` / `x-host-token-only`; Node hosts write those in their document) and `/qcli/api/swagger`; `GET /qcli/docs/pages` and `/qcli/docs/pages/<slug>` (404 `page not found`); the portal at `/qcli/portal` (`/`, `/guides/<slug>`, `/reference`, `/reference/<tag>`, `/portal.json`, `/assets/*`), which at `/` never shadows the host's routes. Paths are set with .NET `BasePath` / `Path`, Node `setBasePath` / `setPath`, Python `set_base_path` / `set_path`.
- The users plugin's host-token-only guards (`[QcliAuthorize("p", HostTokenOnly = true)]`, `.RequireQcliAuthorization("p", hostTokenOnly: true)`, `usersPlugin.requireHostToken('p')`, `users_plugin.require_host_token("p")`) also refuse sessions and `cli` tokens and set the caller, but have no quota and count nothing: use the public-api guard for counted routes.
- A second service that only serves the API turns the CLI off and validates tokens over the shared stores: .NET `cli.WithoutCliRoutes()` + `o.UseGuardOnly()`, Node `createCliServer({ cliRoutes: false })` + `new CliUsersBuilder().setGuardOnly()`, Python `CliServerOptions(cli_routes=False)` + `CliUsersBuilder().set_guard_only()`. Guard-only with the CLI routes on fails at startup (`guard-only needs WithoutCliRoutes()`, `guard-only needs cliRoutes: false`, `guard-only needs cli_routes=False`). Create and revoke tokens from one service only.
- The portal's branding is a config provider, `portal`: section `branding` (`name` 1-80 characters, `logoUrl` an http(s) URL, root-relative path or `data:image` URL, `''` for none, `themeMode` `system|light|dark`, `footerLinks` a JSON list of at most 20 `{ label, url }`), whose defaults are the builder's values and whose changes (`config set portal.branding.<key> <value>`, `PATCH /api/v1/qcli/config/portal/branding`, the Console's Settings) apply to the next `/portal.json` without a restart; the read-only section `site` shows `path`, `siteFound` and `sections`. The theme's colour tokens stay in code. The `portal` command (`config:read`) prints the mount, the site and where it came from, the sections and the branding.
- The portal's mount must not hold or sit inside the CLI's routes (`/api`, `/ws`, `/api/v1`, `/api/v1/qcli/...`): refused with `invalid portal path: <path>`.
- .NET: the public-api plugin brings Microsoft.OpenApi 2 (`Microsoft.AspNetCore.OpenApi` 10); a host that also uses Swashbuckle needs Swashbuckle 10 or later.

### Data explorer sources: permissions, read-only, masking (all servers)

Each data explorer source takes these options besides `timeout` and `maxRows` (Node and JSON names; .NET PascalCase, Python snake_case):

- `readOnly` (default **true**): only queries that read are accepted (`SELECT`/`WITH`/`EXPLAIN`/`SHOW`..., MongoDB `find`/`aggregate`..., Redis read commands, Elasticsearch `GET` and `_search`), and SQL providers run them in a read-only transaction. Set it to false for a source that must write.
- `requiredPermissions`: permissions the caller needs besides `data:query`; other users do not see the source (403 on `schema`/`execute`).
- `allowedObjects`: glob patterns of the tables (`schema.table` or `table`), collections, Redis keys or indices the source shows and accepts.
- `maskColumns` (values shown as `***`) and `dropColumns` (removed from results and schema): glob patterns of column or field names.
- `rateLimit` `{ maxQueries, windowSeconds }`: per user and source; more answer 429.
- `audit` (default true): every execute is written to the audit log as `data_query` with the source, the query (first 2000 characters), success, row count and duration.
- `exportPermissions`: `GET /sources` reports `canExport`, and the web CLI's `data-explorer` refuses `\format json|csv` when it is false.

The object filter and the read-only check are a convenience: give the source a database account that can only read what its users may see.

### Server logs and Seq (.NET)

The Console's Logs page reads `GET /api/v1/qcli/logs?level=&search=&service=&from=&to=&limit=&offset=` (`logs:read`; `level` is one level or a comma list of `DEBUG`, `INFO`, `WARN`, `ERROR`; `from`/`to` ISO 8601; at most 500 per page) and tails `/ws/v1/qcli/logs` live. By default the history is the admin plugin's in-memory buffer: the latest 1000 entries of that process, gone on restart.

- .NET: `cli.AddSeqLogs(seq => { seq.ServerUrl = "http://seq:5341"; seq.ApiKey = ...; seq.ServiceName = "my-api"; })` (`Qodalis.Cli.Plugin.Logs.Seq`) sends every log entry to Seq as CLEF, tagged `Service`, and makes Seq the history: it survives restarts and holds every service that writes there, filtered by service, level, text and time. A service that only writes (a worker without the admin plugin) sets `seq.ReadHistory = false`. Logging never waits for Seq or fails because of it.
- The answer carries `store` (`memory`, `seq`), `persistent`, `services` and `hasMore`; `total` is null when the store cannot count (Seq). 502 with `{ error }` when the store is unreachable.
- Another store: implement `ILogStore` (`Qodalis.Cli.Abstractions.Logs`) and register it as a singleton.

### Installed plugins (all servers)

`GET /api/v1/qcli/plugins/installed` (admin plugin) lists the server plugins the host installed (users, admin, jobs, storage providers, ...) with their package id, version and description; the Console's Plugins page shows them above the command modules. The built-in plugins list themselves; a plugin of your own registers with `cli.AddInstalledPlugin(assembly)` (.NET), `builder.addInstalledPlugin(...)` (Node) or `builder.add_installed_plugin(...)` (Python).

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
export const plugin: CliPluginEntryInfo = {
    id: 'store',
    package: '@acme/cli-server-plugin-store',
    requires: { contacts: '>=1.2', users: 'before:*' },
    optional: { search: '*' },
    requiresCapability: ['messaging.email'],
    provides: ['store'],
};
```

```json
"qodalis": { "kind": "server", "plugin": "store", "entry": "./dist/plugin.js", "requires": { "contacts": ">=1.2" } }
```

Python: the same fields in snake_case on the entry module's `plugin` (`CliPluginEntryInfo`); in JSON and on the wire they stay camelCase (`requiresCapability`). The plugin store reads them from the plugin's Node package and the installer copies them into `installed.json`; a field on the entry wins over the record's.

```python
plugin = CliPluginEntryInfo(
    id="store",
    package="acme-cli-server-plugin-store",
    requires={"contacts": ">=1.2", "users": "before:*"},
    optional={"search": "*"},
    requires_capability=["messaging.email"],
    provides=["store"],
)
```

.NET: four default-implemented, nullable properties of `ICliPluginEntry` (null: none), so an entry declares only what it needs: `Requires` and `Optional` are `IReadOnlyDictionary<string, string>?`, `RequiresCapability` and `Provides` are `IReadOnlyList<string>?`. In JSON, `before:*` can also be written `{ "range": "*", "order": "before" }`. A plugin installed from the plugin store also has the declarations of its version record (copied to `installed.json`); a property of its entry wins.

```csharp
[assembly: CliPlugin(typeof(StorePluginEntry), Id = "store")]

public sealed class StorePluginEntry : ICliPluginEntry
{
    public IReadOnlyDictionary<string, string>? Requires => new Dictionary<string, string>
    {
        ["contacts"] = ">=1.2", ["users"] = "before:*",
    };
    public IReadOnlyDictionary<string, string>? Optional => new Dictionary<string, string> { ["search"] = "*" };
    public IReadOnlyList<string>? RequiresCapability => ["messaging.email"];
    public IReadOnlyList<string>? Provides => ["store"];

    public void Register(CliPluginContext context) { /* ... */ }
}
```

A package the host installed without an entry counts as a loaded plugin with an id derived from its package name: Node (`mountPlugin`/`addModule`) drops the scope and the `cli-server-plugin-` prefix (`@qodalis/cli-server-plugin-users` is `users`); Python (`mount_plugin`/`add_module`) drops `qodalis-cli-server-plugin-`; .NET (`AddModule`) drops `Qodalis.Cli.Plugin.`, lower-cases and turns dots into dashes (`Qodalis.Cli.Plugin.Users.EfCore` is `users-efcore`).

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

A comparator without a prerelease tag compares the release only, so `1.0.0-beta.35` satisfies `>=1.0`; one with a tag uses semver precedence (`>=1.0.0-beta.36` refuses `1.0.0-beta.35`). Versions are normalized first (Python's `1.0.0b35` is `1.0.0-beta.35`; a leading `v` and `+build` are dropped); a version that cannot be read satisfies only `*`. The helper is `satisfiesPluginVersionRange(version, range)` (Node abstractions), `satisfies_plugin_version_range` (Python abstractions; not PEP 440 specifiers) and `CliPluginDependencyResolver.Satisfies` (.NET, `Qodalis.Cli.Abstractions.Plugins`).

**Statuses.** A plugin with a hard dependency that is `missing`, `incompatible` (outside the range), `invalid` or in a `cycle` gets the status `needs-dependencies`: it registers nothing and startup goes on. So does a plugin whose dependency did not load at its turn (failed, needs configuration, needs dependencies itself): that dependency is `not-loaded`. The log says `store needs dependencies: contacts (missing), messaging >=1.2 (found 1.1.0)`, and a notification (`plugin.needs-dependencies:<id>`, "Plugin store needs other plugins") stays until the plugin loads. `GET /api/v1/qcli/plugins/installed` and the plugin states (`serverPlugins.states()` on Node, `result.server_plugins.states()` on Python, `CliServerPlugins.States()` on .NET) carry `requires`, `optional`, `requiresCapability`, `provides`, `dependencies` (each with `kind`, `id`, `range`, `status`, `version`, `providedBy`, `message`) and `dependents`; the installed-plugins record keeps `unmetDependencies`. Load order: dependencies first, then the usual plugin order; a plugin takes the lowest order of the plugins that require it.

**Services between plugins.** The plugin context's services stay. `provide(name, value)` shares a service and remembers its provider (a warning when another plugin replaces it); `plugin(id)` describes a plugin or host package of this start, `{ id, version, status }` (Python `CliPluginInfo(id, status, version)`; .NET `{ Id, Version, Status }`; nothing when it is absent or loads later), which is how a plugin checks an optional dependency. Put the interface of a shared service in a small `*-abstractions` package versioned with its provider, and name the capability like the service (a convention, not enforced).

```ts
// provider (Node): context.provide('contacts', new ContactStore());
// consumer:
const contacts = context.services.get('contacts') as ContactStore;
if (context.plugin?.('search')?.status === 'loaded') { /* use the optional plugin */ }
```

Python: `context.provide("contacts", store)` and `info = context.plugin("search")` (`if info and info.status == "loaded"`). .NET: `context.Provide("contacts", store)` and `context.Plugin("search")?.Status == "loaded"` (the shared services are also `builder.PluginServices` and `CliPluginServices`).

**Installing.** The admin plugin's server plugin store (`/api/v1/qcli/server/marketplace`) reads the four fields from the plugin store's version records (an older plugin store without them: no dependencies).

- `install` installs what the plugin requires first (dependencies before dependents, each with its integrity checked, marked `auto: true`), then the plugin. `--no-deps` (REST: `dependencies: false`) installs it alone; it then shows `needs-dependencies`. A capability nobody present provides is never installed automatically: the conflict names the plugin store's providers.
- `update` installs what the new version requires and refuses when an installed plugin requires a range the new version leaves (`breaks-dependents`).
- `remove` refuses while installed or loaded plugins require the plugin, or a capability only it provides (`has-dependents`).
- `--force` (REST: `force=true`) overrides the update and remove protection.

Optional dependencies are listed in the plan but never installed.

**Command.** `admin plugins deps [id] [--json]` (permission `admin:access`): what a plugin requires (a status per line) and what requires it; without an id, every plugin with dependencies and the problems. `admin plugins install <name> [--no-deps]`, `admin plugins remove|update <name> [--force]`.

**REST** (admin plugin):

| Request | Answer |
|---|---|
| `GET /api/v1/qcli/server/marketplace/plan?action=install\|update\|remove&name=<id>&version=<v>` | What the change does: `install` and `update` (plugins installed or updated with it, the newest version in range this server can install), `satisfied`, `optional`, `capabilities`, `conflicts` (`missing`, `incompatible`, `invalid`, `needs-setup`, `blocked`, `capability`, `breaks-dependent`), `dependents`, `ok` |
| `GET /api/v1/qcli/plugins/dependencies` | The graph: `nodes` (`id`, `package`, `version`, `status`, `source`, `provides`) and `edges` (`from`, `to`, `kind`, `range`, `order`, `capability`, `status`, `version`, `message`); a dependency nobody has is a node with status `missing` |

The install, update and remove endpoints answer `409` with `code` `dependency-conflict` and the `plan`, `breaks-dependents` and the `plan`, or `has-dependents` and the `dependents`; a failure part-way answers `dependency-failed` with `failed` and `installed`.

**Official plugins.** The store that gives `users` its persistence requires `users` (`before:*`) where it exists: `users-postgres` on Node, `users-efcore` on .NET; Python has neither. The data explorer sources declare `data-explorer` as optional (a source works without it; with it, its rules apply), `public-api` declares `users` optional and `portal` declares `docs` and `public-api` optional. The filesystem storage plugins (on .NET also the other stores and the database drivers) declare nothing; each storage refuses to load when another storage is set.

### Console statistics endpoints (all servers)

Since 1.0.0-beta.19 every server answers read-only endpoints the Console (Qodalis Console, 1.0.0-beta.15) charts; the JSON is the same on .NET, Node and Python. Times are ISO 8601 (no offset = UTC), durations milliseconds; a range is `[since, until)` cut into `buckets` equal columns (1-200, default 24; the default range is the last 24 hours) and a start not before its end answers 400.

- `GET /api/v1/qcli/jobs/stats?since=&until=&buckets=&job=&group=` (jobs plugin): runs per column by result (`succeeded`, `failed` incl. timed out, `cancelled`, `running`), `totals` (`successRate` = succeeded / (succeeded + failed), `avgDuration`, `p95Duration`, `maxDuration`, `lastFailureAt`) and per job (`jobs[]` with the same totals and its 12 latest runs in `recent`). Counted over every run in the range through the store's execution query, so it works with any jobs store.
- `GET /api/v1/qcli/logs/histogram?from=&to=&buckets=&level=&search=&service=` (admin plugin): entries per level (`DEBUG`, `INFO`, `WARN`, `ERROR`) and column with the filters of `GET /logs`, from the in-memory history or, on .NET, Seq (`ILogStore.HistogramAsync`, with a default that pages `QueryAsync`).
- `GET /api/v1/qcli/status/history?minutes=` (admin plugin, 1-1440, default 60): the status sampled every 15 seconds for 24 hours (`memoryMb`, `cpuPercent` of one core, `activeWsConnections`, `activeShellSessions`), oldest first; in memory, gone on restart.
- `GET /api/v1/qcli/commands/stats` (core, same access as `GET /commands`): executions, failures (non-zero exit, exception, unknown command), average duration and last run of each root command since the server started; `known` is false for commands the registry does not have.
- `GET /api/v1/qcli/audit` takes `from` and `to` (ISO 8601 or epoch ms); a custom audit store applies them from `AuditQueryOptions`.

### Qodalis Console: pages, plugin pages and extensions (all servers)

The admin plugin serves the Qodalis Console ("the Console", the servers' admin UI) at `/qcli/admin` (the URL did not change). Its own pages: Overview, Commands, Plugins, Terminal, Events, Logs, Config. Every other page is a module (`@qodalis/console-module-<name>`, built in the qodalis-console repo, formerly `cli-server-dashboard`) embedded in the plugin that owns its API, served at `/qcli/modules/<id>` and registered when the plugin is mounted, so a server shows the page only when it has the plugin:

| Page | Plugin | Permission |
|---|---|---|
| Jobs (`/x/jobs`; also jobs defined at runtime: New job, Code view, Test run, Versions) | jobs | `jobs:read` (`jobs:edit` to create and edit runtime jobs, `jobs:manage` to start and test) |
| Flows (`/x/flows`, group Operations; tabs Flows, Runs, Tasks, Actions, Sources) | flows | `flows:read` (`flows:edit`, `flows:publish`, `flows:run`, `flows:tasks`, `flows:admin` for the actions of each tab) |
| Audit (`/x/audit`) | audit (the users plugin adds it) | `audit:read` |
| Filesystem (`/x/filesystem`) | core, with the filesystem enabled | `files:read` |
| Data explorer (`/x/data-explorer`) | core, with data explorer sources | `data:query` |
| Databases (`/x/databases`, served at `/qcli/databases`) | databases | `databases:read` |
| Users (`/x/users`: users, groups, sessions) | users | `users:read` |
| API tokens (`/x/tokens`) | users | none |
| Account (`/x/account`, in the account menu: profile, password, permissions) | users | none |

- Renamed from "the dashboard" (the Console). The old names keep working as deprecated aliases: packages `@qodalis/cli-server-dashboard`, `@qodalis/cli-server-dashboard-kit`, `@qodalis/cli-dashboard-module-<id>`; `addDashboardExtension` / `add_dashboard_extension` / `AddDashboardExtension` and the other `*Dashboard*` identifiers (`setDashboardModuleDir`, `setUsersDashboardDir`, `CliDashboardExtension`, ...); the permission `dashboard:install` (equivalent to `console:install`); `admin dashboard ...` (now `admin console ...`) and the `dashboard` command alias; the routes `/api/v1/qcli/dashboard/*`; manifest `qodalis.kind: "dashboard"` and keyword `qodalis-dashboard-plugin` (now `"console"` and `qodalis-console-plugin`). Plugin store Console plugins install with `admin console install <name>`; `pkg add` of one says so.
- Sign-in: with the users plugin, the user's own account and `admin:access`; without it, the admin plugin's single account. With an auth adapter (the host signs users in, `GET /api/v1/qcli/auth/mode` answers `external`) the Console links to the host's sign-in and takes its `#token=`; the Users and Account pages then only show (no password forms, no edits), as with read-only user and group stores. A login answer with `mustChangePassword: true` asks for a new password (`PUT /api/v1/qcli/users/<name>/password` with `currentPassword`) before the Console opens.
- Another build of a page, or none: Node `builder.setConsoleModuleDir('filesystem' | 'data-explorer', dir | false)` and the plugins' own options (`setUsersConsoleDir(false)`, ...); .NET `cli.ConfigureConsoleModule(id, fileProvider | null)`; Python `CliServerOptions(console_pages={"filesystem": dir | False})` and the plugins' options (`set_users_console_dir(False)`).
- Your own page: register a Console extension and serve its ES module. Node `builder.addConsoleExtension({ id, title, titles, icon, group, order, permission, entry, styles, widgets, search })`, .NET `cli.AddConsoleExtension(new CliConsoleExtension { Id = ..., Entry = ... })`, Python `builder.add_console_extension({...})`; listed by `GET /api/v1/qcli/console/extensions` (`/api/v1/qcli/dashboard/extensions` still answers). `group` is a sidebar section (`overview`, `operations`, `data`, `access`, `system`, the default) or `account` (the account menu); `permission` hides the page from users without it; `widgets: ["overview"]` lets the module add Overview cards (`stat`, `half`, `full`) and attention items, `["palette"]` command palette entries; `search: "/?q="` adds "Search <title> for …" to the palette. The page is mounted at `/x/<id>` with the Console's context (user, permissions, theme, language, routing, `fetch` with the session, notices, confirm dialog, server events).
- Build pages with `@qodalis/console-kit`: the Console's components, theme (Tailwind preset), texts in 11 languages, `defineExtension(App, { overview: { cards, attention }, palette })`, `useConsole`, `useApi`, `useTranslations`/`defineMessages`, hooks (`useAsync`, `useQueryParams`, `usePaging`, `useLiveReload`) and test helpers (`@qodalis/console-kit/testing`). Contract: qodalis-console `docs/extensions.md`.

### Qodalis Console: name and icon (all servers)

The Console is "Qodalis Console" with the Qodalis Solutions logo unless the admin plugin sets its branding: the name and icon (browser tab, sidebar, sign-in page) and the terminal's name in its welcome banner.

- .NET: `cli.AddAdmin(o => { o.Branding.Name = "RateBell"; o.Branding.IconUrl = "/favicon.svg"; o.Branding.CliName = "RateBell CLI"; })`
- Node: `new CliAdminBuilder().setBranding({ name: 'RateBell', iconUrl: '/favicon.svg', cliName: 'RateBell CLI' })`
- Python: `CliAdminBuilder().set_branding({"name": "RateBell", "icon_url": "/favicon.svg", "cli_name": "RateBell CLI"})`
- The icon is an absolute http(s) URL, a root-relative path or a base64 `data:image` URL; invalid values fail at startup. The values are served as `branding` in `/qcli/admin/theme.json`.
- The filesystem API (`/api/qcli/fs/*`) and the Console's Files page exist only when the server enables the filesystem (`AddFileSystem()` in .NET); otherwise the routes answer `404`.

### Configuration providers (all servers)

The server's settings are read and changed through **config providers** registered by the server, its plugins and the host: the Console's Config page, the core `config` command and the `config_*` MCP tools show them. Node, .NET and Python share the contract and the JSON. A provider has sections, a section has entries; a provider is read-only unless it also implements the writer, and each entry says whether it can change (`mutable`) and whether a change needs a restart. Writable values live in the server's **config store** and are applied again at startup.

- Contract (abstractions packages): `ICliConfigProvider` (`id` lower case letters, digits, `_`, `-`; `title`, `description?`, `order?` default 100, `requiredPermission?`, `getSections(context)`) and the optional `ICliConfigWriter` on the same object (`validate(sectionId, changes, context)`, `update(sectionId, changes, expectedVersion, context)` returning `{ applied, requiresRestart, version }`). A section: `id`, `title?`, `description?`, `entries`, `version?` (writable sections; a stale version gets 409), `allowCustomKeys?`. An entry: `key`, `label?`, `description?`, `type` (`string`, `number`, `boolean`, `string[]`, `enum`, `secret`, `json`, `duration` such as `30m`, `url`), `value`, `default`, `source` (`default`, `file`, `environment`, `database`, `runtime`), `mutable`, `requiresRestart`, `sensitive` (every `secret`; the value is never returned, only `isSet`), `validation` (`min`, `max`, `pattern`, `options`, `required`), `editor` (a UI hint: `tags`, `origins`, `textarea`, `cron`, `code`). `null` in `changes` resets a setting to its default. Writers throw `CliConfigConflictError(currentVersion)` and `CliConfigValidationError(errors)`.
- Settings described in code: `CliStoredConfigProvider` (`id`, `title`, `sections: [{ id, title, settings: [{ key, type, default, validation, mutable, value, apply }] }]`); the server attaches its store, calls `apply` with every stored value and after each change. Register it:
  - Node: `builder.addConfigProvider(new CliStoredConfigProvider({ id: 'billing', title: 'Billing', sections: [...] }))`, or a module's `configProviders`.
  - .NET: `cli.AddConfigProvider<BillingConfigProvider>()` or `cli.AddConfigProvider(new CliStoredConfigProvider(new CliStoredConfigProviderOptions { Id = "billing", Title = "Billing", Sections = [...] }))`, or `ICliModule.ConfigProviders`.
  - Python: `builder.add_config_provider(CliStoredConfigProvider(id="billing", title="Billing", sections=[CliConfigSectionDefinition(id="invoices", settings=[CliConfigSettingDefinition(key="dueDays", type="number", default=30)])]))`.
  - A provider registered under a built-in id replaces the built-in one.
- Stores (keep only values changed from their defaults, with a version per section): `InMemoryConfigStore` (default, source `runtime`, lost on restart), `JsonFileConfigStore(path)` (source `file`, one JSON file, mode 0600), `CliDatabaseConfigStore` (databases plugin, source `database`, table `QcliConfig`, migration source `qcli-config`). Set it with `builder.setConfigStore(store)` (Node), `cli.SetConfigStore(...)` (.NET), `builder.set_config_store(store)` (Python); Node waits with `await server.config.ready()` before listening.
- Built-in providers (order): `server` (0, runtime facts, read-only), `auth` (10, admin plugin, read-only), `host` (20, options and an allowlist of environment variables: `QCLI_*`, `NODE_ENV`, `PORT`, `HOST`, `TZ`, `LANG`, extended with `config.environment.allow` (Node `createCliServer({ config: { environment: { allow: ['APP_*'] } } })`), secrets masked, read-only), `cors` (30, `allowedOrigins` writable), `mcp` (40, writable when MCP is on), `filesystem` (50, `maxUploadBytes`), `jobs` (60, jobs plugin: history retention), `users` (70, users plugin: `sessions` and `security` writable, `access` read-only), `logs` (80, admin plugin: buffer capacity and lowest level), `custom` (1000, free keys).
- API (admin plugin, behind the Console's sign-in): `GET /api/v1/qcli/config` answers `{ "providers": [{ "id", "title", "description", "order", "writable", "sections": [{ "id", "title", "description", "mutable", "version", "allowCustomKeys", "entries": [{ "key", "label", "description", "type", "value", "default", "source", "mutable", "requiresRestart", "sensitive", "isSet"?, "validation"?, "editor"? }] }] }] }`; `GET /api/v1/qcli/config/{provider}` one provider; `PATCH /api/v1/qcli/config/{provider}/{section}` with `{ "changes": { "key": value }, "version": "3" }` answers 200 `{ "provider", "section", "applied": [...], "requiresRestart", "version" }`, 400 `{ "error": "validation failed", "errors": { key: message } }` (or a read-only provider or section), 403 `forbidden: missing permission config:write`, 404 unknown provider or section, 409 `{ "error": "version conflict", "version": "4" }`.
- Permissions (catalog group `Config`): `config:read` to see providers (secrets stay hidden), `config:write` to change them, plus a provider's own `requiredPermission`. An open server allows everything.
- Audit: every change writes `config.update` (target `config:<provider>.<section>`, details `<provider>.<section>: key1, key2`, properties `{ provider, section, version, via, changes: [{ key, old, new }] }`, secrets as `***`) to the users plugin's audit log, or `builder.setConfigAuditStore(store)`.
- Event: `config:changed` `{ provider, section, keys, version, requiresRestart, user }` (audience `config:read`, never values); open Consoles reload the provider.
- MCP (when on): `config_list` and `config_get` (`provider`, `section?`, `key?`) need `config:read` and are read-only; `config_set` (`provider`, `section`, `changes`, `version?`) needs `config:write` and is hidden by `QCLI_READ_ONLY` and the endpoint's `readOnly`.
- Terminal: `config list`, `config get <provider>[.<section>[.<key>]]` (`config:read`), `config set <provider>.<section>.<key> <value> [--expected-version v]`, `config reset <provider>.<section>.<key>` (`config:write`). Values are read as the setting's type (`a,b,c` or a JSON array for lists); secrets are accepted and never printed. Node leaves the command out with `createCliServer({ config: { command: false } })`.

### Docker plugin (all servers)

Containers, images, compose stacks, volumes and networks of one or more Docker hosts, through the Docker Engine API. Package: Node `@qodalis/cli-server-plugin-docker`, Python `qodalis-cli-server-plugin-docker` (module `qodalis_cli_docker`), .NET `Qodalis.Cli.Plugin.Docker`. It has a Console page (`@qodalis/console-module-docker`, group Operations, `docker:read`, with an Overview card, served at `/qcli/modules/docker`), the `docker` terminal commands (output v2), structured MCP tools, a REST API at `/api/v1/qcli/docker` and an interactive exec WebSocket at `/ws/v1/qcli/docker/exec`. The contract is `web-cli/docs/superpowers/specs/2026-12-04-docker-plugin-design.md`; each server's plugin README has the full command, route and message reference.

The plugin is opt-in and has no default endpoint: the Docker socket is root-equivalent, so the server's owner names the engine. Without an `endpoint` the plugin is `needs-configuration` and registers nothing.

- Node: `builder.addPlugin(dockerPluginEntry, { endpoint: 'unix:///var/run/docker.sock', protect: ['postgres*'] })` (`import { dockerPluginEntry } from '@qodalis/cli-server-plugin-docker'`), or `new CliDockerBuilder().setSettings(() => ({ endpoint, ... })).setAudit(fn).build()` mounted with `mountPlugin`.
- Python: `builder.add_plugin(docker, {"endpoint": "unix:///var/run/docker.sock"})` (`from qodalis_cli_docker import plugin as docker`), or `CliDockerBuilder().set_settings(lambda: DockerSettings(endpoint=...)).set_audit(fn).build()` mounted with `mount_plugin`.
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
| data-explorer | `data-explorer [--server]` (query console) | `data:query` (+ the source's) | `@qodalis/cli-data-explorer` |
| databases | `databases [list]` (alias `db`), `databases stats\|migrations [<db>]`, `databases up\|down [<db>] [--to] [--dry-run]`, `databases runs [<db>] [-n 1-100]` | `databases:read`; up/down `databases:migrate` | server |
| docker | `docker [hosts\|ps\|inspect\|logs\|stats\|start\|stop\|restart\|kill\|pause\|unpause\|rm\|exec\|images\|pull\|rmi\|stacks\|compose\|volumes\|networks\|system] ...` | `docker:read` on the root and every read; `docker:manage` start/stop/restart/kill/pause/unpause, `pull`, `stacks start/stop/restart/pull`; `docker:exec` `exec`; `docker:admin` `rm`, `rmi`, prunes, `volumes`/`networks` create/rm, `stacks up/down/rm` | server |
| docs | `docs list [--group]`, `docs read <slug>` (aliases `show`, `cat`) | none | server |
| filesystem | `scp ls\|cat\|stat\|download\|upload\|mkdir\|rm <server> <path>` | `files:read`, `files:write` | `@qodalis/cli-scp` |
| jobs | `server jobs [list\|info\|trigger\|pause\|resume\|stop\|cancel\|edit\|history\|logs\|runs\|stats\|watch]`, `server jobs history clear <job>`, `server jobs history rm <job> <run-id>` (clear/rm ask unless `--yes`) | `jobs:read`; actions, edit and deleting runs `jobs:manage` | `@qodalis/cli-server-jobs` |
| portal | `portal [status] [--json]` (path, site found and where from, sections, branding); branding changed with `config set portal.branding.name\|logoUrl\|themeMode\|footerLinks <value>` (live in `/portal.json`) | `config:read`; `config set` `config:write` | server |
| public-api | `api usage [--days 1-30] [--user <name\|id>] [--json]` (there is no `api routes`: the guarded routes are the host's) | none for your own usage; `tokens:read` with `--user` | server |
| users | `login`, `su`, `whoami`, `adduser`, `usermod`, `userdel`, `groupadd`, `sessions`, `token create\|list\|revoke\|permissions`, `link approve <code> [--yes]`, `link deny <code>`, ... | per command (`users:*`, `groups:*`, `sessions:*`, `tokens:*`) | `@qodalis/cli-users` |
| weather | `weather [current\|forecast] [location]` | none | server |

A plugin can also serve WebSockets and write audit entries (servers 1.0.0-beta.38; `docker exec` uses the first, every Docker change the second). Node: the mountable plugin's `sockets` (`CliPluginSocket`: `path` `/ws/v1/qcli/<plugin>/<name>`, `permission?`, `handle(...)`) and `context.audit(entry)` on the plugin entry's `CliPluginContext` (and `eventPersonalizers` to reduce an event per socket, as `docker:operation` does for the deploy log); .NET `cli.AddSocket(new CliPluginSocket { Path, Permission, Handle })` (`Handle` gets a `CliPluginSocketConnection`), and a plugin audits through the server's `IAuditStore` service (`services.GetService<IAuditStore>()`, null without an audit log); Python has no socket registry: `context.audit(entry)` (an async function of the entry dict), and a mounted plugin object with an `on_mount(server)` method adds its socket itself as a FastAPI WebSocket route (`app.add_api_websocket_route`) and may expose `event_personalizers`. The server attaches a plugin socket next to its own, versioned and unversioned, with the shell socket's origin check (HTTP 403) and ticket handling (closes 4401 `login required`, 4403 `forbidden`); a plugin's own refusal is an `error` message and a normal close, because a browser cannot read the status of a refused upgrade. A plugin socket cannot take the server's own paths (`events`, `shell`, `logs`). `audit` writes to the server's audit log and is a no-op without one; it never fails the plugin.

The data explorer providers, the filesystem storage providers and `users-postgres` have no commands: use the commands of the plugin they serve. A new server plugin adds its commands as processors in its module (see "Node: permissions and MCP tools" for `requiredPermissions`) and documents them in its README's `## Terminal commands` section.
