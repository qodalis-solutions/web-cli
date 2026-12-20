# Report definition sources (Reports plugin, servers 1.0.0-beta.52)

Status: build contract. Extends `2026-12-19-reports-plugin-design.md` (the "Reports contract"); its rules hold unless
this file says otherwise. Same three servers (Node reference, Python, .NET), one feature branch per repo.

## 1. Intent

Code reports come today only from `addReport(...)` / `AddReport(...)` and from other plugins (jobs, audit, users).
Hosts want reports from configuration, files, a drop-in folder, packages, a URL, or a store of their own, without
writing code per report. Like data providers (contract 5a): **pluggable, nothing hard-coded** — a definition source
interface, built-in sources, and host-made sources.

## 2. The source interface

```ts
interface IReportDefinitionSource {
  id: string;                              // ^[a-z0-9][a-z0-9._-]{0,63}$, unique per server
  title?: string;                          // shown in the Console's origin badge ("From files")
  mode?: 'code' | 'seed';                  // default 'code' (section 4)
  load(ctx: { signal?: AbortSignal; logger }): Promise<ReportDefinitionInput[]>;  // whole set each time
  watch?(onChange: () => void): () => void;  // optional change signal; returns an unsubscribe
}
```

- .NET: `IReportDefinitionSource { string Id; string? Title; ReportDefinitionMode Mode; Task<IReadOnlyList<ReportDefinition>> LoadAsync(ReportDefinitionLoadContext, CancellationToken); IChangeToken? Watch(); }`,
  registered with `o.AddDefinitionSource(source)` / `AddDefinitionSource<T>()` (DI) and found as
  `IEnumerable<IReportDefinitionSource>` in DI. Python: a Protocol with `id`, `title`, `mode`, `async load(ctx)`,
  optional `watch(on_change) -> unsubscribe`; `builder.add_definition_source(source)`.
- Node: `builder.addDefinitionSource(source)`, a plugin option `definitionSources`, and the shared service
  `reports.definitionSources:<id>` (like `reports.providers:<id>`) so another plugin can add one.
- `load` returns the whole set; the plugin diffs it against the previous load (added, changed, removed).
- Every definition is validated exactly like `addReport` (contract section 3 and decision 4); the source's id and the
  file/key/URL of each definition are kept as `originDetail` for messages.

## 3. Built-in sources

| id | Options (code) | Settings (Console, store installs) | Reload |
|---|---|---|---|
| `code` | `addReport` (unchanged) | — | — |
| `plugins` | reports other plugins ship (unchanged mechanism) | — | — |
| `configuration` | .NET: `AddDefinitionsFromConfiguration(IConfiguration section)` (default section `Qcli:Reports:Definitions`); Node/Python: `definitionsFromConfig(objectOrDict)` | — | .NET change token of the section |
| `files` | `addDefinitionFiles(patterns[], { baseDir? })` — paths or globs (`*`, `**`), relative to the server's content root (.NET) / cwd (Node, Python) | `definitionFiles` (list of patterns) | file watching (debounced 500 ms) |
| `directory` | `addDefinitionDirectory(dir, { recursive? })` — every `*.json` in it | `definitionDirectory` | file watching |
| `embedded` | .NET `AddEmbeddedDefinitions(Assembly, prefix?)` (manifest resources ending `.report.json`); Node `addPackageDefinitions(packageName \| dir)` (a `reports/` folder of the package); Python `add_package_definitions("pkg", "reports")` (importlib.resources) | — | — |
| `url` | `addDefinitionUrl(url, { refreshMinutes?, headers? })` — https only, same limits as `reports import --url` (no localhost/private addresses, every resolved address checked, no redirects, 15 s, 1 MB) | `definitionUrls` (list); a token as a secret setting `definitionUrlToken` (sent as `Authorization: Bearer`) | every `refreshMinutes` (default 15, min 1) |

Each built-in except `code`/`plugins` takes `mode` and an optional `id` (several `files` sources need distinct ids;
default ids: `configuration`, `files`, `directory`, `embedded:<assembly|package>`, `url:<host>`).

**File / URL / configuration content**: one definition (an object) or a list of definitions (an array), the same JSON
as `reports definition <id>`, the Console's export, and `reports import` (the export's own wrapper
`{ "definition": {...} }` and `{ "definitions": [...] }` are accepted too). Unknown properties: the same rule as
import. Files must be UTF-8 JSON; a `.json` that is not a definition is an error (section 5), other extensions are
ignored.

**Configuration (.NET)**: `IConfiguration` holds strings and turns arrays into numbered keys, so the section is
converted to JSON by the definition's schema: numbers and booleans where the model has them (`decimals`, `limit`,
`span`, `required`, `stacked`, ...), arrays from consecutive numeric keys, free-form members (`source.model`,
`source.options`, chart `options`, parameter `default`) converted by value shape (`true`/`false`, numbers that
round-trip, else strings). A definition may also be given as a JSON string value (`"Definitions:sales": "{...}"`),
which is parsed as is — the exact form for environment variables and secret stores. Node/Python receive real objects
(no conversion).

## 4. Modes

- **`code`** (default): the source owns its reports. They are `origin: 'code'` (read-only in the Console and API:
  edit/delete answer 409 `code_report`, Duplicate makes an editable UI copy), with `originSource: '<source id>'`.
  A reload replaces changed reports and removes those no longer in the source; runs, schedules, pins of a removed
  report stay (as for a code report removed from code today: the report shows as missing).
- **`seed`**: on every load, a definition whose id does not exist in the store is imported as a UI report
  (`origin: 'ui'`, `originSource` kept for information); an existing id is never touched (not even when the source
  changes it). Deleting a seeded report in the Console deletes it; it is NOT re-created by the next load (the plugin
  remembers seeded ids per source in its state: `seeded:<source>` list).
- Id conflicts: two `code` sources (or a source and `addReport`) with the same id → **startup error** naming both
  origins; on a reload the new duplicate is refused (previous state kept, section 5). A `seed` id that exists as code
  report → skipped with a warning.

## 5. Errors

- At startup: an invalid definition, unreadable file, unreachable URL with no cached copy, or a source whose `load`
  throws **fails the server start** with `Reports: source <id>: <file|key|url>: <path>: <message>`. Option
  `failOnError: false` per source (and the default for `url` sources: `false`) logs instead and goes on without that
  source's reports.
- On reload: the previous set of that source stays; the error is logged once per distinct error and raised as an
  attention item (servers' `/attention`, kind `reports.source`, cleared by the next successful load) and an event
  `reports:source-error`.
- `url` keeps its last good copy in the plugin's state dir and uses it at startup when the URL is unreachable.

## 6. API, terminal, MCP, Console

- `GET /reports` items and `GET /reports/{id}` get `originSource`, `originTitle` (the source's title, or its id) and
  `originDetail` (file path relative to the base dir, configuration key, URL without query) for `code` and seeded
  reports, so readers without `reports:admin` see the source's title. List filter `origin=` accepts a source
  id too.
- `GET /reports/definition-sources` (`reports:admin`): `[{ id, title, kind, mode, reports, lastLoadedAt, error? }]`;
  `POST /reports/definition-sources/{id}/reload` (`reports:admin`) reloads one source now.
- Terminal: `reports origins` (list, same columns) and `reports origins reload <id>`. MCP: `reports_origins`
  (read).
- Console (qodalis-console `modules/reports`): the origin badge says "From <source title>" with `originDetail` as its
  tooltip; the report's menu has "Reload source" for `reports:admin`; a small "Definition sources" panel on the
  Reports settings/admin area lists sources with their state and a Reload button. Texts in the 11 languages.

## 7. Settings (store installs)

New plugin settings, all optional, restart not needed (sources are rebuilt when they change): `definitionFiles`
(list of patterns), `definitionDirectory` (path), `definitionUrls` (list), `definitionUrlToken` (secret),
`definitionMode` (`code` | `seed`, default `code`, applies to these setting-made sources). Paths are relative to the
server's data directory when not absolute (not the content root: store installs have no code).

## 8. Tests (each server)

Every built-in source with `code` and `seed`; reload: add / change / remove a file, a configuration change (.NET),
a URL refresh (local test server over https or an injected fetcher); conflicts (startup error, reload refusal); an
invalid definition at startup (message names source, file, path) and on reload (previous kept, attention item);
seed not re-created after delete; `.NET` configuration conversion (appsettings JSON, environment variables with
`__`, a JSON string value) produces the same definition as the file form; the API fields and the reload route;
the url source's address checks.

Shared vectors: `2026-12-20-report-definition-sources-vectors.json` — configuration key/value sets and their
expected definition JSON (for .NET) and file contents → accepted definitions / error path+message (all three).

## 9. Decisions from the Node reference (binding for Python and .NET)

1. Default source ids use `.`: `embedded.<pkg>`, `url.<host>` (`:` fails the id pattern); package names sanitized
   (`@a/b` → `a-b`); settings-made sources `settings.files`, `settings.directory`, `settings.url.<host>`.
2. Default titles: the kind or host (`files`, `configuration`, `directory`, package name, host). `code` and `plugins`
   are listed by `GET /definition-sources` as pseudo-sources (kind `code` / `plugins`, counts, not reloadable).
3. `originSource`/`originTitle` is `code` for `addReport`, `plugins` for other plugins' reports; no `originDetail`.
4. A source loads atomically: the first fault in any file, key or definition fails that whole load.
5. Messages: `Reports: source <id>: <detail>: <path>: <reason>`, empty parts omitted.
6. An id conflict is a source error like any other (governed by `failOnError`). Texts: `the id "x" is also defined by
   code` / `by plugins` / `by source <id> (<detail>)`; within one source `duplicate id "x" (also in <detail>)`; in one
   file `duplicate id "x" in this file` with path `[i].id`.
7. Contents: a leading BOM ignored; unknown properties kept; a wrapper (`{definition}`, `{definitions}`) only when the
   object has no `id`; an empty array is valid; error paths prefixed `[i]` for arrays and `{definitions}`.
8. Files: only `.json` read; a path without wildcard must exist (`file not found`), a directory there is an error; a
   glob matching nothing is fine; a directory source needs its directory (`directory not found`); a package source
   needs the package or its `reports/` folder (a directory given: `<dir>/reports` if it exists, else `<dir>`).
9. `originDetail`: files relative to baseDir (absolute when outside), directory sources relative to the directory,
   configuration `configuration:<key>` / `configuration:[i]` / `configuration:definitions[i]`, URL without query.
10. Configuration objects (Node/Python): an array, one definition, `{definitions}`, `{definition}`, or an object of
    definitions by key; a function is re-read on each load.
11. Reload API: a failed reload answers 422 `source_error` (`error`, `source`), previous reports stay; `code`/`plugins`
    409 `not_reloadable`; unknown id 404; success returns the source info. The routes, `reports origins` and MCP
    `reports_origins` need `reports:admin`. `definition-sources` is a reserved report id.
12. Attention: provider `reports.source`, item id `reports.source:<sourceId>`, level `error`. Event
    `reports:source-error` `{ source, message, startup }`; event and log once per distinct message.
13. Seeded reports: `origin: 'ui'`, version 1, originSource/originDetail/originTitle kept; exports and duplicates
    strip origin fields; updates keep them; a seed id owned by any code owner is skipped with a warning.
14. Seeded ids are kept in `<stateDir>/seeded.json` (keys `seeded:<source>`) only with a database store and a state
    dir; with the memory store they are kept in process.
15. URL: last good copy `<stateDir>/url-cache/<sha1(url)>.json`, used only on the first load of the process (with a
    warning); refresh through the watch path (minutes ≥ 1); `failOnError` default false; the connection is pinned to
    the checked address (DNS rebinding safe); private ranges also include 100.64/10, multicast, v4-mapped v6 and
    `*.localhost`; `reports import --url` shares these checks.
16. Watching: files/directories by the platform's file watching (recursive where the pattern needs it), URLs by
    interval, custom sources by their own signal; debounce 500 ms (overridable for tests).
17. Settings-made sources are rebuilt live when the settings change (skipped when unchanged); relative paths against
    the server data directory; the URL token goes only to settings-made URL sources.
18. A custom source added after startup loads at once with reload semantics. `GET /reports?origin=` matches
    `origin` or `originSource`; MCP `reports_list` takes an optional `origin`. Startup waits for the sources even when
    background work is off. New error codes: `source_error` (422), `not_reloadable` (409).
