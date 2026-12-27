# Data explorer workbench: design

Date: 2026-12-26. Issue: qodalis-console#79. Status: draft, not committed.

## Intent

The data explorer page "feels like a query box with a table under it". It should work like a database client:
several queries open at once, data browsed without writing a query, history and saved queries, a real result
grid, an editor for every source, usable on a phone.

It must work for **every data kind**, not only relational databases: SQL (SQLite, PostgreSQL, MySQL, SQL
Server), MongoDB, Redis, Elasticsearch, and providers other people write. The page never asks "is this SQL?"
to decide what to show; it asks the source what it can do.

Everything ships as **one release**, on the branch `feature/data-explorer` in every repo (worktrees
`wt-dx-*`), **branched from `develop`** so it can be released without the flows work, not committed until
asked, and run locally first.

### Independence from `feature/flows`

Flows is unreleased and other sessions work in its worktrees; this work never touches `wt-flows-*`. Two
things flows has are rebuilt here in a shape that makes the later rebase (whichever branch merges second) a
matter of taking the richer file:

- **The kit's `CodeEditor`.** `develop` has only `SqlEditor`. This branch adds
  `kit/src/components/code/CodeEditor.tsx` with the languages `sql`, `mongo`, `redis`, `http` and `text`
  (flows' one has `yaml` and `json` with lint and schema completion, which this branch does not need). Its
  props are a subset of the flows editor widened the same way; that widened flows version is kept at
  `.superpowers/sdd/2026-12-26-data-explorer-workbench/k1-reference/` as the merge resolution.
- **The schema cache.** `develop` reads a source's schema directly. This branch adds `registry.schemaOf(entry)`
  with the same name and result as on flows, without the cache or the `refresh` parameter.

## Goals

- One provider contract, the same in Node, Python and .NET, in which a source describes its objects and
  capabilities, and the server offers structured operations (list, describe, browse, count, explain, cancel,
  export) next to free-text queries.
- The Console page rebuilt on that contract: panes, query tabs, object tree, history, saved queries, result
  grid, charts, plan view.
- The web CLI plugin `@qodalis/cli-data-explorer` uses the same operations.
- The server's MCP tools expose the same operations.
- A new Console keeps working against an older server, and an older Console and CLI plugin keep working
  against a new server.

## Non-goals

- Editing rows in the grid.
- Paging an arbitrary query on the server (see Results).
- Server-side query history (the audit log already records every query).
- XLSX export. CSV, JSON and NDJSON only.
- Reordering grid columns by dragging; a virtualized grid (see Results).
- Pooling connections.
- Version bumps, changelog version sections and release: they belong to the flows release checklist.

## Anti-goals

- A SQL-shaped page with special cases bolted on for the other kinds.
- A button the source cannot honour. What a source does not support is not shown.
- The three servers answering the same request differently.
- A "cancel" that only stops waiting, presented as if it stopped the query.

## Constraints found in the code

- Providers have two methods today (`execute`, `getSchema`). Results hold one result set, rows are capped
  after a full fetch, nothing is paged, no provider honours the abort signal, the HTTP route passes none.
- The read-only check allows one statement and treats `SET` and `PRAGMA` as writes, so explain, indexes and
  foreign keys cannot be sent as user queries: they must be provider code.
- Every route under `/api/qcli/data-explorer` requires `data:query`, any method, in all three auth gates.
- No generic per-user store exists. Reports and jobs each own a store interface with memory, file or
  database implementations.
- In .NET the data explorer engine (executor, policy, registry, controller) is in the core. In Node and
  Python it is all in the `data-explorer` plugin package and the core only wires it
  (`create-cli-server.ts:973-1030`). The new operations, routes and the running-request map go where the
  engine is.
- A Console module ships exactly `extension.js` and `extension.css`; no web workers (CSP); colours only from
  theme tokens; every text in 11 languages (a test enforces it); every list paginated.
- The kit has `CodeEditor` (YAML, JSON), `SqlEditor`, `DataTable`, `Modal`, `ConfirmDialog`, `DropdownMenu`,
  `Chart`, `Pagination`, forms. It has no split panes, tree, side panel, tabs export, clipboard, download or
  shortcut helpers.

## Defects found on the way, fixed in this work

1. **Node Mongo provider runs query arguments as JavaScript** (`Function(...)`,
   `mongo-data-explorer-provider.ts:228`, released). Replaced by a strict parser (see Mongo query grammar).
2. Mongo `aggregate` and `distinct` read without a bound (all servers); SQL providers read everything before
   the cap; Elasticsearch never sets `truncated`.
3. Redis schema lists Redis *types* as tables, so `allowedObjects` key patterns empty the schema.
4. Policy and providers disagree: Mongo `getCollection('x')`, dotted names, `estimatedDocumentCount`; Redis
   read commands the provider refuses; `.NET` lacks Mongo `distinct`.
5. .NET PostgreSQL and SQL Server schemas never report primary keys; Node SQL Server reports identity as
   primary key; PostgreSQL lists only `public`, SQL Server only `dbo`.
6. .NET Elasticsearch never checks the HTTP status.
7. Node `data-explorer-sql` accepts `type: 'postgres' | 'mysql'` but always opens SQLite. Such a source is
   now skipped with a warning in the log that names the right plugin (the server still starts), and the
   types leave the plugin's settings form.
8. SQLite blocks the event loop in Node and Python, so its timeout cannot fire.
9. Result shapes differ between servers (Redis and Elasticsearch column names, Mongo type names, table
   `type` values, the "changes" row). The contract below fixes one shape; shared test vectors pin it.

## Approaches

**A. Structured operations in the provider contract (chosen).** A source declares a kind, the names of its
things and its capabilities. Providers implement optional methods (`listObjects`, `describeObject`,
`browseObject`, `countObject`, `explain`). The executor runs them through the same policy as queries. The
Console, the CLI plugin and MCP all call the same routes.
Cost: the largest server change, in three servers and seven providers.
Why: it is the only one in which a new data kind needs no change in the Console, the policy stays on the
server, and paging and bounds are pushed down to the database.

**B. The Console writes query text per kind** (`SELECT ... LIMIT`, `db.x.find()`, `SCAN`, `_search`).
Cheapest on the server. Rejected: the page becomes a list of special cases, every other client repeats them,
the read-only check refuses `PRAGMA` and `SET SHOWPLAN`, Redis and Mongo cannot be paged through today's
query text, and a provider someone else writes gets nothing.

**C. A (provider methods) only for SQL, B for the rest.** Rejected: it is the anti-goal.

## The contract

Names below are the JSON (camelCase) form. Python uses snake_case in code and the same JSON on the wire.
All additions are optional for a provider; a provider that implements nothing new keeps working.

### Source

`GET /sources` items gain:

```
kind: 'relational' | 'document' | 'keyvalue' | 'search' | 'other'
terms: { object: 'table' | 'collection' | 'key' | 'index' | 'object',
         field:  'column' | 'field',
         namespace?: 'schema' | 'database' }     // what the tree calls things; the Console translates
capabilities: {
  objects: boolean,                // listObjects
  describe: boolean,               // describeObject
  browse: false | 'page' | 'cursor',
  browseSort: boolean,             // browse accepts one sort field
  count: boolean,
  explain: boolean,
  cancel: 'database' | 'request',  // 'database': the running query is stopped on the database
                                   // 'request': the server stops waiting; the database may finish it
  multipleResults: boolean,
  parameters: boolean,
  export: boolean,                 // the caller may export (replaces `canExport`, which stays; `exportPermissions` is enforced by the route)
  savedQueries: boolean,           // the server has the store
  manageSavedQueries: boolean      // the caller may write shared ones
}
maxRows: number
```

`language`, `dialect`, `readOnly`, `canExport`, `templates`, `parameters` stay. A source without
`capabilities` is an older server: the Console then shows today's features only (query, legacy schema).

Defaults by provider:

| Provider | kind | object / field / namespace | browse | sort | count | explain | cancel | several results |
|---|---|---|---|---|---|---|---|---|
| SQLite | relational | table / column / - | page | yes | yes | yes | database (Node: request) | yes |
| PostgreSQL | relational | table / column / schema | page | yes | yes | yes | database | yes |
| MySQL | relational | table / column / - | page | yes | yes | yes | database | yes |
| SQL Server | relational | table / column / schema | page | yes | yes | yes | database | yes |
| MongoDB | document | collection / field / - | page | yes | yes | yes | database | no |
| Redis | keyvalue | key / field / - | cursor | no | yes | no | request | no |
| Elasticsearch | search | index / field / - | page | yes | yes | yes | request | no |

### Objects

`GET /objects?source=&namespace=&q=&page=&size=` (page sources) or `&cursor=&size=` (cursor sources).

```
{ source, items: DataObject[], total?: number, nextCursor?: string }
DataObject { name,            // as a query references it, unique in the source: "public.users", "users", "user:1"
             namespace?,      // "public"
             label,           // shown in the tree: "users"
             type,            // 'table' | 'view' | 'collection' | 'key' | 'index' | provider's own
             subtype?,        // Redis: 'hash' | 'list' | ...
             rows?: number }  // an estimate when it is free to get
```

- Page sources answer `{items, total}`. Cursor sources answer `{items, nextCursor}` and no total; the Console
  shows Previous and Next for them (it keeps the cursors it passed).
- Relational, document and search sources build this list from the cached schema (`schemaOf`). Redis runs
  `SCAN` with `MATCH` from `q` (`q` without `*` becomes `*q*`), `TYPE` per key.
- **Namespaces.** `DataExplorerSchemaTable` gains an optional `namespace`. PostgreSQL and SQL Server now
  list every schema the account sees except the system ones. A table of the default schema (`public`, `dbo`)
  keeps its bare `name` ("users"), so report models, completion, `fixNameCase` and existing `allowedObjects`
  patterns keep matching; a table of another schema is named `schema.table`. `allowedObjects` patterns are
  matched against both the bare and the qualified name.
- `allowedObjects` filters the list (Redis: the key patterns, now matched against keys).
- `GET /schema` stays as it is (the SQL editor's completion and older clients use it). For Redis it keeps
  answering the types, marked deprecated in the README.

### Describe

`GET /objects/describe?source=&object=`

```
{ source, object: DataObject,
  fields: [{ name, type, nullable?, key?: 'primary' | 'unique' | 'foreign', default?, references?: { object, field } }],
  indexes: [{ name, fields: string[], unique: boolean, primary: boolean, type? }],
  references: [{ name?, fields: string[], object, referencedFields: string[] }],   // foreign keys out
  properties: [{ name, value }],   // kind-specific facts: row estimate, size, TTL, encoding, shards, engine
  sample?: Result }                // up to 5 rows, column policy applied
```

Per kind: relational reads catalog tables in provider code; Mongo reads `listIndexes`, `collStats` and infers
fields from up to 20 sampled documents (union of keys, types joined with `|`); Redis answers type, TTL,
length, encoding and memory as `properties` and its value shape as `fields`; Elasticsearch flattens the
mapping, and puts aliases, shards, document count and store size in `properties`. `dropColumns` removes
fields; masked fields are listed with `masked: true` and masked in the sample.

### Browse and count

`POST /objects/browse { source, object, page?, size?, cursor?, sort?: { field, descending } }`
answers a `Result` (below) plus `{ page, size, total?, nextCursor? }`. Size 1..200, default 50.

- Relational: `SELECT <fields minus dropped> FROM <quoted object> ORDER BY <sort or primary key> LIMIT/OFFSET`
  (SQL Server `OFFSET ... FETCH`; a table without a key orders by its first column). `total` from the count.
- Mongo: `find().sort().skip().limit()`. Elasticsearch: `from`/`size` with `track_total_hits`; refused past
  10 000 with a message that says to query instead.
- Redis, cursor: the value of one key by its type: `HSCAN`, `SSCAN`, `ZSCAN` with the cursor, `LRANGE` by
  offset (the cursor is the offset), a string as one row, a stream by `XRANGE` from the cursor id.

`POST /objects/count { source, object }` answers `{ count, estimated: boolean }` (`COUNT(*)`,
`countDocuments`, `_count`; Redis: the length of the key's value).

### Execute

`POST /execute` request gains:

```
requestId?: string          // client-made (uuid); names the run for /cancel
statement?: 'all' | number  // which statement of a batch to run; default 'all'
parameterTypes?: Record<string, 'text' | 'integer' | 'decimal' | 'number' | 'boolean' | 'date' | 'datetime' | 'null' | 'json'>  // exact numbers: see below
confirmationToken?: string  // the token of a confirmation_required answer (a write runs only with it)
confirmWrites?, confirmed?  // deprecated and ignored: a request that sends only them is asked again
```

The response keeps every field of today (they describe the first result set) and gains:

```
results: ResultSet[]        // every result set, in order; one for a single statement
messages: string[]          // notices, "3 rows affected"
ResultSet { columns: string[] | null, columnTypes?: (string | null)[], rows, rowCount, truncated,
            affectedRows?: number, statement?: string, executionTime }
```

- **Several statements.** The policy's SQL tokenizer learns to record where each `;` outside strings and
  comments is, read with the source's dialect only (one reading, so the split and the check cannot
  disagree; a source without a dialect uses the standard reading). The executor splits the text into
  statements with it; each passes the policy on its own. Providers gain an optional
  `executeBatchAsync(context, statements: string[]) -> ResultSet[]` that runs them in order on **one
  connection**, inside the source's read-only transaction when it is read-only, stopping at the first
  failure (the results so far are returned with the error). A provider without it runs a single statement
  through `executeAsync` as today and answers a batch with `errorCode: 'single_statement'`
  (`capabilities.multipleResults` is false for it). At most 20 statements.
  SQL Server: the text is split on `;` only (T-SQL without `;` cannot be split without a real parser). A
  chunk that holds several statements is checked as a whole, as today, runs in the rolled-back transaction
  on a read-only source, and every one of its `recordsets` becomes a result set.
- **Row cap pushed down.** Providers stop reading at `maxRows + 1` (cursor or reader) instead of fetching
  everything. Mongo `aggregate` gets a `$limit`-free bounded cursor read, `distinct` is cut.
- **Column types.** Database type names where the driver gives them (`int4`, `varchar`, `datetime2`), else
  the JSON type of the first non-null value (`string`, `number`, `boolean`, `object`, `array`), `binary` for
  bytes. Binary values travel as `{ "$binary": <base64 of the first 4096 bytes>, "size": n }`.
- **One shape for all servers** (shared vectors): Redis columns lower case (`key`, `field`, `value`,
  `member`, `score`, `index`); Elasticsearch hits `_id`, `_index`, `_score` then the `_source` keys, any other
  response one `response` column; object `type` values lower case (`table`, `view`); a write answers no rows
  and `affectedRows`.

### Write confirmation

On a writable source, a request from a caller that is not trusted and that holds a write statement (by the policy
of its language) is not run on its first call. The answer is `success: false, errorCode: 'confirmation_required'` with
`confirmation: { statements: [{ statement, kind, object?, estimatedRows? }], token }`. `estimatedRows` is given for a
single-table SQL `UPDATE` or `DELETE` (`SELECT COUNT(*) FROM t WHERE ...` with the same WHERE and
parameters) and for Mongo `updateMany`/`deleteMany` (`countDocuments` of the filter); absent otherwise. The
client shows them and sends the request again with `confirmationToken`. The token is opaque (`v1.<expiry>.<nonce>.<HMAC-SHA256>`),
single use, valid 5 minutes, and bound to the caller (API token, else user, else address), the source, the exact statements and
the `parameters` and `parameterTypes`; an expired, used or foreign token, and `confirmed: true` alone, are answered with a fresh
`confirmation_required`. The key is made when the process starts unless the plugin setting `confirmationSecret` is set (several
copies of a server set the same one). A plugin that calls the data explorer service in process (reports, flows) is trusted and is
not asked. This replaced the first design of this section (`confirmWrites`, then `confirmed: true`), which the server did not
enforce. A statement that only assigns or declares the statement's own `@name` variables is as severe as its values; every other
`SET` is a write.

### Exact numbers

`parameterTypes` on `/execute`, `/explain` and `/export` names the type of a parameter. A string of type `integer`, `decimal` or
`number` is bound as an exact numeric (PostgreSQL `$n::int8` or `::numeric`, MySQL `CAST(? AS SIGNED)` or `DECIMAL(65,s)`, SQL Server
`CAST(@p AS bigint)` or `decimal(38,s)`, SQLite a 64-bit integer; Python binds native `int` and `Decimal`). A bad literal or a value the
database cannot hold is `invalid_parameter`.

Read-only sources keep refusing writes on the server (`read_only`); the Console shows a lock on the source
and the refusal as today. No second classifier in the browser.

### Explain

`POST /explain { source, query, parameters? }` answers

```
{ source, format: 'tree' | 'text', plan?: PlanNode, text?: string, raw: unknown }
PlanNode { label, detail?, cost?: number, rows?: number, properties?: [{ name, value }], children: PlanNode[] }
```

Never runs the statement (no `ANALYZE`). PostgreSQL `EXPLAIN (FORMAT JSON)`, MySQL `EXPLAIN FORMAT=JSON`,
SQLite `EXPLAIN QUERY PLAN` (rows with parent ids become the tree), SQL Server `SET SHOWPLAN_XML ON` in
provider code on its own batch (the XML's `RelOp` elements become nodes), Mongo `explain('queryPlanner')` of a
`find` or `aggregate`, Elasticsearch `_validate/query?explain=true` (`text`). The query passes the same
policy as an execute (objects, masked columns); a write statement is refused on a read-only source.

### Cancel

- The executor keeps running requests in a map `requestId -> { userId, abort }` (in the process, like the
  prompt streams). `POST /cancel { requestId }` aborts it: 204; 404 for an unknown id or another user's.
  A client that disconnects during `/execute`, `/explain`, `/objects/browse` or `/export` aborts it too.
- The execution context carries the signal in all three servers (Python: an `asyncio.Event` plus task
  cancellation; .NET: the token it has). Providers honour it:

| Provider | Node | Python | .NET |
|---|---|---|---|
| SQLite | `request` (see note) | a thread, `conn.interrupt()` | `sqlite3_interrupt(connection.Handle)` when the token fires |
| PostgreSQL | `pg_cancel_backend(pid)` on a second connection | asyncpg task cancel, then `pg_cancel_backend` | token (Npgsql) |
| MySQL | `KILL QUERY <threadId>` on a second connection | the same | token (MySqlConnector) |
| SQL Server | `request.cancel()` | `KILL <spid>` on a second connection | token (SqlClient) |
| MongoDB | `maxTimeMS` = timeout; `killOp` by comment on cancel | the same | token + `maxTimeMS` |
| Redis | abandon (`request`) | abandon | abandon |
| Elasticsearch | abort the HTTP request, `timeout` in the body | the same | the same |

  Note for Node SQLite: better-sqlite3 runs a statement as one synchronous native call that nothing can
  interrupt, so Node SQLite declares `cancel: 'request'` (the table of defaults above says `database` for
  Python and .NET only). Its queries move to a `worker_threads` worker so the server stays responsive and the
  timeout can fire; an abandoned worker ends when its statement does. This is the one place where the servers
  differ, and the capability tells the truth.
- **Several copies of the server.** The map is per process. The clients therefore always abort their own
  request first: the copy that runs the query sees the disconnect and aborts it, whichever copy that is.
  `/cancel` is sent as well, for proxies that hide a disconnect; a 404 from it is not an error. Documented as
  a limit: behind a proxy that buffers, with several copies, cancel may only stop waiting.
- A cancelled run answers `success: false, errorCode: 'cancelled'`; a timed out one `errorCode: 'timeout'`
  (new codes; the messages stay).

### Export

`POST /export { source, query?, parameters?, object?, format: 'csv' | 'json' | 'ndjson', requestId? }`
streams the rows as a download (`Content-Disposition`). It needs the source's `exportPermissions`, which the
server now enforces (403); the column policy applies; rows are read with a cursor up to the source's
`exportMaxRows` (new option, default 100 000). The limit is sent up front in the header
`X-Qcli-Export-Max-Rows` (browsers cannot read trailers). Each format has countable records (CSV by RFC
4180, one JSON array element, one NDJSON line), so a client that received exactly the limit says "the export
reached the limit of N rows; there may be more". Exporting an `object` reads it as browse does, without paging.
Audited as `data_export`.

### Saved queries

```
GET    /saved-queries?source=&q=&scope=mine|shared|all&page=&size=   -> { items, total }
POST   /saved-queries                { name, description?, source?, query, parameters?, shared }
PUT    /saved-queries/{id}           the same fields + version (409 when it changed)
DELETE /saved-queries/{id}
SavedQuery { id, name, description, source: string | null, language, query, parameters?, shared,
             ownerId, ownerName, createdAt, updatedAt, version }
```

- `source: null` is a query for any source of that `language`.
- A private query is seen and changed only by its owner. A shared one is seen by every caller who may use its
  source, and written (create, change, delete, share, unshare) only with the new permission **`data:manage`**.
- The three auth gates learn one rule: under `/api/qcli/data-explorer/saved-queries`, the route itself
  decides (the gate keeps requiring `data:query`; the controller checks `data:manage` for shared writes).
  `data:manage` is added to each permission catalog. On an open server everything is allowed and the owner is
  `anonymous`.
- Store: an interface `DataExplorerSavedQueryStore` with three implementations, as jobs has: memory, a JSON
  file in the data directory (the default when the server has one), and a database store on the databases
  plugin (Node, Python) or a new `data-explorer-efcore` package (.NET). Chosen like the reports store.
  Without a store `capabilities.savedQueries` is false and the Console keeps saved queries in the browser.

### Policy for the structured operations

One executor entry `runOperation(kind, source, object?, caller, run)` gives every operation the steps a query
gets, in this order: unknown source; the source's `requiredPermissions`; the rate limit (browse, count,
describe, explain and export count as one query each; listing objects does not); `allowedObjects` on the
object; the provider call under the timeout and signal; the row cap; the column policy; the audit entry
(`data_browse`, `data_count`, `data_describe`, `data_explain`, `data_export`, with the object). Operations
are reads by definition, so the read-only text check does not run.

### Mongo query grammar (all three servers, one parser each, shared vectors)

```
show collections | show dbs
db.<name>.<op>(<args>)[.sort(<doc>)][.skip(<n>)][.limit(<n>)]     only after find
db.getCollection('<name>').<op>(...)
```

`<name>` allows letters, digits, `_`, `-`, `.`. Arguments are **data, never code**: a relaxed JSON reader
that accepts unquoted keys, single-quoted strings, trailing commas, and the constructors `ObjectId("...")`,
`ISODate("...")`, `NumberLong(...)`, `NumberDecimal("...")` as values. Anything else is a parse error.
Operations: `find`, `findOne`, `aggregate`, `countDocuments`, `estimatedDocumentCount`, `distinct`, and the
writes that exist today. The policy and the providers accept exactly the same set.

## MCP

Tools added next to `data_sources`, `data_schema`, `data_query`, each requiring `data:query`:
`data_objects`, `data_describe`, `data_browse`, `data_count`, `data_explain`. They go through the executor.
`data_schema` reads through the schema cache like the route does.

## The Console page

### Layout

```
wide
+----------------------+---------------------------------------------------+
| [source v] badges    | [users x] [Query 2 * x] [orders x] [+]            |
| [search objects    ] +---------------------------------------------------+
| v public             | editor                                            |
|   > users       1.2k |                                                   |
|   > orders       18k | [Run] [Explain] [Format] [Save] ...   Ctrl+Enter  |
| > reporting          +===================== drag ========================+
|                      | [Results] [Messages] [Plan] [Chart]               |
| Saved | History      | grid ...                                          |
+----------------------+---------------------------------------------------+

phone:  [Objects] [Query] [Results]   one of the three at a time
```

- Left pane: source picker (name, kind icon, read-only lock, writable, export, connection state), the object
  tree, and under it two collapsible lists, Saved and History. Collapsible to a rail; width remembered.
- Right: the tab strip, the editor over the results, a draggable divider, height remembered. Either half can
  be maximised.
- Phone (below 640px): three tabs instead of panes; running a query moves to Results.

### Tabs

A tab is `{ id, title, kind: 'query' | 'object', source, text, parameters, object?, dirty }`.

- Query tabs hold text; object tabs hold a browse of one object (no editor; a header with the object, its
  count, Describe, and "Query this" which opens a query tab).
- Tabs and their text survive a reload (local storage, per user and server: `qodalis-console.data-explorer.
  tabs.<userId>`). Results are not stored. At most 20 tabs.
- Rename by double click or the tab's menu. Closing a tab whose text changed since it was last run or saved
  asks first. Middle click closes.
- The URL carries `?source=&tab=<id>`. A link `?source=<name>&query=<text>` opens that text in a new tab and
  does not run it. `?source=<name>&object=<name>` opens the object.

### Object tree

One tree for every kind, driven by `terms` and `capabilities`:

| Kind | Levels | Field level shows |
|---|---|---|
| relational | namespace (when the source has several) > table or view > columns | type, key, nullable |
| document | collection > fields (from describe) | type |
| keyvalue | keys, grouped by the prefix before the first `:` > key | type as a badge; no children |
| search | index > fields | type |

- The object level is paged from the server (`/objects`), with a search box. Children load when a node
  opens (`/objects/describe`, cached for the session). Cursor sources show Previous and Next.
- Keyboard: arrows, Home, End, Enter, type-ahead (`role="tree"`).
- Row actions, in a menu on each object and on right click, each shown only with its capability: Open
  (browse in a tab), Query (a starter query for the kind in a new tab: `SELECT * ... LIMIT 100`,
  `db.x.find({}).limit(100)`, the key's read command, `GET /x/_search`), Count, Describe (a side panel with
  fields, indexes, references, properties and the sample), Copy name, Insert name into the editor.
- A source without `capabilities.objects` shows the legacy schema list as today.

### Editor

The kit's `CodeEditor` is widened: `language: 'yaml' | 'json' | 'sql' | 'mongo' | 'redis' | 'http' | 'text'`,
`onRun`, `onRunSelection`, SQL options (`dialect`, `sqlSchema`, `parameters`), `completions` (a list of
words with a kind, for the non-SQL languages). `SqlEditor` becomes a thin wrapper so reports keeps working.

| Source language | Editor language | Highlighting | Completion |
|---|---|---|---|
| sql | sql | lang-sql by dialect | tables, columns after `alias.`, keywords, `@name` |
| json (Mongo) | mongo | a small stream grammar: `db`, method names, JSON inside | collections, methods, field names from described objects, `$` operators |
| redis | redis | a small stream grammar: command, arguments, strings | commands the source allows, keys seen in the tree |
| elasticsearch | http | first line verb and path, then JSON | verbs, index names, `_search` `_count` `_mapping`, query DSL keys |
| anything else | text | none | none |

- Run all, run the selection, or the statement under the cursor: Ctrl/Cmd+Enter runs the selection when
  there is one, else everything; Ctrl/Cmd+Shift+Enter runs the statement under the cursor (SQL: split on `;`
  outside strings; others: the whole text).
- Cancel replaces Run while a request runs, with the elapsed time. It says "Stop waiting" when the source's
  `cancel` is `request`.
- Format (SQL: keyword case and line breaks, a small formatter in the module, no new dependency; JSON-bodied
  languages: re-indent the JSON), comment toggle, find and replace (`@codemirror/search`, a new dependency of the kit and the module).
- Parameters panel as today, shown when `capabilities.parameters`.
- Templates of the source stay, in the Saved list under "Templates".

### History and saved queries

- **History** lives in the browser, per user, server and source: text, time, duration, rows, outcome, last
  200. Search, run again, open in a new tab, clear. (My call: the audit log is the server's record; a second
  server store of every query text adds a privacy surface for little gain.)
- **Saved** come from the server when `capabilities.savedQueries`, else from the browser (private only).
  Save and Save as from a tab; a form with name, description, "for this source / any source of this
  language", and "Shared" (only with `manageSavedQueries`). The list has Mine and Shared filters, search,
  paging; open, rename, delete (confirmed). A tab opened from a saved query saves back to it (version
  conflict shown).

### Results

Tabs under the editor: **Results** (one sub-tab per result set when there are several), **Messages**,
**Plan** (after Explain), **Chart**.

- Grid: sticky header, column type under each name, resizable columns (widths remembered per tab), sort by a
  column, a quick filter over the loaded rows, row numbers, keyboard navigation between cells (`role="grid"`).
- **Paging, not virtualization** (my call, against the issue's wording): the Console rule is that every list
  is paged, pages hold at most 200 rows, and jsdom cannot measure a virtual list. A query's rows are the ones
  the server sent (capped at `maxRows`, flagged when cut) paged in the browser; an object tab is paged by the
  server, with its sort sent to the server. Cursor sources get Previous and Next.
- Arbitrary queries are not re-run with an offset by the server: wrapping someone's statement changes its
  meaning and its cost. The "truncated" notice offers Export instead.
- Cells by type: NULL dimmed, numbers right-aligned, dates in the reader's locale with the raw value in the
  title, booleans as text, long text cut with expand, objects and arrays as a one-line preview, binary as its
  size.
- Record view: a side panel with the selected row as field and value, JSON values as a collapsible tree,
  binary as hex on demand, Previous and Next row.
- Copy: a cell, a row, the selected rows or the page, as TSV, CSV, JSON, and SQL `INSERT` for relational
  sources.
- Export menu (when `capabilities.export`): CSV, JSON, NDJSON, streamed from the server for the tab's query
  or object.
- Messages: per statement, rows or rows affected, time, notices, and the query as the server ran it.
- Chart: pick the category column and one or more numeric columns, bar, line or donut, with the kit's
  `Chart` over the loaded rows (first 500).
- Plan: the tree with cost and rows per node, the costliest node marked, a Raw toggle; `text` plans in a
  mono panel.
- States, each with its own text: connecting, running with the timer, cancelled, timed out, refused (the
  existing explanations), failed, no rows, needs confirmation (the statements and the row estimate, Run
  anyway / Cancel).

### Shortcuts

`?` opens a sheet. Ctrl/Cmd+Enter run, Ctrl/Cmd+Shift+Enter run statement, Esc cancel, Ctrl/Cmd+S save,
Alt+N new tab, Alt+W close tab, Alt+Shift+1..9 switch tab, Ctrl/Cmd+Shift+F format, Alt+X explain, Alt+G diagram, Alt+A access.
No shortcut takes a key that Chrome, Firefox or Safari keep (Ctrl+T, Ctrl+W, Alt+D, Alt+1..9 on Linux, ...), except Ctrl/Cmd+S. The
diagram's plain keys (`0` or `F` fit, `1` 100%, `+` `-` zoom) work while it has the focus and never with a modifier.

### Kit additions (generic, exported, tested, documented in the kit README)

`Tabs` (the copies in modules stay for now), `SplitPane` (pointer and keyboard, `role="separator"`),
`Tree`, `SidePanel`, `ContextMenu` (on `DropdownMenu`'s menu), `DataGrid`, `useStoredJson`, `copyText`,
`downloadBlob`, `useShortcuts` + `ShortcutSheet`, `useIsPhone`, and the widened `CodeEditor`.

### Module layout

`index.tsx` (a few lines), `DataExplorerPage.tsx`, `state/` (tabs, history, saved, layout: pure reducers
with tests), `api.ts`, `capabilities.ts` (older-server defaults), `tree/`, `editor/` (languages, format,
statement split), `results/` (grid model, cell rendering, copy formats, chart mapping, plan), `saved/`,
`messages.ts` + one file per language, `ui.tsx`.

## The web CLI plugin (`@qodalis/cli-data-explorer`)

Same console as today, with what the source's capabilities allow. On an older server the new commands say
that the server does not support them.

| Command | Does |
|---|---|
| `\objects [filter]` | lists tables, collections, keys or indices, paged (`n` next, `p` previous, `q` stop) |
| `\describe <object>` | fields, indexes, references, properties |
| `\browse <object>` | pages through the object in the current format |
| `\count <object>` | the count |
| `\explain` then a query, or `\explain` on the last query | the plan as an indented tree |
| `\saved [filter]`, `\save <name>`, `\run <name>`, `\unsave <name>` | saved queries on the server |
| `\export <csv\|json\|ndjson> [file]` | downloads the last query's rows from the server |
| `\schema` | stays; uses `/objects` + describe when the server has them |

- Ctrl+C while a query runs cancels it on the server (`/cancel` with the request id) instead of only
  discarding input.
- Several result sets print one after another with their statement; messages print after them.
- On a writable source a write asks "Run? (y/N)" with the row estimate; `--yes` makes the two calls of the confirmation token.
- The header shows the kind's nouns ("3 collections"). The README and the docs site page are updated.

## Compatibility

- New fields are additions. Requests without the new fields behave as today, except the fixes listed under
  Defects (result shape normalisation changes Redis column names in .NET and Elasticsearch hit columns in
  Python: noted in the changelogs as breaking for scripts that read them by name).
- New Console on an older server: no `capabilities`, so no tree actions, explain, cancel (a request abort
  only), export or server-saved queries.
- Mongo queries that relied on JavaScript in arguments (for example `new Date()`) stop parsing in Node; the
  error names the supported constructors.

## Tests

- **Shared vectors** (`docs/superpowers/specs/2026-12-26-data-explorer-vectors.json`, copied into each
  server's tests as the other specs do): Mongo grammar, SQL statement splitting, write classification and
  confirmation estimates, result shapes per provider, plan normalisation, object listing filters.
- **Servers**, each in its own style (vitest + supertest, pytest, xUnit): every new route with fake
  providers through the executor (permissions, rate limit, allowed objects, masking, audit), cancel (owner
  only, disconnect), several results, export streaming and its permission, the saved query store (three
  implementations, sharing rules, version conflict), each provider's new methods with mocked drivers, and
  SQLite for real.
- **Console**: unit tests for the state reducers (tabs persist, restore, close guard; history; layout), the
  tree (lazy loading, actions by capability, cursor paging), the grid model (sort, filter, copy formats,
  cell rendering, paging), statement splitting and formatting, capabilities defaults for an older server,
  each kit addition, and the page mounted with `fakeConsole` for one source of each kind.
- **Playwright** (new in the Console repo, `npm run e2e`, run locally, not in CI yet): against the Node demo
  server's SQLite source: open the source, browse a table from the tree, run a query, page, export, stop
  waiting for a long query (a recursive CTE; Node SQLite is `request`, so the test checks that the page
  recovers and can run again), save and reopen a query, reload and find the tabs.
- **CLI plugin**: Jasmine specs for the new commands and the cancel key with a fake `http`.
- **By hand, locally**: Node demo with SQLite, and PostgreSQL, MongoDB, Redis and Elasticsearch in Docker,
  through the Console and the web CLI; then the same page against the Python and .NET demos.

## Docs

Each server's `plugins/data-explorer*/README.md`, the abstractions' doc comments, the Console module README
and kit README, `web-cli/docs/ai/03-server-plugins.md` (provider contract), the docs site's data explorer
plugin page, the CLI plugin README, and an "Unreleased" entry in each changelog.

## Order of work

1. The contract in Node (abstractions, executor, policy, routes, SQLite and one non-relational provider),
   with the vectors: the reference.
2. In parallel: the remaining Node providers; the kit additions; the Console page against the contract; the
   CLI plugin.
3. In parallel: the Python and .NET ports from the Node reference and the vectors.
4. Saved query stores, MCP tools, docs.
5. Playwright, the run by hand on every kind and every server, review.

## Left to the builder

File and symbol names beyond those given, the SQL formatter's rules, the exact look within the kit's tokens,
the stream grammars' details, how each store is wired to its server's options, and test structure.
