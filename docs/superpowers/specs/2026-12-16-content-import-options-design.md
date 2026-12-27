# Content plugin: import options, source display and language fallback

Date: 2026-12-16. Servers 1.0.0-beta.44, Console 1.0.0-beta.41. Extends
`2026-12-14-content-plugin-design.md`. Needed by ratebell#238 (moving RateBell's news blog onto the
content plugin), built generically per the generic-features rule. All three servers implement the same
contract; JSON is camelCase on the wire, Python uses snake_case internally.

## 1. Source fields (persisted, admin API + Console editable, all optional)

| Field | Type | Rule |
|---|---|---|
| `excludeUrlPatterns` | string[] | An item whose link contains any entry (case-insensitive substring) is skipped. Max 20 entries, each 1-200 chars. Default `[]`. |
| `maxAgeDays` | int or null | Items dated more than N days before now are skipped. 1-3650; null = no limit (default). |
| `shortName` | string or null | Display label, max 32. |
| `color` | string or null | `#rrggbb`. |
| `website` | string or null | Absolute http(s) URL, max 300. |
| `group` | string or null | Same pattern as source ids, max 64. Sources with the same group are language variants of one publication (see 4). |

Code sources (`AddSource` / `add_source` / `addSource`) accept the same fields. Validation errors use the
plugin's existing validation error shape. Storage: new nullable columns / fields in every store
(EF Core: new columns on `QcliContentSources`; `excludeUrlPatterns` stored like the other list fields
of that store). Existing rows read as defaults.

## 2. Importer

- `publishedAt` = min(item date, now): a feed dating an item in the future never sorts it first.
- `maxAgeDays` and `excludeUrlPatterns` apply before dedupe; skipped items are not stored (no tombstone).
- Image fallback: when `allowImages` is on and the item has no enclosure / media image, take the first
  `<img src="...">` in the item's description or `content:encoded`/Atom content. Only absolute http(s)
  URLs, max 700 chars (same limit as covers).
- Import hook: the host may register one callback that runs for every new item before it is saved:
  - .NET: `ContentOptions.OnImport(Func<ContentImportContext, CancellationToken, ValueTask>)`
  - Node: `onImport?: (ctx: ContentImportContext) => void | Promise<void>` in the content options
  - Python: `on_import: Callable[[ContentImportContext], None | Awaitable[None]] | None`
  - Context: `source` (the source), `title`, `excerpt`, `sourceUrl`, `language`, `terms`
    (mutable map taxonomy key -> set/list of values, prefilled with the source's terms), `categories`
    (mutable, prefilled), and `skip` (bool, set true to drop the item). An exception in the hook fails
    that item only (logged, counted as an error in the source's last error), never the whole fetch.

## 3. Background work in another process

`background` option (default true; .NET `ContentOptions.Background`, Python `background`, Node
`background`). When false the process registers no `content-import:*` / `content-publish-scheduled`
jobs and starts no timer loop; another process with the same store runs them. Admin "fetch now"
(`POST sources/{id}/fetch`) still runs the import inline in the process that serves it. Code sources
are still upserted at startup in every process.

## 4. Public API

- Article summary and article gain `source`: `{ id, name, shortName, color, website }` for imported
  articles (looked up from the source; null when the article has no source or the source was deleted).
- `GET articles`:
  - Several values per taxonomy key, comma separated: `taxonomy.currency=MDL,EUR` (OR within a key).
  - `match=any|all` (default `all`): with `any`, an article matches when it matches any of the given
    taxonomy keys (OR across keys); with `all` every key must match (today's behaviour). 400 on other
    values.
  - `languageFallback=<lang>` (only together with `language`): articles without a source use the plain
    language filter. For imported articles the sources are grouped by `group` (a source without one is
    its own group); in each group only the sources whose language equals `language` are used, else those
    with `languageFallback`, else the group's first source by id. Without `languageFallback` the
    behaviour is unchanged.
- Feeds and sitemap unchanged.

## 5. Console (content module)

Sources tab: the add/edit form gets the six fields (patterns as a one-per-line textarea), validated like
the other fields with Save disabled while invalid (shared form layer). The sources list shows
`shortName` with its colour when set. Articles list: show the source's short name/colour badge when the
API returns it. Translations in all 11 languages.

## 5a. Decisions made during the build (binding for all servers)

1. The `source` block is also on the admin article list and single article (the Console badge reads it).
2. Storage column for `group` is `GroupKey` (GROUP is an SQL keyword).
3. `group` uses each server's own source-id pattern (they already differ: .NET `^[A-Za-z0-9_-]{1,64}$`,
   Node `^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$`); the Console only checks the union `^[A-Za-z0-9_.-]{1,64}$`.
4. A source with no language never matches `language` or `languageFallback`; it can only be a group's
   "first source" (lowest id, ordinal).
5. A hook exception skips that item (logged); the source's last error becomes
   `N item(s) failed in the import hook: <first message>`; the rest is stored and the fetch/job succeeds.
6. Image fallback looks at the first `<img>` only; relative or over 700 chars means no cover.
7. Undated items are never skipped for age; the cutoff is now minus N x 24 h.
8. Taxonomy values are split on commas and trimmed; empty values are dropped.

## 6. Tests (each server)

Importer: future date clamped; maxAgeDays skip; exclude pattern skip (case-insensitive); image fallback
from `<img>` (relative URL ignored, over-700 ignored); hook adds a term, hook skip, hook throw fails one
item only. Background false: no jobs/timer registered, fetch-now still works. Public API: `source` block,
multi-value taxonomy, `match=any`, `match=bad` 400, `languageFallback` with a 3-language group plus an
ungrouped English source. Validation of every new field. Store round-trip of the new fields (every
store the server ships: in-memory/JSON, EF Core / SQL).
