## Reports

### Reports plugin: what it is and how to install it (all servers)

The reports plugin lets you define a report once (parameters, datasets read through data providers, blocks that show them) and then view it in the Console, download it and send it on a schedule.

- A **report** has `parameters`, `datasets` and `blocks` (`stat`, `table`, `chart`, `text` on a 12-column grid). Reports come from code (`origin: "code"`, read-only in the Console) or from the Console, terminal, API and MCP (`origin: "ui"`, with a `version` that a save must carry).
- Packages (Plugin store, or code): reports `@qodalis/cli-server-plugin-reports` / `qodalis-cli-server-plugin-reports` / `Qodalis.Cli.Plugin.Reports`; Excel export `...-reports-xlsx` / `.Reports.Xlsx`; PDF and PNG export `...-reports-pdf` / `.Reports.Pdf` (needs a headless Chromium: `npx playwright-core install chromium`, `playwright install chromium`, or `chromiumPath`); .NET database storage `Qodalis.Cli.Plugin.Reports.EfCore`. Node and Python store in a database of the databases plugin with the `database` setting; without one, reports made in the Console, runs and schedules live in memory.
- Optional services it uses: jobs (schedules are jobs `reports:schedule:<id>`), messaging (delivery), data explorer (SQL datasets, always present), databases (storage).
- Settings: `database`, `maxRows` (50000), `timeoutSeconds` (60), `runRetentionDays` (30), `filesDir`, `linkSecret`; code option `publicBaseUrl` (absolute links), `background` (false in an API process whose worker runs schedules).
- API at `/api/v1/qcli/reports`; permissions `reports:read`, `reports:run`, `reports:write`, `reports:schedule`, `reports:admin`.

### Reports: defining a report in code (Node, Python, .NET)

Pass a definition to the builder: a plain object in Node, a dict with the same camelCase keys in Python, a `ReportDefinition` in .NET.

```typescript
import { CliReportsBuilder } from '@qodalis/cli-server-plugin-reports';

mountPlugin(
    new CliReportsBuilder()
        .useDatabase(databases, 'main')           // or leave out: in memory
        .useJobs(jobsPlugin.scheduler)             // schedules
        .addDataSource('app.stats', async (params, ctx) => ({ columns: ['plan', 'n'], rows: [['free', 10], ['pro', 4]] }))
        .addReport({
            id: 'app.plans', title: 'Plans', parameters: [],
            datasets: [{ id: 'plans', source: { provider: 'code', source: 'app.stats' } }],
            blocks: [{ id: 'by', type: 'chart', dataset: 'plans', chart: { kind: 'donut', x: 'plan', series: [{ column: 'n' }] } }],
        })
        .build(),
);
// or from the plugin loader: builder.addPlugin(reportsEntry, { database: 'main', reports: [...], dataSources: {...}, publicBaseUrl: 'https://example.com' })
```

```python
from qodalis_cli_reports import CliReportsBuilder

plugin = (CliReportsBuilder()
    .use_database(databases, "main")
    .add_data_source("app.stats", stats)          # async def stats(params, ctx) -> rows | {"columns": [...], "rows": [...]}
    .add_report({"id": "app.plans", "title": "Plans", "parameters": [],
                 "datasets": [{"id": "plans", "source": {"provider": "code", "source": "app.stats"}}],
                 "blocks": [{"id": "by", "type": "chart", "dataset": "plans",
                             "chart": {"kind": "donut", "x": "plan", "series": [{"column": "n"}]}}]})
    .build())
result.mount_plugin(jobs)     # first: schedules are jobs
result.mount_plugin(plugin)
```

```csharp
cli.AddReports(r => r
    .AddDataSource("app.stats", (p, ctx) => Task.FromResult(ExecutedDataset.Of(["plan", "n"], new object?[] { "free", 10 })))
    .AddReport(definition)                 // a ReportDefinition
    .UseDelivery<MyDelivery>());           // schedules with delivery { kind: "hook" }
// database storage: cli.AddReportsEfCore(o => o.UseSqlite("Data Source=reports.db")) or AddReportsEfCore<AppDbContext>()
// exports: cli.AddReportsXlsx(); cli.AddReportsPdf(o => o.PageSize = "Letter");
```

Other plugins ship reports: Node and Python share a function `reports.definitions:<pluginId>` (taking the `reports` service) when they load before reports, or use the `reports` service (`add`, `addDataSource`, `addDataProvider`, `addExporter`, `run`) after it; .NET registers an `ICliReportContributor` in DI.

### Reports: the definition JSON (all servers)

A definition is `{ id, title, description?, category?, icon?, requiredPermission?, parameters, datasets, blocks }`; `id` matches `^[a-z0-9][a-z0-9._-]{0,63}$` and is not `categories`, `preview`, `compile`, `sources`, `providers`, `import` or `files`.

```json
{
  "id": "sales",
  "title": "Sales",
  "category": "Sales",
  "parameters": [{ "key": "range", "label": "Period", "type": "dateRange", "default": "last-30-days" }],
  "datasets": [
    { "id": "daily",
      "source": { "provider": "data-explorer", "source": "main",
        "query": "SELECT CAST(created_at AS date) AS day, SUM(amount) AS revenue FROM orders WHERE created_at >= @range_from AND created_at < @range_to GROUP BY CAST(created_at AS date) ORDER BY day" },
      "columns": [{ "key": "day", "type": "date" }, { "key": "revenue", "type": "number", "format": "currency", "currency": "USD" }] }
  ],
  "blocks": [
    { "id": "total", "type": "stat", "dataset": "daily", "value": "revenue", "aggregate": "sum", "format": "currency", "compare": "previous-period", "width": 4 },
    { "id": "trend", "type": "chart", "dataset": "daily", "width": 8,
      "chart": { "kind": "bar", "x": "day", "bucket": "week", "series": [{ "column": "revenue", "aggregate": "sum" }], "yFormat": "currency" } },
    { "id": "note", "type": "text", "markdown": "{{ datasets.daily.rowCount }} days. Run {{ run.date }} ({{ run.timeZone }})." }
  ]
}
```

- **Parameter types**: `string`, `number`, `integer`, `boolean`, `date`, `datetime`, `dateRange`, `enum`, `multiEnum` (`options`: a static `[{ value, label }]` or `{ dataset, value, label }`); `required`, `default`, `min`, `max`. A `dateRange` is a preset (`today`, `yesterday`, `last-7-days`, `last-30-days`, `last-90-days`, `this-week`, `last-week`, `this-month`, `last-month`, `this-quarter`, `this-year`, `last-year`), `{ from, to }` (`to` exclusive) or the text `from..to` where a date-only `to` is the last day included. Resolved in the run's time zone.
- **Binding**: a parameter `x` is `@x` in a query; a date range `range` is `@range_from` and `@range_to` (`range.from` / `range.to` in `params` mappings and builder conditions). `dataset.params` maps query names to report parameters (`{ "start": "range.from" }`). Only names the query uses are bound.
- **Dataset**: `source: { provider, source, query? | model?, options? }` (at most one of `query` and `model`), optional `params`, optional `columns` `{ key, label?, type: string|number|integer|boolean|date|datetime|duration, format?: number|currency|percent|date|datetime|duration|badge|link|bytes, decimals?, currency?, currencyColumn?, hidden? }`; missing columns are inferred. `percent` values are already percentages, `duration` is milliseconds.
- **Blocks** (`id`, `width` 1-12, `title?`): `stat` (`dataset`, `value`, `aggregate?` sum|avg|count|min|max|first|last, `label?`, `format?`, `compare?: "previous-period"` needing exactly one date range parameter, `sparkline?: { x, bucket? }`); `table` (`dataset`, `columns?`, `sort?: { column, desc? }`, `totals?`, `pageSize?`); `chart` (`dataset`, `chart`); `text` (`markdown` with `{{ params.x }}`, `{{ run.date }}`, `{{ datasets.id.rowCount }}`, `{{#if}}`, `{{#each}}`, filters `number:2`, `date:'yyyy-MM-dd'`, `upper`, `lower`).
- **Chart**: `kind` line|area|bar|donut|scatter|combo; `x`; `series: [{ column, label?, aggregate?, kind?: bar|line, axis?: left|right }]`; `splitBy` (top 8 plus `Other`); `bucket` hour|day|week|month|quarter|year; `stacked`, `horizontal`, `percent`; `yFormat`, `y2Format`; `limit` (top N plus `Other`). Chart data is computed on the server.
- **Visual builder** `source.model`: `{ from: { table, schema?, alias? }, joins?: [{ table, alias, type: inner|left, on: [{ left, right }] }], columns: [{ column, as?, aggregate?: count|countDistinct|sum|avg|min|max, bucket? }], where?: [{ column, op, value }], orderBy?, limit? }`; operators `= != < <= > >= in notIn contains startsWith endsWith isNull isNotNull between inRange`; a value is a literal or `{ "param": "range" }`; `inRange` takes a date range (`>= from AND < to`). Identifiers are checked against the source's schema (`unknown_column`) and values are bound parameters. SQL dialects: postgres, mssql, mysql, sqlite.
- Validation errors name the field: `path: message` (`invalid_definition`, `invalid_parameter`, `unknown_column`, `unknown_source`, `source_forbidden`, ...). A UI report update must send the `version` it read (409 `stale_version`).

### Reports: data providers and writing your own (all servers)

Every dataset reads through a data provider, selected by `source.provider`; the plugin knows no data source itself.

- **`data-explorer`** (built in): every data explorer source (SQL, Mongo, Elasticsearch, Redis, ...), read-only, with the plugin's own access; `query` is in the source's language, `model` is compiled to SQL for the source's dialect.
- **`code`** (built in): a handler `addDataSource(id, (params, ctx) => rows | { columns, rows }, { title?, description?, params? })` (`add_data_source`, `AddDataSource`). `ctx`: user, abort signal, maxRows, timeZone, services. Writing a report on it needs `reports:admin`.
- **Your own**: implement `IReportDataProvider` and register it with `addDataProvider` (`add_data_provider`, `AddDataProvider`, or `IReportDataProvider` in DI on .NET; a plugin that loads before reports shares `reports.providers:<id>`). Members: `id`, `title`, `sources(caller?)` (each `{ id, title, description?, language?, dialect?, capabilities: { query, builder, schema, parameters, params? } }`), `canUse(caller, source)`, `execute(request)`; optional `schema`, `compile(source, model, params, { lenient })`, `validate(dataset)`. `execute` gets `source`, `query`, `model`, `options`, `parameters` (date ranges as `<key>_from` / `<key>_to`), `resolved`, `maxRows`, `timeoutMs`, `signal`, `timeZone`, `user`, `caller`, and answers `{ columns?, rows, truncated? }` with at most `maxRows` rows. Throw `ReportError.of(code, message, extra)` (`ReportException.Of` in .NET).

```typescript
import { ReportError, type IReportDataProvider, type ReportDataRequest, type ReportsCaller } from '@qodalis/cli-server-plugin-reports';

export class RestJsonProvider implements IReportDataProvider {
    readonly id = 'rest';
    readonly title = 'REST / JSON';
    constructor(private readonly endpoints: Record<string, { title: string; url: string; rows: string; fields: string[]; query: Record<string, string> }>) {}

    sources(caller?: ReportsCaller) {
        if (caller && !caller.can('reports:admin')) return [];
        return Object.entries(this.endpoints).map(([id, e]) => ({
            id, title: e.title, language: 'text', capabilities: { query: false, builder: false, schema: true, parameters: true },
        }));
    }
    canUse(caller: ReportsCaller) { return caller.can('reports:admin'); }
    async schema(source: string) {
        return { tables: [{ name: source, columns: this.endpoints[source].fields.map((name) => ({ name })) }] };
    }
    async execute(request: ReportDataRequest) {
        const e = this.endpoints[request.source];
        if (!e) throw ReportError.of('unknown_source', `unknown rest source "${request.source}"`);
        const url = new URL(e.url);
        for (const [name, param] of Object.entries(e.query)) if (request.parameters[param] != null) url.searchParams.set(name, String(request.parameters[param]));
        const res = await fetch(url, { signal: AbortSignal.any([request.signal, AbortSignal.timeout(request.timeoutMs)]) });
        let node: any = await res.json();
        for (const key of (e.rows || '').split('.').filter(Boolean)) node = node?.[key];
        if (!Array.isArray(node)) throw ReportError.of('dataset_failed', 'no array in the response');
        return { columns: e.fields, rows: node.slice(0, request.maxRows).map((i) => e.fields.map((f) => i[f] ?? null)), truncated: node.length > request.maxRows };
    }
}
// builder.addDataProvider(new RestJsonProvider({ signups: { title: 'Sign-ups', url: 'https://api.example.com/signups', rows: 'data.items', fields: ['day', 'signups'], query: { from: 'range_from', to: 'range_to' } } }));
```

```python
from qodalis_cli_reports import IReportDataProvider, ReportError

class RestJsonProvider(IReportDataProvider):
    id = "rest"
    title = "REST / JSON"
    def __init__(self, endpoints): self._e = endpoints          # name -> {"title", "url", "rows", "fields", "query"}
    def sources(self, caller=None):
        if caller is not None and not caller.can("reports:admin"): return []
        return [{"id": k, "title": v["title"], "language": "text",
                 "capabilities": {"query": False, "builder": False, "schema": True, "parameters": True}} for k, v in self._e.items()]
    def can_use(self, caller, source): return caller.can("reports:admin")
    async def execute(self, request):
        e = self._e.get(request.source)
        if e is None: raise ReportError.of("unknown_source", f'unknown rest source "{request.source}"')
        query = {n: request.parameters[p] for n, p in e["query"].items() if request.parameters.get(p) is not None}
        async with httpx.AsyncClient(timeout=request.timeout_ms / 1000) as client:
            node = (await client.get(e["url"], params=query)).json()
        for key in [k for k in e["rows"].split(".") if k]: node = node.get(key) if isinstance(node, dict) else None
        if not isinstance(node, list): raise ReportError.of("dataset_failed", "no array in the response")
        return {"columns": e["fields"], "rows": [[i.get(f) for f in e["fields"]] for i in node[: request.max_rows]], "truncated": len(node) > request.max_rows}
# builder.add_data_provider(RestJsonProvider({...}))
```

```csharp
public sealed class RestJsonProvider(IHttpClientFactory http, IReadOnlyDictionary<string, (string Title, string Url, string Rows, string[] Fields)> endpoints) : IReportDataProvider
{
    public string Id => "rest";
    public string Title => "REST / JSON";

    public Task<IReadOnlyList<ReportSourceInfo>> SourcesAsync(ReportsCaller? caller, CancellationToken ct)
    {
        IReadOnlyList<ReportSourceInfo> list = caller is not null && !caller.Can("reports:admin") ? [] :
            endpoints.Select(e => new ReportSourceInfo { Id = e.Key, Title = e.Value.Title, Language = "text",
                Capabilities = new ReportSourceCapabilities { Schema = true, Parameters = true } }).ToList();
        return Task.FromResult(list);
    }

    public bool CanUse(ReportsCaller caller, string source) => caller.Can("reports:admin");

    public async Task<ExecutedDataset> ExecuteAsync(ReportDataRequest request)
    {
        var e = endpoints.TryGetValue(request.Source, out var found) ? found : throw ReportException.Of("unknown_source", $"unknown rest source \"{request.Source}\"");
        var node = await http.CreateClient("reports-rest").GetFromJsonAsync<JsonNode>(e.Url, request.Signal);
        foreach (var key in e.Rows.Split('.', StringSplitOptions.RemoveEmptyEntries)) node = node?[key];
        if (node is not JsonArray items) throw ReportException.Of("dataset_failed", "no array in the response");
        return new ExecutedDataset
        {
            Columns = e.Fields.Select(f => new ReportColumn { Key = f }).ToList(),
            Rows = items.Take(request.MaxRows).Select(i => e.Fields.Select(f => (object?)i?[f]?.ToString()).ToArray()).ToList(),
            Truncated = items.Count > request.MaxRows,
        };
    }
}
// cli.AddReports(r => r.AddDataProvider(new RestJsonProvider(httpFactory, endpoints)));
```

A dataset then says `"source": { "provider": "rest", "source": "signups" }`. Capabilities decide the Console UI: `query` shows an editor in `language`, `builder` the visual tab (implement `compile`), a source with neither shows only its declared `params`.

### Reports: exports, links, schedules and delivery (all servers)

Formats: `csv` (one `dataset=`, or a zip per dataset; BOM, CRLF, `separator=semicolon`), `json`, `html` (self-contained), `svg` (one chart `block=`), `xlsx` (reports-xlsx), `pdf` and `png` (reports-pdf).

- Download: `GET /api/v1/qcli/reports/{id}/export?format=csv&params=<url-encoded JSON>&timeZone=Europe/Chisinau&dataset=&block=`; file name `<id>-<yyyy-MM-dd-HHmm>.<ext>` in the run's time zone. `POST /{id}/runs/{runId}/link { format, expiresInHours? }` answers `{ url, token, expiresAt, name }`, a signed link served without sign-in at `/api/qcli/reports/files/{token}` (410 `link_expired`); links use `publicBaseUrl` or the request's origin.
- CSV and XLSX protect against formula injection: text starting with `=`, `+`, `-`, `@`, tab or CR gets a leading `'` in CSV and is a string cell in XLSX.
- A schedule is `{ name, cron (5 fields), timeZone (IANA), params, formats, delivery, enabled }`; presets such as `last-7-days` resolve when it runs. `delivery`: `{ "kind": "messaging", "channel": "email"|"sms"|"push"|"chat", "to": ["a@b.c", "user:42"], "attach": true }` (template `reports.run.delivered`; files attached when the provider supports it, else signed links), `{ "kind": "hook" }` (the host's `deliver(run, files, schedule)`), or `null` (stored only). It is a jobs-plugin job `reports:schedule:<id>`; without the jobs plugin schedules answer 409 `jobs_unavailable`.

```bash
curl -X POST -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" https://server/api/v1/qcli/reports/sales/schedules \
  -d '{ "name": "Weekly sales", "cron": "0 8 * * 1", "timeZone": "Europe/Chisinau", "params": { "range": "last-7-days" }, "formats": ["pdf"],
        "delivery": { "kind": "messaging", "channel": "email", "to": ["owner@example.com"], "attach": true }, "enabled": true }'
```

- Split API and worker: register the plugin in both with the same database and `background: false` in the API; the worker reloads schedules on `reports.schedules.changed` and every 5 minutes. Work handed to the worker: see [Reports: API and worker](#reports-api-and-worker).

### Reports: definition sources (all servers)

Reports can come from **definition sources** instead of code: configuration, JSON files, a drop-in directory, a package or assembly, an https URL, or your own. A source returns its **whole set** on every load; the plugin validates each definition like `addReport`, diffs it against the previous load and applies the difference. Content of a file, URL or configuration value: one definition, an array, or the export wrappers `{ "definition": {...} }` / `{ "definitions": [...] }` (the JSON of `reports definition <id>` and `reports import`). Files are UTF-8 JSON; a `.json` that is not a definition is an error.

```typescript
new CliReportsBuilder()
    .definitionsFromConfig(() => config.reports)                                   // id "configuration"; array, one definition, { definitions }, or object by key
    .addDefinitionFiles(['reports/*.json', 'shared/**/*.json'], { baseDir: __dirname }) // id "files"; watched (500 ms debounce)
    .addDefinitionDirectory('/etc/app/reports', { recursive: true })               // id "directory"; every *.json
    .addPackageDefinitions('@acme/standard-reports')                               // id "embedded.<package>"; the package's reports/ folder
    .addDefinitionUrl('https://example.com/defs.json', { refreshMinutes: 15, headers: { Authorization: 'Bearer ...' } }) // id "url.<host>"
    .addDefinitionSource({ id: 'crm', title: 'CRM', load: async () => defs, watch: (onChange) => unsubscribe });
```

```python
(CliReportsBuilder()
    .definitions_from_config({"sales": {...}})
    .add_definition_files(["reports/*.json"], base_dir=app_dir)
    .add_definition_directory("/etc/app/reports", recursive=True)
    .add_package_definitions("my_package", "reports")          # importlib.resources
    .add_definition_url("https://example.com/reports.json", refresh_minutes=15, headers={"Authorization": "Bearer ..."})
    .add_definition_source(MySource())                         # id, title, mode, async load(ctx), optional watch(on_change) -> unsubscribe
    .state_dir("/var/lib/app/reports"))                        # seeded ids, last good copies of URLs
```

```csharp
cli.AddReports(r => r
    .AddDefinitionsFromConfiguration()                         // section Qcli:Reports:Definitions (appsettings, environment, secret store)
    .AddDefinitionFiles(["reports/*.json", "shared/**/*.json"]) // relative to the content root
    .AddDefinitionDirectory("reports/drop-in", recursive: true)
    .AddEmbeddedDefinitions(typeof(Program).Assembly, "MyApp.Reports.")   // manifest resources ending .report.json
    .AddDefinitionUrl("https://example.com/reports.json", refreshMinutes: 15)
    .AddDefinitionSource<MyStoreSource>());                    // IReportDefinitionSource: Id, Title, Mode, LoadAsync, Watch (IChangeToken?)
```

- **.NET configuration**: `IConfiguration` turns arrays into numbered keys, so the section is converted by the definition's schema (numbers and booleans where the model has them, free-form members by value shape). Environment variables use `__` (`Qcli__Reports__Definitions__0__Id=sales`); a definition may be one JSON string value (`Qcli__Reports__Definitions__sales='{"id":"sales",...}'`), parsed as is: the exact form for secrets.
- **Ids and options**: a source id matches `^[a-z0-9][a-z0-9._-]{0,63}$`; built-ins take `id`, `title`, `mode`, `failOnError`; default ids `configuration`, `files`, `directory`, `embedded.<package>`, `url.<host>`.
- **URL**: https only, no localhost or private address (every resolved address checked), no redirects, 15 s, 1 MB; refresh every `refreshMinutes` (default 15, min 1); the last good copy is used when the address is down at start.
- **Modes**: `code` (default) = read-only reports with `origin: "code"`, `originSource`, `originDetail`; edit and delete answer 409 `code_report`; a reload replaces and removes. `seed` = imported once as UI reports; an existing id is never touched and a deleted seeded report is not created again.
- **Conflicts and errors**: the same id in two code owners is an error naming both. At startup an invalid definition, unreadable file, unreachable URL without a cached copy or failing `load` stops the server with `Reports: source <id>: <file|key|url>: <path>: <message>` (`failOnError: false`, the default for URLs, logs instead). On a reload the previous set stays; the error is logged once, raised as the attention item `reports.source:<id>` and published as the event `reports:source-error`.
- **Settings for store installs** (no restart): `definitionFiles`, `definitionDirectory`, `definitionUrls`, `definitionUrlToken` (secret, `Authorization: Bearer`), `definitionMode` (`code`|`seed`); relative paths are relative to the server's data directory; source ids `settings.files`, `settings.directory`, `settings.url.<host>`.
- **See and reload**: `GET /api/v1/qcli/reports/definition-sources` and `POST .../definition-sources/{id}/reload` (`reports:admin`; 404 unknown, 409 `not_reloadable` for `code`/`plugins`, 422 `source_error`), `reports origins [--json]` and `reports origins reload <id>`, MCP `reports_origins`, the Console's Definition sources tab. `GET /reports?origin=<code|ui|source id>`; items carry `originSource`, `originTitle`, `originDetail`.

### Reports: API and worker (split hosts)

Run the plugin in the API with `background: false` and no `reports-pdf` (no Chromium), and in a worker with `background: true` and `reports-pdf`. Both use the same reports database, the same jobs plugin and the **same `filesDir`** (a shared volume; the worker writes the file, the API serves the link). A process that cannot do a piece of work hands it to one that can, through a queue in the reports store (runs in status `queued`; each background process takes what it can do every 5 seconds).

- `GET /api/v1/qcli/capabilities` → `reports.formats` (this process) and `reports.queuedFormats` (formats only a live worker has).
- Export in a format only a worker has (`GET`/`POST /reports/{id}/export`, `GET .../runs/{runId}/export`): **202** `{ runId, reportId, status: "queued", format }`. No live worker with the format: 400 `format_unavailable`.
- Run now (`POST /reports/{id}/schedules/{sid}/run-now`) from a process without background work, or for a format only a worker has: **202** `{ queued: true, job: "reports:schedule:<sid>", runId }`.
- Follow it with `GET /api/v1/qcli/reports/runs/{runId}` (`reports:read`): `{ runId, reportId, kind, status: "queued"|"running"|"done"|"failed", format?, queuedAt, error?: { code, message }, file?: { format, name, size, url, expiresAt } }`; `done` carries a signed link.
- Failures: `no_worker` (queued 10 minutes, nobody took it), `interrupted` (the worker stopped), `file_unavailable` (the file is not in the API's `filesDir`).
- Terminal: `reports export <id> --format pdf` waits with a spinner (up to `timeoutSeconds` + 30 s); `reports run-status <runId>` shows a run. MCP: `reports_export` answers `{ status: "queued", runId }`, `reports_run_status { runId }` follows it. The worker publishes `reports:export-ready` / `reports:export-failed` to the user who asked; the Console shows "Preparing… in the worker".

### Reports: terminal commands and MCP tools (all servers)

The `reports` server command works in any web terminal; authoring commands are wizards in a terminal and flag-driven in scripts and MCP.

- Reading: `reports list [--category] [--q] [--json]`, `reports show <id>`, `reports run <id> --param range=last-30-days --tz Europe/Chisinau`, `reports export <id> --format csv|json|html|svg|xlsx|pdf|png [--dataset] [--block]` (answers a signed link), `reports runs <id>`, `reports schedules <id>`.
- Authoring (`reports:write`; flags are grouped and order matters; `--dataset <id>` and `--block <id>` start a group):

```bash
reports create --id sales --title Sales --category Sales --param-def "range*:dateRange:last-30-days" \
  --dataset daily --provider data-explorer --source main --table orders --column created_at:day:day --column total:sum:revenue \
    --where "created_at inRange @range" --order day \
  --block trend --type chart --on daily --kind line --x day --y revenue \
  --yes
reports set sales --category Finance
reports params add sales --param-def "country:multiEnum" --param-options "country=MD,RO,DE"
reports datasets add|edit|rm sales ... ; reports blocks add|edit|rm|move sales ...    # move: --to N | --before B | --after B
reports definition sales ; reports duplicate sales --id sales2 ; reports rm sales --yes ; reports preview sales --param range=last-7-days
reports import --json '<definition>' | --url https://... [--overwrite]
reports schedules add sales --name Weekly --cron "0 8 * * 1" --tz Europe/Chisinau --param range=last-7-days --formats pdf --channel email --to a@b.c --attach
reports schedules run|enable|disable|rm <schedule-id>
```

Dataset flags: `--provider --source`, then `--query` / `--query-file`, or `--table <schema.table> --column column[:aggregate|bucket][:name] --where "column op value|@param" --order column[:desc] --limit N`, plus `--map queryParam=reportParam`. Block flags: `--type stat|table|chart|text --on <dataset> --block-title --width`; stat `--value --aggregate --label --format --compare`; table `--columns --sort`; chart `--kind --x --y column[:aggregate] --split --bucket --format --stacked --horizontal --percent`; text `--markdown`. Without `--block`, blocks are suggested from the datasets; `--no-blocks` adds none. A definition error prints `Error: path: message`.

- MCP tools (when the server enables MCP at `/api/qcli/mcp`): read `reports_list`, `reports_get`, `reports_run` (summary and the first 50 rows per dataset), `reports_export` (a signed link), `reports_providers`, `reports_sources`, `reports_schema` (these three need `reports:write`); write, hidden in read-only mode: `reports_create` (`definition`), `reports_update` (`id`, `definition` with its `version`), `reports_delete`, `reports_preview` (`definition`, `params`, `timeZone`, `maxRows`), `reports_compile` (`provider`, `source`, `model`), `reports_schedule_create|update|delete`. A failed call is an error result `path: message` with `{ error, code, path? }` so the client can fix the definition and retry.
- Recommended order for an AI client building a report: `reports_sources` (pick a source and its dialect), `reports_schema` (real table and column names), `reports_compile` (check a visual model), `reports_preview` (check the whole definition with sample parameters), `reports_create`, then `reports_run`.
