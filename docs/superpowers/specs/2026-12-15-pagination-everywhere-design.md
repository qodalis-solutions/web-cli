# Pagination on every list (Console and servers)

Date: 2026-12-15. Owner's request: "add pagination on all lists". Builds on the content and messaging plugins'
rule (content spec "Pagination on every list", messaging decision 46). Audit of the Console's lists:
qodalis-console branch `feature/content-and-job-filters`, 2026-12-15 (40 lists without paging, 3 paged in the
browser only, 6 paged on the server).

## Rule

- Paged endpoints take `page` (≥ 1, default 1) and `size` (1..100, default 20); anything else → 400
  `{ error, field }`. They answer `{ items, total }`.
- **Compatibility:** endpoints that exist today keep their current response when called **without** `page`
  (the web CLI's plugins and other clients call them); with `page` they answer `{ items, total }`. New endpoints
  always page. Existing `limit`/`offset` or `skip`/`take` parameters keep working.
- Filters and sorting run on the server before paging (`q` text filter where the UI has a search box), so a search
  covers every row, not only the loaded page.
- The Console sends `page`/`size` on every list, shows the shared pager (sizes 20/50/100) and keeps page and size
  in the URL (`useQueryPaging`). Pickers (selects, checklists) use search-as-you-type over a paged endpoint or
  `fetchAllPages` when the set is small by nature.
- Same in Node, .NET and Python (shared server version), with tests: total, first/last page, past the end, bounds,
  filter + paging together, the no-`page` compatibility answer.

## Server endpoints to page (all three servers)

| Endpoint | Filters | Default order |
|---|---|---|
| `GET /api/qcli/fs/ls?path=` | `q` (name) | directories first, then name |
| `GET /api/v1/qcli/users` | `q` (login, name, email), `group`, `disabled` | login |
| `GET /api/v1/qcli/sessions` | `user`, `q` | newest first |
| `GET /api/v1/qcli/groups` | `q` | name |
| `GET /api/v1/qcli/tokens` (`all=true` too) | `q`, `user` | newest first |
| `GET /api/v1/qcli/docker/containers` (+ `/docker/stats` for the ids of the page: `ids=`) | `q`, `all`, `stack`, `state` | name |
| `GET .../docker/images`, `/volumes`, `/networks`, `/stacks` | `q` | name |
| `GET .../docker/events` | `since`, `type` | newest first (`offset` style kept) |
| `GET /api/v1/qcli/notifications` | unread, severity | newest first |
| `GET /api/v1/qcli/jobs` | `q` (same as the job filters), `status`, `tag`, `group` | name |
| `GET /api/v1/qcli/jobs/:id/history/:execId` log lines | `level` | oldest first |
| `GET /api/v1/qcli/audit` | existing filters + `q` | newest first, with `total` |
| `GET /api/qcli/data-explorer/schema?source=` | `q` (table name) | table name; columns of a table come with it |
| `GET /api/v1/qcli/databases/:db/migrations` | `status` | migration id |
| `GET /api/v1/qcli/ws/clients` | `q` | connected at, newest first |
| `GET /api/v1/qcli/commands` | `q` (name, description, aliases) | name |

Content's `GET /content/taxonomies` and `GET /content/taxonomies/{key}/values` also take `q` (case-insensitive
prefix match first, then contains), for the editor's suggestions.

Users page statistics come from one new endpoint instead of loading every user, group and session:
`GET /api/v1/qcli/users/stats` (permission `users:read`) →
`{ users, disabled, activeLast7Days, neverSignedIn, newLast30Days, mustChangePassword, groups, customGroups,
sessions, usersWithSessions }` (sessions = live, unexpired). Group list items carry `memberCount` only for callers
with `users:read` (paged and unpaged; other callers get the old item shape). Filters such as `q` may also apply to
an endpoint's old (no-`page`) answer: old clients never send them, so their answer is unchanged.

Two more counting endpoints, so no page loads a whole list for its pickers or charts:
- `GET /api/v1/qcli/jobs/facets` (jobs:read) → `{ total, byStatus: { active, running, paused, stopped, failing },
  tags: [{ tag, count }], groups: [{ group, count }] }` (takes the same filters as the jobs list except the one
  being counted); `tags` and `groups` are ordered by name (case-insensitive).
- `GET /api/v1/qcli/audit/stats?from=&to=&buckets=&event=&username=&q=` (audit:read) →
  `{ total, buckets: [{ start, end, count }], byEvent: [{ event, count }], byActor: [{ actor, count }],
  actors, oldest, newest }` counted in the store over the whole range (no 1000-entry cap); `byActor` is the top
  20, `actors` the number of distinct actors, `oldest`/`newest` the timestamps of the first and last matching
  entry (null when none). Each bucket also carries `byEvent: [{ event, count }]` so the chart can split columns
  by kind.

Recent runs across all jobs: `GET /api/v1/qcli/jobs/executions?page=&size=&status=&job=&q=&since=&until=`
(jobs:read) → `{ items: [execution + jobId + jobName], total, byStatus: { <execution status>: count } }`, newest
first, paged in the store; `byStatus` counts the same filters without `runStatus`. `runStatus` (repeatable: any of
the execution statuses) filters by the run's own status; `jobState` (all, active, running, paused, stopped,
failing) filters by the job's state and is never read as a run status; `status` keeps its old mixed meaning for
existing callers. `byStatus` honours `jobState`. `GET /capabilities` lists `runStatus` and `jobState` in
`jobs.filters` so clients know the server reads them.

The Overview cards that only need counts call the lists with `size=1` and read `total` (jobs, users, tokens, ...)
instead of loading everything.

## Console only (paged in the browser)

Bounded or already capped lists get the shared pager over the loaded rows: data explorer result rows (capped by
`maxRows`), Docker registries, hosts and operations, plugins/updates/dependencies cards, config entries, the
permission picker (search), container/stack log lines (tail-limited), the command palette (search over the paged
`commands` endpoint).

## Order

1. Node (reference) → .NET and Python from this spec and Node's code.
2. Console: switch every list to server paging (or the shared pager for the browser-only lists), with tests.
3. Web CLI plugins (`cli-users`, `cli-files`, ...) keep working through the compatibility rule; switching them to
   paging is a later web-cli change.
