# Server command output v2

Date: 2026-12-03. Issues: web-cli#242, cli-server-node#91, cli-server-dotnet#116, cli-server-python#96.

Output from server commands is five block types of plain strings, so nothing is colored, aligned, shortened or
interactive. Output v2 adds typed data, rich text, more blocks, prompts, actions and live updates. It is additive:
a client or server that does not know v2 keeps working.

Shared test vectors: `2026-12-03-server-output-v2-vectors.json` (next to this file). Every server runs them.

## 1. Negotiation

- The request body of `POST /execute` and `POST /execute/stream` gains two optional fields:
  - `outputVersion` (number): the highest output version the client renders. Missing means 1.
  - `interactive` (boolean): the client can answer prompts on this request. Missing means false.
    Only `/execute/stream` requests can be interactive.
- `GET /capabilities` gains `outputVersion: 2` and `prompts: true`.
- The web CLI always sends `outputVersion: 2`. It sends `interactive: true` on `/execute/stream` when the command
  runs in an interactive terminal (not piped, not in a script, not in the background).
- A server answers a request with `outputVersion < 2` with v1 blocks only: it **downgrades** (section 5).
- MCP and jobs never get prompts. MCP text is rendered from the downgraded blocks.

## 2. Blocks

JSON, camelCase on the wire in all three servers. Optional fields are omitted when not set (never `null`).

Shared types:

```ts
type Tone = 'success' | 'error' | 'warning' | 'info' | 'muted' | 'accent';

/** Inline rich text. Raw ANSI in any string stays escaped by the client. */
type Span = {
    text: string;
    tone?: Tone;
    bold?: boolean;
    dim?: boolean;
    italic?: boolean;
    underline?: boolean;
    code?: boolean;        // rendered as inline code
    link?: string;         // URL
    command?: string;      // a command line the user can run by clicking
    icon?: IconName;       // drawn before the text
};

type IconName = 'check' | 'cross' | 'warn' | 'info' | 'dot' | 'arrow' | 'folder' | 'file' | 'db' | 'user'
    | 'clock' | 'lock' | 'key' | 'plug' | 'server' | 'star' | 'play' | 'pause' | 'stop' | 'refresh';
```

Every block may carry `id?: string` (section 4).

| `type` | Fields | Notes |
|---|---|---|
| `text` | `value`, `style?`, `spans?: Span[]` | `value` is always the plain text (the spans' texts joined). v1 field `style` unchanged. |
| `table` | `headers`, `rows`, `page?`, `columns?: Column[]`, `rowCommands?: (string \| null)[]`, `interactive?: boolean` | With `columns`, `rows` holds raw values (below) and `headers` holds the column titles. `rowCommands[i]` is the command that opens row `i`. `interactive` asks for the pager. |
| `list` | `items`, `ordered?` | unchanged |
| `json` | `value` | unchanged |
| `key-value` | `entries: { key, value, type?, tones? }[]` | With `type`, `value` is a raw value formatted like a table cell. |
| `heading` | `text`, `level?: 1 \| 2`, `icon?` | Level 1 is the default. |
| `panel` | `title?`, `tone?`, `blocks: Block[]` | A titled box. Blocks inside may be any type except `panel`. |
| `badges` | `items: { label, tone?, icon? }[]` | One row of badges. |
| `tree` | `nodes: TreeNode[]` where `TreeNode = { label, spans?, icon?, children?: TreeNode[] }` | |
| `progress` | `id` (required), `label?`, `value?`, `total?`, `done?`, `tone?` | Without `value`: a spinner. With `value` and `total`: a bar. `done: true` ends it. |
| `code` | `value`, `language?`, `title?` | Highlighted by the client. |
| `diff` | `value`, `title?` | Unified diff text. |
| `chart` | `kind: 'sparkline' \| 'bar'`, `title?`, `unit?`, `values?: number[]` (sparkline), `items?: { label, value, tone? }[]` (bar) | |
| `callout` | `tone: 'tip' \| 'info' \| 'warning' \| 'danger' \| 'success'`, `title?`, `value`, `spans?` | |
| `link` | `text?`, `url` | |
| `actions` | `items: { label, command, tone? }[]` | Follow-up commands. |

### Typed columns

```ts
type Column = {
    key?: string;
    title: string;
    type: 'text' | 'status' | 'number' | 'bytes' | 'duration' | 'datetime' | 'bool' | 'link' | 'code' | 'tags';
    align?: 'left' | 'right';            // default: right for number, bytes, duration; left otherwise
    tones?: Record<string, Tone>;        // status only: value -> tone
};
```

Raw cell values by type. `null` (or a missing cell) is an empty cell for every type.

| Type | Raw value | Client rendering | Plain text (downgrade, MCP) |
|---|---|---|---|
| `text`, `code` | string | as is (`code` as inline code) | as is |
| `status` | string | a dot in the tone, then the label; an unknown value has no tone | the string |
| `number` | number | grouped by the user's locale | the number in JSON form (`1234.5`, `42` without a decimal point) |
| `bytes` | number of bytes | as plain text | base 1024: under 1024 `"512 B"`, else one decimal, truncated not rounded (`floor(x * 10) / 10`): `"1.0 KB"`, `"1.5 MB"`, units B KB MB GB TB (TB is the last) |
| `duration` | milliseconds | as plain text | under 1000: `"250 ms"`; under 60 s: seconds with one decimal, truncated not rounded, `.0` dropped (`"1.5 s"`, `"12 s"`); under 1 h: `"5m 3s"`; under 1 d: `"2h 5m"`; else `"3d 4h"`. Parts are floored. |
| `datetime` | ISO 8601 string | relative ("3 min ago"), absolute on narrow or `--absolute` | the string as sent |
| `bool` | boolean | ✓ green / ✗ red | `"yes"` / `"no"` |
| `link` | string URL or `{ text, url }` | clickable | the URL, or `"text (url)"` |
| `tags` | string[] | badges | joined with `", "` |

A value of the wrong JSON type is rendered with `String(value)` as `text`. Servers do not validate rows.

## 3. Prompts

Only on `/execute/stream`, only when the request said `interactive: true`.

1. The server sends `event: prompt` with data:
   ```json
   { "streamId": "<random, 128 bit, base64url>", "id": "p1", "kind": "confirm", "message": "Delete 14 runs?",
     "default": false, "options": [{ "label": "Staging", "value": "stg" }], "placeholder": "..." }
   ```
   `kind`: `confirm` | `select` | `multiselect` | `input` | `password`. `options` only for the two selects.
   `streamId` is the same for every prompt of one request. Prompt ids count up: `p1`, `p2`.
2. The client shows `readConfirm` / `readSelect` / `readMultiSelect` / `readLine` / `readPassword` and posts the
   answer to `POST <base>/execute/stream/answer` (same authentication as `/execute`):
   ```json
   { "streamId": "...", "id": "p1", "value": true }
   ```
   or `{ "streamId": "...", "id": "p1", "cancelled": true }` when the user pressed Esc or Ctrl+C.
   Value by kind: boolean, option value (string), option values (string[]), string, string.
   The server answers `204`, or `404` with `{ "error": "..." }` for an unknown or finished stream or prompt, or a
   prompt that belongs to another signed-in user.
3. The server waits `promptTimeoutSeconds` (server option, default 300). On timeout, or when the request is
   aborted, the prompt is cancelled. A stream waits on one prompt at a time.

What the command sees:

| Situation | `confirm` | other kinds |
|---|---|---|
| answered | the boolean | the value |
| cancelled, timed out | `false` | `undefined` / `None` / `null` |
| the command line has the prompt's flag (default flag `yes` for confirm) | `true` without asking | – |
| not interactive, a `default` was given | the default | the default |
| not interactive, no default | throws `CliPromptUnavailableError` | same |

`CliPromptUnavailableError` uncaught ends the command with exit code 1 and one error text:
`This command needs an answer (<message>). Run it in an interactive terminal` and, when the prompt has a flag,
`, or pass --<flag>`. Password prompts never have a default. A password answer is never logged.

In-process state only: with several instances behind a load balancer the answer must reach the instance that holds
the stream (sticky sessions). Documented as a limit.

## 4. Live updates

A block with an `id` that was already sent in the same response **replaces** the earlier block.

- Client, streaming: when the earlier block is the last thing on the screen it is redrawn in place; otherwise the new
  version is printed below (the old one stays). `progress` is always the last thing while it runs: its lines are
  cleared when a later block arrives, and redrawn after it until `done`.
- `/execute` (not streamed): the response holds only the last version of each id, at the position of the first.
- v1 clients (downgrade): only the first version of an id is sent; `progress` is sent only with `done: true`.

## 5. Downgrade to v1

`downgradeOutput(block) -> v1 blocks[]`, the same function in all three servers (vectors file).

| v2 | v1 |
|---|---|
| `text` with spans | `text` without `spans` |
| `table` with columns | `table`: `headers` = titles, cells as plain text, `page` kept; `columns`, `rowCommands`, `interactive` dropped |
| `key-value` typed | `key-value` with plain text values, `type`/`tones` dropped |
| `heading` | `text` with the heading text |
| `panel` | `text` with the title (when set), then each inner block downgraded |
| `badges` | `text`: labels joined with `" · "` |
| `tree` | `text`: one line per node, two spaces of indent per level, lines joined with `\n` |
| `progress` | nothing, or with `done: true` and a label: `text` with the label (`style: error` for tone `error`, else `success`) |
| `code`, `diff` | `text` with `value` (preceded by the title and `\n` when a title is set) |
| `chart` sparkline | `text`: `"<title>: "` (when set) then the values joined with `", "`, unit appended to each when set |
| `chart` bar | `key-value`: label -> `String(value)` + unit |
| `callout` | `text`: `"<title>: <value>"` (or the value), style: tip, info -> `info`; warning -> `warning`; danger -> `error`; success -> `success` |
| `link` | `text`: `"<text>: <url>"`, or the URL |
| `actions` | `list` of `"<label>: <command>"` |

`id` is dropped from every downgraded block. The `maxTableRows` limit applies before the downgrade, as today.

## 6. Server API

One optional method next to the existing three. Precedence on every path (`/execute`, `/execute/stream`, MCP, jobs):
output method, then stream, then structured, then text.

| | Node | Python | .NET |
|---|---|---|---|
| method | `handleOutputAsync(command, out, signal): Promise<number \| void>` | `async def handle_output(self, command, out) -> int \| None` | `Task<int> HandleOutputAsync(CliProcessCommand command, ICliOutput output, CancellationToken ct)` via `ICliOutputCommandProcessor` |
| context | `ICliOutput` | `CliOutput` | `ICliOutput` |

Returning nothing means exit code 0. The existing methods stay required where they are required today: the base
class implements `handleAsync` from the output method (plain text of the downgraded blocks) when a processor only
writes the output method.

`ICliOutput` (names in Node form; Python snake_case, .NET PascalCase):

- State: `version` (1 or 2, from the request), `interactive`.
- Text: `text(value, style?)`, `rich(spans)`, `success`, `error`, `info`, `warning` (one argument each).
- Blocks: `heading(text, { level, icon })`, `table(rows, columns, { page, total, hasMore, rowCommand, interactive, id })`
  where `rows` are objects (cells read by column `key`) or arrays; `list(items, ordered?)`, `json(value)`,
  `keyValue(entries)` where an entry value may be `{ value, type, tones }`, `panel(title, build, { tone })` with
  `build(inner)` writing into the panel, `badges(items)`, `tree(nodes)`, `code(value, { language, title })`,
  `diff(value, { title })`, `sparkline(values, { title, unit })`, `bar(items, { title, unit })`,
  `callout(tone, value, { title })`, `link(url, text?)`, `actions(items)`.
- Live: `progress(label?, { total })` returns a handle with `update(value, label?)`, `done(label?)`, `fail(label?)`;
  `update(id, block)` re-sends a block under an id; `emit(block)` sends a raw block.
- Prompts: `confirm(message, { default, flag })`, `select(message, options, { default })`,
  `multiSelect(message, options, { default })`, `input(message, { default, placeholder })`, `password(message)`.
- Column helpers: `col.text(title, key?)`, `col.status(title, tones, key?)`, `col.number`, `col.bytes`, `col.duration`,
  `col.datetime`, `col.bool`, `col.link`, `col.code`, `col.tags`. Without a key, the key is the title in camelCase
  (`'Last run'` -> `lastRun`).
- Span helpers: `span(text, { tone, bold, ... })`, `icon(name)`.

The output object sends each block when it is written on `/execute/stream` and collects on the other paths. It
applies the downgrade itself when `version` is 1, so a command is written once.

Each server's demo gets a command `demo output` (aliases none) that writes one of every block with fixed data, so
the three servers can be compared byte for byte (`demo output --prompt` also asks one confirm).

## 7. Client (web-cli)

- Types in `@qodalis/cli-core` (`CliServerOutput` and friends, `CliServerCapabilities`).
- Renderer in `packages/cli/src/lib/server/` (one file per concern): rich text, typed cells, each block, live
  region, prompts, pager. Colors come from the theme through the writer; no raw ANSI from the server is trusted.
- Icons: Unicode glyphs with an ASCII fallback (`check` ✓ / `+`, `cross` ✗ / `x`, `warn` ⚠ / `!`, `dot` ● / `*`,
  `arrow` → / `->` ...) chosen by an engine option, Unicode by default.
- Wide tables: on a terminal of 60 columns or more, the widest text, code and link columns are cut with `…` (never
  below 12 characters) until the table fits. Under 60 columns, or when it still does not fit, the table is printed
  as cards (one block per row: the first column as the title, then `title: value` lines).
- `datetime`: relative with `Intl.RelativeTimeFormat` in the CLI's language; absolute under 60 columns is not
  needed (cards have room); a value older than 30 days shows the date.
- `actions`: one line `1 Restart · 2 Logs`. Each is clickable where the terminal supports command links. Right
  after the command ends, a line holding only that number runs the action; the offer ends with the next command.
- `rowCommands` without the pager: rows are numbered the same way when there are 20 rows or fewer.
- Pager (`interactive: true` on a table, interactive terminal): full screen; arrows and PgUp/PgDn move, `n`/`p`
  fetch the next/previous page by running the command again with `--skip` (not printed), `/` filters the loaded
  rows, `s` cycles the sort column, Enter runs the row's command, `q`/Esc leaves and prints the current page.
- Prompts as in section 3. Abort (Ctrl+C) during a prompt posts `cancelled` and aborts the request.
- Legacy `/execute` (a server without streaming) renders the same blocks without live updates or prompts.

## 8. Built-in commands

Moved to the output method in all three servers, same blocks and columns in each: `admin status`, `admin plugins`
(list, deps, updates), `admin restart` (confirm), `config`, `notifications`, `databases`, the jobs commands, the
users commands (`user`, `role`, `token`, `session` lists; destructive ones confirm with flag `yes`). `--json`
output of a command does not change. Text a v1 client sees may change in layout but keeps the same information.

## 9. Out of scope

A WebSocket execute channel, images, charts beyond sparkline and bar, server-driven full-screen apps.
