# Server health: app version, outside services, needs attention

Date: 2026-12-17. Servers 1.0.0-beta.49, Console 1.0.0-beta.42. First, generic half of ratebell#246
(administration page: a clear view of the app's state). Hosts (RateBell) only configure and feed it.
All three servers implement the same contract; JSON camelCase.

## 1. App info on `/status`

Host option (.NET `cli.SetAppInfo(name, version, builtAt?)` / `CliServerOptions.App`; Node
`createCliServer({ app: { name, version, builtAt } })`; Python `CliServerOptions(app=AppInfo(...))`).
When not set: name null, version null. Environment fallbacks, read once at start:
`QCLI_APP_VERSION`, `QCLI_APP_BUILT_AT` (ISO 8601), so a Docker build arg is enough.

`GET /api/v1/qcli/status` gains `app: { name, version, builtAt, startedAt }` (`startedAt` = the
process start, same value as the existing `startedAt`). The `status` command prints it.

## 2. Outside services

A registry of the outside services the host depends on (mail, Telegram, push, stores, ...):

- .NET `ICliServiceHealth`, Node `serviceHealth`, Python `service_health` (from the server result /
  DI): `Register(id, name, description?)` (optional: reporting an unknown id registers it with
  name = id), `ReportOk(id)`, `ReportFailure(id, error)`. Thread-safe, in memory, per process.
- State per service: `id, name, description, state` (`ok` | `failing` | `unknown`),
  `lastOkAt, lastFailureAt, lastError` (cut to 500 chars), `failuresInRow`, `checks24h`,
  `failures24h` (rolling counts over the last 24 hours in hourly buckets).
  `failing` when the last report was a failure; `unknown` before any report.
- `GET /api/v1/qcli/status/services` (permission `admin:access`, like `/status`) returns
  `{ items: [...] }` ordered failing first, then by name.
- A process that only does background work (a host's jobs worker) reports there; the host decides how
  to bring it to the API (out of scope: RateBell relays it).

## 3. Needs attention (server side)

- Contributors: .NET `ICliAttentionProvider { Task<IReadOnlyList<CliAttentionItem>> GetAsync(ct) }`
  registered in DI (any number); Node `attention.register(provider)`; Python
  `attention.register(provider)`. Item: `id` (stable), `level` (`error` | `warning`), `title`,
  `detail?`, `count?`, `time?` (ISO), `path?` (a link the client may open: a Console path starting with
  `/` or an absolute URL), `source` (the contributor's name).
- Built-in contributors:
  - outside services: one `error` item per `failing` service (title "<name> failing", detail the
    last error, time the last failure);
  - jobs plugin (when present): failed runs in the last 24 hours, one `warning` item per failing job
    (count = failed runs, path the Console job page) — the same rule as the Console jobs module today.
- `GET /api/v1/qcli/attention` (permission `admin:access`) returns
  `{ items: [...], generatedAt }`, errors first, then by time (newest first). A contributor that
  throws or takes over 5 s is skipped and listed as one `warning` item "<source> could not be checked".
  Results are cached 30 s per process.
- Command `attention` lists the items (level, title, detail, count).

## 4. Console

- Overview: an **App** card (name, version, built, started/uptime) when `/status` has `app`.
- Overview: an **Outside services** card listing each service with its state dot, last OK / last
  failure and failures in 24 h; hidden when the registry is empty.
- Needs attention: also shows the server's `/attention` items (merged with the modules' own items;
  the jobs module's failing-jobs item is not shown twice: when the server returns items with
  `source: "jobs"`, the jobs module's item is dropped). Absolute-URL paths open in a new tab.
- Older servers (no `app`, 404 on `/status/services` or `/attention`): the cards and items are simply
  absent.
- Texts in the 11 languages.

## Tests

Each server: app info from options and from the environment; service health state transitions, 24 h
counts, ordering, cut error; attention aggregation (ordering, a throwing and a slow contributor, cache),
the built-in contributors; the routes' permissions. Console: the two cards, the merge and de-dup of
attention items, absent endpoints.
