# Reports plugin: design and build contract

Date: 2026-12-19. Servers at 1.0.0-beta.50, Console 1.0.0-beta.42 (no version bump in the feature branches; the
release bumps all packages together). Issues: qodalis-console#96 (the proposal this builds on), cli-server-node#135
(reference), cli-server-python#144, cli-server-dotnet#165, roadmap qodalis-console#82. First host: RateBell
(section 14).

Decisions (2026-12-19, the user): the Console builder ships with **both** a SQL editor and a **visual query builder**
in the first release; **PDF** is the HTML export rendered by a headless Chromium, in its own store plugin; every
export is **downloadable** from the Console and the terminal; features the plugin needs that are missing elsewhere
(query parameters in the SQL sources, a data explorer service for plugins, attachments in messaging, the shared
query editor) are **built as part of this work**. Taken as recommended: a run reads a source with the plugin's access,
not the viewer's (section 11); stored runs keep their rows only when exported or scheduled (section 6).

## 1. Intent

Define a report once (where the data comes from, its parameters, how it is shown), then view it in the Console,
download it in several formats, and send it on a schedule. Reports come from code (a host app or another plugin) or
from the Console (an admin, no deploy). Built once, generically; an app such as RateBell only configures it.

- **Installable from the Plugin store, like every plugin.** Nothing about reports goes into the core of the servers
  or the Console build. A server without it has no Reports page, no `reports` commands and no `/reports` routes.
- **RateBell is the first real host** (section 14): the first release covers what its hand-written admin Stats and
  Usage pages do.

## 2. Packaging (Plugin store)

Built like the Content plugin: a server package with a `qodalis` manifest, an entry `createPlugin(context)`, settings
shown in the Console, its Console page shipped inside the package.

| Package | Node (`plugins/…`) | Python (`plugins/…`) | .NET |
|---|---|---|---|
| reports | `@qodalis/cli-server-plugin-reports` (`reports`) | `qodalis-cli-server-plugin-reports` (`qodalis_cli_reports`) | `Qodalis.Cli.Plugin.Reports` (+ `.EfCore`) |
| reports-xlsx | `@qodalis/cli-server-plugin-reports-xlsx` (exceljs) | `qodalis-cli-server-plugin-reports-xlsx` (openpyxl) | `Qodalis.Cli.Plugin.Reports.Xlsx` (ClosedXML) |
| reports-pdf | `@qodalis/cli-server-plugin-reports-pdf` (playwright-core) | `qodalis-cli-server-plugin-reports-pdf` (playwright) | `Qodalis.Cli.Plugin.Reports.Pdf` (Microsoft.Playwright) |
| Console | `@qodalis/console-module-reports` (`qodalis-console/modules/reports`), copied into each reports package by `copy-console` (`console/extension.js`), served under `/qcli/reports` | | |

Manifest (Node `package.json` `qodalis` block; the Python and .NET entries carry the same fields):

```jsonc
{
  "kind": "server", "plugin": "reports", "entry": "./dist/plugin.js", "order": 70,
  "title": "Reports", "icon": "📊",
  "provides": ["reports"],
  "optional": { "jobs": "*", "messaging": "*", "data-explorer": "*" },
  "config": { "entries": [ /* the settings below */ ] }
}
```

`reports-xlsx` and `reports-pdf`: `requires: { "reports": "*" }`, order 71, they add their exporter through the
`reports` service.

Settings of `reports`:

| Key | Default | Meaning |
|---|---|---|
| `database` | `""` | a database of the databases plugin for definitions, runs, schedules, favorites (`QcliReport*` tables); empty: in memory |
| `maxRows` | `50000` | rows per dataset; more and the dataset is `truncated` |
| `timeoutSeconds` | `60` | per run (every dataset shares it) |
| `runRetentionDays` | `30` | stored runs and their files |
| `filesDir` | `""` | export files; empty: `<dataDir>/reports/files` |
| `linkSecret` | `""` | HMAC key of download links; empty: generated once and kept in the plugin's state |

Settings of `reports-pdf`: `chromiumPath` (`""`: Playwright's managed Chromium, installed by the plugin's
`postinstall`/first use with `playwright install chromium`; a Docker image sets the path of its own Chromium),
`pageSize` (`A4`), `landscape` (`false`), `maxConcurrent` (`2`).

**Other plugins ship reports** through the shared service: `context.provide('reports', reports)` (`ICliReports`:
`add(definition)`, `addDataProvider(provider)`, `addDataSource(id, handler, info?)` (a source of the built-in `code` provider), `addExporter(exporter)`, `run(id, params, user)`); a plugin with
`optional: { reports: "*" }` adds its own when `context.plugin('reports')?.status === 'loaded'`. In this work: jobs
("Runs by outcome per day", "Failed runs by job"), audit ("Actions per user and day"), users ("Sign-ups per week").

## 3. Report definition (one model for code and the Console)

```ts
interface ReportDefinition {
  id: string;                 // ^[a-z0-9][a-z0-9._-]{0,63}$ ; code reports may namespace: "ratebell.users"
  title: string; description?: string; category?: string; icon?: string;
  requiredPermission?: string;          // on top of reports:read / reports:run
  parameters: ReportParameter[];
  datasets: ReportDataset[];
  blocks: ReportBlock[];                // in order; width 1-12 on a 12-column grid (default 12)
  origin: 'code' | 'ui';                // set by the server
  version: number;                      // revision check on save (409 when stale), like content
  createdAt?: string; updatedAt?: string; updatedBy?: string;
}

interface ReportParameter {
  key: string;                          // ^[a-zA-Z][a-zA-Z0-9_]{0,63}$
  label: string; description?: string;
  type: 'string' | 'number' | 'integer' | 'boolean' | 'date' | 'datetime' | 'dateRange' | 'enum' | 'multiEnum';
  required?: boolean;
  default?: unknown;                    // dateRange: { from, to } or a preset name (below)
  min?: number; max?: number;           // number/integer; also min/max length for string
  options?: { value: string; label: string }[]          // enum / multiEnum, static
         | { dataset: string; value: string; label: string };   // from a dataset of the report (run first, without parameters)
}
```

dateRange presets: `today`, `yesterday`, `last-7-days`, `last-30-days`, `last-90-days`, `this-week`, `last-week`,
`this-month`, `last-month`, `this-quarter`, `this-year`, `last-year`; resolved in the run's time zone to
`{ from: <start, inclusive>, to: <end, exclusive> }` (ISO instants). A dateRange parameter `p` is bound as two values,
`p_from` and `p_to` in queries (section 5), and referred to as `p.from` / `p.to` in mappings and builder
conditions. Validation of parameter values (types, required, min/max, enum membership) answers 400 with
`{ error, code: 'invalid_parameter', parameter }`.

```ts
interface ReportDataset {
  id: string;                           // ^[a-zA-Z][a-zA-Z0-9_]{0,63}$
  source: {
    provider: string;                   // a data provider id (section 5a): 'data-explorer', 'code', or one a plugin adds
    source: string;                     // a source of that provider (a data explorer source name, a handler id, ...)
    query?: string;                     // free query in the provider's language (when the provider allows queries)
    model?: ReportQueryModel;           // the visual builder (section 4; when the provider/source supports it)
    options?: Record<string, unknown>;  // provider-specific settings, validated by the provider
  };                                    // exactly one of query / model, or neither for sources that need none (code handlers)
  params?: Record<string, string>;      // query parameter name -> report parameter ('range.from'); default: same names
  columns?: ReportColumn[];             // types, labels, formats; missing: inferred (section 5)
}

interface ReportColumn {
  key: string; label?: string;
  type: 'string' | 'number' | 'integer' | 'boolean' | 'date' | 'datetime' | 'duration';
  format?: 'number' | 'currency' | 'percent' | 'date' | 'datetime' | 'duration' | 'badge' | 'link' | 'bytes';
  decimals?: number;
  currency?: string; currencyColumn?: string;
  hidden?: boolean;                     // kept for charts, not shown in tables
}

type ReportBlock = { id: string; width?: number; title?: string } & (
  | { type: 'stat'; dataset: string; value: string; aggregate?: 'sum'|'avg'|'count'|'min'|'max'|'first'|'last';
      label?: string; format?: ReportColumn['format']; compare?: 'previous-period'; sparkline?: { x: string; bucket?: Bucket } }
  | { type: 'table'; dataset: string; columns?: string[]; sort?: { column: string; desc?: boolean };
      totals?: string[]; pageSize?: number }
  | { type: 'chart'; dataset: string; chart: ReportChart }
  | { type: 'text'; markdown: string }  // {{ params.x }}, {{ datasets.id.rowCount }}, {{ run.startedAt | date:'yyyy-MM-dd' }} (messaging template renderer)
);

type Bucket = 'hour' | 'day' | 'week' | 'month' | 'quarter' | 'year';

interface ReportChart {
  kind: 'line' | 'area' | 'bar' | 'donut' | 'scatter' | 'combo';
  x: string;
  series: { column: string; label?: string; aggregate?: 'sum'|'avg'|'count'|'min'|'max'; kind?: 'bar'|'line'; axis?: 'left'|'right' }[];
  splitBy?: string;                     // one series per value of this column (top 8, the rest summed as "Other")
  bucket?: Bucket;                      // x is a date: bucket it
  stacked?: boolean; horizontal?: boolean; percent?: boolean;
  yFormat?: ReportColumn['format']; y2Format?: ReportColumn['format'];
  limit?: number;                       // bar/donut: top N categories by the first series, rest as "Other"
}
```

`combo` is bars and lines on one x with an optional right axis (`series[].kind`, `series[].axis`). Heatmap is left for
later.

**`compare: 'previous-period'`**: the report must have exactly one dateRange parameter; the dataset is run again
with the range shifted back by its own length, and the stat carries `previous` and `change` (fraction).

## 4. Visual query builder (`source.model`)

For people who do not write SQL. Works on any source whose provider can compile the model (`compile`, section 5a).
The built-in `data-explorer` provider compiles it to SQL for sources with a known **dialect** (`postgres`,
`mssql`, `mysql`, `sqlite`; section 15 adds `dialect` to sources), with the rules below; another provider may
compile the same model to its own language (a Mongo aggregation, an Elasticsearch query, a REST filter). The
Console never sends a query for a builder dataset.

```ts
interface ReportQueryModel {
  from: { table: string; schema?: string; alias?: string };
  joins?: { table: string; schema?: string; alias: string; type: 'inner' | 'left';
            on: { left: string; right: string }[] }[];          // "alias.column" = "alias.column", ANDed
  columns: {
    column: string;                     // "alias.column" or "column" (the from table); "*" only with aggregate 'count'
    as?: string;                        // output name; default: the column name, or `${aggregate}_${column}`
    aggregate?: 'count' | 'countDistinct' | 'sum' | 'avg' | 'min' | 'max';
    bucket?: Bucket;                    // date truncation (UTC), grouped
  }[];
  where?: ReportQueryCondition[];       // ANDed
  orderBy?: { column: string; desc?: boolean }[];   // an output name or a column
  limit?: number;                       // <= maxRows
}

interface ReportQueryCondition {
  column: string;
  op: '=' | '!=' | '<' | '<=' | '>' | '>=' | 'in' | 'notIn' | 'contains' | 'startsWith' | 'endsWith'
    | 'isNull' | 'isNotNull' | 'between' | 'inRange';
  value?: unknown | { param: string };  // a literal or a report parameter ("range.from"); 'in'/'notIn': an array or a multiEnum param
  // 'inRange': value is { param: 'range' } of a dateRange: column >= from AND column < to
  // 'between': value is [low, high] (each a literal or { param })
}
```

- **Group by** is implied: every non-aggregated column (bucketed or not) when any column is aggregated.
- **Identifiers** must exist in the source's schema (`getSchema`): unknown table or column answers 400
  `{ code: 'unknown_column', column }`. They are quoted per dialect (`"x"`, `[x]`, `` `x` ``), never taken from
  free text otherwise. Values are always bound parameters (`@p0`, `@p1`, ... through the source's binding).
- **Buckets per dialect** (UTC, weeks start Monday, independent of server settings): postgres `date_trunc`;
  mssql `DATEADD(<unit>, DATEDIFF(<unit>, 0, col), 0)` (works on every supported version), week as the Monday
  `DATEADD(day, -((DATEDIFF(day, 0, col)) % 7), CAST(col AS date))` (day 0 = 1900-01-01 was a Monday); mysql
  `DATE_FORMAT` for month/year/hour, `DATE_SUB(DATE(col), INTERVAL WEEKDAY(col) DAY)` for week; sqlite `strftime`
  and `date(col, '-6 days', 'weekday 1')` for week. The compiled SQL for every vector model is fixed in the shared
  vectors (written with the Node reference), so the three servers emit the same text.
- `contains`/`startsWith`/`endsWith` bind `%v%` / `v%` / `%v` with `LIKE` (ESCAPE `\`; `%`, `_` and `\` in the value
  escaped); case-insensitive (`ILIKE` on postgres, `LOWER(col) LIKE LOWER(@p)` elsewhere).
- `POST /reports/compile { provider, source, model }` answers `{ query, language, parameters }` (the Console's "Show
  query"); "Convert to query" turns a builder dataset into a query dataset (one way), only when the provider
  allows free queries on that source.

## 5a. Data providers (pluggable, nothing hard-coded)

Every dataset reads through a **data provider**. The reports plugin knows no data source itself: it keeps a registry
of providers and calls them through one interface. Two are built in; any plugin or host adds more.

```ts
interface IReportDataProvider {
  id: string;                           // ^[a-z0-9][a-z0-9._-]{0,63}$  ('data-explorer', 'code', 'http', 'mongo-atlas', ...)
  title: string;                        // shown in the Console's source picker
  /** The sources this caller may use (writing reports), or all of them (caller undefined: the plugin's own access). */
  sources(caller?: ReportsCaller): Promise<ReportSourceInfo[]> | ReportSourceInfo[];
  schema?(source: string, caller?: ReportsCaller): Promise<SourceSchema>;      // tables/fields with types (builder, column pickers)
  compile?(source: string, model: ReportQueryModel, params: Record<string, unknown>, options: { lenient: boolean }): CompiledQuery; // { query, language, parameters }
  validate?(dataset: ReportDataset, caller?: ReportsCaller): void;             // provider-specific checks of query/options; throws ReportError
  canUse(caller: ReportsCaller, source: string): boolean;                     // writing a report on this source (source_forbidden otherwise)
  execute(request: ReportDataRequest): Promise<ReportDataResult>;
}

interface ReportSourceInfo {
  id: string; title: string; description?: string;
  language?: string;                    // the query language for the editor: 'sql', 'json', 'mongo', 'promql', 'text', ...
  dialect?: string;                     // for SQL: 'postgres' | 'mssql' | 'mysql' | 'sqlite'
  capabilities: { query: boolean; builder: boolean; schema: boolean; parameters: boolean; params?: ReportParameter[] };
  // params: a source (code handler) may declare the parameters it understands, offered to the report in the builder
}

interface ReportDataRequest {
  source: string; query?: string; model?: ReportQueryModel; options?: Record<string, unknown>;
  parameters: Record<string, unknown>;  // every report parameter (dateRange as <key>_from/<key>_to) + dataset.params mappings
  resolved: Record<string, unknown>;    // the resolved report parameters ({ from, to } objects), for providers that prefer them
  maxRows: number; timeoutMs: number; signal: AbortSignal; timeZone: string;
  user?: string; caller?: ReportsCaller; services: unknown; origin: 'reports';
}

interface ReportDataResult { columns?: ReportColumn[] | { key: string; type?: string }[]; rows: unknown[][] | Record<string, unknown>[]; truncated?: boolean }
```

- **Registration**: `ICliReports.addDataProvider(provider)` (the `reports` service); a plugin loading before reports
  shares it under `reports.providers:<id>` (as definitions, decision 23); code: `builder.addDataProvider(...)`.
  A provider id registered twice: the later replaces the earlier, logged.
- **Built-in `data-explorer`**: every data explorer source (SQL, Mongo, Elasticsearch, Redis, … any data explorer
  provider), through the `data-explorer` service; `capabilities.query` true, `builder` true for SQL sources with a
  dialect (the SQL compiler of section 4), `schema` when the source has one, `parameters` true for sources that bind
  them (section 15.2); `canUse` = the data explorer's `canQuery`.
- **Built-in `code`**: the handlers registered with `addDataSource(id, handler, info?)` (`info`: title, description,
  declared parameters); `capabilities` all false except `parameters`; `canUse` needs `reports:admin`.
- **Plugins can ship providers**: e.g. an `http` provider (a REST/JSON endpoint with a JSON-path to the rows, auth
  from the secrets vault later), a `command` provider (a server command's typed output), a spreadsheet or CSV-file
  provider, a metrics provider (Prometheus `promql`). None of them is in this work; the interface must make them
  possible without touching the reports plugin.
- **API**: `GET /reports/providers` (`{ id, title }[]`); `GET /reports/sources?provider=` lists sources of every
  provider the caller may use, each `{ provider, ...ReportSourceInfo }`; `GET /reports/sources/{provider}/{source}/schema`;
  `POST /reports/compile { provider, source, model }`; `POST /reports/preview` uses the providers too.
- **Errors**: an unknown provider or source is 400 `unknown_source` on save and a dataset error at run time (a
  provider removed after a report was saved fails only that dataset); a provider without `compile` refuses a model
  (`builder_unsupported`), without `capabilities.query` refuses a query (`query_unsupported`).
- **Console**: the source picker groups sources by provider; the dataset editor offers Visual when
  `capabilities.builder`, Query (with the editor in `language`, SQL with completion) when `capabilities.query`, and
  neither for a code source (its declared parameters can be added to the report in one click).

## 5. Datasets and runs

- **Query** (`source.query`, provider `data-explorer`): runs through the data explorer service (section 15) on the named source, with the
  report parameters bound by name (`@name`). A dateRange parameter `range` is bound as **`@range_from`** and
  **`@range_to`** (placeholders cannot hold dots); `params` maps query names to report parameters when they differ
  (`{ "start": "range.from" }`). Read-only: the data
  explorer's read-only check plus the source's read-only transaction where the driver has one; `timeoutSeconds`;
  `maxRows`. A source that cannot bind parameters refuses a dataset with parameters (`parameters_unsupported`).
- **Builder** (`source.model`): compiled by the provider (section 4), then run like a query.
- **Handler** (provider `code`): `(params, context) => rows | { columns, rows }` registered with `addDataSource(id, handler, info?)`;
  `context`: `{ user, signal, maxRows, timeZone, services }`. Rows are arrays (with columns) or objects (columns
  from the first object's keys).
- **Column inference** when `columns` is missing or partial: from the source's column types when it reports them,
  else from the first 100 non-null values (number, integer, boolean, ISO date/datetime strings, else string).
- Datasets run in parallel (at most 4 at once); each has its own error; the run is `partial` when some failed.
  `run.datasets` (and every export: CSV zip entries, XLSX sheets) follow the **definition order**, never the order
  datasets finished in.

`POST /api/v1/qcli/reports/{id}/run` with `{ params, timeZone? }` (timeZone: IANA, default `UTC`) answers:

```ts
interface ReportRun {
  id: string; reportId: string; reportVersion: number; reportTitle: string;
  params: Record<string, unknown>;      // resolved (presets turned into { from, to })
  timeZone: string;
  status: 'completed' | 'failed' | 'partial';
  startedAt: string; duration: number; user?: string; trigger: 'manual' | 'schedule' | 'api' | 'export';
  datasets: Record<string, { columns: ReportColumn[]; rows: unknown[][]; rowCount: number; truncated: boolean;
                             error?: { code: string; message: string } }>;
  charts: Record<string, ReportChartData>;    // per chart block id (section 7)
  stats: Record<string, { value: number | null; previous?: number | null; change?: number | null; sparkline?: number[] }>;
  texts: Record<string, string>;              // per text block id: the rendered markdown
  files: { format: string; name: string; size: number; createdAt: string }[];
}
```

Values on the wire: dates and datetimes as ISO strings, numbers as numbers (decimals as numbers; bigint above 2^53
as strings), null as null.

## 6. Stored runs

Every run is stored (`QcliReportRuns`) without rows; the rows (and files) are kept only for runs that were exported
or scheduled (D4), so a download link and the run history can reopen them. Deleted after `runRetentionDays` (a
cleanup pass at start and every hour). `GET /reports/{id}/runs` (paged) and `GET /reports/{id}/runs/{runId}`
(rows when kept, else `datasets` without rows and `rowsKept: false`).

## 7. Charts

**The server computes chart data** (bucketing in the run's time zone, aggregation, split, top-N and "Other",
percent) so the Console, the terminal and every exporter draw the same numbers:

```ts
interface ReportChartData {
  kind: ReportChart['kind'];
  categories: (string | number)[];      // x values in order; dates as ISO bucket starts
  xType: 'category' | 'date' | 'number';
  series: { key: string; label: string; values: (number | null)[]; kind?: 'bar' | 'line'; axis?: 'left' | 'right' }[];
  total?: number;                       // donut
  truncated?: boolean;
}
```

Rules (weeks start Monday; quarter = Jan/Apr/Jul/Oct; empty buckets inside the range are filled with null for line
and 0 for bar; "Other" is labelled `Other`; series order follows the definition, split series by descending total)
are fixed by **shared test vectors** `2026-12-19-reports-vectors.json` (next to this spec, written with the Node
reference) that the three servers run: chart data, parameter presets, builder SQL per dialect, CSV escaping.

**Server-side SVG**: each server has a chart-to-SVG renderer (line, area, bar incl. stacked/horizontal, donut,
scatter, combo) drawing `ReportChartData` with the Console's light-theme palette, used by the HTML export and, through
it, PDF and PNG. Vectors check the computed scale and ticks (nice numbers), not SVG bytes.

## 8. Exporters and downloads

`IReportExporter { format, title, contentType, extension, export(run, definition, options) -> stream/bytes }`,
registered with `addExporter`. `/capabilities` lists the formats (section 13).

| Format | Package | Content |
|---|---|---|
| `csv` | reports | one dataset (`dataset=` option), or a zip with one CSV per dataset; UTF-8 with BOM, RFC 4180 quoting, `,` separator (`;` with `separator=semicolon`) |
| `json` | reports | the run |
| `html` | reports | one self-contained file: title, parameters, run time, stats, tables (all rows, up to `maxRows`), charts as inline SVG, text; no external URL; print CSS |
| `svg` | reports | one chart block (`block=`) |
| `xlsx` | reports-xlsx | a sheet per dataset (typed cells, number formats, frozen header, autofilter, column widths), a first "Summary" sheet with the parameters and stats |
| `pdf` | reports-pdf | the HTML export printed by Chromium (page size, orientation, header with title, footer with run time and page numbers) |
| `png` | reports-pdf | one chart block, the SVG screenshotted by Chromium |

**Downloads**:
- `GET /api/v1/qcli/reports/{id}/export?format=<f>&params=<url-encoded JSON>&timeZone=&dataset=&block=` runs the
  report and answers the file with `Content-Disposition: attachment; filename="<report-id>-<yyyy-MM-dd-HHmm>.<ext>"`
  (RFC 5987 `filename*` too). The run is stored with its rows and the file (`trigger: 'export'`).
- `GET /api/v1/qcli/reports/{id}/runs/{runId}/export?format=` exports a stored run (rows kept) and caches the file.
- `GET /api/qcli/reports/files/{token}` (no sign-in) serves a stored file by a signed token
  (`base64url(runId.format.expiry).hmac`, HMAC-SHA256 with `linkSecret`, expiry at most `runRetentionDays`), used in
  emails and share links. `POST /reports/{id}/runs/{runId}/link { format, expiresInHours? }` makes one
  (`reports:run`).
- Console: the export menu downloads the file (blob + the server's file name) for every announced format.
- Terminal: `reports export` downloads it through the CLI's file download (section 12).

## 9. Storage

Like Content: `database` setting → tables in a database of the databases plugin, created by a migration source
`qcli-reports`; in memory without a database. .NET: `Qodalis.Cli.Plugin.Reports.EfCore`
(`AddReportsEfCore<THostDbContext>()`, `modelBuilder.ApplyQcliReports()`) like `AddContentEfCore`.

| Table | Columns |
|---|---|
| `QcliReports` | `Id` (pk), `Title`, `Category`, `Definition` (JSON text), `Version`, `CreatedAt`, `UpdatedAt`, `UpdatedBy` |
| `QcliReportRuns` | `Id` (pk), `ReportId` (idx), `ReportVersion`, `Status`, `Trigger`, `User`, `Params` (JSON), `TimeZone`, `StartedAt` (idx), `Duration`, `Summary` (JSON: dataset row counts, errors, stats), `Data` (JSON rows, nullable), `Files` (JSON) |
| `QcliReportSchedules` | `Id` (pk), `ReportId` (idx), `Name`, `Cron`, `TimeZone`, `Params` (JSON), `Formats` (JSON), `Delivery` (JSON), `Enabled`, `LastRunAt`, `LastRunId`, `LastStatus`, `CreatedAt`, `UpdatedAt` |
| `QcliReportFavorites` | `UserId`, `ReportId` (pk both) |

Code reports are not stored; a UI report with the id of a code report is refused (409 `id_taken`). Export files are
in `filesDir/<runId>/<name>`, deleted with the run.

## 10. Schedules and delivery

- `Schedule { id, reportId, name, cron (5 fields), timeZone, params, formats[], delivery, enabled, last… }`;
  `delivery`: `{ kind: 'messaging', channel: 'email'|'telegram'|..., to: string[] (addresses or `user:<id>`), attach: boolean }`
  or `{ kind: 'hook' }` or `null`.
- Each enabled schedule is a jobs-plugin job `reports:schedule:<scheduleId>` (group `reports`, tags `reports`,
  `report:<reportId>`, overlap skip), created/updated/removed with the schedule; registered from the store on start.
  Without the jobs plugin, schedules answer 409 `jobs_unavailable` and the Console hides the tab.
- A scheduled run: runs with the schedule's params (presets resolved at run time in its time zone), stores rows,
  makes each format's file, then delivers:
  1. `{ kind: 'hook' }`: the host's `ICliReportDelivery.deliver(run, files, schedule)` (apps with their own mail).
  2. `{ kind: 'messaging' }`: the messaging service sends template `reports.run.delivered` (default templates for
     email and chat: subject `{{ report.title }} — {{ run.date }}`, the stats as a list, a link per file); with
     `attach: true` the files go as **attachments** (section 15) when the provider supports them, else links.
  3. `null`: stored only, shown in the run history.
- **Split API and worker** (RateBell): register the plugin in both with the same database; only a process whose
  jobs plugin has a scheduler registers schedule jobs. On a schedule change the API publishes
  `reports.schedules.changed` on the server event bus; the worker reloads; it also reloads every 5 minutes.

## 11. API and permissions

Admin API (`/api/v1/qcli/reports`, CLI auth); lists paged with `page` (1-based), `size` (default 25, max 100),
answering `{ items, total }`.

| Method | Path | Permission |
|---|---|---|
| GET | `/reports?q=&category=&origin=&favorite=true&page=&size=` (items without datasets' queries) | `reports:read` |
| GET | `/reports/categories` | `reports:read` |
| GET | `/reports/{id}` | `reports:read` (+ `requiredPermission`) |
| POST | `/reports` · PUT `/reports/{id}` (body has `version`; 409 when stale) · DELETE `/reports/{id}` (UI only; 409 `code_report`) | `reports:write` |
| POST | `/reports/{id}/duplicate { id?, title? }` (code or UI report → new UI report) | `reports:write` |
| POST | `/reports/preview { definition, params, timeZone, maxRows? (<=200) }` → a run, not stored | `reports:write` |
| POST | `/reports/compile { provider, source, model }` → `{ query, language, parameters }` | `reports:write` |
| GET | `/reports/providers` · `/reports/sources?provider=` (section 5a) · `/reports/sources/{provider}/{source}/schema` | `reports:write` |
| POST | `/reports/{id}/run` | `reports:run` (+ `requiredPermission`) |
| GET | `/reports/{id}/export?...` | `reports:run` |
| GET | `/reports/{id}/runs` (paged) · `/reports/{id}/runs/{runId}` · `/reports/{id}/runs/{runId}/export` · POST `.../link` | `reports:read` / `reports:run` |
| GET, POST | `/reports/{id}/schedules` · PUT, DELETE `/reports/{id}/schedules/{sid}` · POST `.../{sid}/run-now` | `reports:schedule` |
| PUT, DELETE | `/reports/{id}/favorite` | `reports:read` |
| GET | `/reports/{id}/definition` (JSON download) · POST `/reports/import` (`{ definition, overwrite? }`) | `reports:read` / `reports:write` |

- **Write rights on data**: saving, previewing or compiling a UI report whose datasets use a source needs the data
  explorer's right to query that source (the same check the data explorer API makes for the caller); otherwise 403
  `source_forbidden`. Handler datasets need `reports:admin`.
- **Run rights (D3)**: a run reads the sources with the plugin's access, so a `reports:run` holder sees the result
  without query rights. That is why writing reports is restricted.
- Permissions in the catalog with labels: `reports:read`, `reports:run`, `reports:write`, `reports:schedule`,
  `reports:admin` (settings, delete any run).
- Audit: `reports.report.create|update|delete|import|duplicate`, `reports.export` (format, run id),
  `reports.schedule.create|update|delete|run`, `reports.link.create`.
- Errors: `{ error, code }`; codes `not_found`, `invalid_definition` (with `path`), `invalid_parameter`,
  `unknown_column`, `source_forbidden`, `parameters_unsupported`, `stale_version`, `code_report`, `id_taken`,
  `jobs_unavailable`, `format_unavailable`, `timeout`.

## 12. Terminal and MCP

Server commands, like `content`: the reports plugin registers the `reports` command processor, so it works from the
web terminal of any client and needs no web-cli package.

- `reports list [--category] [--q] [--json]`, `reports show <id>` (parameters, datasets, blocks)
- `reports run <id> [--param key=value]... [--tz Europe/Chisinau] [--json]`: stats, tables and charts through output
  v2 (chart blocks as the terminal's chart output, tables paged).
- `reports export <id> --format csv|json|html|xlsx|pdf|svg|png [--param ...] [--dataset] [--block]`: answers a
  download (output v2 file result), so the web terminal saves it.
- `reports runs <id>`, `reports schedules <id>`, `reports schedule run <sid>`.

**Creating and editing from the terminal** (the user asked for it: everything the Console's builder does is doable
from commands). Every step is an output v2 prompt (section 3 of the output v2 spec) with a flag of the same name, so
the same command runs as an interactive wizard in the web terminal and non-interactively in scripts, jobs and MCP
(a missing required value without a prompt is a usage error naming the flag). Same permissions and validation as the
API (`reports:write`, source rights).

- `reports create [--id] [--title] [--category] [--description]`: the wizard:
  1. id, title, category (select from existing + new);
  2. parameters: add any number (`--param-def key:type[:default]`, e.g. `range:dateRange:last-30-days`), with
     options for enum/multiEnum;
  3. datasets: add one or more: provider (select from `/reports/providers`), source (select, grouped by provider),
     then by the source's capabilities: **visual** (table select from the schema, columns multiselect, per column an
     aggregate or a bucket, conditions as `column op value|@param`, order, limit) or **query** (one line, or
     `--query-file <path>` from the filesystem plugin when present, or several lines ended by an empty line), or
     nothing for a code source; a preview of the first 10 rows after each dataset (`--no-preview`);
  4. blocks: suggested from the datasets (a table per dataset, a line/bar chart when there is a date or category
     column and a numeric one, a stat for single-value datasets), accepted, edited or replaced per block;
  5. a summary and a confirm (`--yes`), then saved; prints the id and `reports run <id>`.
- `reports edit <id>`: a menu (select) of what to change: details, parameters, datasets, blocks, layout (width,
  order); each opens the same steps as create for that part. Scriptable forms: `reports set <id> --title … --category …`,
  `reports params add|rm <id> …`, `reports datasets add|rm|edit <id> …`, `reports blocks add|rm|move|edit <id> …`.
- `reports import --json '<definition>'` / `reports import --url <https url>` (`--overwrite`),
  `reports definition <id>` (prints the JSON, to copy or save), `reports duplicate <id> [--id] [--title]`,
  `reports rm <id>` (confirm), `reports preview <id> [--param …]` (an unsaved run of the current definition).
- `reports schedules add <id>` (wizard: cron with presets, time zone select, params, formats multiselect, delivery
  and recipients, attach), `reports schedules rm|enable|disable|run <sid>`.
- Every choice from a known list is a select prompt fed by the server's list, never free text: providers, sources,
  tables, columns, aggregates, buckets, operators, chart kinds, formats, time zones, channels, and **permissions**
  (`requiredPermission`: a single select from the server's permission catalog, grouped, label + name; a value not
  in the catalog is allowed only through the flag). The Console does the same with the kit's `PermissionSelect` /
  `PermissionMultiSelect` (the user's rule for every permission field in the Console).

MCP: read-only tools `reports_list`, `reports_get`, `reports_run` (summary + first 50 rows per dataset),
`reports_export` (returns a signed link), `reports_providers`, `reports_sources`, `reports_schema`; and, not in
read-only mode, `reports_create`, `reports_update` (full definition with `version`), `reports_delete`,
`reports_preview`, `reports_compile`, `reports_schedule_create|update|delete`, so an AI client can build reports
with the same validation (a definition error returns the path and message, so the client can fix it).

## 13. Console module (`qodalis-console/modules/reports`)

Group `insights`, permission `reports:read`, 11 languages, an error boundary per block, every list paged with the
pager in the URL, Save disabled while the form is invalid.

- **List**: search, category filter, favorites, origin badge ("From code"), New, Import.
- **Viewer**: parameter form (dateRange with presets and a custom range, enum selects, multiEnum chips), Run, blocks
  on the 12-column grid (one column on a phone), export menu (each announced format, downloads), share link (the
  parameters in the URL), Duplicate, Edit (UI reports), tabs Runs and Schedules.
- **Builder** (UI reports): details (id, title, category, icon, description, required permission); parameters
  (add, type, default, options); datasets, each in one of two modes:
  - **Visual**: source picker (SQL sources with a dialect), table picker from the schema, joins (table, type, on
    columns), columns with aggregate and bucket, conditions (column, operator, literal or a parameter), order,
    limit; "Show SQL" (compile) and "Convert to SQL";
  - **SQL**: the shared SQL editor (moved from the data explorer to the kit) with `@param` completion;
  - both with a 200-row preview from `/reports/preview`;
  blocks (type, dataset, chart form fed by the preview's columns: kind, x, series, split, bucket, stacked,
  formats), layout by width and order (move up/down), live preview of the whole report; import/export JSON.
- **Schedules tab**: list, add/edit (cron with presets daily/weekly/monthly, time zone, params, formats, delivery
  channel and recipients, attach), run now, last status.
- **Overview widget**: a stat or chart block can be pinned to the Overview (`reports.widget` setting per user).
- **Kit** (`@qodalis/console-kit`): `Chart` (all kinds, from `ReportChartData`, tooltip, legend toggle, table view),
  `StatBlock`, `ReportTable` (typed formats, sort, totals, paging), `SqlEditor` (moved from the data explorer, which
  then imports it from the kit). The jobs page's `LineChart`/`ColumnChart` keep working.

`/capabilities`: `reports: { formats: [{ format, title, contentType }], schedules: bool, delivery: ['hook'|'messaging'],
builder: bool (data explorer service present), attachments: bool }`.

## 14. RateBell as the first host

RateBell has hand-written admin statistics: `GET /admin/stats` (users by plan, country, sign-in; sign-ups and totals
by day; bots by condition, country, channel type, created by day; notifications per day and channel; failed jobs by
job; country coverage) and `GET /admin/usage` (active users, platforms, versions, retention, features, bots,
notifications, MRR by plan and currency, public API requests by plan, funnel), drawn with recharts in its admin
web, plus a `stats` CLI command. These become reports (RateBell .NET, by code, like Content):

```csharp
cli.AddReports(r => r
        .AddDataSource("ratebell.stats", async (p, ctx) => /* IGetAdminStatsService, existing queries */)
        .AddDataSource("ratebell.usage", async (p, ctx) => /* IGetAdminUsageService */)
        .AddReport(RateBellReports.Users).AddReport(RateBellReports.Bots).AddReport(RateBellReports.Notifications)
        .AddReport(RateBellReports.Usage).AddReport(RateBellReports.Revenue)   // Revenue: requiredPermission billing.view
        .UseDelivery<RateBellReportDelivery>())                                 // its own email until it uses messaging
   .AddReportsEfCore<RateBellDbContext>()
   .AddReportsPdf().AddReportsXlsx();
```

- Datasets are handlers over the existing services first (no copied SQL), so the numbers match today's pages; SQL
  and visual datasets on the `ratebell` Postgres source are for reports an admin builds in the Console.
- Registered in both `RateBell.Api` and `RateBell.Jobs` with the same database; schedules run in the worker. First
  schedule: a weekly "RateBell week" PDF to the owner.
- Permissions on RateBell roles: `reports:read`/`reports:run` for staff with `audit.view`; `reports:write`,
  `reports:schedule` for the owner; Revenue needs `billing.view`.
- The API image gets Chromium for `reports-pdf` (the Playwright .NET package's `playwright.ps1 install chromium`
  in the Dockerfile, or the distro's chromium with `chromiumPath`), within the API's memory limit (512 MB: PDF
  concurrency 1 on RateBell).
- After parity, the Stats and Usage tabs of RateBell's admin web link to the Console's Reports page and are removed.

**User-facing app (later, a direction)**: a monthly "Your currencies" report for Premium users (the pairs of their
bots, best bank per month, savings): an `audience: 'users'` schedule that runs per recipient with parameters from a
host hook (`recipientParams(userId)`), `reports:self`, and the public site showing a run through a signed link.

## 15. Prerequisites built in this work (missing today)

1. **Data explorer service for plugins** (servers' core): the server shares `data-explorer` (`context.services`):
   `sources(): { name, language, dialect?, readOnly }[]`, `schema(name)`, `execute({ source, query, parameters,
   maxRows, timeoutMs, signal, caller?, readOnly: true }) -> DataExplorerResult`, `canQuery(caller, source)`. It goes
   through the same executor as the API (policy, read-only check, masking, row cap, audit with `source: reports`).
   Sources get an optional `dialect` (`postgres`, `mssql`, `mysql`, `sqlite`) set by their plugins.
2. **Named parameter binding in the SQL sources** (Postgres, SQL Server, MySQL; SQLite already binds): `@name` in
   the query is bound from `parameters`, rewritten to the driver's placeholder (`$1`, `@name`, `?`) outside string
   literals, quoted identifiers and comments; an array value expands to a list for `IN (@x)`; a missing parameter is
   an error (`missing_parameter`); `@@` stays (SQL Server variables). The data explorer page gets a parameters panel
   (name/value rows) so people can use it too. Same in the three servers, checked by shared vectors.
3. **Attachments in messaging**: `OutboundMessage.attachments?: { name, contentType, content (base64 or bytes),
   size }[]`; provider capability `attachments` (SMTP, Resend: yes; Telegram: `sendDocument`, one per message;
   webhook: base64 in the JSON; console/capture: names and sizes only); a limit setting `maxAttachmentBytes`
   (default 10 MB); the API accepts them in `POST /messages` too. Without support: the send fails with
   `attachments_unsupported` unless the caller allows links (the reports plugin then sends links).
4. **Shared SQL editor** in `@qodalis/console-kit` (moved from the data explorer module).

Decisions from the Node build of items 1-2 (binding for Python and .NET):

- The `data-explorer` service exists on every server from the start (before any plugin loads), also with no source;
  a plugin checks `sources().length`, not the service's presence. `execute` never throws: refusals and failures are
  in the result (`success`, `error`, `errorCode`). It is always read-only; `origin` goes into the audit metadata
  (the audit `source` stays the data source's name). A call without a caller is not rate-limited (trusted code);
  with a caller it uses that caller's bucket.
- The API, the MCP tools and the service share one executor. Timeouts and aborts now stop waiting for the driver
  (the executor races the query against the signal); a caller abort answers `Query cancelled`.
- `bindNamedParameters(query, parameters, style)` in the abstractions; styles: `dollar` (Postgres: `E''` strings,
  `$$` quotes, nested comments), `question` (MySQL: backslash escapes, `"…"` strings, `#` comments), `named` (SQL
  Server and SQLite: `[x]` identifiers). An array in `named` style expands to `@ids_0, @ids_1, …` with the values
  by those names. SQLite binds through the helper too (`:name` and `$name` still work; dates as ISO strings,
  booleans as 0/1). Providers rewrite only when parameters are given. A missing name: `errorCode:
  'missing_parameter'`. Cases: `2026-12-19-reports-param-binding-vectors.json` next to this spec (67 cases).

### Decisions from the Node engine (binding for Python and .NET; the vectors pin them)

1. Text blocks use a copy of messaging's template renderer inside the reports package (messaging is optional); a
   test keeps the copy identical to messaging's output. The renderer takes an optional time zone
   (`render(template, data, { timeZone })`, default UTC) used by the `date` filter, in messaging too; reports passes
   the run's time zone (a Europe/Chisinau range starting at local midnight shows that local day). Cases with a
   `timeZone` are in the shared messaging template vectors.
2. Presets: `last-N-days` includes today (`from` = start of today minus N-1 days, `to` = start of tomorrow). A
   date-only value means the start of that day; `to` is exclusive; `from > to` is `invalid_parameter`.
3. Parameter input: a dateRange takes a preset, `{ from, to }` (to exclusive), a JSON string or the text form
   `from..to`, which people type (terminal, share links): there a date-only `to` is the LAST day, included (resolved
   to the start of the next day); a `to` with a time stays exclusive. A multiEnum takes a JSON
   array or comma-separated text; an optional parameter without a value is `null`. Options from a dataset are not
   membership-checked. Naive datetimes are UTC for data values and the run's time zone for parameters.
4. A definition without `origin`/`version` gets `ui`/`1`. Block ids: `^[a-zA-Z][a-zA-Z0-9_-]{0,63}$`. Column
   references are checked only where the columns are known (declared columns or a builder's output names).
5. Builder SQL: values bound as `@p0..@pN`. "Show SQL" compiles leniently (a missing parameter binds `null`); a run
   refuses it (`invalid_parameter`). An unknown table is `unknown_column` with the table in `column`. `count(*)` is
   named `count`. `= null`/`!= null` become `IS NULL`/`IS NOT NULL`; an empty `in` is `1 = 0`, an empty `notIn`
   `1 = 1`. LIKE escapes `\ % _` (and `[` on SQL Server). A column is bucketed or aggregated, not both. Postgres:
   `date_trunc('<unit>', col, 'UTC')` for `timestamptz` columns, `date_trunc('<unit>', col)` otherwise (the schema
   gives the type).
6. A dataset handler/adapter receives every report parameter (dateRange as `p_from`/`p_to`) plus the dataset's
   mappings and binds only the names the query uses. Stat: default aggregate `first`; `count` counts non-null
   values; sparkline gaps are 0; a failed previous period gives `previous: null`; `change` is null when previous is
   0. Text blocks see `params`, `report`, `run { id, startedAt, date, timeZone, user, trigger }`,
   `datasets.<id> { rowCount, truncated, error }`; a template error renders `[template error: …]` without failing
   the run. A dataset error without a code is `dataset_failed`.
7. Chart data: series key = the column, `column.aggregate` when a column appears twice, `key:value` when split.
   Split: top 8 by total, then `Other`; `limit`: top N by the first series, `Other` last, category x only. A null x
   is `(empty)`. `truncated` only from a truncated dataset or the 10,000-bucket cap. A date x without a bucket groups
   by the exact instant; with a range the grid is the range's buckets plus the data's. Percent: share of the
   category (bar, area) or of the total (donut; `total` stays absolute).
8. SVG: stacked/horizontal/percent come from the chart definition as renderer options. Palette: the Console's tag
   colors. Date labels `yyyy-MM-dd`, `yyyy-MM` (monthly or coarser), `MM-dd HH:mm`, in the run's time zone.
   `niceRange` handles negative values (equals `niceScale` when min >= 0).
9. Formats: `percent` values are already percentages (25 = 25 %); `duration` is milliseconds; `bytes` uses 1024.
10. CSV: header = label or key; hidden columns skipped; CRLF; BOM; one dataset (or `dataset=`) gives one CSV,
    otherwise a zip of `<datasetId>.csv` without the failed ones. Formula injection: a non-numeric cell whose text
    starts with `=`, `+`, `-`, `@`, tab or CR gets a leading `'`. XLSX writes such strings as strings, never formulas.
11. File names `<id>-<yyyy-MM-dd-HHmm>.<ext>` in the run's time zone, `-<dataset|block>` added for csv/svg parts.
    HTML renders markdown links as `text (url)` (no anchors) and shows every row.
12. The zip writer is a small store-only writer (no dependency).

### Decisions from the Node provider refactor (binding for Python and .NET)

27. `IReportDataProvider.compile` may be async (the data explorer reads the schema first). A source without a schema
    answers 400 `schema_unsupported`; a builder dataset on a source without a SQL dialect is `builder_unsupported`;
    an unregistered code handler at run time is `unknown_source`.
28. Stored definitions in the old `kind` shape are upgraded when read, imported or saved.
29. Stats (delivery messages, HTML, XLSX, PDF, and the Console) use one rule: the block's `format` wins over the
    column's; decimals and currency come from the column; with `currencyColumn`, the first row's value.
30. Terminal authoring: repeatable `--dataset <id>` / `--block <id>` groups; "add another?" and the edit menu are
    terminal-only (no flag; `reports edit` without a terminal points to `set|params|datasets|blocks`);
    `--query-file` reads through the server's file storage (refused without it); `import --url` is https only,
    refuses localhost and private addresses, 15 s timeout, 1 MB.
31. The plugin gets the server's permission catalog (Node: an optional `setPermissionCatalog` on the mounted plugin,
    called at mount) for the `requiredPermission` select; Python and .NET give the plugin the same catalog.
32. MCP: `reports_providers`, `reports_sources`, `reports_schema` need `reports:write` (as the API); the write tools
    are hidden in read-only mode; a definition error returns `path: message` and `{ error, code, path }` with
    `isError`.

### Decisions from the Node plugin wiring (binding for Python and .NET)

13. A run calls the data explorer service without a caller (the plugin's access) with `origin: 'reports'`, binding
    only the `@names` the query uses (names inside strings, comments and `@@x` are ignored); builder datasets bind
    their compiled `p0…` values.
14. Save, preview, compile, import and duplicate check source rights before anything else (before `id_taken`), so a
    caller without rights cannot probe ids. Reserved report ids (API paths): `categories`, `preview`, `compile`,
    `sources`, `providers`, `import`, `files`.
15. A reopened stored run without kept rows has `rows: []` and `rowsKept: false`; exporting it is 404 `not_found`
    (a file made earlier is still served).
16. Links: `expiresInHours` defaults to 24, at most `runRetentionDays × 24`; token
    `base64url("<runId>.<format>.<expirySeconds>").base64url(HMAC-SHA256)`, compared in constant time; a bad token
    is 404, an expired one 410 `link_expired`. Absolute: `publicBaseUrl` when set, else the request's origin
    (trust-proxy aware); a scheduled delivery without `publicBaseUrl` attaches files when it can, else sends no links
    and logs a warning. `linkSecret` is a sensitive setting; empty: generated once into
    `<dataDir>/plugin-data/reports/link-secret`. `filesDir` default `<dataDir>/reports/files`.
17. Export file names use the run's time zone.
18. **Jobs get a `timeZone`** (IANA) for cron schedules, in the three servers: cron evaluated in that zone (next run,
    missed-run check, updates, validation), shown in job info, settable through the update API like `schedule`
    (invalid zone: 400 `INVALID_TIME_ZONE`); absent: each server's previous behaviour (Node the server's zone,
    Python and .NET UTC). A report schedule passes its `timeZone` to its job. Tolerated difference: a fixed time
    inside the spring-forward gap (02:30) runs at 03:30 on Node (cron-parser) and 03:00 on Python and .NET; a fixed
    hour on the fall-back day runs once everywhere.
19. Schedules: a cron or zone change updates the job's options; enable/disable pauses/resumes it; a failed run fails
    the job (`lastStatus: failed`), `partial` does not; a delivery failure records `delivery_failed` and fails the
    job; run-now runs inline (not through the job) and answers 500 `run_failed` for a failed run, 502
    `delivery_failed` for a failed delivery. Without a scheduler: 409 `jobs_unavailable`.
20. Messaging delivery: default templates `reports.run.delivered` (email and chat) are registered on first delivery
    (messaging may load later). `user:<id>` recipients get one send each with the user id; addresses go in one send.
    With `attach` and a provider that supports attachments, files are attached and the text has no links; otherwise
    signed links. Channels `email | sms | push | chat`.
21. Split API/worker: `background: false` (code option) means no jobs and no retention cleanup in that process. The
    worker reloads schedules on `reports.schedules.changed` and every 5 minutes.
22. Terminal: output v2 has no file block, so `reports export` answers a signed link (absolute, see 16). Charts as
    output v2 chart blocks (line/area/scatter/combo: a sparkline of the first series; bar/donut: a bar chart).
    `--param key=value` repeats.
23. Reports of other plugins: a plugin that loads before reports shares a function under the service name
    `reports.definitions:<pluginId>` (it receives `ICliReports`); reports calls each once at load. Later plugins use
    the `reports` service. Shipped: `jobs.runs-by-outcome`, `jobs.failed-by-job`, `audit.actions-per-user`,
    `users.signups-per-week` (handler datasets, `requiredPermission` `jobs:read` / `audit:read` / `users:read`,
    UTC days).
24. `/capabilities`: plugins can add fields (`MountablePlugin.capabilities` in Node; the same in Python and .NET).
    The Console group `insights` is added to the servers' known groups (unknown groups fall back to `system`).
25. Permissions: the plugin declares `reports:read` for its route prefix; the service checks `run`, `write`,
    `schedule` and `admin` per action. Extra error codes: `forbidden` (403), `link_expired` (410), and the data
    explorer's `unknown_source` (404), `missing_parameter` (400), `read_only` (400), `rate_limited` (429).
26. XLSX: percent cells keep the report's value (25) with the format `#,##0.0"%"`; a stat's `change` (a fraction)
    uses `0.0%`; datetimes are the run zone's wall-clock time; durations a day fraction with `[h]:mm:ss`; integers
    above 2^53 sent as text stay text. PDF/PNG: one browser per process, at most `maxConcurrent` pages, JavaScript
    off, every network request blocked; PNG at 2× scale; `pageSize`/`landscape` on a download override the
    settings; a missing or failing browser answers `format_unavailable` with install instructions.

## 16. Build order (one feature branch per repo)

1. **Node (reference)**: prerequisites 1–3, the `reports`, `reports-xlsx`, `reports-pdf` plugins, the shared
   vectors, the jobs/audit/users reports. In parallel: **Console** (module, kit parts, prerequisite 4, the data
   explorer parameters panel) against this contract.
2. **Python and .NET** from the Node code and the vectors (in parallel).
3. **Documentation and examples** (the user asked for them to be thorough), written after the provider refactor so
   they describe the final shape:
   - web-cli docs site, a Reports section: overview and quick start; definitions and parameters; datasets and data
     providers; the visual builder; blocks and charts; exports and downloads; schedules and delivery; permissions;
     API reference; terminal and MCP; Console screenshots.
   - Guides: code reports in Node, Python and .NET; writing a data provider (the same complete example in the three
     languages: a REST/JSON provider with options, schema and parameters).
   - Recipes with full definitions (JSON and code): sales or sign-ups per week, failed jobs, a KPI page with
     previous-period compare, a weekly PDF by email, a report on a custom provider.
   - The AI guide topic `docs/ai/reports.md` (served to Claude through mcp-cli; keep headings stable).
   - Each server's README of `reports`, `reports-xlsx`, `reports-pdf` complete and consistent across the three.
   - Each server's demo ships sample reports and one custom data provider (the extension example, runnable).
4. **Plugin store**: the three packages listed (the store indexes them from npm/PyPI/NuGet with the manifests).
5. **RateBell** (section 14).

## 17. Verification

- Every server: the shared vectors (chart data, presets, builder SQL per dialect, parameter binding, CSV), parameter
  binding against the real drivers where the repo's tests have them (Postgres container, SQLite), an injection
  attempt that stays a value, permission tests (run without query rights; write with and without them), API tests
  for every route, exporters (CSV quoting, HTML without external URLs, XLSX opens with typed cells, PDF starts with
  `%PDF` when Chromium is present, skipped otherwise), schedules with a fake clock and the capture messaging
  provider (attachments arrive), a store-install test (the package installed from a local tarball adds the routes,
  the Console page and the commands).
- Console: vitest for the viewer, the builder (both modes), validation, block error boundaries, the kit charts.
- RateBell: the Users and Usage reports return the same numbers as `/admin/stats` and `/admin/usage` on
  `ratebell_local`.

## 18. Work handed to the worker (servers 1.0.0-beta.52)

Split hosts (RateBell): the API runs the plugin with `background: false` and no Chromium; a worker runs it with `background: true` and
`reports-pdf`. Both use the same reports store (database) and the same jobs plugin store, and **the same `filesDir`** (a shared volume:
the worker writes the file, the API serves the link). A process that cannot do a piece of work hands it to a process that can; without the
jobs plugin nothing changes (schedules stay 409 `jobs_unavailable`, a missing format stays 400 `format_unavailable`).

**Channel (decision).** The jobs scheduler only acts on jobs registered in the calling process (`triggerAsync` of an unknown id is 404;
the shared jobs store holds executions and states, no command), so the hand-off is a **work queue in the reports store**: a run row in
status `queued` carrying its request. Every process with `background: true` and the jobs plugin polls the store every 5 seconds
(`unref`ed timer) and claims what it can do. Schedule work still runs as the schedule's job (`reports:schedule:<id>`), triggered by the
worker, so its history and logs are in the Console's Jobs page.

**Stored shape.** `ReportRun.status` gains `queued` and `running` (the run row's `Status` column is free text, no migration for it). The
request is `summary.work`:
`{ kind: 'export' | 'schedule', format?, params, timeZone, dataset?, block?, separator?, sourceRunId?, scheduleId?, user?, userId?, queuedAt, error? }`.
`ReportRuns` gets a nullable column `Worker` (the claiming process) in migration 2, which also creates `ReportWorkers (Id, Formats, At)`.
Claim: `UPDATE ... SET Status='running', Worker=<me> WHERE Id=<id> AND Status='queued'`, then read the row back; it is mine when `Worker` is
mine. Two workers never run one item. A `running` item whose worker stopped (older than `timeoutSeconds` + 60 s) and a `queued` item older
than 10 minutes become `failed` (`error: 'interrupted'`, `'no worker took it'`) in the poll of any background process.

**Formats a worker has.** Every background process with the jobs plugin writes its row in `ReportWorkers` at start and every minute:
`{ id, formats: [...its exporter formats], at }` and deletes it on dispose. A row younger than 3 minutes is alive. `GET /capabilities` →
`reports.formats` (this process's exporters), `reports.queuedFormats` (format names of live workers this process lacks; `[]` when none; read from
a cache refreshed every 30 s and at an export request) and `reports.timeoutSeconds` (the live setting; the Console waits this + 30 s for queued work).

**Exports.** An export in a format this process lacks, that a live worker has (a stored run's `.../runs/{runId}/export` too), does not fail:
it stores a `queued` run (`trigger: 'export'`, `summary.work.kind: 'export'`; for a stored run `sourceRunId`, whose rows are reused instead of
querying again) and answers **202** `{ runId, reportId, status: 'queued', format }`. Both `GET /reports/{id}/export?format=...` and
`POST /reports/{id}/export` (body `{ format, params, timeZone, dataset, block, separator }`) do it. No live worker has the format: 400
`format_unavailable`, message `the format "pdf" is not available here and no worker that can make it is running`.
The worker runs the report (or loads the source run), writes the file, stores the finished run (rows kept, `files`, trigger `export`,
status `completed|partial|failed`), and publishes `reports:export-ready` `{ runId, reportId, format, user, name }` with audience `userId` (a
failure: `reports:export-failed` `{ runId, reportId, format, user, error }`).
`GET /reports/runs/{runId}` (`reports:read` of the run's report; 404 `not_found` otherwise) answers
`{ runId, reportId, status: 'queued'|'running'|'done'|'failed', format?, kind, queuedAt, error?: { code, message }, file?: { format, name, size, url, expiresAt } }`:
`done` carries the signed link (24 h or the retention when shorter) after the API checked the file is in its `filesDir`
(`failed`, `file_unavailable`, when it is not: the directory is not shared).

**Run now.** `POST .../schedules/{sid}/run-now`: when this process does not run the background work (`background: false`), or a format of the
schedule is missing here and a live worker has it, it stores a `queued` run (`trigger: 'schedule'`, `summary.work.kind: 'schedule'`) and answers
**202** `{ queued: true, job: 'reports:schedule:<sid>', runId }`. The worker claims it and triggers the job; the job's run takes that run id.
`already running` (overlap `skip`) ends the item `failed` (`schedule_running`). With the format missing and no worker: the run happens
here and fails as before (400 `format_unavailable`, with the no-worker message). A process that runs the background work and has every format
still runs inline and answers 200 with the run.

**Terminal and MCP.** `reports export --format pdf` shows a spinner (`Waiting for the worker...`) and polls the run status every second up to
`timeoutSeconds` + 30 s, then prints the link like any export; a failure prints the error, a timeout says the run id
(`reports run-status <runId>` shows it later). `reports schedule run` prints `Queued: runs in the worker (run <id>)`. MCP `reports_export` returns
`{ status: 'queued', runId }` for a handed-off export (a link otherwise) and the read tool `reports_run_status { runId }` (`reports:read`)
answers the status object above. Python and .NET answer the same JSON.
