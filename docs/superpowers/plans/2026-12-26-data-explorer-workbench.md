# Data Explorer Workbench Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn the data explorer into a database-client workbench that works for every data kind, in the three servers, the Console, the web CLI plugin and MCP.

**Architecture:** A source declares a kind, its nouns and its capabilities. Providers gain optional structured operations (objects, describe, browse, count, explain, batch) that the executor runs through the same policy as queries. Every client calls the same routes and shows only what a source supports.

**Tech Stack:** Node (Express, vitest, supertest), Python (FastAPI, pytest), .NET 10 (ASP.NET Core, xUnit), React 18 + Vite + Tailwind + CodeMirror 6 (vitest, testing-library, Playwright), web CLI plugin (tsup, Jasmine/Karma).

**Spec:** `wt-dx-web-cli/docs/superpowers/specs/2026-12-26-data-explorer-workbench-design.md`. Read it before any task. Where this plan and the spec disagree, the spec wins; report the disagreement.

## Global Constraints

- Worktrees, all on `feature/data-explorer`: `wt-dx-node`, `wt-dx-python`, `wt-dx-dotnet`, `wt-dx-console`, `wt-dx-web-cli` under the workspace root. Never work in the sibling checkouts without the `wt-dx-` prefix.
- **Do not commit, stage, stash, push or open PRs.** Leave changes in the working tree. Do not bump versions.
- Kill every process you start (tests, dev servers, Karma, Chrome, `dotnet`, `uvicorn`). After tests: `pkill -f "karma|ChromeHeadless"`. Never leave a server running. Docker containers you start are stopped and removed.
- TypeScript: 4 spaces in the servers and web-cli, 2 in the Console (follow the file). Single quotes, semicolons.
- The wire format (JSON, camelCase) is identical in the three servers. Python code is snake_case.
- Every addition to a provider is optional: a provider that implements none of it keeps working.
- Console: colours only from theme tokens; every text in 11 languages (en, es, fr, de, pt, it, ja, ko, zh, ru, ro); every list paged (`{items,total}`, page in the URL) or cursor-paged; a module builds to exactly `extension.js` and `extension.css`; no web workers.
- Texts say "Console", never "dashboard"; "Plugin store", never "marketplace".
- Shared test vectors: `wt-dx-web-cli/docs/superpowers/specs/2026-12-26-data-explorer-vectors.json`, copied unchanged into each server's test folder (as the other specs' vectors are).
- An agent that finds the contract below cannot work as written stops and reports instead of changing it: other agents build against it.

## Review Focus

1. **An object or sort name that is not a plain identifier** (`"order items"`, `a.b`, `x"; DROP`, unicode). Browse, count and describe never splice a client string into a query: the object must be one the filtered object list holds, the sort field one that describe lists; names are quoted by the provider. Test in N3 and in each provider task.
2. **Two columns with the same name** (`SELECT a.id, b.id`). SQL result rows travel as arrays with `columns`, never as objects, so neither value is lost; the grid shows both. Test in N5 and C5.
3. **Values JSON cannot carry**: integers beyond 2^53, decimals, dates, bytes, `NaN`. Integers outside the safe range and decimals travel as strings with `columnTypes` naming the type; dates as ISO 8601; bytes as `{$binary,size}`. Test in N3 (normalisation) and C5 (rendering).
4. **Stored state that is stale or broken**: corrupt JSON in local storage, storage blocked, a tab whose source is gone or no longer allowed, a saved query for a removed source. The page opens with one empty tab, the orphan tab says its source is not available and can be closed or moved to another source. Test in C1 and C2.
5. **Late and doubled answers**: Run pressed twice, Cancel after the answer arrived, the answer of a cancelled run arriving after a newer run. Only the latest run of a tab may write its result; `/cancel` 404 is silent. Test in C4.

---

## The contract (reference: Node, `packages/abstractions/src/data-explorer-types.ts`)

```ts
export type DataExplorerKind = 'relational' | 'document' | 'keyvalue' | 'search' | 'other';
export interface DataExplorerTerms { object: 'table' | 'collection' | 'key' | 'index' | 'object'; field: 'column' | 'field'; namespace?: 'schema' | 'database'; }
export interface DataExplorerCapabilities {
    objects: boolean; describe: boolean; browse: false | 'page' | 'cursor'; browseSort: boolean; count: boolean;
    explain: boolean; cancel: 'database' | 'request'; multipleResults: boolean; parameters: boolean;
    export: boolean; savedQueries: boolean; manageSavedQueries: boolean;
}
// DataExplorerProviderOptions gains: kind?, terms?, exportMaxRows? (default 100000)
// DataExplorerSourceInfo gains: kind, terms, capabilities, maxRows
// DataExplorerSchemaTable gains: namespace?: string
// DataExplorerErrorCode gains: 'cancelled' | 'timeout' | 'confirmation_required' | 'single_statement' | 'not_supported' | 'unknown_object'

export interface DataExplorerObject { name: string; namespace?: string; label: string; type: string; subtype?: string; rows?: number; }
export interface DataExplorerObjectsRequest { namespace?: string; q?: string; page?: number; size?: number; cursor?: string; }
export interface DataExplorerObjectsPage { source: string; items: DataExplorerObject[]; total?: number; nextCursor?: string; }
export interface DataExplorerField { name: string; type: string; nullable?: boolean; key?: 'primary' | 'unique' | 'foreign'; default?: string; references?: { object: string; field: string }; masked?: boolean; }
export interface DataExplorerIndex { name: string; fields: string[]; unique: boolean; primary: boolean; type?: string; }
export interface DataExplorerReference { name?: string; fields: string[]; object: string; referencedFields: string[]; }
export interface DataExplorerProperty { name: string; value: string; }
export interface DataExplorerObjectDetails { source: string; object: DataExplorerObject; fields: DataExplorerField[]; indexes: DataExplorerIndex[]; references: DataExplorerReference[]; properties: DataExplorerProperty[]; sample?: DataExplorerResultSet; }
export interface DataExplorerResultSet { columns: string[] | null; columnTypes?: (string | null)[]; rows: unknown[][] | Record<string, unknown>[]; rowCount: number; truncated: boolean; affectedRows?: number; statement?: string; executionTime: number; }
// DataExplorerResult gains: results?: DataExplorerResultSet[]; messages?: string[]; columnTypes?; affectedRows?;
//   confirmation?: { statements: { statement: string; kind: string; object?: string; estimatedRows?: number }[]; token: string }  (token added by the final fixes)
// DataExplorerExecuteRequest gains: requestId?: string; statement?: 'all' | number; parameterTypes?; confirmationToken?: string (confirmWrites and confirmed are deprecated and ignored: the contract.md addenda of 2026-12-27 replaced the first design)
// DataExplorerExecutionContext gains: maxRows: number (read at most maxRows + 1)
export interface DataExplorerBrowseRequest { object: string; page?: number; size?: number; cursor?: string; sort?: { field: string; descending?: boolean }; }
export interface DataExplorerBrowseResult extends DataExplorerResultSet { page?: number; size: number; total?: number; nextCursor?: string; }
export interface DataExplorerPlanNode { label: string; detail?: string; cost?: number; rows?: number; properties?: DataExplorerProperty[]; children: DataExplorerPlanNode[]; }
export interface DataExplorerPlan { source: string; format: 'tree' | 'text'; plan?: DataExplorerPlanNode; text?: string; raw: unknown; }
export interface DataExplorerOperationContext { options: DataExplorerProviderOptions; signal?: AbortSignal; maxRows: number; }

// IDataExplorerProvider gains (all optional):
capabilities?: Partial<DataExplorerCapabilities>;
listObjectsAsync?(request: DataExplorerObjectsRequest, context: DataExplorerOperationContext): Promise<Omit<DataExplorerObjectsPage, 'source'>>;
describeObjectAsync?(object: DataExplorerObject, context: DataExplorerOperationContext): Promise<Omit<DataExplorerObjectDetails, 'source' | 'object' | 'sample'>>;
browseObjectAsync?(object: DataExplorerObject, request: DataExplorerBrowseRequest, fields: string[] | undefined, context: DataExplorerOperationContext): Promise<DataExplorerBrowseResult>;
countObjectAsync?(object: DataExplorerObject, context: DataExplorerOperationContext): Promise<{ count: number; estimated: boolean }>;
explainAsync?(context: DataExplorerExecutionContext): Promise<Omit<DataExplorerPlan, 'source'>>;
executeBatchAsync?(context: DataExplorerExecutionContext, statements: string[]): Promise<DataExplorerResultSet[]>;
exportRowsAsync?(context: DataExplorerExecutionContext, onRows: (columns: string[] | null, rows: unknown[][] | Record<string, unknown>[]) => Promise<void>): Promise<void>;
```

**Executor defaults for a provider that lacks a method** (so a third-party provider gets a tree for free):
- `listObjects`: from `registry.schemaOf` (name, namespace, type), filtered by `q`, sorted by name, paged; capability `objects` = has `getSchemaAsync` or `listObjectsAsync`.
- `describe`: fields from the schema entry, empty indexes, references and properties; capability `describe` = same.
- `browse`, `count`, `explain`, batch: `not_supported`; capability false.
- export without `exportRowsAsync`: one `executeAsync` with `maxRows = exportMaxRows`.
- `cancel`: `provider.capabilities?.cancel ?? 'request'`.

**Routes** (under `/api/qcli/data-explorer`):

| Route | Body / query | Answer |
|---|---|---|
| `GET /sources` | | sources with `kind`, `terms`, `capabilities`, `maxRows` |
| `GET /schema` | as today | as today, tables may carry `namespace` |
| `GET /objects` | `source`, `namespace?`, `q?`, `page?`+`size?` or `cursor?` | `DataExplorerObjectsPage` |
| `GET /objects/describe` | `source`, `object` | `DataExplorerObjectDetails` |
| `POST /objects/browse` | `{ source, requestId?, ...DataExplorerBrowseRequest }` | `{ success, source, error, errorCode?, ...DataExplorerBrowseResult }` |
| `POST /objects/count` | `{ source, object }` | `{ source, object, count, estimated }` |
| `POST /execute` | request above | result above |
| `POST /explain` | `{ source, query, parameters?, requestId? }` | `DataExplorerPlan` or `{ error, errorCode }` |
| `POST /cancel` | `{ requestId }` | 204, or 404 |
| `POST /export` | `{ source, query?, parameters?, object?, format, requestId? }` | a stream; header `X-Qcli-Export-Max-Rows` |
| `GET/POST /saved-queries`, `PUT/DELETE /saved-queries/{id}` | spec | spec |

Status codes: 400 missing fields; 403 `forbidden` (also export without the export permission, shared saved query without `data:manage`); 404 unknown source, unknown object (`unknown_object`), unknown saved query or request; 409 saved query version; 429 `rate_limited`; operation refusals that are not about the caller (`not_supported`, `read_only`, `object_not_allowed`) answer 200 with `success: false` like `/execute` does, except on the GET routes, which answer 400 `{ error, errorCode }`.

---

## Phase 1: Node reference (sequential; each task leaves `npm run build` and `npm test` green in `wt-dx-node`)

### Task N1: Contract types and the Mongo query reader

**Files:** Modify `packages/abstractions/src/data-explorer-types.ts`, `data-explorer-provider.ts`, `index.ts`. Create `packages/abstractions/src/data-explorer-mongo-query.ts`, `packages/abstractions/src/data-explorer-values.ts`. Create the vectors file (Global Constraints) with sections `mongoQueries`, `relaxedJson`, `values`. Test: `src/__tests__/data-explorer-contract.test.ts`.

**Produces:**
- Everything in "The contract".
- `parseMongoQuery(text: string): MongoQuery | { error: string }` with `MongoQuery = { kind: 'show'; what: 'collections' | 'dbs' } | { kind: 'call'; collection: string; operation: string; args: unknown[]; sort?: Record<string, 1 | -1>; skip?: number; limit?: number }`.
- `parseRelaxedJson(text: string): unknown` (throws `SyntaxError` with position). Accepts unquoted keys, single-quoted strings, trailing commas and the constructors `ObjectId`, `ISODate`, `NumberLong`, `NumberDecimal`, which become `{ $oid }`, `{ $date }`, `{ $numberLong }`, `{ $numberDecimal }` (extended JSON; providers convert with their driver's EJSON). Anything else, including identifiers, calls, `new`, template strings and operators, is a parse error.
- `MONGO_READ_OPERATIONS`, `MONGO_WRITE_OPERATIONS` (the one list the policy and the provider share).
- `normalizeValue(value: unknown): { value: unknown; type: string }` (review focus 3).

- [ ] Write the vectors and the tests first. Vectors must include: `db.users.find({age: {$gt: 30}}, {name: 1}).sort({age: -1}).skip(10).limit(5)`; `db.getCollection('order-items.v2').countDocuments({})`; `show collections`; rejected: `db.users.find((()=>process.exit())())`, `db.users.find({a: new Date()})`, `db.users.find({a: process.env})`, `` db.users.find({a: `x`}) ``, `db.users.find({a: 1+1})`, `.sort()` after `aggregate`.
- [ ] Run: `npx vitest run src/__tests__/data-explorer-contract.test.ts` and see it fail, implement, see it pass.
- [ ] `npm run build` in `packages/abstractions` and the root.

### Task N2: Policy: statements, write kinds, objects

**Files:** Modify `plugins/data-explorer/data-explorer-policy.ts` (if it passes 1300 lines, move the new SQL statement code to `data-explorer-statements.ts`). Test: `src/__tests__/data-explorer-statements.test.ts`; vectors sections `sqlStatements`, `writeKinds`, `confirmationEstimates`.

**Produces:**
- `sqlReadingFor(dialect: DataExplorerDialect | undefined): SqlReading`.
- `splitSqlStatements(query: string, dialect?: DataExplorerDialect): string[]` (`;` outside strings, comments and dollar quotes; empty statements dropped; trailing comments kept with their statement).
- `statementKind(language: string, statement: string): 'read' | 'insert' | 'update' | 'delete' | 'ddl' | 'other-write'`.
- `writeEstimateQuery(language: string, statement: string, dialect?): { object: string; countQuery: string } | undefined` (SQL: single-table `UPDATE`/`DELETE`, the same `WHERE`; Mongo: `updateMany`/`deleteMany`/`updateOne`/`deleteOne` as a `countDocuments` of the filter).
- `objectAllowed(object: DataExplorerObject, options): boolean` matching `allowedObjects` against `name` and `label`; `filterSchema` uses it.
- Mongo read-only and object checks use `parseMongoQuery`; Redis read list = the provider's read commands plus `HSCAN`, `SSCAN`, `ZSCAN`, `XRANGE`, `OBJECT`, `MEMORY`.

- [ ] Tests: a `;` inside `'a;b'`, `"a;b"`, `-- ;`, `/* ; */`, `$$ ; $$` (postgres), `[a;b]` (mssql), `` `a;b` `` (mysql) does not split; `DELETE FROM t WHERE id = @id` gives `SELECT COUNT(*) FROM t WHERE id = @id`; `UPDATE a JOIN b` gives no estimate; existing hardening tests stay green (`npx vitest run src/__tests__/data-explorer-hardening.test.ts`).

### Task N3: Executor: operations, batches, confirmation, running requests

**Files:** Modify `plugins/data-explorer/data-explorer-executor.ts`, `data-explorer-registry.ts`, `data-explorer-service.ts`. Create `plugins/data-explorer/data-explorer-running.ts`, `data-explorer-capabilities.ts`. Test: `src/__tests__/data-explorer-operations.test.ts` (fake providers, as `data-explorer-service.test.ts` does).

**Consumes:** N1, N2.

**Produces:**
- `capabilitiesOf(entry, caller, extras: { savedQueries: boolean; manageSavedQueries: boolean }): DataExplorerCapabilities`, `kindOf(options)`, `termsOf(options)` (defaults by `language`: sql relational/table/column, json document/collection/field, redis keyvalue/key/field, elasticsearch search/index/field, else other/object/field). `registry.getSources` returns them.
- `class DataExplorerRunningRequests { start(requestId: string | undefined, caller, signal?: AbortSignal): { signal: AbortSignal; done(): void }; cancel(requestId: string, caller): boolean }` (owner = `userId ?? remoteAddress ?? 'anonymous'`; a duplicate id from the same owner replaces nothing and is refused with `error`).
- On `DataExplorerExecutor`: `listObjects(source, request, caller)`, `describeObject(source, objectName, caller)`, `browseObject(source, request, caller, run?)`, `countObject(source, objectName, caller)`, `explain(request, caller, run?)`, `exportRows(request, caller, run, onRows)`, and `readonly running: DataExplorerRunningRequests`. All never throw; refusals carry `errorCode`.
- `executeAsync` changes: splits SQL text (`splitSqlStatements`), honours `statement`, runs one statement through `executeAsync` and several through `executeBatchAsync` (`single_statement` without it; at most 20), fills `results` and `messages`, passes `context.maxRows`, applies the column policy and `normalizeValue` to every result set, answers `confirmation_required` per the spec, uses `cancelled` and `timeout` codes, registers `request.requestId` in `running`.
- Audit events `data_browse`, `data_count`, `data_describe`, `data_explain`, `data_export` with `object` in the metadata.

- [ ] Tests (each with a fake provider recording calls): permission, rate limit and `allowedObjects` apply to every operation; browse of an object not in the list answers `unknown_object` and never calls the provider (review focus 1, with the names `x"; DROP TABLE y; --` and `a b`); a sort field not in the described fields is refused; `dropColumns` are absent from the `fields` passed to `browseObjectAsync` and from describe; masked fields are `masked: true` and masked in the sample; schema-backed defaults for a provider with only `getSchemaAsync`; a batch stops at the first failure and returns the results so far; statement 21 is refused; `confirmWrites` returns statements with `estimatedRows` from a count the fake answers, and `confirmed: true` runs; cancel by another caller answers false; cancel aborts the provider's signal and the result is `cancelled`; integers beyond 2^53 come back as strings with `columnTypes`.

### Task N4: Routes and server wiring

**Files:** Modify `plugins/data-explorer/data-explorer-controller.ts`, `src/create-cli-server.ts` (wiring only), `src/mcp/providers/data-explorer-provider.ts`. Create `plugins/data-explorer/data-explorer-export.ts`. Test: `src/__tests__/data-explorer-routes.test.ts` (supertest, `createCliServer`, a fake provider and the real SQLite provider).

**Produces:** the routes of the table above except saved queries; `writeExport(format: 'csv' | 'json' | 'ndjson', res): { onRows; end }` (CSV by RFC 4180 with a header row, UTF-8 BOM; JSON one array; NDJSON one object per line); a client disconnect (`res.on('close')` while not ended, as `cli-controller.ts:149` does) aborts the run; MCP tools `data_objects`, `data_describe`, `data_browse`, `data_count`, `data_explain`, and `data_schema` through `schemaOf`.

- [ ] Tests: every route's status codes from the table; `/export` 403 without the source's `exportPermissions`, the header, exactly `exportMaxRows` rows when more exist, the three formats byte for byte for a small fixture (a value with a comma, a quote and a newline); `/cancel` 204 for the owner, 404 otherwise; an older client's `/execute` body (no new fields) gets today's fields unchanged plus `results`.

**Gate:** after N4 the main session reviews N1–N4 and freezes the contract. Phases 2–4 start only then.

## Phase 2: Node providers and stores (parallel after the gate, one agent per task)

Each provider task: implement the new optional methods and `capabilities`, push the row cap down (`context.maxRows + 1`), honour `context.signal` per the spec's cancel table, return `columnTypes`, keep SQL rows as arrays (review focus 2), and extend that provider's existing mocked-driver test file with: each new method's query text or driver call, quoting of an object named `order items` and one with the provider's quote character in it, cancel reaching the driver, the vectors' result shapes. Update the plugin's README.

### Task N5: SQLite (`plugins/data-explorer-sql`)
Worker thread for queries (`worker_threads`, file `sql-worker.ts`, built by the plugin's existing build; `cancel: 'request'`); `executeBatchAsync`; describe from `PRAGMA table_info`, `index_list`, `index_info`, `foreign_key_list`; browse with `LIMIT/OFFSET`; count; explain from `EXPLAIN QUERY PLAN` (rows `id, parent, detail` to a tree); `postgres`/`mysql` types skipped with a warning. Real-database tests against a temp file, including `SELECT a.id, b.id` (two `id` columns kept) and a table named `order items`. The demo's `demo-sqlite` source keeps working.

### Task N6: MongoDB (`plugins/data-explorer-mongo`)
Replace the `Function(...)` reader with `parseMongoQuery` + EJSON conversion; `sort/skip/limit`; `estimatedDocumentCount`, `distinct`; bounded `aggregate` and `distinct`; `maxTimeMS` = timeout and a `comment` with the request id, `killOp` on abort; describe (20 samples, union of keys, types joined with `|`, `listIndexes`, `collStats` as properties); browse; count; explain (`queryPlanner.winningPlan` stages to a tree). **Add a test file** (`src/__tests__/data-explorer-mongo.test.ts`, mocked `mongodb`): there is none today. One test asserts that no argument text is ever evaluated: the vectors' rejected queries return a parse error and the driver is not called.

### Task N7: PostgreSQL, MySQL, SQL Server
Namespaces (`namespace` on schema tables; default schema bare names); real primary keys (SQL Server: from `sys.indexes is_primary_key`, not identity); describe (columns, indexes, foreign keys, row estimate, size) from catalog queries; browse (`LIMIT/OFFSET`, `OFFSET ... FETCH` with a key or first-column order); count; explain (`EXPLAIN (FORMAT JSON)`, `EXPLAIN FORMAT=JSON`, `SET SHOWPLAN_XML ON` on its own batch, `RelOp` to nodes); `executeBatchAsync` on one connection in the read-only transaction; SQL Server reads every `recordset`; cancel (`pg_cancel_backend(pid)` and `KILL QUERY` on a second connection, `request.cancel()`); cursors for the row cap and export (`pg-cursor` if already a dependency, else `LIMIT`-free reads cut by closing the connection: state which in the report).

### Task N8: Redis and Elasticsearch
Redis: objects are keys (`SCAN` cursor, `MATCH`, `TYPE`), describe (type, TTL, length, `OBJECT ENCODING`, `MEMORY USAGE`), browse by type (`HSCAN`, `SSCAN`, `ZSCAN`, `LRANGE`, `XRANGE`, string), count; read commands aligned with the policy; lower-case result columns; `/schema` unchanged. Elasticsearch: `size` pushdown and `truncated`, describe (flattened mapping, aliases, shards, docs, store size), browse (`from/size`, `track_total_hits`, refusal past 10 000), count (`_count`), explain (`_validate/query?explain=true`), abort signal on the transport, hit columns `_id, _index, _score` then `_source` keys.

### Task N9: Saved queries
**Files:** Create `plugins/data-explorer/saved-queries/{store.ts,memory-store.ts,json-store.ts,sql-store.ts,controller.ts}`; modify `plugin.ts` (store choice by a `savedQueries: 'memory' | 'json' | 'database'` setting, default `json` when the plugin has a data directory, else `memory`; `database` uses the databases plugin as `plugins/reports/sql-store.ts` does), `src/permissions/cli-permission-catalog.ts` and `src/auth/cli-server-auth.ts` (`data:manage`), `capabilitiesOf` extras. Test: `src/__tests__/data-explorer-saved-queries.test.ts`.
**Produces:** `interface DataExplorerSavedQueryStore { list(filter: { userId: string; sources: string[]; languages: string[]; source?: string; q?: string; scope: 'mine' | 'shared' | 'all'; page: number; size: number }): Promise<{ items: SavedQuery[]; total: number }>; get(id); create(input, owner); update(id, input, expectedVersion); delete(id) }` and the routes.
- [ ] Tests, run against all three stores through one shared suite: a private query is invisible to another user; a shared one is listed only for callers who may use its source; share, unshare and editing a shared query need `data:manage` (403); version conflict 409; `source: null` matches by language; paging and `q`; an open server uses owner `anonymous`.

## Phase 3: Console (in `wt-dx-console`; K tasks in parallel, then C tasks in order)

Run for each task: `npx vitest run <the task's test files>`, then `npm run lint` and `npx tsc -b`. The theme-token test and the message-completeness test must stay green.

### Task K1: `CodeEditor` for every language
**Files:** Modify `kit/src/components/code/CodeEditor.tsx`, `LazyCodeEditor.tsx`, `kit/src/components/sql/SqlEditor.tsx` (a wrapper over `CodeEditor`), `kit/src/testing` (`PlainCodeEditor`), `kit/package.json` and root `package.json` (`@codemirror/search`, same major as the installed CodeMirror packages). Create `kit/src/components/code/languages/{mongo,redis,http}.ts` (stream grammars). Tests: `kit/src/components/code/codeEditor.test.tsx`, `kit/src/components/sql/SqlEditor.test.tsx`.
**Produces:** `CodeEditorProps` gains `language: 'yaml' | 'json' | 'sql' | 'mongo' | 'redis' | 'http' | 'text'`, `onRun?()`, `onRunStatement?()` (Mod-Shift-Enter), `selection?: (text: string) => void` (called with the selected text, `''` when none), `dialect?`, `sqlSchema?`, `parameters?`, `completions?: { label: string; kind: 'object' | 'field' | 'keyword' | 'function'; detail?: string }[]`, `insertRef?: Ref<{ insert(text: string): void; format(next: string): void; cursor(): number }>`. `SqlEditor`'s props and behaviour do not change (reports uses it).

### Task K2: Layout pieces
Create in `kit/src/components/`: `Tabs.tsx` (`{ tabs: { id; label; icon?; closable?; dirty? }[]; active; onChange; onClose?; onRename?; onAdd?; label }`, roving tabindex, arrow keys), `SplitPane.tsx` (`{ direction: 'horizontal' | 'vertical'; size: number; onSize; min; max; collapsed?; onCollapse?; label; children: [ReactNode, ReactNode] }`, `role="separator"`, arrows move 16px, Enter collapses), `Tree.tsx` (`{ nodes: TreeNode[]; expanded; onToggle; onActivate; onContextMenu?; label; renderActions? }`, `role="tree"`, lazy children through `onToggle`, type-ahead), `SidePanel.tsx` (right side on wide screens, `Modal` `full` on phones), `ContextMenu.tsx` (the `DropdownMenu` item type, opened at a point). Export from `kit/src/index.ts`, document in the kit README, one test file each.

### Task K3: Grid and helpers
Create `kit/src/components/DataGrid.tsx` (`{ columns: { key; label; type?; align? }[]; rows: unknown[][]; rowKey?; sort?; onSort?; widths?; onWidths?; selected?; onSelect?; renderCell?; label; emptyMessage }`: sticky header on `bg-surface-solid`, type under the name, resize by drag and by keyboard on the header, `role="grid"` with arrow-key cell navigation; it renders the rows it is given, paging is the caller's), `kit/src/hooks/useStoredJson.ts` (`useStoredJson<T>(key, validate: (value: unknown) => T | undefined, fallback: T): [T, (next: T) => void]`, never throws: corrupt or blocked storage gives `fallback`), `kit/src/clipboard.ts` (`copyText(text): Promise<boolean>`), `kit/src/download.ts` (`downloadBlob(blob, name)`), `kit/src/shortcuts.tsx` (`useShortcuts(bindings: { keys: string; label: string; run: () => void; when?: () => boolean }[])`, ignores typing in inputs unless the binding has a modifier; `ShortcutSheet`), export `useIsPhone`. Tests for each.

### Task C1: Module foundations
**Files:** Create in `modules/data-explorer/src/`: `capabilities.ts` (`capabilitiesOf(source): DataExplorerCapabilities` with older-server defaults: everything false, `cancel: 'request'`), `state/tabs.ts`, `state/history.ts`, `state/layout.ts`, `state/savedLocal.ts`, and extend `api.ts` with one function per route (each takes an `AbortSignal`; export `listObjects`, `describeObject`, `browseObject`, `countObject`, `explainQuery`, `cancelRequest`, `exportRows`, and the saved query calls). Tests next to each file.
**Produces:** `type Tab = { id: string; title: string; kind: 'query' | 'object'; source: string; text: string; object?: string; savedId?: string; baseline: string }`; `tabsReducer(state: TabsState, action): TabsState` with actions `open`, `openObject`, `close`, `rename`, `setText`, `setSource`, `activate`, `markClean`, `restore`; `isDirty(tab)`; `loadTabs(userId, server)` / `saveTabs` (at most 20, validated); `addHistory`, `searchHistory` (200 per source).
- [ ] Tests include review focus 4: `loadTabs` with corrupt JSON, with a non-array, with a tab missing fields, with storage throwing, each returns one empty tab.

### Task C2: Page shell
`index.tsx` (mount only), `DataExplorerPage.tsx`, `SourcePicker.tsx`, `layout/Workbench.tsx` (`SplitPane`s, sizes through `state/layout`, phone tabs Objects / Query / Results with `useIsPhone`), `TabStrip.tsx` (close guard with `useConfirm`, rename, middle click, 20-tab limit), URL (`?source=&tab=`, `?query=` opens a new unrun tab then leaves the URL, `?object=`). A tab whose source is missing shows "This source is not available" with Close and "Move to" (review focus 4). Tests mount the page with `fakeConsole` from `@qodalis/console-kit/testing`: older server (no capabilities) shows today's features and no tree actions; tabs survive a remount; closing a dirty tab asks.

### Task C3: Object tree, describe, object tabs
`tree/ObjectTree.tsx` (levels by `kind` and `terms` per the spec's table; keyvalue grouped by the prefix before the first `:`; paged or cursor), `tree/actions.ts` (`starterQuery(source, object): string` per kind), `tree/DescribePanel.tsx` (`SidePanel`: fields, indexes, references, properties, sample), `ObjectTab.tsx` (server-paged browse in `DataGrid`, sort sent to the server when `browseSort`, Previous/Next for cursors, count, Describe, "Query this"). Tests: actions hidden without their capability; children load once; cursor paging keeps earlier cursors; one fixture source of each kind renders its nouns.

### Task C4: Editor, run, cancel, confirm
`editor/QueryEditor.tsx` (language by source: sql, mongo, redis, http, text; completions from described objects), `editor/statements.ts` (`statementAt(text, offset, language)`), `editor/format.ts` (`formatQuery(text, language, dialect)`), `run/useRun.ts` (one run per tab: request id, elapsed timer, abort + `/cancel`, late answers dropped: review focus 5), `run/ConfirmWrites.tsx`, the Run / Cancel ("Stop waiting" when `cancel` is `request`) / Explain / Format / Save bar, the existing parameters panel when `capabilities.parameters`. Tests: Ctrl+Enter runs the selection when there is one; a second Run while running is ignored; a cancelled run's late answer does not replace a newer result; `/cancel` 404 shows no error; `confirmation_required` shows the statements and estimate and "Run anyway" resends with `confirmed`.

### Task C5: Results
`results/ResultsPane.tsx` (tabs Results / Messages / Plan / Chart; a sub-tab per result set), `results/gridModel.ts` (sort, quick filter, paging over loaded rows with `useQueryPaging({ prefix: 'rows' })`), `results/cells.tsx` (by `columnTypes`), `results/RecordPanel.tsx`, `results/copy.ts` (`toTsv`, `toCsv`, `toJson`, `toInsert(table, columns, rows, dialect)`), `results/ExportMenu.tsx`, `results/chart.ts` (`toChartData(columns, rows, { category, values, kind })`, first 500 rows), `results/PlanView.tsx`, the state texts of the spec. Tests: two columns named `id` both shown and both copied (review focus 2); a `{$binary}` cell shows its size; a big-integer string is right-aligned and copied unquoted in SQL INSERT (review focus 3); CSV quoting; export reaching the limit shows the notice.

### Task C6: History, saved queries, shortcuts, texts
`saved/SavedList.tsx`, `saved/SaveDialog.tsx` (`FormDialog`, Save disabled while invalid, "Shared" only with `manageSavedQueries`), `HistoryList.tsx`, the shortcut sheet, `messages.ts` split into one file per language with **every** key in all 11 languages, the module README, `package.json` devDependencies for the CodeMirror packages it uses. Add to the completeness test: no extra keys and equal `{placeholders}` per language (as `modules/reports/src/messages.test.ts` does).

### Task C7: Playwright
`e2e/data-explorer.spec.ts`, `playwright.config.ts`, script `"e2e": "playwright test"`; the test starts the Node demo from `../wt-dx-node/demo` on a free port and stops it in teardown; scenarios from the spec's Tests section. Not added to CI.

## Phase 4: Ports and the CLI plugin (parallel with Phases 2–3 after the gate)

Each port follows the Node reference file by file and the vectors, in that server's own style, and ends with that server's full test suite green. The Python and .NET agents read the finished Node code in `wt-dx-node` as the specification of behaviour; where a driver differs, the spec's cancel table decides.

### Task P1 (Python): contract, Mongo reader, policy, executor, routes, MCP
`packages/abstractions/.../data_explorer_types.py`, `data_explorer_provider.py`, new `data_explorer_mongo_query.py`, `data_explorer_values.py`; `plugins/data-explorer/qodalis_cli_data_explorer/` executor, policy, registry, controller, new `data_explorer_running.py`, `data_explorer_export.py`; `src/qodalis_cli/mcp/features.py`. The execution context gains `signal: asyncio.Event | None` and `max_rows`. Tests: `tests/test_data_explorer_operations.py`, `test_data_explorer_routes.py`, `test_data_explorer_statements.py`, `test_data_explorer_contract.py`.

### Task P2 (Python): providers
All seven, as N5–N8. SQLite and SQL Server run in a thread with `conn.interrupt()` / `KILL` on a second connection; MySQL `KILL QUERY`; asyncpg cancel.

### Task P3 (Python): saved queries
As N9: memory, JSON file, and the databases plugin (`qodalis_cli_databases`, as `plugins/reports/qodalis_cli_reports/sql_store.py`); `data:manage` in `permissions/catalog.py`.

### Task D1 (.NET): contract, Mongo reader, policy, executor, routes, MCP
`src/Qodalis.Cli.Abstractions/DataExplorer/`, `src/Qodalis.Cli/Services/DataExplorer*.cs`, `Controllers/DataExplorerController.cs`, `Mcp/BuiltInMcpToolProviders.cs`. New interface members are default interface methods so existing providers compile. Tests in `tests/Qodalis.Cli.Tests/`.

### Task D2 (.NET): providers
All seven. Also: Mongo `distinct`; PostgreSQL and SQL Server primary keys; Elasticsearch checks the HTTP status; SQLite cancel through `SQLitePCL.raw.sqlite3_interrupt`; Redis result columns lower case.

### Task D3 (.NET): saved queries
Interface and in-memory + JSON file stores in the core; new package `plugins/data-explorer-efcore` modelled on `plugins/reports-efcore`; `data:manage` in `CliRoutePolicy` and `CliPermissionCatalog`.

### Task W1: Web CLI plugin (`wt-dx-web-cli/packages/plugins/data-explorer`)
The commands and behaviours of the spec's CLI section. Split `cli-data-explorer-command-processor.ts` (1238 lines) only as far as the new code needs: new files `lib/api.ts` (the routes), `lib/commands/*.ts` (one per new command), `lib/formatters/plan-formatter.ts`. Jasmine specs in `src/tests/` with a fake `context.http`. Run: `npx nx test data-explorer`, then `pkill -f "karma|ChromeHeadless"`. Update the README.

## Phase 5: Docs, run, review

### Task X1: Docs
Server READMEs not already updated by their tasks, `wt-dx-web-cli/docs/ai/03-server-plugins.md` (the provider contract and capabilities), the docs site's data explorer page, an "Unreleased" entry in each repo's changelog naming the breaking result-shape changes and the Mongo argument change.

### Task X2: Run locally (main session)
Build the Console module and place it where the Node worktree's plugin serves it (`wt-dx-node/plugins/data-explorer/console/`); start the Node demo with SQLite plus PostgreSQL, MongoDB, Redis and Elasticsearch in Docker (the demo's env variables); exercise every kind through the Console and the web CLI demo; repeat the Console pass against the Python and .NET demos; run the Playwright suite; stop and remove everything started.

### Task X3: Review (main session, with an Opus reviewer per repo)
Each repo's diff against the spec and the Review Focus list; the three servers' answers compared for the same requests on SQLite.
