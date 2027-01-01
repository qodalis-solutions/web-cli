# @qodalis/cli-data-explorer

The terminal UI of the server's `data` command: a full-screen query console, rich tables and paging, write confirmation and file export for the server's data sources (SQL, MongoDB, Redis, Elasticsearch and custom providers) in the Qodalis CLI.

## What this plugin is

When the data explorer plugin is installed on a Qodalis CLI server, the server has a **`data` command** (`data sources`, `data query <source> <text>`, `data relations <source>`, ... each with `--json` that prints exactly what the REST route answers; writes ask for confirmation with exit code 2 and run with `--confirm <token>`). It runs from **any terminal connected to that server**, with or without this plugin: `data sources`, or `node:data sources` to name the server.

This plugin **extends that command**. It registers `data` in the browser and, for every operation the server command covers, runs the server command (`<server>:data <path> ... --json`, through the engine, with your server's authentication) and renders the answer itself. It adds only what a terminal UI adds:

- the interactive console (REPL) and the pickers (source, saved query);
- rich tables and paging, the masking tag and the restriction hint;
- the confirmation prompt: when the server command exits with code 2 and a confirmation, the plugin shows the statements and asks; on yes it runs the command again with `--confirm <token>`. `--yes` does the two calls without asking; a non-interactive run without `--yes` stops with exit code 2;
- `--file` and `--out` through the terminal's file system (the files plugin), `export` downloads, `relations --format mermaid|dot`;
- `use <source>` and the remembered default source, typed `--param name:type=value` parsing (passed on as the server command's own `--param`), `--raw`, `--output ndjson|csv`, `--fields`.

Options the server command does not know (`--source`, `--server`, `--output`, `--fields`, `--format` of `relations`, `--yes`, `--file`, `--out`, `--raw`) are handled in the plugin and never forwarded; the plugin's `--source <name>` is the server command's first argument. `--json` of the plugin is the server command's `--json` (which is the REST answer): one line, exit codes 0, 1 and 2.

**Without this plugin** nothing is needed: `data ...` is the plain server command (`data query main "select 1"`, `data query main "update ..." --confirm <token>`), with the server's own output. **With a server that has no `data` command** (older than this release): the plugin detects it from the server's command list and falls back to the REST routes it used before (table below), including its own guard for servers that do not preview writes. When the data explorer is not installed on the server at all it says so (`The data explorer is not installed on the server <name>.`). Large exports (the `\export` console command and `export` without `--stdout`/`--out`) still stream through the HTTP export route into a file; `export --stdout|--out` use the command (at most 10,000 rows).

With several connected servers `--server <name>` picks the server (otherwise the CLI's preferred one, as for any server command); `<name>:data ...` always runs the plain server command of that server.

[![npm version](https://img.shields.io/npm/v/@qodalis/cli-data-explorer.svg)](https://www.npmjs.com/package/@qodalis/cli-data-explorer)
[![license](https://img.shields.io/npm/l/@qodalis/cli-data-explorer.svg)](https://github.com/qodalis-solutions/web-cli/blob/main/LICENSE)

## Install

```bash
npm install @qodalis/cli-data-explorer
```

Or install it at runtime in a running terminal:

```bash
pkg add data-explorer
```

## Usage

Register `dataExplorerModule` with your terminal.

```typescript
import { dataExplorerModule } from '@qodalis/cli-data-explorer';

// Angular (template)
// <cli [modules]="[dataExplorerModule]"></cli>

// Angular (DI, NgModule or application providers)
providers: [resolveCliModuleProvider(dataExplorerModule)];

// React
<Cli modules={[dataExplorerModule]} />

// Vue
<Cli :modules="[dataExplorerModule]" />

// Vanilla TypeScript (CliEngine from @qodalis/cli)
engine.registerModule(dataExplorerModule);
```

## One syntax, with or without the plugin

Type the server's form: `data <command> <source> <rest...>` (`data query main "select 1"`, `data browse main orders`, `data describe main orders`, `data relations main`). The same line runs on the server with no plugin installed. On top of it the plugin adds `--source <name>` and a default source (`data use <name>`, `data use --clear`), with which the source word may be left out (`data describe orders`). One rule decides, the same for every command that takes a source first (`schema`, `objects`, `describe`, `count`, `browse`, `query`, `explain`, `export`, `relations`, `access`):

1. `--source <name>` given: it is the source; every word after the command is the rest (even a word that is also a source name).
2. Else, if the first word is the name of a source of the server (the list is read from the server for the command), it is the source and the words after it are the rest.
3. Else all words are the rest and the source is the default one (`data use`), or the only source of the server; with several sources and none chosen, a person at the prompt is asked and a script fails with `source_required` (exit status 2, `available` lists the sources).

So a word that is both an object and a source name is read as the source (write `--source` to mean the object). `saved ...` has no source word (as on the server): `--source` is its option. `saved update` takes `--expected-version <n>` (`--version <n>` works too).

## Server requirement

The plugin works with a Qodalis CLI server (Node `@qodalis/server-node`, .NET or Python) that has the data explorer plugin and at least one provider registered (SQL, MongoDB, Redis, Elasticsearch, ...). Add the server to the CLI options:

```typescript
const options: CliOptions = {
    servers: [{ name: 'node', url: 'http://localhost:8047' }],
};
```

On a server that has the `data` command the plugin does not call these routes (except the export download); on one without it, it sends the server's auth headers with every call to `/api/qd/data-explorer`:

| Route | Used for |
|---|---|
| `GET /sources` | the sources, their `kind`, `terms`, `capabilities` and `masking` (`strict`, `results` or `off`, sent only for a source with mask or drop rules: `sources` shows it next to the access as `masked (strict)`, `masked (results only)` or `masking off`, `use` and the REPL banner mention it once, `--json` passes it through) (`sources`, and every command that picks a source) |
| `POST /execute` | running a query (`requestId`, `statement`, `confirmWrites`, `confirmationToken`): `query`, `saved run` |
| `GET /schema` | `\schema` on an older server |
| `GET /objects`, `GET /objects/describe` | `\objects`, `\describe`, `\schema`; `objects`, `describe` |
| `POST /objects/browse`, `POST /objects/count` | `\browse`, `\count`; `browse`, `count` |
| `POST /explain` | `\explain`; `explain` |
| `POST /cancel` | Ctrl+C while a call runs; `cancel` |
| `POST /export` | `\export`; `export` |
| `GET/POST /saved-queries`, `GET/PUT/DELETE /saved-queries/{id}` | `\saved`, `\save`, `\run`, `\unsave`; `saved ...` |

Only the first three exist on older servers; see [Older servers](#older-servers).

## Commands

`data` fetches the server's data sources, asks you to pick one (skipped when there is only one) and opens a full-screen query console. `data <command>` runs one operation and prints the result, for people and for programs: see [Automation](#automation). In a script, a pipe or `$(...)` the bare `data` does not open the console (it would wait for keys): it prints a hint and fails with status 1.

| Flag | Default | Description |
|---|---|---|
| `--server` | default server, else the first configured | Server name from `servers`, or a full `http(s)://` URL |

```bash
data
data --server=node
data --server=http://localhost:8046
```

### Writing queries

Queries can span several lines. Enter runs the query once it is complete:

- SQL sources: when it ends with `;`.
- Redis sources: always (single line).
- Elasticsearch sources: when braces are balanced, or there are none.
- MongoDB and other sources: when brackets, braces and parentheses are balanced.

```
data-explorer> SELECT * FROM users WHERE active = 1;
data-explorer> db.users.find({"age": {"$gt": 25}})
```

The query syntax itself (for example MongoDB's `db.<collection>.<operation>(...)`) is defined by the server's provider.

### Console commands

Type these on an empty line. They also work with `/` instead of `\`.

The nouns in the console (`3 collections`, `key`, `index`) are the source's `terms`. A command the source cannot honour (its `capabilities` say so) prints one line saying that the source does not support it, and `\help` marks it `(not supported by this source)`. Object and saved query names with spaces go in quotes: `\describe "order items"`.

| Command | Description |
|---|---|
| `\format <table\|json\|csv\|raw>` | Switch the output format (the source sets the initial one) |
| `\templates` | List the source's query templates |
| `\use <name>` | Show a template's query |
| `\schema [name]` | Show the schema, or one object (on a workbench server: `\objects` and `\describe`) |
| `\objects [filter]` | List the tables, collections, keys or indices, 50 per page (`n` next, `p` previous, `q` stop) |
| `\describe <object>` | Fields (type, key, nullable, default, masked), then indexes, references and properties |
| `\browse <object> [sort <field> [desc]]` | Page through the object in the current output format ("page 2 of 7", or next/previous for cursor sources) |
| `\count <object>` | The number of rows, documents or items ("about" when the server estimated) |
| `\explain [query]` | The plan of the query after it, or of the last query run; a tree is indented, a text plan printed as it is |
| `\saved [filter]` | List the saved queries of this source (name, shared mark, owner) |
| `\save <name>` | Save the last query, private to you (quote names with spaces) |
| `\run <name>` | Run a saved query; one with parameters, or a write on a writable source, is loaded into the prompt instead |
| `\unsave <name>` | Delete a saved query after a y/N question |
| `\export <csv\|json\|ndjson> [file]` | Export the last query's rows from the server and save the file |
| `\history` | Search the query history (a multi-line query is listed on one line; the choice goes to the prompt as written) |
| `\clear` | Clear the screen |
| `\help` | Show all commands |
| `\quit`, `\q` | Exit the console |

### Keys

| Key | Action |
|---|---|
| Enter | Run the query when complete, otherwise start a new line |
| Up / Down | Move between lines; on the first line, browse history |
| Left / Right, Home / End (Ctrl+A / Ctrl+E) | Move the cursor |
| Ctrl+L | Clear the screen |
| Ctrl+C | While a query or another server call runs: cancel it (see below); otherwise discard the current query, and on an empty prompt exit |
| `n` / Space / Right, `p` / Left, `q` / Escape / Enter | In paging mode (`\objects`, `\browse`, `\saved`): next page, previous page, stop |
| `y` | Answer "yes" to a question (`Run? (y/N)`, `\unsave`); any other key is "no" |
| Escape | Exit |

History keeps the last 50 queries per data source in the CLI state.

### Cancelling a query

Ctrl+C while a query runs aborts the request and tells the server to stop the run (`/cancel` with the request id the plugin sent). The console prints `Cancelled` when the source stops the query on the database (`capabilities.cancel` is `database`), and `Stopped waiting; the query may still be running on the source` when the server only stops waiting (`request`, or an older server). It then returns to the prompt: it never exits the console.

### Writes

On a writable source the plugin sends `confirmWrites: true`. When the query changes data the server answers with a token and the statements and, where it can tell, "about N rows"; the console shows them and asks `Run? (y/N)`. `y` sends the same query with `confirmationToken`, anything else runs nothing.

### Several result sets

A batch (several statements) prints its result sets one after another, each preceded by a dim line with its statement and followed by its row count; the server's messages ("3 rows affected") come after them. A single result set ends with its own row count only; the server's total (`N rows`) is shown only when several sets were drawn, and one row reads `1 row`. A statement that failed prints `✕ Failed: <first line>`, the ones after it `✕ Not run: <first line>`. Binary values show as `<binary 4.2 KB>`, nested values as compact JSON cut to the column width. Two columns with the same name (`SELECT a.id, b.id`) are both kept in the table and csv formats; the json format then writes `{ "columns": [...], "rows": [...] }` so nothing is lost.

### Export

`\export csv|json|ndjson [file name]` asks the server for the last query's rows (`POST /export`, read with a cursor up to the source's limit) and hands the file to the CLI's file transfer service (`downloadToBrowser`, a download in a browser; the Files plugin and the Electron host provide their own). It prints how many rows it received and, when that equals the server's `X-Qd-Export-Max-Rows`, says that the export reached the limit and there may be more. A refusal (a JSON body with `success: false`) is shown as an error and nothing is saved.

### Server text

Everything a server sends (object names, values, messages, plan labels) is shown with control characters removed, so a value in a database cannot move the cursor or rewrite the screen.

### Older servers

A server without `capabilities` in `GET /sources` keeps today's features: queries, `\schema` (the `/schema` route), `\format`, templates and history. The new commands answer `... is not supported by this server (it is older than this plugin).` without calling a route; a route that answers 404 gets the same line. Queries still send `requestId` and `confirmWrites`, which an older server ignores, so Ctrl+C there only stops waiting.

## Automation

Every operation of the server's data explorer API is a command that can run **without a person**: no prompt is ever shown unless a person typed the line at the prompt and the output is plain text, every value a prompt would collect has an option, the output can be only data, and the exit status says whether it worked. A later AI plugin, a script (`sh`) or another plugin can drive the data explorer with these commands alone.

```bash
data sources --json
data query main "SELECT id, name FROM users WHERE id > @min" --param min:number=10 --json
data saved run "daily report" --json | jq .rows
```

### The contract in one page

- **Machine output.** `--json` (or `--output json`) prints exactly one line of JSON and nothing else: no colours, spinners, progress bars, banners or hints. For `sources`, `objects`, `describe`, `count`, `browse`, `query`, `explain`, `saved list|show|save|update` and `saved run` that line is the server's answer as the server sent it: the text of the response, written out untouched, so a 64-bit integer or a decimal is the string the server sent (`columnTypes` names it) and no number is parsed and written again. Only characters a terminal could act on (U+007F-U+009F, U+2028/9 and the bidirectional overrides) are written as `\uXXXX`, which leaves the JSON the same. The exceptions are answers this plugin builds or cuts after the server answered: `--all` (several pages in one answer), `--fields` and `--max-rows`; those are written again from the parsed values. `--output ndjson` prints one JSON value per line (the rows of a result set as objects, or the items of a list; two columns with one name become `id` and `id_2` as in the server's exports). `--output csv` prints the rows as CSV (`query`, `browse`, `saved run`). `--output table` is the default, for people.
- **Failure.** In `json`, `ndjson` and `csv` modes a failure is one JSON line on the same output: `{ "success": false, "error": "...", "errorCode": "..." }` (plus `confirmation`, `current`, `available` or `matches` where the code has more to say; when the server's own answer says `success: false`, as `/execute` does for a refusal, it is printed as the server sent it, with its `results`, `messages` and `columns`). People get the message on the error output and, for some codes, a hint.
- **Exit status.** `0` success, `1` failure, `2` the command needs a confirmation it was not given (`errorCode: "confirmation_required"`, pass `--yes`). `&&` and `||` work on it, and `$?`.
- **What a caller gets back.** The parsed answer (the same object as the JSON line) is set with `context.process.output(...)`, so a command later in a pipe (`data query ... | other`) receives it as `command.data`; after `await context.executor.executeCommand(line, context)` a plugin reads `context.process.data` and `context.process.exitCode`, and `await context.executor.capture(line, context)` returns the JSON text. A line run this way is not interactive, so nothing is ever asked.
- **Build the line with `quoteShellWord`** (from `@qodalis/cli-core`): `` `data query ${quoteShellWord(sql)} --json` ``. A query with quotes, newlines, `$`, `{}`, `|`, `>` or backslashes then arrives exactly as written (the CLI's line parser splits on `|`, `>`, `;`, `&&` and expands `$VAR`, `$(...)` and `{a,b}` outside single quotes). A very long or awkward text can also come from `--file <path>` (virtual file system, files plugin) or be piped in (`cmd | data query`: a string, or an object with a `query` field).
- **Source.** `--source <name>` on every command that needs one; else the one `data use <name>` remembered for this server (kept in the CLI state, `use --clear` forgets it); else the only source of the server. With several and none chosen a script fails with `source_required` (`available` lists the names) and a person at the prompt is asked to pick. `--server <name|url>` picks the server (default: the CLI's default server).
- **Older servers and sources.** Each command checks the source's `capabilities` first and a server answering 404 for a route: both give `errorCode: "not_supported"` ("... is not supported by the source 'x'" / "... by this server (it is older than this plugin)") without a confusing failure. A source with `canExport: false` refuses `--output json|ndjson|csv` and `export` on rows (`forbidden`); the table still works.

### Language

Commands, options, sub-command descriptions and messages are translated into the ten language packs (`cli.data.*` keys); `errorCode`, option names and values never are. `help` and the `error` text of a failure follow the current language. A program that wants English whatever the language asks `registry.describe({ locale: 'en' })` (or `help data --json` with the CLI in English). `--file` and `--out` use core's `ICliFileSystem` (`getFileSystem(context)`), so they need a file system provider such as the files plugin and fail with `files_unavailable` without one.

### Command reference

Options common to every command: `--server <name|url>`, `--source`/`-s <name>`, `--output`/`-o json|ndjson|table|csv`, `--json`. Names of tables, collections, keys and saved queries may contain spaces: quote them or write them as several words (`describe order items`). Unknown options are an error (`usage`), not ignored.

| Command | Options | Answer (`--json`) |
|---|---|---|
| `sources [name]` | | the sources (kind, terms, capabilities, `maxRows`, `canExport`), or the one named |
| `use [name]` | `--clear` | `{ success, server, source }`: the remembered source (null when none) |
| `schema [object]` | | the schema as the server sends it (`{ source, tables: [{ name, type, columns }] }`), or the one table named; the route every server has |
| `objects [filter]` (`ls`) | `--q`/`--filter <text>`, `--namespace <schema>`, `--page <n>`, `--size <1-100>`, `--cursor <c>`, `--all`, `--max-rows <n>` | `{ source, items: [{ name, namespace?, label, type, subtype?, rows? }], total? , nextCursor? }`; with `--all` `{ source, items, total, nextCursor?, capped }` |
| `describe <object>` (`desc`) | | `{ source, object, fields, indexes, references, properties, sample? }` |
| `count <object>` | | `{ source, object, count, estimated }` |
| `browse <object>` | `--page`, `--size <1-200>`, `--cursor`, `--sort <field>[:desc]`, `--fields <a,b>`, `--all`, `--max-rows`, `--request-id` | `{ success, source, columns, columnTypes, rows, rowCount, truncated, executionTime, page?, size, total?, nextCursor? }`; with `--all` also `pages` and `capped` |
| `query [text]` (`run`, `exec`) | `--file`/`-f <path>`, `--param`/`-p <name[:type]=value>` (repeat), `--params <json>`, `--statement <all\|n>`, `--request-id <id>`, `--yes`/`-y`, `--max-rows <n>`, `--raw` | the execute answer: `success, source, language, executionTime, columns, columnTypes?, rows, rowCount, truncated, error, errorCode?, results?, messages?, affectedRows?, confirmation?` |
| `explain [text]` | `--file`, `--param`, `--params`, `--request-id` | `{ source, format: "tree"\|"text", plan?, text?, raw }` |
| `cancel <requestId>` | | `{ success, requestId, cancelled }`; an unknown id is `unknown_request` |
| `export [text]` | `--file`, `--param`, `--params`, `--request-id`, `--object <name>`, `--format csv\|json\|ndjson` (default json), `--out <path>`, `--stdout` | `{ success, format, rows, maxRows?, limitReached, out \| download \| content }` |
| `relations` (`diagram`) | `--namespace <schema>`, `--q`/`--filter <text>`, `--limit <1-500>` (default 200), `--format table\|mermaid\|dot` | `{ source, truncated, total?, objects: [{ name, namespace?, label, type, fields: [{ name, type, key?, nullable? }], moreFields? }], relations: [{ name?, from: { object, fields }, to: { object, fields }, onDelete?, onUpdate? }] }`; `--output ndjson` prints one relation per line |
| `access` | `--q`/`--filter <text>`, `--page <n>`, `--size <1-100>` (default 50), `--refresh` | `{ source, account, roles?, server, readOnlySource, summary: { read, write, ddl, admin }, objects: { items: [{ object, namespace?, privileges }], total }, grants?, grantsHidden?, notes }`; `--output ndjson` prints one object row per line |
| `saved [list] [filter]` | `--source`, `--scope mine\|shared\|all`, `--q <text>`, `--page`, `--size <1-100>`, `--all`, `--max-rows` | `{ items: [saved query], total }`; with `--all` also `capped` |
| `saved show <name\|id>` | | the saved query `{ id, name, description, source, language, query, parameters?, shared, ownerId, ownerName, createdAt, updatedAt, version }` |
| `saved save <name> [text]` | `--file`, `--param`, `--params`, `--description`/`-d`, `--shared`, `--any-source` + `--language <l>` | the created saved query |
| `saved update <name\|id> [text]` | `--file`, `--param`, `--params`, `--name`, `--description`, `--shared`/`--no-shared`, `--clear-params`, `--version <n>` | the updated saved query |
| `saved delete <name\|id>` | `--yes` | `{ success, id, name, deleted }` |
| `saved run <name\|id>` | `--param`, `--params`, `--request-id`, `--statement`, `--yes`, `--max-rows`, `--raw` | the execute answer |

Notes:

- **Parameters.** `--param name=value` is text; `name:number=5`, `name:integer=…`, `name:decimal=…`, `name:bool=true`, `name:date=…`, `name:datetime=…`, `name:null`, `name:json=[1,2]` are typed: the typed form also sends `parameterTypes: { name: type }`, and a number a double cannot hold (an integer beyond 2^53, a decimal with more than 15 significant digits) travels as its text typed `integer` or `decimal`, so `id:number=9007199254740993` keeps every digit (`decimal` always travels as text, keeping its scale; untyped `name=value` is text and sends no type); the server's `invalid_parameter` is reported with exit status 1, naming the parameter. `--params '{"id":5}'` gives an object; `--param` wins for the same name; `saved run` merges both over the saved parameters. The server binds `@name` in SQL (a missing one is `missing_parameter`).
- **Paging.** `page` sources (`capabilities.browse: "page"`) use `--page` and `--size`, default page 1 size 50; `cursor` sources (Redis) use `--cursor` with the `nextCursor` of the previous answer, which is kept as the exact text (a 64-bit cursor included). `--all` follows every page or cursor until the end or until `--max-rows` items or rows (default 10,000, at most 1,000,000), and says `capped: true` (with `nextCursor` where the server has one) when it stopped early. `--max-rows` on `query` and `saved run` keeps the first rows of each result set in the answer (`truncated: true`), after the server answered; the server's own cap is the source's `maxRows`.
- **`--fields`** keeps only those fields of a `browse` answer. The API has no such parameter, so it is applied here after the server answered; a field that is not in the answer is `unknown_field` (`available` lists them).
- **Several statements.** `--statement all` (default) or `--statement 1` runs one statement of the text. Several result sets come back in `results` (and `messages`); `--output ndjson` needs one result set, `--output csv` prints each set, separated by an empty line.
- **Confirmation of writes.** Through the server's `data` command the server answers a write with exit 2 and a token (nothing is sent but the command line, and the second call is the same line with `--confirm=<token>`); on the REST fallback (a server without `data`) the first call carries `confirmWrites: true`. When the query changes data the server does not run it: it answers `confirmation_required` with `confirmation.token` and `confirmation.statements` (`statement`, `kind`, `object?`, `estimatedRows?`). At the prompt (output not machine) a person is shown the statements and asked `Run? (y/N)`; a script stops with exit status `2` and prints the details (`--json`: the server's answer, token included) and nothing has run. With `--yes` (or after the person says yes) the command sends the request again, identical in source, text and parameters, with `confirmationToken: "<token>"`; `confirmed: true` alone is refused by the server, a token is single use and expires after 5 minutes, and a token the server no longer accepts is reported (exit status `2`), never retried in a loop. `saved run` goes through the same flow; `saved delete` asks the same way (`confirmation_required` without `--yes`).
- **Older servers do not preview writes.** A server whose sources carry no `capabilities` ignores `confirmWrites`, so a `DELETE` would run at once. For those the plugin protects the person itself, before anything is sent: a query that is not clearly a read for the source's language needs `--yes` (or the person's answer at the prompt), else it stops with exit status `2` and a message that says this server does not preview writes. The check is deliberately small and strict (`SELECT`, `SHOW`, `DESCRIBE`, `VALUES` and `EXPLAIN` without `ANALYZE` for SQL; Redis read commands; a MongoDB filter or pipeline without write keys such as `$out`, `delete`, `update`; an Elasticsearch search; a GraphQL `query`): anything else counts as a write, so the worst a wrong answer does is ask for `--yes`. A read that calls a function with side effects cannot be told from a plain read; only a server can. `explain` and `export` are refused on such a server.
- **Saved queries are found by id or by exact name.** The same-case name first, then any case. `delete`, `update` and `run` never act on a name that only contains the text: several exact names (`ambiguous`) or none (`not_found`, listing similar names) is an error that lists the candidates; `show` also acts only on an exact match and offers the similar names.
- **CSV and spreadsheets.** `--output csv` puts a leading `'` before text that starts with `=`, `+`, `-`, `@`, a tab or a carriage return (a spreadsheet would run it as a formula), as the server's export does; numbers stay as they are. `--raw` (on `query`, `browse` and `saved run`) writes the cells untouched.
- **Cancel.** Ctrl+C aborts the request and sends `POST /cancel` with the run's request id; the command fails with `cancelled`. Give a run its own id with `--request-id <id>` (default: a new UUID) to stop it from elsewhere with `data cancel <id>`.
- **Export.** The server streams the rows (`POST /export`, its row limit applies: `limitReached` says the count equals `X-Qd-Export-Max-Rows`). `--out <path>` writes the file to the CLI's virtual file system (files plugin), `--stdout` prints the data (with `--json` it is wrapped: `{ ..., content }`), otherwise the host downloads it (`downloadToBrowser`). `--object <name>` exports a whole table, collection, key or index. A refusal the server answers as JSON (for example a query that is not a read: `not_supported`) is a failure, never a file.
- **Update.** `saved update` reads the query, changes only what you pass and writes it back at the version it read (or the one in `--expected-version`, `--version` works too); another change in between is `version_conflict` with `current` (the stored query).
- **Relations and diagrams.** `relations` lists the foreign keys between the objects of a relational source (`capabilities.relations`; not MongoDB, Redis or Elasticsearch). People get a table (`from`, `to`, `rule`) and a count line (`12 tables, 9 relations`, or `first 200 of 1,200 tables, 9 relations` when the server cut the list at `--limit`; a server that sends no `total` says `first 200 tables (there are more)`). `--format mermaid` prints a Mermaid `erDiagram` (key fields and the fields relations use, names with spaces or dots quoted) and `--format dot` a Graphviz graph, both plain text to paste into a document or a prompt; `--json` prints the server's answer untouched and refuses `--format`.
- **Access.** `access` shows who the source connects as and what that account may do (`capabilities.access`): account, roles, server, the four summary values (`read`, `write`, `ddl`, `admin`), the two layers (the source's own read-only setting versus the account's rights), notes, the per-object privileges (paged, `--q`) and the raw grants. Roles and grants need `data:manage` on the server: when they were left out the answer has `grantsHidden: true` and the command says so (an older server sends no such field and the line is then not shown). The server keeps the answer 60 seconds per source; `--refresh` reads again.

### Error codes

| `errorCode` | Meaning |
|---|---|
| `usage` | wrong or missing option or value (nothing was sent) |
| `no_server`, `unknown_server` | no server configured / `--server` names none |
| `connection_failed` | the server could not be reached |
| `unauthorized` (401) | not signed in |
| `forbidden` (403) | missing permission, or the source does not allow exports |
| `rate_limited` (429) | too many queries |
| `not_supported` | the source, or the server (older than this plugin), cannot do it |
| `no_sources`, `unknown_source`, `source_required` | the server has none / the name is unknown / several and none chosen (`available`) |
| `unknown_object`, `unknown_field`, `unknown_request`, `not_found`, `ambiguous` | an object, a field of `--fields`, a request id, a saved query that does not exist / a name that matches several (`matches`) |
| `read_only`, `object_not_allowed`, `masked_column` | the source refuses the query (for the last two the CLI adds one hint line: the source restricts what may be read, rewrite the query more simply or ask an administrator; `--json` stays the server's answer) |
| `single_statement`, `query_too_long`, `missing_parameter` | the query is not acceptable as given |
| `confirmation_required` | the query writes and needs `--yes` (exit status 2) |
| `declined` | the person at the prompt said no |
| `duplicate_request` (409) | a run with that `--request-id` is still going |
| `timeout`, `cancelled` | the run was stopped by the server's limit / by Ctrl+C or `cancel` |
| `version_conflict` (409) | the saved query changed; `current` holds it |
| `files_unavailable`, `file_not_found`, `file_error` | `--file`, `--out` need the files plugin / the file does not exist / it could not be written |
| `bad_request`, `conflict`, `server_error`, `failed` | other HTTP answers (400, 409, 5xx) |

### Examples

```bash
# SQL
data query shop "SELECT id, name FROM customers WHERE country = @c ORDER BY id" --param c=Romania --json
data query shop "UPDATE customers SET plan = 'pro' WHERE id = @id" --param id:number=7 --yes --json
data browse shop orders --sort created:desc --size 20 --json
data explain shop "SELECT * FROM orders WHERE customer_id = 7" --json

# MongoDB (the text goes through untouched, newlines and quotes included)
data query 'db.customers.find({ "address.city": { "$in": ["Oslo", "Riga"] } }).limit(5)' --source docs --json
data count docs orders --json
data export docs --object customers --format ndjson --stdout

# Redis (cursor paging: keep the nextCursor text as it is)
data objects cache --size 100 --json          # { items, nextCursor }
data objects cache --cursor 18446744073709551615 --json
data objects cache --all --max-rows 5000 --json
data query cache "HGETALL user:1" --json

# Elasticsearch
data query 'GET products/_search
{ "query": { "match": { "name": "tool" } }, "size": 5 }' --source search --json
data describe search products --json

# Relations and access
data relations shop --format mermaid      # paste into a document or a prompt
data relations shop --namespace sales --json
data access shop --json

# Saved queries
data saved save "active users" "SELECT * FROM users WHERE active = 1" --source shop --description "who can log in" --json
data saved run "active users" --json
data saved update "active users" --description "logged in last 30 days" --version 1 --json
data saved delete "active users" --yes --json

# From another plugin
const line = `data query shop ${quoteShellWord(sql)}  --json`;
await context.executor.executeCommand(line, context);
const answer = context.process.data;          // parsed answer, or the failure object
const ok = context.process.exitCode === 0;    // 2: needs --yes
```

## Documentation

https://cli.qodalis.com/docs/plugins/data-explorer

## License

MIT
