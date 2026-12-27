# Content plugin (articles, news links, feed importers, comments) and server-side job filters

Date: 2026-12-14. Servers at 1.0.0-beta.42 (no version bump in the feature branches; the release bumps all packages
together). Issues: cli-server-dotnet#122, cli-server-node#97, cli-server-python#102, Console module, ratebell#238
(RateBell migration, done after the release, not part of this work). Also the server half of qodalis-console#91.

## Intent

A generic content plugin, the same in the three servers, that RateBell's news blog (`NewsPost`, `fetch-news:<id>`
jobs, `/api/v1/news`) can move onto, and that also hosts RateBell's own written articles (ratebell#227). Managed from
the Console, the web terminal and MCP; served to the host's site through a public read API.

## Scope of this release (MVP)

In: articles of two kinds, slugs with old-slug redirects, statuses with scheduling, categories (tree), tags, custom
taxonomies, SEO fields, revisions (stored, listed, restorable; no visual diff), feed importer sources as jobs with
dedupe and tombstones, comments with moderation (queue, word filter, link limit, guest rate limit, honeypot,
reports), moderator notifications via the existing notifications service when the server has one, public API with
RSS/Atom feed and sitemap, ETag/max-age, commands, MCP tools, permissions, audit, Console page.

Out (later issues): translation groups, cover image upload (cover is a URL only), visual revision diff, threaded
replies deeper than one level, captcha providers (only the hook), exposure through the public-api plugin's keys.

## Data model

Tables follow the plugin table rule (`Qcli` + PascalCase table and columns, `QcliTableNames` helper, `tablePrefix`
option). Migration source id: `qcli-content` (Node/Python: a `code` source of the databases plugin on the database
the host names; .NET: `Qodalis.Cli.Plugin.Content.EfCore` with entities a host can map into its own `DbContext`,
plus the `code` SQL source for hosts using the migrations runner, as the other `*-efcore` stores do).

```
QcliContentArticles
  Id (string, ULID/GUID text), Kind ('article' | 'link'), Slug (unique), Title, Excerpt, Body (markdown, null for links),
  SourceUrl (null for articles; unique where not null), SourceId (null | importer source id), CoverUrl,
  Language (BCP-47, e.g. 'en'), Authors (JSON array of strings), Status ('draft'|'scheduled'|'published'|'hidden'|'archived'),
  PublishAt (UTC, null), PublishedAt (UTC, null), CreatedAt, UpdatedAt, CreatedBy, UpdatedBy,
  MetaTitle, MetaDescription, CanonicalUrl, OgImageUrl,
  CommentsMode ('open'|'closed'|'hidden'), CommentCount (approved only), Revision (int, starts at 1)
QcliContentSlugs          (Slug PK, ArticleId)              -- old slugs, for 301 redirects
QcliContentCategories     (Id, ParentId null, Slug unique, Name, Position)
QcliContentArticleCategories (ArticleId, CategoryId) PK both
QcliContentTags           (ArticleId, Tag) PK both          -- tags lowercased, trimmed
QcliContentTerms          (ArticleId, Taxonomy, Value) PK all  -- custom taxonomies, e.g. ('countries','MD')
QcliContentRevisions      (ArticleId, Revision, Snapshot JSON, CreatedAt, CreatedBy) PK (ArticleId, Revision)
QcliContentSources        (Id PK, Name, FeedUrl, Enabled, RequireApproval, SummaryLength, AllowImages,
                           Language, Terms JSON ({taxonomy: [values]}), Categories JSON, IntervalMinutes,
                           LastFetchedAt, LastError)
QcliContentComments       (Id, ArticleId, ParentId null, AuthorUserId null, AuthorName, AuthorEmail null,
                           Body, Status ('pending'|'approved'|'spam'|'deleted'), CreatedAt, EditedAt null,
                           Ip (hashed, for rate limits; never returned), ReportCount)
QcliContentReports        (Id, CommentId, Reason, ReporterUserId null, CreatedAt)
QcliContentSettings       (Key PK, Value JSON)              -- moderation settings
```

Indexes: articles on (Status, PublishedAt desc), (Language), (SourceId); comments on (ArticleId, Status, CreatedAt),
(Status, CreatedAt); terms on (Taxonomy, Value).

Rules:
- Slugs: lowercase `[a-z0-9-]`, 1..200, generated from the title when not given (ASCII-folded: `ț`→`t`, `ä`→`a`),
  suffixed `-2`, `-3`, … on collision. Changing a slug stores the old one in `QcliContentSlugs`; a request for an old
  slug answers `301` to the current one (public API) or returns the article with `redirectedFrom` (admin API).
- Scheduling: `status=scheduled` needs `publishAt`; a job `content-publish-scheduled` (every minute) moves due
  articles to `published` with `PublishedAt = PublishAt`. `published` without `PublishedAt` sets it to now.
- Every update writes a revision (snapshot of the article's editable fields + categories/tags/terms) and bumps
  `Revision`. Restore = an update with the snapshot (so it is itself a new revision). Keep the last 50 per article.
- `hidden` articles are tombstones for importers: never re-imported, never public.
- Deleting an article (`content:admin`) removes it and its rows; importers may then re-import it. Prefer `hidden`.

## Importer

- A source is a job `content-import:<sourceId>` registered with the jobs plugin (interval from the source, default
  60 min; "fetch now" triggers it). Without the jobs plugin, `POST .../sources/{id}/fetch` still runs it inline.
- Reads RSS 2.0 and Atom 1.0 (no extra feed library required where the platform has an XML parser). Per item:
  link → `SourceUrl`; skip when an article with that `SourceUrl` exists (any status: dedupe + tombstones).
- New item → `Kind=link`, title, excerpt = item summary/description with HTML stripped, whitespace collapsed,
  cut to `SummaryLength` (default 300) at a word boundary with `…`; `CoverUrl` from enclosure/media only when
  `AllowImages`; `Language`, `Terms`, `Categories` from the source; `PublishedAt` = item date (or now);
  status `draft` when `RequireApproval`, else `published`. `CreatedBy = 'importer:<sourceId>'`.
- Records `LastFetchedAt` and `LastError`; the job run returns `{ fetched, added, skipped }`.
- Fetch with a 20 s timeout and a `User-Agent: QodalisCLI-Content/<version>`; refuse non-http(s) URLs.

## Comments

- Who: signed-in users (the request's CLI user) when `CommentsMode=open`; guests only when setting
  `allowGuests=true` (then `authorName` required, `authorEmail` optional, valid if given).
- Body: 1..5000 chars, plain text with markdown-lite rendered by the client; the server stores text as given and the
  API never returns HTML. Max one level: a reply's parent must be a top-level comment of the same article.
- New status: `approved` when the author is trusted (has `comments:moderate`, or setting `autoApproveUsers=true`
  for signed-in users), else `pending`. Forced `pending` when the body contains a word from `wordFilter` or has more
  links (`http://`, `https://`, `www.`) than `maxLinks` (default 2). A filled honeypot field `website` → answer `201`
  but store as `spam`.
- Guest rate limit: `guestRateLimitPerHour` (default 5) per hashed IP + per article-agnostic; exceeded → `429`.
- Edit/delete by the author within `editWindowMinutes` (default 15); deleting sets `deleted` (kept for counts/audit).
- Reports: anyone who can see the comment; increments `ReportCount`; a comment reaching `reportThreshold`
  (default 3) goes back to `pending`.
- `CommentCount` on the article = approved comments; kept in sync on every status change.
- Moderator notification (when the server's notifications service exists): kind `content.comment.pending`,
  permission `comments:moderate`, one per new pending comment.

Settings (`GET/PUT .../content/settings`, `content:admin`): `allowGuests` (false), `autoApproveUsers` (false),
`wordFilter` ([]), `maxLinks` (2), `guestRateLimitPerHour` (5), `editWindowMinutes` (15), `reportThreshold` (3),
`defaultCommentsMode` ('open').

## Permissions

`content:read` (drafts and every status, admin API), `content:write` (create/update/hide), `content:publish`
(set `published`/`scheduled`, restore), `content:sources` (sources CRUD and fetch), `comments:moderate` (queue,
status changes, reports), `content:admin` (settings, delete articles, delete sources). Registered in the
permission catalog with labels like the other plugins. Every change is audited (`content.article.create|update|
publish|hide|delete|restore`, `content.source.*`, `content.comment.approve|spam|delete`, `content.settings.update`).

## Admin API (`/api/v1/qcli/content`, CLI auth)

```
GET    /articles?status=&kind=&language=&category=&tag=&source=&q=&taxonomy.<key>=<value>&page=1&size=20&sort=publishedAt|-publishedAt|updatedAt|-updatedAt|title
         -> { items: [ArticleSummary], total }
POST   /articles                      body ArticleInput          -> Article (201)
GET    /articles/{id}                                            -> Article
PUT    /articles/{id}                 body ArticleInput (+ revision for optimistic check; 409 when stale) -> Article
DELETE /articles/{id}                                            -> 204
POST   /articles/bulk                 { ids: [], action: 'publish'|'hide'|'archive'|'draft'|'delete' } -> { updated }
GET    /articles/{id}/revisions                                  -> { items: [{ revision, createdAt, createdBy }] }
GET    /articles/{id}/revisions/{rev}                            -> { revision, snapshot }
POST   /articles/{id}/revisions/{rev}/restore                    -> Article
GET    /categories                                               -> { items: [Category] }   (flat, with parentId)
POST   /categories   PUT /categories/{id}   DELETE /categories/{id}
GET    /taxonomies                                               -> { items: [{ key, values: [{ value, count }] }] }
GET    /sources   POST /sources   GET/PUT/DELETE /sources/{id}
POST   /sources/{id}/fetch                                       -> { fetched, added, skipped, error? }
GET    /comments?status=pending&articleId=&page=&size=           -> { items: [AdminComment], total }
POST   /comments/bulk                 { ids: [], action: 'approve'|'spam'|'delete'|'pending' } -> { updated }
GET    /settings   PUT /settings
GET    /stats                                                    -> { articles: {status: count}, pendingComments, sources, lastImport }
```

Shapes (camelCase JSON in the three servers):

```
ArticleSummary { id, kind, slug, title, excerpt, status, language, publishedAt, publishAt, updatedAt,
                 sourceId, sourceUrl, coverUrl, commentCount, categories: [id], tags: [string],
                 terms: { [taxonomy]: [value] } }
Article = ArticleSummary + { body, authors: [string], metaTitle, metaDescription, canonicalUrl, ogImageUrl,
                 commentsMode, revision, createdAt, createdBy, updatedBy, oldSlugs: [string], redirectedFrom? }
ArticleInput { kind, title, slug?, excerpt?, body?, sourceUrl?, coverUrl?, language?, authors?, status?, publishAt?,
                 metaTitle?, metaDescription?, canonicalUrl?, ogImageUrl?, commentsMode?, categories?, tags?, terms?,
                 revision? }
Category { id, parentId, slug, name, position, articleCount }
Source { id, name, feedUrl, enabled, requireApproval, summaryLength, allowImages, language, terms, categories,
         intervalMinutes, lastFetchedAt, lastError }
AdminComment { id, articleId, articleTitle, parentId, authorUserId, authorName, authorEmail, body, status,
               createdAt, editedAt, reportCount, reports: [{ reason, createdAt }] }
```

Validation errors: `400 { "error": "...", "field": "slug" }`; 404 unknown id; 409 slug taken (when given explicitly)
or stale revision.

## Public API (`/api/qcli/content/public`, anonymous; comments POST needs auth or allowGuests)

Only `published` articles with `PublishedAt <= now`.

```
GET  /articles?category=&tag=&taxonomy.<key>=&language=&kind=&q=&from=&to=&page=1&size=20 (max 100)
       -> { items: [PublicArticleSummary], total }
GET  /articles/{slug}              -> PublicArticle | 301 Location: .../articles/{current} for an old slug
GET  /articles/{slug}/comments?page=&size=   -> { items: [PublicComment], total }  (approved only; hidden mode → 404)
POST /articles/{slug}/comments     { body, parentId?, authorName?, authorEmail?, website? } -> PublicComment (201; status may be pending)
PATCH /comments/{id}   DELETE /comments/{id}       (author, within the edit window)
POST /comments/{id}/report  { reason }  -> 204
GET  /feed.xml?language=&category=   (RSS 2.0, newest 50)     GET /atom.xml (Atom 1.0)
GET  /sitemap.xml   (urlset; loc = baseUrl option + '/' + slug, lastmod)
```

`PublicArticleSummary` = ArticleSummary without status/publishAt/sourceId/updatedAt internals plus `authors`;
`PublicArticle` adds body and SEO fields. `PublicComment { id, parentId, authorName, body, createdAt, editedAt,
status }` (status only shown to its author; others see approved ones). Responses carry `ETag` (hash of the body) and
`Cache-Control: public, max-age=60` (options); `If-None-Match` → 304. The public base URL for feed/sitemap links
comes from option `publicBaseUrl` (e.g. `https://ratebell.app/blog`).

`q` search: case-insensitive substring on title + excerpt (+ body) in SQL (`LIKE`/`ILIKE`); full-text later
(search issue #140).

## Commands (web terminal), MCP

`content` module: `content articles list [--status] [--source] [--q] [--json]`, `content articles show <id|slug>`,
`content articles publish|hide|rm <id>...`, `content sources list|fetch <id>`, `content comments queue [--json]`,
`content comments approve|spam|rm <id>...`, `content stats`. Same permissions as the API. Paged lists use the
existing paging helpers (`--skip`/`--take`).

MCP tools: `content_articles_list`, `content_article_get`, `content_articles_update_status` (not in read-only),
`content_comments_queue`, `content_comments_moderate` (not in read-only), `content_sources_fetch` (not in read-only).

## Registration

```ts
// Node: @qodalis/cli-server-plugin-content (plugins/content)
mountPlugin(new CliContentBuilder().useDatabase(databases, 'main').publicBaseUrl('https://example.com/blog')
    .addSource({ id: 'ecb', name: 'ECB', feedUrl: '...', requireApproval: true, terms: { currencies: ['EUR'] } })
    .build());
// In-memory store when no database is given (tests, demo).
```
```csharp
// .NET: Qodalis.Cli.Plugin.Content (+ Qodalis.Cli.Plugin.Content.EfCore)
cli.AddContent(c => c.PublicBaseUrl("https://ratebell.app/blog").AddSource(...))
   .AddContentEfCore<RateBellDbContext>();     // or AddContentEfCore(o => o.UseNpgsql(...)) with its own DbContext
// modelBuilder.ApplyQcliContent() maps the entities into a host DbContext.
```
```python
# Python: qodalis-cli-server-plugin-content (plugins/content, package qodalis_cli_content)
builder.add_module(CliContentBuilder().use_database(databases, "main").public_base_url("...").build())
```

Sources added in code are upserted at startup (code wins for the fields it sets; `LastFetchedAt` kept); sources made
in the Console live only in the database.

## Console module (`qodalis-console/modules/content`)

Built and embedded like `databases`/`docker` (the server plugins copy it with `copy-console`), group `content`,
permission `content:read`, texts in the 11 languages.

- Articles: table with filters (status, kind, language, source, category, tag, search), bulk actions, status badges.
- Editor: title, slug, kind, excerpt, markdown body with the shared editor + preview, cover URL, language, authors,
  categories (tree picker), tags, taxonomies (key/values), SEO fields, comments mode, status + publish-at; save with
  revision check (409 → reload prompt); revisions list with restore.
- Sources: list, add/edit, enable, "Fetch now" with the result, last error.
- Comments: moderation queue (pending first, then reported), bulk approve/spam/delete, link to the article.
- Settings: the moderation settings form.

## Job filters on the server (qodalis-console#91, server half)

`GET /api/v1/qcli/jobs/stats` and `GET /api/v1/qcli/jobs/executions` accept, besides the existing `job=<id,...>`:
`search` (case-insensitive substring on job id, name, description, group), `status` (job state: the same values the
Console's status filter uses), `tag` (repeatable, all must match), `group`. Filters combine with AND and with `job`.
The capability is announced so the Console can use it: `jobs` capabilities / version response field
`filters: ["search","status","tag","group"]` (put it where the jobs list response or `/capabilities` already
describes jobs features; same place in the three servers). Tests: 500 registered jobs, a one-letter search returns
stats without any id list.

## Console half of #91

- Never put more than `MAX_QUERY_JOBS` ids in a URL. When the server announces `filters`, send the filter parameters
  instead of ids for stats and executions (and let the server page runs beyond 50 jobs). Otherwise, above
  `MAX_QUERY_JOBS`, compute statistics from the loaded runs without an error.
- The statistics failure has its own message (`jobs.statsError`, 11 languages); tiles keep counted numbers.
- Tests in `jobsView.test.ts` / `api.test.ts` for a filter matching more than `MAX_QUERY_JOBS` jobs.

## Decisions made during the build (2026-12-14, binding for the three servers)

- Job filters: announced as `jobs: { filters: [...] }` in `/capabilities`. `status` on `/jobs/stats` is a job state
  (`all`, `active`, `running`, `paused`, `stopped`, `failing`; anything else 400). On `/jobs/executions` the values
  `all`, `active`, `paused`, `stopped`, `failing` pick jobs; every other value (including `running`) is the run status.
- Public routes use optional auth: anonymous for every method, the user identified when a valid token is sent.
  Signed-in users comment and report on protected servers; guests when `allowGuests`; own pending comments are listed
  for an identified caller (`Cache-Control: private, no-store`). Edit/delete own comment: signed-in author only.
- A source created without `requireApproval` gets `true`.
- Column sizes fit validation: `MetaDescription` 1000, `FeedUrl` 2000, `AuthorEmail` 320.
- Tags and term values dedupe case-insensitively (first occurrence's case kept); `Slug` and `SourceUrl` are
  case-sensitive (binary collation on MySQL/SQL Server).
- Reports: one per reporter (user id or hashed IP), rate-limited per IP.
- Importer: private/loopback/link-local hosts refused (each redirect re-checked, max 5), body capped at 8 MB,
  option `allowPrivateFeedHosts`.
- Audit also covers author deletes, report-driven `pending`, categories and bulk `pending`.
- Updates are optimistic at the store (`WHERE Id AND Revision`).
- `GET /articles/{id}/revisions/{rev}` → `{ revision, createdAt, createdBy, snapshot }`.
- Job `search` matches id, name, description, group and tags (case-insensitive); `group` is case-insensitive.
- Restore brings back content, categories, tags and terms, and keeps the current status and publish times.
- Parity rules (from the .NET/Node comparison):
  - Tags are stored lowercased; term values keep the first spelling; `taxonomy.<key>=` and `tag=` filters are
    case-insensitive on every store.
  - Every value is validated to its column size: `sourceUrl`, `coverUrl`, `canonicalUrl`, `ogImageUrl` ≤ 700 (column 700, so the unique index
    fits MySQL utf8mb4 and SQL Server key limits without a hash column), language ≤ 35, excerpt ≤ 2000,
    `summaryLength` 20..2000, title ≤ 500. The importer skips items whose link is over 700, drops an over-long image
    and cuts titles; one bad item never fails the run. NUL characters are dropped on input. Database errors from races (unique keys,
    revision PK) become 409, never 500.
  - Source id when not given: uppercase ULID. Unknown `sort` → 400. `size` 1..100 else 400. `language` defaults
    to `en` on create (importer: the source's language). Anonymous `createdBy`/`updatedBy` are null. Bulk
    validates `ids` before `action`. New categories get position = max + 1.
  - 301 for an old slug carries the same `Cache-Control` as the article; public POST/PATCH/DELETE answers carry
    `Cache-Control: no-store`. A `Location` header on 201 is optional.
  - Comment list `total` includes the caller's own pending comments when they are listed. Reporting a comment that
    is not approved → 404.
  - Feeds: RSS `atom:link rel=self` and Atom `<link rel=self>` = the feed endpoint's absolute URL (option
    `publicApiBaseUrl`, else from the request); channel `<link>` and Atom `<id>` = `publicBaseUrl`; empty
    description/summary elements are omitted; RSS channel description = option `feedDescription`, default the
    title. Characters invalid in XML are stripped.
  - Feed download: the whole download (headers and body) is bounded by the fetch timeout; no HTTP proxy;
    IPv6 forms embedding IPv4 (NAT64 64:ff9b::/96 and 64:ff9b:1::/48, 6to4 2002::/16, IPv4-compatible ::a.b.c.d,
    Teredo 2001::/32) are judged by the embedded address; 100::/64 and 2001:db8::/32 are refused (refusing NAT64/6to4/Teredo ranges outright is
    also acceptable). Feeds are decoded
    by their XML encoding declaration; a DOCTYPE is ignored (never processed), not rejected.
  - Public routes a plugin declares can only be under its own mount, never the CLI's core paths
    (`/api/v1/qcli`, `/api/qcli` roots, execute, fs, data-explorer, mcp, jobs, audit, config, users, admin) or
    another plugin's.
  - Report counts and moderation status changes are atomic (no read-modify-write lost updates).
  - An author's edit re-runs the word filter and link limit; an approved comment that now fails them goes back to
    `pending` (counts updated, moderators notified). Reporting needs the comment's article to be public.
  - Unknown fields in article/settings bodies are ignored (not 400). `HEAD` works on public GET routes. Guest
    PATCH/DELETE of a comment → 401. Taxonomy keys `[A-Za-z0-9_-]{1,50}`.
  - RSS items carry the tags and the category names as `<category>`.
  - Plugin settings keys: `publicBaseUrl`, `publicApiBaseUrl`, `cacheSeconds`, `feedTitle`, `feedDescription`.
  - Jobs: `content-publish-scheduled` named "Content: publish scheduled articles", import jobs
    "Content: import <source name>"; tags `[content]` (import jobs `[content, import]`).
  - `size` outside 1..100 → 400 on admin and public lists (no clamping); unknown `sort` → 400 on admin and public
    lists; `guestRateLimitPerHour` ≥ 1; article routes take the id only (`PUT /articles/{slug}` → 404).
    A database deadlock is retried once inside the store before becoming a 409, and a 409 is only returned when the
    write was not committed.
  - SQL Server case-sensitive columns use `Latin1_General_100_BIN2_UTF8` (or `_BIN2`), not `_CS_AS` (which treats
    ß = ss). Article `createdBy`/`updatedBy` store the login. The admin article list's default order is
    `-updatedAt`. Public-route checks are independent of mount order: every mount is checked against existing public
    prefixes and every public prefix against existing mounts. The feed deadline covers connecting, headers and body.
  - Pagination on every list (owner's request, 2026-12-15): every admin and public list endpoint (articles,
    comments, sources, categories, taxonomies and their values, revisions, public comments) takes `page` (≥ 1) and
    `size` (1..100, default 20; else 400) and returns `{ items, total }`. Categories are ordered by position then
    name; pickers in the Console load further pages as needed. The Console shows a pager on every list and keeps
    page and size in the URL. Commands page with `--skip`/`--take`; MCP list tools take `page`/`size`.
    `GET /taxonomies` items are `{ key, valueCount, values }` (first 100 values inline, paged by key);
    `GET /taxonomies/{key}/values?page=&size=` → `{ key, items: [{ value, count }], total }` (404 unknown key).
    Invalid page/size is always 400, never clamped (also on lists that paged before).
  - Source ids up to 64 characters; revision `CreatedBy` stores the user's id/login (not the display name) cut to
    the column.
- `GET /comments` takes `sort=reported` (reportCount desc, then createdAt asc; the Console's queue uses it) or
  `sort=newest` (default, createdAt desc).
- A disabled source's import job is paused; deleting the source removes it. Ids are uppercase ULIDs.

## Verification

Each server: unit tests for slugs (generation, collision, redirect), scheduling job, revisions + restore, importer
(RSS and Atom fixtures, dedupe, tombstone, approval, summary cut, images flag), comments (approval rules, word
filter, links, honeypot, guest rate limit 429, edit window, reports threshold, one-level replies, counts),
permissions on every admin route, ETag/304, feed and sitemap XML, job filters. SQLite (and Postgres where the
repo's tests already run containers) for the database store. Console: vitest for the api client and views,
`npm run build`. No version bumps, no publishing.
