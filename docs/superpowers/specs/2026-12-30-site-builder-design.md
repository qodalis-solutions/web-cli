# Site builder (first release): engine, server plugins, Console module

Date: 2026-12-30. Packages at 3.1.1 (no version bump in the feature branches; the release bumps everything
together). Issues: server-node#100, server-dotnet#125, server-python#105. Related, not part of this work:
server-node#107 (themes as plugins), server-node#115 (media library).

## Intent

Build and maintain a website from the Qodalis Console without writing code: pages made of blocks, a theme, menus,
forms and uploads. The server that runs the Console also serves the site, by host name or under a path. The same
feature in the three servers.

## Scope of this release

In:

- `@qodalis/site-engine` (new repo `site-engine`): block catalogue, document validation, theme compiler, page and
  site rendering to static files, page templates, a command-line `build`/`publish`.
- Server plugin `site` in Node, Python and .NET: several sites, page tree with slugs, drafts and publishing,
  revisions with restore, site versions with rollback, redirects, menus, forms and submissions, uploads with
  required alt text, sitemap and robots, zip export, commands, MCP tools, permissions, audit.
- Console module `site`: sites, page tree, block editor (outline, typed settings form, live preview with device
  sizes, undo/redo), menus, uploads, forms and submissions, theme, versions, redirects, settings.

Out (later issues): theme packages and the customizer (#107), image variants and the shared media library (#115),
per-language pages and hreflang, global sections, dynamic blocks (latest articles, products, booking, the CLI
terminal), islands (any JavaScript for visitors), scheduled publishing, draft preview links, custom HTML and custom
CSS, the map block, Google Fonts, webhooks on form submit, captcha, a free drag-and-drop canvas, Lighthouse budgets.

Anti-goals: a visitor's browser never runs script from a site (so a rendered page can never attack the Console's
origin); the three servers never render differently (only the engine renders).

## Approaches

1. **One engine package renders; servers store and serve** (chosen, as the issue asks). The engine is plain
   TypeScript, runs in the browser and in Node. The Node server renders in-process; on Python and .NET the Console
   (or the engine's command line) renders and uploads the files. One implementation of every block.
2. Each server renders with its own templates. Three implementations of every block and theme rule; the preview in
   the Console would need a fourth. Rejected.
3. Render on request in a Node sidecar for every server. Adds a process to run and a request-time dependency;
   static output is faster and exportable. Rejected.

Where the code lives: the engine in its own repo (it must be on npm before the Console and the Node plugin install
it; it later holds starter themes and the theme scaffolder); the plugins in the three server repos as
`plugins/site`; the Console module in `qodalis-console/modules/site`.

## The engine: `@qodalis/site-engine`

TypeScript, tsup (CJS, ESM, d.ts), vitest. Runtime dependency: `markdown-it` only. No DOM, no Node API in the
library entry (the `bin` uses Node). Everything below is exported from the package root.

### Document

```ts
interface PageDocument { version: 1; blocks: BlockNode[] }
interface BlockNode {
    id: string;                 // unique in the document, [A-Za-z0-9_-]{1,32}
    type: string;               // a catalogue block type
    settings: Record<string, unknown>;
    hideOn?: Array<'mobile' | 'tablet' | 'desktop'>;
    children?: BlockNode[];     // only for container blocks
}
```

Limits: 300 blocks per document, nesting depth 3 (`section` → `columns` → leaf), serialized size 512 KB.

### Catalogue (`catalog`, also published as `dist/catalog.json`)

```ts
interface BlockDefinition {
    type: string; title: string; category: 'layout' | 'content' | 'media' | 'marketing' | 'form';
    container?: boolean;        // accepts children
    allowedChildren?: string[]; // block types; absent = any non-section block
    fields: Field[];
}
interface Field {
    name: string; label: string;
    type: 'string' | 'text' | 'markdown' | 'number' | 'boolean' | 'select' | 'anchor' | 'media' | 'link' | 'form' | 'list';
    required?: boolean; maxLength?: number; min?: number; max?: number;
    options?: Array<{ value: string; label: string }>;   // select
    default?: unknown;
    itemFields?: Field[]; maxItems?: number; itemLabel?: string;   // list: rows of fields; itemLabel = field shown as the row title
}
interface Catalog { version: 1; blocks: BlockDefinition[] }
```

Values: `string` ≤ `maxLength` (default 300), one line; `text` (default 2000) and `markdown` (default 20000) allow
line breaks; `number` finite, within `min`/`max`; `media` is a media id string; `form` a form id string; `link` is
`{ type: 'page', pageId } | { type: 'url', url }` where `url` is `http://`, `https://`, `mailto:`, `tel:`, starts
with `/` (not `//`) or with `#`; `list` an array of objects of `itemFields` (default `maxItems` 24). Unknown
settings keys are dropped by `normalizeDocument`, never an error. NUL characters are removed.

Blocks (18):

| type | category | settings |
|---|---|---|
| `section` | layout, container | `background` (none, surface, primary), `width` (normal, wide, full), `padding` (none, small, medium, large), `anchor` (anchor) |
| `columns` | layout, container | `count` (2, 3, 4), `gap` (small, medium, large), `align` (top, center), `stackOn` (mobile, tablet) |
| `spacer` | layout | `size` (small, medium, large), `divider` (boolean) |
| `hero` | marketing | `eyebrow`, `title` (required), `text` (markdown), `image` (media), `layout` (centered, split, image-background), `primaryLabel`, `primaryLink`, `secondaryLabel`, `secondaryLink` |
| `richText` | content | `body` (markdown, required), `align` (left, center), `width` (narrow, normal) |
| `image` | media | `image` (media, required), `caption`, `link`, `width` (normal, wide, full), `rounded` (boolean) |
| `gallery` | media | `images` (list: `image` required, `caption`), `columns` (2, 3, 4) |
| `video` | media | `url` (required; YouTube or Vimeo watch URL), `title` (required, the frame's title), `caption` |
| `cards` | content | `title`, `items` (list: `title` required, `text`, `image`, `linkLabel`, `link`), `columns` (2, 3, 4), `style` (outlined, elevated, plain) |
| `features` | marketing | `title`, `text`, `items` (list: `icon` select, `title` required, `text`), `columns` (2, 3, 4) |
| `cta` | marketing | `title` (required), `text`, `primaryLabel`, `primaryLink`, `secondaryLabel`, `secondaryLink`, `style` (band, card) |
| `pricing` | marketing | `title`, `text`, `plans` (list: `name` required, `price` required, `period`, `description`, `features` text one per line, `buttonLabel`, `buttonLink`, `highlighted` boolean) |
| `faq` | content | `title`, `items` (list: `question` required, `answer` markdown required) |
| `testimonials` | marketing | `title`, `items` (list: `quote` text required, `name` required, `role`, `photo` media), `columns` (1, 2, 3) |
| `logos` | marketing | `title`, `items` (list: `image` required, `link`), `grayscale` (boolean) |
| `stats` | marketing | `items` (list: `value` required, `label` required), `columns` (2, 3, 4) |
| `heading` | content | `text` (required), `level` (2, 3, 4), `align` (left, center), `anchor` |
| `form` | form | `form` (form id, required), `title`, `text` |

`features.icon` is one of about 30 built-in line icons (inline SVG paths in the engine; `none` allowed).

### Validation

`validateDocument(doc, catalog, refs?) → ValidationError[]` with
`ValidationError { path: string; blockId?: string; code: string; message: string }`. Codes: `invalid_document`,
`unknown_block`, `duplicate_id`, `invalid_id`, `not_container`, `child_not_allowed`, `too_deep`, `too_many_blocks`,
`required`, `invalid_type`, `too_long`, `out_of_range`, `invalid_option`, `invalid_link`, `invalid_anchor`,
`duplicate_anchor`, `too_many_items`,
`unknown_media`, `unknown_form`, `unknown_page`. `refs` (`{ mediaIds, formIds, pageIds }`) is optional; without it
the `unknown_*` checks are skipped. `path` is like `blocks[2].children[0].settings.items[1].title`.

The servers validate documents with their own implementation of these rules against the same `catalog.json`
(Node calls the engine). The engine repo ships `vectors/validation.json` (`[{ name, document, refs?, errors:
[{ path, code }] }]`); every server's tests run it. Order of errors: document order, then field order of the
catalogue.

### Theme

```ts
interface ThemeTokens {
    colors: Palette; darkMode: 'off' | 'auto'; darkColors: Palette;
    fontBody: FontKey; fontHeading: FontKey;          // 'system-sans' | 'system-serif' | 'system-mono' | 'humanist' | 'geometric' | 'classic'
    scale: 'compact' | 'regular' | 'spacious';
    radius: number;                                   // 0..24 px
    containerWidth: number;                           // 960..1440 px
    buttonStyle: 'solid' | 'outline';
}
interface Palette { background: string; surface: string; text: string; muted: string; primary: string; primaryText: string; border: string }  // #rgb or #rrggbb
```

Fonts are system font stacks (no font files, no requests). `compileTheme(tokens) → string` gives the `:root`
custom properties (and the `prefers-color-scheme: dark` set when `darkMode` is `auto`). `validateTheme(tokens)`
returns errors like the document validator. `defaultTheme` is exported. `contrastRatio(a, b)` is exported for the
Console's warnings.

### Rendering

```ts
interface SiteBundle {
    engine: 1;
    site: {
        id: string; name: string; language: string;           // BCP-47
        baseUrl: string;                                       // absolute origin + prefix, no trailing slash; '' when unknown
        basePath: string;                                      // '' or '/prefix'
        title: string; description: string;
        logoMediaId: string | null; faviconMediaId: string | null;
        headerMenuId: string | null; footerMenuId: string | null; footerText: string;
        indexable: boolean; theme: ThemeTokens; homePageId: string;
    };
    pages: BundlePage[];          // the pages to render
    menus: Array<{ id: string; items: MenuItem[] }>;
    forms: BundleForm[];
    media: Record<string, { url: string; alt: string; width: number | null; height: number | null; contentType: string }>;
}
interface BundlePage {
    id: string; path: string;     // '/', '/about', '/about/team'
    title: string; layout: 'default' | 'narrow' | 'landing';
    document: PageDocument;
    seo: { title: string; description: string; ogImageMediaId: string | null; canonicalUrl: string; noindex: boolean };
    inSitemap: boolean; updatedAt: string;
}
interface MenuItem { label: string; link: LinkValue; newTab?: boolean; children?: MenuItem[] }   // one level of children
interface BundleForm { id: string; action: string; fields: FormField[]; submitLabel: string; successMessage: string;
                       errorMessage: string; consentLabel: string | null }

buildSite(bundle) → { files: SiteFile[]; routes: Array<{ pageId: string; path: string }>; warnings: string[] }
interface SiteFile { path: string; contentType: string; content: string; status?: 404 }
renderPreview(bundle, pageId) → string     // one HTML document, the stylesheet inline, every block root carrying data-block-id
```

Files of a build, keyed by URL path below the site's base: one per page at its `path`; `/404` (status 404; a
built-in page saying the page was not found, with the site's header and footer); `/sitemap.xml` (pages with
`inSitemap` and without `noindex`; absolute URLs when `baseUrl` is set, else left out with a warning);
`/robots.txt` (`Disallow: /` when the site is not indexable; the sitemap line when `baseUrl` is set);
`/assets/site.<hash>.css` (base styles, the compiled theme and the styles of the block types the site uses;
`<hash>` = first 12 hex of its SHA-256). Only text files; the engine never emits a script.

Rules:

- HTML first, no JavaScript: `faq` uses `<details>`, the phone menu uses `<details>`, the form is a plain
  `<form method="post">`. No `style` attributes and no inline `<style>` in built pages (every choice is a class),
  so sites are served with `script-src 'none'; style-src 'self'`.
- Every text value is HTML-escaped. Markdown goes through `markdown-it` with `html: false` and its link
  validation; links get `rel="noopener"` when external.
- Links: `page` links resolve to `basePath + path` of a page in the bundle; a link to a page that is not in the
  bundle renders as plain text and adds a warning. Root-relative URLs get `basePath` in front.
- Images: `<img src alt width height loading="lazy" decoding="async">`; the first image of the page is
  `loading="eager" fetchpriority="high"`. A missing media id renders nothing and adds a warning.
- Video: only YouTube (`youtube-nocookie.com/embed/<id>`) and Vimeo (`player.vimeo.com/video/<id>`) frames,
  `loading="lazy"`; any other URL renders a link.
- Head: `<title>` = seo title, else `page title · site title` (home: site title); description; canonical (seo
  value, else `baseUrl + path` when known); `robots noindex` when asked or the site is not indexable; Open Graph
  title, description, type, url and image; `lang`; favicon; viewport; the stylesheet link.
- Layout: `default` and `narrow` have the header (logo or site title, header menu) and the footer (footer menu,
  footer text); `landing` has neither. The current page's menu item gets `aria-current="page"`.
- A skip link, landmarks (`header`, `nav`, `main`, `footer`) and one `h1` per page (the hero's title, else the
  page title is rendered as a visually hidden `h1`).
- Form block: fields from the form (`text`, `email`, `tel`, `url`, `number`, `date`, `textarea`, `select`,
  `checkbox`), HTML validation attributes, a hidden honeypot input named `website`, hidden `_page` (the page
  path) and `_block` (the block id), `action` from the bundle. The success and error messages are elements with
  ids `<blockId>-sent` and `<blockId>-error`, shown with `:target`.
- Output is deterministic: the same bundle gives the same bytes (the stamp below depends on it).

`vectors/render/*.json` (`{ bundle, files: { path: sha256 } }`) pin the output; the engine's tests also keep an
HTML snapshot per block.

### Templates and command line

`templates: Array<{ id; name; description; document: PageDocument }>`: `blank`, `landing`, `about`, `pricing`,
`contact`, `faq`. `newBlock(type)` returns a block with a fresh id and the catalogue defaults.

`site-engine build <bundle.json> --out <dir>` writes a build to a folder. `site-engine publish --server <url>
--token <qd_pat_…> --site <id>` does what the Console does on a server that cannot render (below): fetch the
bundle, build, upload.

## Who renders

`GET /api/v1/qd/site/info` → `{ engine: 1, engineVersion, render: 'server' | 'client', maxUploadBytes, mediaTypes }`.

- **Node** (`render: 'server'`): the plugin depends on the engine and renders in-process.
- **Python and .NET** (`render: 'client'`): the Console (or `site-engine publish`) asks for the bundle, builds it
  with the engine and uploads the files. These servers carry a copy of `catalog.json` and of the validation
  vectors, refreshed by `scripts/sync-site-engine` from the engine repo, and never run JavaScript.

Because uploaded files come from a browser, a server never trusts them to be harmless: only text files are
accepted, and every site response forbids script (headers below). The worst a holder of `site:publish` can do is
publish wrong content on the site they may already publish.

## Data model

Tables follow the plugin table rule (`Qd` + PascalCase, `tablePrefix` option). Migration source `qd-site`. Node and
Python: a `code` source of the databases plugin; .NET: `Qodalis.Server.Plugin.Site.EfCore` (`site-efcore`). An
in-memory store when no database is given. Ids are uppercase ULIDs. Times are UTC ISO text as in content.

```
QdSiteSites        Id, Name, PathPrefix, Hosts (JSON array), BaseUrl, Language, Title, Description,
                   LogoMediaId, FaviconMediaId, HeaderMenuId, FooterMenuId, FooterText, Indexable, Theme (JSON),
                   HomePageId, ActiveVersionId (null), Revision, CreatedAt, UpdatedAt
QdSitePages        Id, SiteId, ParentId ('' at the root), Slug ('' only for the home page), Title, Position, Layout,
                   Document (JSON), SeoTitle, SeoDescription, SeoOgImageMediaId, SeoCanonicalUrl, SeoNoindex,
                   InSitemap, Status ('draft'|'published'), PublishedRevision (null), PublishedAt (null),
                   Revision, CreatedAt, UpdatedAt, CreatedBy, UpdatedBy        unique (SiteId, ParentId, Slug)
QdSiteRevisions    PageId, Revision, Snapshot (JSON), CreatedAt, CreatedBy     PK (PageId, Revision)
QdSiteMenus        Id, SiteId, Name, Items (JSON), UpdatedAt
QdSiteForms        Id, SiteId, Name, Fields (JSON), SubmitLabel, SuccessMessage, ErrorMessage, ConsentLabel (null),
                   Notify, RetentionDays, UpdatedAt
QdSiteSubmissions  Id, FormId, SiteId, CreatedAt, Data (JSON), PagePath, IpHash, Status ('new'|'read'|'spam')
QdSiteMedia        Id, SiteId, FileName, ContentType, Size, Width (null), Height (null), Alt, CreatedAt, CreatedBy
QdSiteVersions     Id, SiteId, Number, CreatedAt, CreatedBy, EngineVersion, Routes (JSON), FileCount, Note
QdSiteVersionFiles VersionId, Path, ContentType, Status, Content (long text), ETag     PK (VersionId, Path)
QdSiteRedirects    Id, SiteId, FromPath, ToPath, Auto, CreatedAt                unique (SiteId, FromPath)
```

Uploaded files themselves are on local disk under `mediaDir` (default `<serverDataDir>/site/media`), one file per
media id, as the reports plugin keeps its files. The shared media library (#115) replaces this later. The in-memory
store keeps bytes in memory.

Rules:

- **Address.** `PathPrefix` is `''` or 1 to 3 segments `/[a-z0-9][a-z0-9-]{0,62}`; the first segment is never
  `api`, `ws` or `qd`. `Hosts` are lowercase host names without port (0 to 20). Two sites conflict (409
  `address_taken`) when their prefixes are equal and either has no hosts or they share a host. `BaseUrl` is `''` or
  an absolute http(s) URL without a trailing slash; it is only used for absolute links (canonical, sitemap).
- **Pages.** Creating a site creates its home page (slug `''`, the `blank` template, title = the site's name). The
  home page cannot be deleted, moved or be a parent. Slug `[a-z0-9-]{1,100}`, generated from the title when not
  given (ASCII-folded as in content, `-2`, `-3` on collision within the parent). At the root, `api`, `ws`, `qd`,
  `assets` and `404` are refused. Depth at most 4 below the root. `path` = parent path + `/` + slug (home: `/`).
  At most 2000 pages per site.
- **Saving.** Every update of a page writes a revision (title, slug, layout, document, seo, inSitemap) and bumps
  `Revision`; updates are optimistic (`revision` in the body, 409 `conflict` when stale). The document is
  normalized and validated with references (media, forms and pages of the same site); errors → 400
  `invalid_document` with `errors: [{ path, blockId?, code, message }]`. Keep the last 50 revisions per page plus
  the published one. Restore = an update from the snapshot.
- **State.** A page is `draft` (never published), `published` (`PublishedRevision = Revision`) or shown as
  `changed` (`published` with a newer revision). The API returns `state: 'draft' | 'published' | 'changed'`.
- **Deleting.** A page with children → 409 `has_children`; a published page → 409 `published` (unpublish first).
  A media file or form used by the current or the published revision of any page, or a media file used as a
  site's logo or favicon → 409 `in_use` with `usage`. A menu used as the header or footer → 409 `in_use`.
  Deleting a site (`site:admin`) removes everything it owns, files included.
- **Menus.** Items as in the bundle; at most 50 items, one level of children. A `page` link to a page that is not
  published is left out at render time.
- **Forms.** `Fields: [{ name, label, type, required, maxLength?, options?, placeholder? }]`, `name`
  `[a-z][a-z0-9_]{0,39}` unique in the form and never `website`, `_page`, `_block`, `_consent`; 1 to 30 fields;
  types as in the engine; `options` (1 to 50 strings) for `select`.
- **Uploads.** One file per request, `multipart/form-data` with `file`, `alt`, and optional `width`, `height`
  (the Console reads them in the browser). Types: PNG, JPEG, GIF, WebP, AVIF, PDF, recognised by their first
  bytes (the declared type is ignored); anything else → 415 `unsupported_type`. SVG is refused. Size over
  `maxUploadMb` (setting, default 10) → 413. `alt` is required for images (1 to 500 characters). `FileName` is
  reduced to `[A-Za-z0-9._-]`, at most 100 characters, with the extension of the recognised type.

## Publishing

Publishing always builds the whole site (sites are small) and makes the result the active version.

A publish request names page ids to `publish` and to `unpublish` (both may be empty: "publish the site again",
for a menu or theme change). The bundle then holds every page that is published after the change: the pages named
in `publish` at their current revision, the others at their published revision. Menus, forms, the theme and
uploads are taken as they are at that moment.

- **Server render** (Node): `POST /sites/{id}/publish { publish, unpublish, note? }` → `SiteVersion`.
- **Client render** (every server, used by the Console when `render` is `client`):
  1. `POST /sites/{id}/bundle { publish, unpublish }` → `{ bundle, stamp }` (`stamp` is opaque: a hash of what
     the bundle was made from).
  2. The client runs `buildSite(bundle)`.
  3. `POST /sites/{id}/versions { stamp, publish, unpublish, note?, files, routes }` → `SiteVersion`. The server
     makes the bundle again; a different stamp → 409 `stale`.

Checks on an uploaded build: at most 2500 files and 20 MB in all; paths match `^/[A-Za-z0-9._~/-]*$` without `//`
or `..` segments; content types only `text/html`, `text/css`, `application/xml`, `text/plain`; `status` absent or
404 and only on `/404`; every route's page is in the bundle and has a file. Otherwise 400 `invalid_build`.

In one transaction: the pages' status and published revision, the version and its files (`Number` = last + 1),
the site's `ActiveVersionId`, and the redirects: for every page whose path differs from the previous active
version, an automatic redirect old → new; any redirect whose `FromPath` is now a live path is removed. Versions
beyond `keepVersions` (setting, default 20) are deleted, never the active one.

`POST /versions/{id}/activate` switches the active version (rollback). It changes what visitors see, not the
pages' state in the editor. `POST /sites/{id}/bundle { draft: true }` (permission `site:read`) returns every page
at its current revision, without a stamp: the Console's preview uses it.

## Serving

One handler at the server's root, for `GET` and `HEAD` only, never for paths starting with `/api/`, `/ws/` or
`/qd/`. The site is chosen by the request's host name and path: among sites with an active version whose prefix
matches, a site listing the host wins over one with no hosts, then the longest prefix. No site → the request goes
on to the host application.

Within the site (path below the prefix; empty = `/`): a trailing slash → 301 to the path without it; a file of the
active version → 200 with its content type, `ETag`, `If-None-Match` → 304; else a redirect → 301; else the
version's `/404` file with status 404, except for a site with no prefix and no hosts, where the request goes on to
the host application.

Headers on every site response: `Content-Security-Policy: default-src 'none'; img-src 'self' data: https:;
style-src 'self'; frame-src https://www.youtube-nocookie.com https://player.vimeo.com; form-action 'self';
base-uri 'none'; frame-ancestors 'self'`, `X-Content-Type-Options: nosniff`, `Referrer-Policy:
strict-origin-when-cross-origin`. `Cache-Control`: `public, max-age=<cacheSeconds>` (setting, default 60) for
pages, `public, max-age=31536000, immutable` under `/assets/`.

The handler keeps the routing table (sites, prefixes, hosts, active version) in memory for at most 5 seconds and
drops it on every write and on the `site:changed` event, so other copies of the server follow.

Notes for hosts: a server without sign-in refuses unknown host names before any plugin sees them, so a site's
hosts must be in the server's allowed hosts; the admin plugin's `redirectRoot` should be off when a site is served
at `/`.

## Public routes (`/api/qd/site/public`, anonymous)

```
GET  /media/{id}/{fileName}     the file; Cache-Control immutable, nosniff, Content-Security-Policy: default-src 'none'; sandbox
POST /forms/{formId}            application/x-www-form-urlencoded, at most 64 KB
```

Form posts: a filled `website` field → stored as `spam`, answered as a success. More than `submissionsPerHour`
(setting, default 10) from one hashed IP for the form → error. Values are validated against the form (required,
type, length: default 2000, `textarea` 5000; `select` option; `checkbox` → boolean; a required consent). Unknown
fields are dropped. Stored `Data` is `{ name: string | boolean }` plus `_consent: true` when given.

Answer: `303` to the site's prefix + `_page` (when it is a path of the active version, else `/`) + `#<_block>-sent`
or `#<_block>-error` (the fragment only when `_block` is a valid block id). A request with `Accept:
application/json` gets `201 { ok: true }` or `{ error, code, field? }` with 400 / 429 instead.

A stored submission (not spam) publishes `site:form-submitted` and, when the form has `Notify` and the server has
the notifications service, a notification of kind `site.form.submission` for holders of `site:forms`. Submissions
older than the form's `RetentionDays` (0 = keep) are removed by the job `site-purge-submissions` (hourly, with the
jobs plugin; else on a timer).

## Admin API (`/api/v1/qd/site`)

Every list takes `page` (≥ 1) and `size` (1..100, default 20; else 400) and returns `{ items, total }`. Errors are
`{ error, code, field? }`. camelCase JSON, nulls kept, unknown body fields ignored.

```
GET    /info                                   GET /catalog                      GET /stats -> { sites, pages, newSubmissions }
GET    /sites            POST /sites           GET|PUT|DELETE /sites/{id}
GET    /sites/{id}/pages?parent=&state=&q=     POST /sites/{id}/pages            GET|PUT|DELETE /pages/{id}
POST   /pages/{id}/move { parentId, position } POST /pages/{id}/duplicate
GET    /pages/{id}/revisions                   GET /pages/{id}/revisions/{rev}   POST /pages/{id}/revisions/{rev}/restore
POST   /sites/{id}/bundle                      POST /sites/{id}/publish (server render only; else 409 render_on_client)
GET    /sites/{id}/versions                    POST /sites/{id}/versions         GET|DELETE /versions/{id}
POST   /versions/{id}/activate                 GET /versions/{id}/export  (zip)
GET    /sites/{id}/menus  POST /sites/{id}/menus    GET|PUT|DELETE /menus/{id}
GET    /sites/{id}/forms  POST /sites/{id}/forms    GET|PUT|DELETE /forms/{id}
GET    /forms/{id}/submissions?status=         PATCH|DELETE /submissions/{id}    GET /forms/{id}/submissions/export (CSV)
GET    /sites/{id}/media?q=                    POST /sites/{id}/media (multipart)
GET|PUT|DELETE /media/{id}                     GET /media/{id}/usage
GET    /sites/{id}/redirects                   POST /sites/{id}/redirects { fromPath, toPath }    DELETE /redirects/{id}
```

Shapes:

```
Site         { id, name, pathPrefix, hosts, baseUrl, language, title, description, logoMediaId, faviconMediaId,
               headerMenuId, footerMenuId, footerText, indexable, theme, homePageId, activeVersionId, revision,
               createdAt, updatedAt, pageCount, url }     // url: baseUrl, else the prefix
PageSummary  { id, siteId, parentId, slug, path, title, position, layout, state, publishedAt, updatedAt,
               updatedBy, childCount }
Page         = PageSummary + { document, seo: { title, description, ogImageMediaId, canonicalUrl, noindex },
               inSitemap, revision, publishedRevision, createdAt, createdBy }
SiteVersion  { id, siteId, number, createdAt, createdBy, engineVersion, fileCount, note, active, routes }
Menu         { id, siteId, name, items, updatedAt }
Form         { id, siteId, name, fields, submitLabel, successMessage, errorMessage, consentLabel, notify,
               retentionDays, updatedAt, submissionCount, newCount }
Submission   { id, formId, createdAt, data, pagePath, status }
Media        { id, siteId, fileName, contentType, size, width, height, alt, url, createdAt, createdBy }
Redirect     { id, siteId, fromPath, toPath, auto, createdAt }
```

`Media.url` is `/api/qd/site/public/media/<id>/<fileName>`; the bundle carries the same URL, so the preview and
the published page load the same file. The export zip holds the version's files (`/about` →
`about/index.html`, `/` → `index.html`, `/404` → `404.html`, others at their path) and the uploads the bundle
used at `api/qd/site/public/media/<id>/<fileName>`, so the folder works on any static host at the same prefix.

`PUT /sites/{id}` checks the permission per changed field: `pathPrefix`, `hosts`, `baseUrl`, `indexable` need
`site:admin`; everything else `site:design`.

## Permissions, events, audit, settings

| Permission | Allows |
|---|---|
| `site:read` | read everything except submissions; the Console page |
| `site:edit` | pages (create, save, move, delete, restore), menus, forms' definitions, uploads |
| `site:publish` | publish and unpublish, versions (activate), redirects |
| `site:design` | a site's name, texts, logo, menus in use and theme |
| `site:forms` | submissions (read, mark, delete, export) |
| `site:admin` | create and delete sites, addresses, delete versions, export |

Events: `site:changed` (internal; `{ kind, action, siteId }`), `site:published` (`{ siteId, versionId, number }`)
and `site:form-submitted` (`{ siteId, formId, submissionId }`), the last two usable as flow triggers. Audit:
`site.site.create|update|delete`, `site.page.create|update|move|delete|restore`, `site.publish`,
`site.version.activate|delete`, `site.menu.*`, `site.form.*`, `site.submission.delete`, `site.media.upload|
update|delete`, `site.redirect.create|delete`.

Plugin settings: `database` (connection), `mediaDir`, `maxUploadMb` (10), `cacheSeconds` (60),
`submissionsPerHour` (10), `keepVersions` (20).

## Commands and MCP

`site sites list`; `site pages list <site> [--state]`; `site pages publish|unpublish <page>...`; `site pages rm
<page>`; `site publish <site>`; `site versions list <site>`; `site versions activate <version>`; `site redirects
list <site> | add <site> <from> <to> | rm <id>`; `site forms list <site>`; `site forms submissions <form>
[--status]`; `site media list <site>`; `site media rm <id>`; `site export <site>` (prints the export address).
Lists take `--json` and the paging parameters. On a server that cannot render, the publishing commands end with 1
and say to publish from the Console or with `site-engine publish`.

MCP tools: `site_sites_list`, `site_pages_list`, `site_page_get`, `site_blocks_catalog`, `site_page_create`,
`site_page_update`, `site_publish`, `site_form_submissions_list` (the three writing ones not on a read-only
server; `site_publish` answers an error where the server cannot render).

## Registration

```ts
// Node: @qodalis/server-plugin-site (plugins/site), entry `site`, load order 60
mountPlugin(new QdSiteBuilder().useDatabase(databases, 'main').mediaDir('/data/site-media').build());
```
```python
# Python: qodalis-server-plugin-site (plugins/site, package qodalis_server_site)
result.mount_plugin(QdSiteBuilder().use_database(databases, "main").build())
```
```csharp
// .NET: Qodalis.Server.Plugin.Site (+ Qodalis.Server.Plugin.Site.EfCore)
qd.AddSite(s => s.MediaDir("/data/site-media")).AddSiteEfCore(o => o.UseNpgsql(...));
```

Each follows its `content` plugin for everything not said here: plugin entry and settings, stores, error format,
route permissions with finer checks in the service, the public prefix, commands, MCP provider, Console page
(`/qd/modules/site`, group `content`, permission `site:read`, titles in the 11 languages), the lists a new plugin
must be added to (workflows, solution, official plugin ids, demo).

## Console module (`qodalis-console/modules/site`, `@qodalis/console-module-site`)

Built like `content` (two files, the engine bundled in). Routes below the page:

- `/` — sites: cards with address, state and page count; "New site".
- `/<site>?tab=pages|menus|media|forms|theme|versions|redirects|settings`
  - **Pages:** the tree (the kit's `Tree`) with state badges; add (pick a template), rename, move, duplicate,
    delete; publish / unpublish one or several; "Publish site" with what will change.
  - **Menus:** items editor (label, link picker, new tab, children), reorder.
  - **Media:** grid with search and pager; upload (drag and drop, alt text asked before sending, dimensions read
    in the browser); detail with alt text, usage, delete.
  - **Forms:** list; editor (fields, labels, messages, consent, notify, retention); submissions (filter, mark,
    delete, CSV).
  - **Theme:** the tokens form with a live preview of the home page and contrast warnings below 4.5:1.
  - **Versions:** list with the active one marked; activate, export, delete.
  - **Redirects**, **Settings** (name, texts, language, logo, favicon, menus in use, address).
- `/<site>/pages/<page>` — the editor, full height, three columns (one tabbed column on a phone):
  outline with the block library (add, drag to reorder and nest with `@dnd-kit`, duplicate, delete, hide per
  device) | preview | the selected block's form, or the page's (title, slug, layout, SEO).
  - The preview is an `<iframe sandbox="allow-same-origin" srcdoc>` of `renderPreview`; clicking a block in it
    selects the block (the parent listens on the frame's document; nothing runs inside it); widths 390, 820 and
    full.
  - The block form is generated from the catalogue: one control per field type, with a media picker, a link
    picker (page or URL), a form picker and a rows editor for lists.
  - Undo and redo (Ctrl/Cmd+Z, Shift+Z), copy and paste of blocks (also between pages, through localStorage),
    Save with the revision check (409 → offer to reload), a leave guard for unsaved changes, "Save and publish".
- Publishing calls `/publish` when the server renders, else the three client steps.

Every list has the kit's pager with page and size in the URL; every form uses the kit's form components (Save
disabled while invalid). Texts in the 11 languages with a completeness test; block and field names come from the
catalogue in English and are translated through keys `site.block.<type>` and `site.field.<type>.<name>` with the
catalogue text as the fallback. Register the module in `modules/serverPlugins.test.tsx`,
`modules/tailwind.module.test.ts` and `docs/extensions.md`.

## Verification

- Engine: validation vectors, a snapshot per block, render vectors (deterministic bytes), theme compiler, escaping
  (script in every text field never reaches the output unescaped), link and video rules, the command line.
- Each server: the engine's validation vectors; slugs, paths, depth and reserved names; revisions and restore;
  state changes; publishing (client path everywhere, server path on Node), stale stamp, build checks; rollback and
  automatic redirects; serving by prefix and by host, 301/304/404, headers; uploads (type by bytes, size, alt);
  form posts (honeypot, rate limit, validation, redirect target); permissions on every route; address conflicts;
  export; commands and MCP. Memory and SQLite stores (and the databases the repo's tests already run).
- Console: vitest for the api client, the editor's state (add, move, nest, undo, paste), the block form per field
  type, publishing in both modes, each tab; `npm run build`.
- By hand on the Node demo: create a site, build a page from a template, upload an image, add a form, publish,
  open it, submit the form, roll back.

No version bumps and no publishing in the feature branches. Release order: engine, then Console, then servers.

## Decisions made during the build (binding for the engine and the three servers)

- Select values are always strings (`count: "2"`). Lengths are counted in Unicode code points. Every pattern is a
  full match (no trailing newline: `\z` in .NET, `fullmatch` in Python).
- Field type `anchor`: `[a-z0-9-]{1,64}`, not `main`, not ending in `-sent` or `-error` (`invalid_anchor`); unique
  in the document (`duplicate_anchor` on the second and later ones). There is no `pattern` on fields.
- Servers normalize a document (`normalizeDocument`: unknown settings keys and NUL characters dropped), then
  validate it, and store the normalized form.
- The 512 KB limit is measured by each server on its own stored JSON (`too_long` at path `''`); the exact byte
  count near the limit may differ between servers.
- `columns` may hold `columns`; the depth limit of 3 still applies.
- The engine throws for an unusable bundle or a `basePath` outside `^(/[a-z0-9][a-z0-9-]{0,62}){0,3}$`; a missing
  theme token falls back to the default theme. A form's `action` and every media URL in a bundle are
  root-relative. A publish that makes the engine throw answers 400 `invalid_build`.
- `renderPreview` gives every block an element with `data-block-id`; a block with nothing to show gets a
  placeholder there (never in a build).
- The page templates hold no form or image block (those need ids of the site).
- `site-engine publish` takes `--publish` and `--unpublish` id lists, and reads `QD_URL` and `QD_TOKEN`.
- Edge cases of a document, pinned by the vectors: `hideOn` or `children` set to `null` is `invalid_type`; a block
  entry that is not an object is `invalid_document` and still counts toward the 300 blocks; NUL characters are
  removed from a settings key first and the key is checked after that (so `__pro\u0000to__` is a forbidden key);
  a `refs` argument without one kind (`media`, `forms`, `pages`) means that kind has no known ids.
- Where this spec is silent on the HTTP API, the Node plugin decides and its `plugins/site/CHOICES.md` is binding
  for the Python and .NET ports (root `parentId` is `null`; `baseUrl` includes the prefix; `PUT /pages/{id}` needs
  `revision`; statuses 201/200/204; the extra error codes; usage is `{ pages: [{id,title,path}], siteFields }`;
  a page `position` is 0-based). `site-contract.test.ts` is ported test for test.
- A page is recorded as published at the revision the bundle was made from, never at a revision read later.
- Redirect safety: a request path that starts with `//` or `/\` (also after one decode), or holds a backslash or a
  control character, is never redirected; every internal `Location` starts with exactly one `/`. A redirect's
  internal `toPath` follows the build-path rule.
- What `site:publish` allows on a server that renders on the client: uploading the files of a build. The server
  cannot rebuild them, so it checks only their form: the content type a path implies, no `<script`, `http-equiv`,
  `<base`, `javascript:` or foreign frame in an HTML file, and the strict CSP on every response. Someone with
  `site:publish` can therefore put any script-free HTML on a site's address; give the permission accordingly.
  `POST /versions` checks the permission before it reads the body.
- The form rate limit counts and saves under one lock per form and address hash. The submissions CSV has a
  `_consent` column only for a form with a consent text.

## Dynamic data (phase 3)

Asked for on 2026-12-30: a site is not only static; blocks show rows from the database. Decided with the owner:
lists and a page per row; rows from content articles, database queries, approved form submissions, and any plugin
that registers a source.

### Principles

- Still no JavaScript for visitors. A built file may hold **regions** that the server fills on every request. A
  build stays a set of text files; the three servers fill regions the same way, checked by shared vectors
  (`vectors/template/*.json`, `vectors/data/*.json`, `vectors/markdown-lite.json`). The engine exports the reference
  implementation (`fillTemplate`, `queryRows`, `renderMarkdownLite`) and the Node plugin and the preview use it.
- A region can only read a collection the site is allowed to use, and only the fields the collection declares
  public. So the query written in a file gives nobody more than a block on a page already gives; an uploaded build
  is checked the same way at request time.
- A source that fails never breaks a page: a list shows its "unavailable" text; an item page answers 503 with
  `Retry-After: 30` and the site's 404 design.

### Sources (server contract, all three servers)

A plugin registers a source under the service name `site.sources:<id>` (the pattern of `reports.definitions:*`;
looked up at request time, so load order does not matter):

```ts
interface SiteDataSource {
    id: string;                      // [a-z][a-z0-9-]{0,31}
    label: string;
    collections(): Promise<SiteCollection[]>;
    rows(collection: string, options: { limit: number }): Promise<SiteRow[]>;   // in the source's own order
    get?(collection: string, key: string): Promise<SiteRow | null>;             // else: the row whose key matches
}
interface SiteCollection {
    id: string;                      // [a-z0-9][a-z0-9-]{0,63}
    label: string;
    keyField?: string;               // needed for item pages; values match [A-Za-z0-9._~-]{1,200}
    fields: { name: string; label: string; type: 'text' | 'longtext' | 'markdown' | 'number' | 'boolean' | 'date' | 'url' | 'image' | 'list' }[];
}
type SiteRow = Record<string, string | number | boolean | string[] | null>;
```

The site plugin fetches at most `dataMaxRows` (setting, default 1000, at most 5000) rows of a collection, keeps
them `dataCacheSeconds` (default 30; 0: no cache) per process, and filters, sorts and pages them in memory
(`queryRows`). A source may emit `site:data-changed { source, collection? }` to drop the cache. Values that do not
fit a field's type are treated as `null`. Field names match `[A-Za-z][A-Za-z0-9_]{0,63}`.

Sources of the first release:

- **`content`**, registered by the content plugin when it is loaded: collection `articles` (public articles only,
  newest first; key `slug`; fields `title`, `slug`, `excerpt` longtext, `body` markdown, `coverUrl` image,
  `publishedAt` date, `authors` list, `categories` list (names), `tags` list, `language`, `sourceUrl` url).
  `get` uses the public lookup by slug. It emits `site:data-changed` on `content:changed`.
- **`datasets`**, part of the site plugin: a collection per data set. A data set is defined by an administrator:
  `{ id, name, source, query, keyField?, fields[] }`, where `source` is a data explorer source and `query` one
  read-only statement without parameters. Rows come from the `data-explorer` service's `execute` (always read-only,
  the source's limits, masking and allowed objects apply; `origin: 'site'`). Table `QdSiteDatasets`; admin API
  `GET|POST /datasets`, `GET|PUT|DELETE /datasets/{id}`, `POST /datasets/test` (`{ source, query }` → columns and
  the first 20 rows, to pick fields); all need `site:admin`. Without the data explorer the API answers 409
  `no_data_explorer` and the source has no collections.
- **`forms`**, part of the site plugin: a collection per form of the same site that has `publicFields` (new form
  property, a list of its field names; empty: not a collection). Rows are the submissions with the new status
  `approved`, newest first, with the public fields and `createdAt`; key: the submission id.

A site uses a collection only when it is in the site's `dataCollections` (new site property, a list of
`<source>/<collection>`, changed with `site:admin`; a form collection of the site itself is always allowed).
`GET /sites/{id}/data/collections` lists what the server offers with `allowed`; `POST /sites/{id}/data/rows`
(`{ collection, limit ≤ 50 }`, `site:read`) answers sample rows of an allowed collection for the preview.

### Document and catalogue

- Field type **`collection`** (value `"<source>/<collection>"`) and **`datafield`** (a field name of the block's
  collection, optionally limited to some types). New codes: `unknown_collection`, `unknown_field`,
  `multiple_paged_lists`, `item_block_outside_item_page`, `not_an_item_collection`. `refs` gains `collections`
  (id → fields and `keyField`).
- Block **`data-list`**: `collection`, `layout` (`cards` | `list` | `table`), `titleField`, `textField?`,
  `imageField?`, `dateField?`, `columns` (for `table`: up to 8 fields with a label), `linkTo` (`none` | `item` |
  `field`) with `itemPage?` (an item page of the same collection) or `linkField?` (a `url` field), `filters` (up to
  5 of `{ field, op, value }`, `op` one of `eq`, `ne`, `contains`, `gt`, `lt`, `empty`, `notEmpty`), `sortField?`,
  `sortDir`, `size` (1–50), `paged` (at most one paged list on a page; the page number is `?p=`), `heading?`,
  `emptyText?`.
- A page has `kind`: `page` (default) or `item`. An **item page** has `itemCollection` (a collection with a
  `keyField`), cannot be the home page and has no children; it is served at `<its path>/<key>` and its own path
  answers 404. On an item page, every `string`, `text` and `markdown` setting and the SEO title and description
  may hold `{{field}}` tokens of the collection, and two more blocks exist: **`data-text`** (`field`: a
  `longtext` or `markdown` field) and **`data-image`** (`field`: an `image` field, `altField?`).
- Outside those places `{{` is plain text: the engine writes it as `&#123;&#123;`.

### Regions in a built file

- List: `<!--qs:list {json}-->` … `<!--qs:each-->row<!--/qs:each-->` `<!--qs:empty-->…<!--/qs:empty-->`
  `<!--qs:pager-->…<!--/qs:pager-->` … `<!--/qs:list-->`. The JSON holds `collection`, `filters`, `sort`, `size`,
  `paged`, `months` (12 names in the site language) and `unavailable` (text); the engine writes `-` and `>` in it
  as `\u002d` and `\u003e`.
- Item page: the file path ends in `/[key]` and starts with `<!--qs:item {json}-->` (`collection`, `months`);
  the whole file is the region. The sitemap holds one list region per item page (at most 1000 rows).
- Inside a region: `{{name}}` (escaped text; a list joined with `, `), `{{name|date}}` (`D Month YYYY`, UTC),
  `{{name|url}}` (the value when it is a root-relative path or an http(s) address, else empty), `{{name|seg}}`
  (percent-encoded path segment), `{{name|text}}` (escaped paragraphs and line breaks), `{{name|md}}`
  (`renderMarkdownLite`: paragraphs, headings, emphasis, code, links to http(s), mailto and root-relative
  addresses, lists, quotes, rules, images from http(s) and root-relative addresses; everything else is escaped
  text), and `<!--qs:if name-->…<!--/qs:if-->` (kept when the value is not null, empty or false; not nested).
  In a pager also `prevUrl` and `nextUrl`. A row's value is inserted once and never read again as a template.
- `queryRows` rules (pinned by vectors): strings compare by code point, `contains` folds ASCII case only, numbers
  compare as numbers, dates as their ISO text, `null` sorts last, the sort is stable; a `list` field matches `eq`
  and `contains` when one of its items does.

### Serving, bundle, preview

- A request is matched to a file as before; when none matches and the path is `<item page path>/<key>`, the item
  file is filled with the row (no row: the site's 404). A response with a region has
  `Cache-Control: public, max-age=<min(cacheSeconds, dataCacheSeconds)>` and an ETag of the filled body.
- The bundle carries `collections` (the allowed ones with their fields) and each page's `kind` and
  `itemCollection`; the stamp covers them. The build check accepts the `qs:` comments and `[key]` as the last
  segment of a path.
- `renderPreview(bundle, { data })` fills regions with the sample rows (`data` by collection id; an item page
  shows the first row).
- Console: a "Data" tab on a site (allowed collections; data sets for administrators; public fields of forms),
  an "Approve" action on submissions, the item page option when a page is added, a field picker for `datafield`
  settings and an "Insert field" menu on text settings of an item page.

Order of work: engine (catalogue, validation, regions, the three reference functions, vectors), Node plugin and
the content source, Console, then Python and .NET.

Details of the regions, tokens, `queryRows`, `formatNumber`, `formatDate`, `renderMarkdownLite` and the validation
of dynamic blocks were settled while the engine was built: the "Dynamic data" section of the engine's `README.md`
and its vectors are binding where this section is silent (`validateDocument(doc, catalog, refs?, page?)`; an item
file starts with its marker and `routes` list it as `<path>/[key]`; `|url` adds no base path; a region for a
collection the site may not use is filled as "unavailable", the build is not refused for it).

Changed on 2026-12-30 after the first Node build: an item page is addressed under its **parent**, not under its own
slug, so a list at `/blog` has its items at `/blog/<key>`. The item file is `<parent path>/[key]` (a root-level item
page: `/[key]`), the item page's slug is only its name in the tree, a static page of the same parent wins over a key,
and a parent has at most one item page (409 `item_page_exists`). Item pages get no automatic redirects. `data-text`
takes `longtext` and `markdown` fields and `data-image` takes `image` fields; a short text field is shown with a
`{{field}}` token. The event `site:data-changed` is declared publishable by other plugins.

## The visual builder (phase 4)

Asked for on 2026-12-30 after the first hand test: the editor reads like a form and the pages look plain. The owner
wants, in this order: editing on the canvas, style controls per block, free layout and reuse, more and nicer blocks;
and a design pass on both the editor and the published pages. Nothing here adds JavaScript for visitors or loosens
the CSP beyond `font-src 'self'`.

### Styles (engine, validated by all three servers through the vectors)

- `BlockNode.style?: { base?: StyleSet; tablet?: StyleSet; mobile?: StyleSet }`. `tablet` applies at 1024 px and
  below, `mobile` at 640 px and below; a narrower set overrides a wider one key by key. `hideOn` stays accepted and is
  normalized into `style.<breakpoint>.hidden` (and `desktop` into `base.hidden` with `tablet.hidden: false` etc.; the
  engine's normalize vectors fix the exact result).
- A `StyleSet` holds only enumerated values, never free CSS, so a page cannot carry arbitrary styles and themes keep
  working: `paddingTop`, `paddingBottom`, `paddingX`, `marginTop`, `marginBottom`, `gap` (`none|xs|sm|md|lg|xl|2xl`);
  `width` (`narrow|normal|wide|full`); `align` (`left|center|right`); `background` and `textColor` and `borderColor`
  (a colour name: `none|default|surface|muted|primary|onPrimary|dark|gradient` as far as each makes sense, or
  `palette:<id>`); `backgroundImage` (a media id, `base` only) with `overlay` (`none|light|dark`); `textSize`
  (`sm|md|lg|xl`); `radius` (`none|sm|md|lg|full`); `border` (`none|thin|thick`); `shadow` (`none|sm|md|lg`);
  `minHeight` (`none|sm|md|lg|screen`); `hidden` (boolean). Unknown keys and values are validation errors
  (`unknown_style`, `invalid_style`).
- Output is classes only (`qs-pt-lg`, `qs-t:pt-sm`, `qs-m:hidden`, `qs-bg-palette-3`); the rules are in the site
  stylesheet, which the engine writes from the theme, so there are no inline styles and no per-page stylesheet.
- Theme additions: `palette` (up to 12 named colours `{ id, name, light, dark }`), `radius`, `shadow`, `buttons`
  (`solid|outline|pill`), `density` (`compact|normal|airy`), `containerWidth`, `headingWeight`, and `fonts.custom`
  (up to 4 uploaded `woff2` files with a family name, usable as heading or body font; the engine writes
  `@font-face` with the media address). The served CSP gains `font-src 'self'`; `woff2` joins the media types
  (sniffed by its signature, 2 MB at most). The engine ships at least eight theme presets; the default theme is
  redesigned (type scale, spacing rhythm, buttons, cards, forms, focus states, dark mode).

### Blocks and layout

- New containers `container` (a box that takes any blocks) and `grid` (1 to 6 columns per breakpoint, any blocks);
  `section` and `columns` stay. Nesting depth 6, 500 blocks a document.
- New blocks: `buttons`, `divider`, `iconList`, `quote`, `table`, `tabs` and `carousel` (both without JavaScript:
  radio inputs and scroll snap), `steps`, `team`, `banner`, `breadcrumbs`, `social`, `menu` (a site menu, any
  place), `logo`, `shared` (a shared section, below).
- Every marketing and content block has a `variant` select with at least three designs (`hero`: centred, image
  left, image right, image behind, minimal; `cards`, `features`, `cta`, `pricing`, `testimonials`, `logos`,
  `stats`, `faq`, `gallery` likewise). A variant never changes the fields, only the markup and classes.

### Parts: header, footer, shared sections, saved blocks, templates

- A site has **parts**: `{ id, siteId, kind: 'header'|'footer'|'shared'|'snippet'|'template', name, document,
  revision }`. `header` and `footer` parts are documents built from the same blocks (plus `menu`, `logo`); a site
  has one default of each (created from today's fixed header and footer, so existing sites look the same) and a page
  may pick another or none (`page.header`, `page.footer`: a part id, `default` or `none`). A `shared` part is shown
  in pages through the `shared` block (not inside another part: `shared_in_part`); editing it changes every page at
  the next publish. A `snippet` is a saved block (inserted as a copy), a `template` a saved page document (a new
  page can start from it). Limits: 100 parts a site.
- Servers: table `QdSiteParts` (migration step 4; step 3 is the SQL Server column widths), routes `GET/POST
  /sites/{id}/parts` (paged, `?kind=`, `?q=`) and flat `GET/PUT/DELETE /parts/{partId}`, `POST
  /parts/{partId}/duplicate`, `GET /parts/{partId}/usage`; revision checks as for pages; a header, footer or shared
  part in use cannot be deleted (409 `in_use` with the pages); the bundle and stamp carry the header, footer and
  shared parts; validation gets `refs.parts`. Publishing a site publishes its parts at their saved state. Snippets
  and templates are library items and are never sent to the engine. There are no server preview routes: the Console
  renders previews with the engine.

### Decisions made during the phase 4 build (binding; the full text is the Node plugin's `CHOICES.md`, "Phase 4 rules")

- **Breakpoints**: mobile up to 640 px, tablet 641 to 1024 px, desktop from 1025 px.
- **Limits**: 500 blocks and depth 6 a document, 512 KB a document, 20 `shared` blocks a page, 2000 rendered blocks
  and 2 MB of block HTML a page (`page_too_large`), tables 100 rows by 12 columns, 100 parts a site.
- **Normalize**: documents are normalized on write, on read and at build (`hideOn` into `style`, hero `layout` into
  `variant`), independent of key order; a revision read is normalized too.
- **Permissions**: header and footer parts need `site:design` and `site:edit` for every write, by kind and not by
  whether the site uses them; shared, snippet and template parts need `site:edit`. Changing or deleting a menu needs
  `site:design` when it is the site's header or footer menu or is shown by a `menu` block in a header or footer part.
- **One lock**: every write that can change or break a reference (site settings and chrome, theme, menus, media
  delete, form delete, pages, parts) runs under the per-site lock; the permission check comes first and outside it;
  rows are read again inside it before the revision and reference checks. Across several copies of a server the name
  and limit checks are best effort.
- **Order of answers**: 403 before 400; the revision 409 before the palette 409 (a palette colour in use cannot be
  removed). `document: null` is 400 `invalid_document`; a missing document on create is the empty one.
- **Names**: stored trimmed and in NFC; unique per site and kind compared trimmed, NFC, lowercase without locale
  (Straße and STRASSE differ). A copy is named `<name> (copy)`, then `(copy 2)`…, the base cut by code points to fit
  100. The list is sorted in the service by name in UTF-16 code-unit order, then id, so every store answers alike.
- **Warnings** on a published version: at most 100 lines of 500 code points, control characters removed, the last
  line `… and N more` when cut.
- **Usage and bundles** load revisions in batches, never one query a page.
- **Real databases**: the stores are tested on PostgreSQL, MySQL and SQL Server in all three servers. On SQL Server
  the slug stays `nvarchar(200)` with a binary collation; other free-text columns are doubled; path columns never.
- **Deferred to phase 5**: renaming a layer (needs a field in the engine).

### Canvas editing (Console)

- The preview frame stays script-free and same-origin; the Console attaches its handlers to the frame's document.
  The engine marks, in preview only, every block root (`data-block-id`, as today), every plainly editable text
  (`data-qs-field="<settings path>"`, e.g. `title`, `items.2.text`) and every image (`data-qs-media="<path>"`), and
  offers `renderPreviewBlock(bundle, pageId, blockId, options)` so one block can be replaced without reloading the
  frame.
- Select by click, outline and type label on hover, a floating toolbar (move, duplicate, delete, add after, select
  parent, save as snippet), breadcrumb of ancestors, "+" handles between blocks that open a searchable block picker
  with thumbnails and variants, drag from the picker and drag to reorder with drop indicators (pointer and
  keyboard), text edited in place (plain text; Enter or blur commits, Escape cancels), a click on an image opens the
  media picker, a context menu, copy and paste of blocks (also between pages), keyboard: arrows, Delete,
  Ctrl/Cmd+D, C, V, Z, Shift+Z.
- Left: a Layers tree (collapse, drag to nest, rename, hide) and the block library (blocks, snippets, shared
  sections, templates). Right: tabs Content, Style (the `StyleSet` controls; editing while a phone or tablet width
  is chosen writes that breakpoint, with a marker and a reset per overridden value), Advanced (anchor, visibility,
  conditions). Top: widths, zoom to fit, undo and redo, a full-screen mode that hides the Console's chrome, the save
  state. Header, footer and shared sections are edited in the same editor (double-click one on the canvas).
- Theme tab: presets, palette editor, fonts (upload), the new tokens, a live sample.

## Managed data (phase 5)

The owner wants a site that is "fully managed dynamically": own content types, any block bound to data, pages
driven by the visitor's choices, and changes that go live without a publish step.

### Own content types

- A built-in source `own`: per site, **types** `{ id, siteId, name, singular, fields, titleField, keyField,
  order: 'manual'|{ field, dir }, revision }` and **rows** `{ id, typeId, key, data, status: 'draft'|'published',
  position, publishedAt, createdAt, updatedAt, revision }`. Field types: `text`, `longtext`, `markdown`, `number`,
  `boolean`, `date`, `datetime`, `image`, `file`, `url`, `email`, `select`, `multiselect`, `color`, `reference`
  (a row of another type of the site). The key is a slug made from the title field unless given, unique in the
  type. The collection `own/<typeId>` is allowed for its own site without a switch and shows published rows only;
  a reference is offered to tokens one level deep as `{{author.name}}` (the engine's token names gain dots).
- Tables `QdSiteTypes`, `QdSiteRows` (migration step 4). Routes under `/sites/{id}/types` and
  `/sites/{id}/types/{typeId}/rows` (paged, `?q=`, `?status=`, sort), reorder, duplicate, bulk publish and delete,
  CSV and JSON export and import. Types need `site:admin`, rows `site:edit`. Limits: 50 types a site, 60 fields a
  type, 20,000 rows a type; a public list still reads at most `dataMaxRows` rows. Every row change drops the cache.
  A type in use by a page or a reference cannot be deleted (409 `in_use`).
- Console: a Content tab: types, a field builder, a paged and searchable row table per type, a row form generated
  from the fields (media, markdown, reference pickers), publish switch, manual order.

### Any block bound to data

- `repeater`: a container whose children are the template of one row (`collection`, filters, sort, limit, page
  size, empty text); it is a list region whose `each` part is the children's markup. No repeater in a repeater.
- Inside a data context (an item or group page, a repeater) every `tokens`-enabled text takes `{{field}}`, every
  `media` and `link` setting may be `{ field: '<name>' }` instead of a fixed value, and every block may carry
  `visibleWhen: { field, op: 'empty'|'notEmpty'|'eq'|'ne'|'gt'|'lt'|'contains', value? }`, written as an extended
  `qs:if` region. `data-text` and `data-image` stay as shortcuts.

### Pages driven by the visitor

- A list or repeater may offer **search** (fields), **filters** (fields, as select or checkboxes, options from the
  distinct values) and **sort choices**; they are a plain GET form and links, read by the server from `?q=`,
  `?f.<field>=`, `?s=`, with `?p=`. One such list a page (`multiple_interactive_lists`); only declared fields are
  read, values are capped at 100 characters, and everything stays linear in the rows read.
- **Group pages**: `kind: 'group'` with `groupCollection` and `groupField`: one page per distinct value at
  `<parent>/<value as a segment>`, with `{{value}}` and `{{count}}` in its context. A filter value in a list may be a
  token of the page's context (`{{category}}`, `{{value}}`), which gives category pages and "related items".
- A form may **save to a type** (`saveTo: own/<typeId>` with a field mapping): a post creates a `draft` row, public
  only after someone publishes it.

### Live changes

- Site setting `publishMode: 'manual'|'auto'`. With `auto`, saving a page, part, menu, theme or setting publishes
  the site: on Node the server does it after the save (debounced, under the publish lock); on servers that render
  on the client the Console does it after each save and says so (a change made through the API by another client
  is published at the next Console or CLI publish). Rows of collections are live at once in both modes. Versions
  and rollback stay.

Order of work: phase 4 engine (styles, theme, blocks, parts, preview markers), then Node (parts, fonts) and the
Console editor in parallel, then the ports; phase 5 engine and Node, Console, ports. Each step ships with vectors
and contract tests as before, and each is reviewed before it is ported.

## Error pages (asked by the user 2026-12-30; design, not built)

Found in the demo: an unknown address outside a site answers the web framework's bare page (`Cannot GET /nope`),
also when a site is live at the root, because a root site without hosts hands unknown paths on to the host
application. Two levels, both customizable from the Console.

### The server's own pages (admin plugin, all three servers)

- The servers answer every unmatched `GET`/`HEAD` that accepts `text/html` with an HTML page instead of the
  framework's: status 404, `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`,
  `Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:; base-uri 'none';
  form-action 'none'` (no script, ever). Requests under `/api` and `/ws`, and requests that do not accept HTML,
  keep their JSON answers.
- Default: a clean page with the server's name, "Page not found", the address asked for (escaped) and a link to
  the start address; light and dark by the visitor's setting; translated by `Accept-Language` into the Console's
  languages.
- Customizable in the Console under Settings → **Error pages** (section `errorPages` of the `console` settings,
  permission `admin:settings`): one HTML document per kind, **404 Not found**, **403 No access**, **500 Something
  went wrong** and **503 Maintenance**, edited in the kit's `CodeEditor` with a live preview (sandboxed frame)
  and **Reset to default**. Tokens `{{path}}`, `{{status}}`, `{{serverName}}`, `{{homeUrl}}` are filled escaped.
  At most 256 KB each; `<script`, `<iframe`, `<object>`, `<embed>`, `<base>`, `http-equiv` and `on*` attributes
  are refused on save (the CSP forbids them anyway). Builders: `setErrorPage(status, html)` (Node),
  `set_error_page` (Python), `ErrorPages` (.NET) for hosts that set them in code.
- **Maintenance** is a switch next to its page: when on, every site and unmatched address answers 503 with
  `Retry-After`, while `/qd`, `/api` and `/ws` keep working.
- The Console itself (a single-page app) keeps its in-app "Page not found" screen for unknown Console routes.

### A site's own page

- Every site has a **Page not found** page in the Pages list (pinned at the bottom, cannot be deleted or moved,
  never in menus or the sitemap), edited in the builder like any page; it replaces the engine's fixed `/404`
  design. New sites and existing ones get the current design as its starting content. Themes may ship one among
  their ready pages (`defaults.notFound`).
- A live site at the root answers its own Page not found for every unmatched address that is not `/api`, `/ws`,
  `/qd` or a route another plugin serves, instead of handing the request on. A site under a path or host already
  does this.
- Order for an unmatched HTML request: the site that owns the address (its page), else the server's 404 page.

## Administration (decisions of 2026-12-30, built on Node and in the Console; binding text in `plugins/site/CHOICES.md`, "Administration rules")

- **One branch.** Site builder and Files are released together: both live on `feature/site` in every repo.
- **Screens.** Sites list as cards; a site workspace with a side navigation (Overview; Content: Pages, Menus,
  Media, Forms, Data; Design: Theme, Header & footer, Reusable blocks, Page templates; Publishing: Versions,
  Redirects; Settings: General, Address, Search engines, Danger zone). One layout for all of them
  (`modules/site/src/layout.tsx`): lists at most 1200 px, settings at most 880 px, 52 px rows with a header row
  and dividers, one row button plus a "…" menu, relative dates with the full date in a tooltip, a sticky
  "Unsaved changes" bar on settings.
- **Address.** Three choices: under a path, at the root of the server, on its own domain.
  `POST /sites/address-check` `{ siteId?, pathPrefix, hosts }` answers `{ ok, addresses: [{ url, host, state:
  served | host_not_allowed | taken, takenBy? }], errors, notes }`. When the only error is a clash, `addresses`
  is still answered with `state: taken` (Node's behaviour, followed by the ports; the earlier wording "empty on
  error" was wrong). The server publishes the services `server.hosts` (`{ enforcing, knows(host) }`) and
  `server.root` (owners of `/`).
- **Root.** A live site at the root wins over the admin plugin's `redirectRoot`; the Console stays at
  `/qd/admin`; the address check answers the note `console_root_redirect` while that setting is on.
- **Moving a live site.** Saving a changed `pathPrefix` or `baseUrl` on a site with an active version builds the
  site again in the same step (same pages at their published revisions, note "Address changed") and answers
  `rebuilt: true`; a failing build saves nothing. A server that cannot render (Python, .NET) saves, keeps serving
  the old version and answers `rebuildNeeded: true`; the Console then builds and uploads at once. Found by hand:
  without this a moved site kept linking its stylesheet and pages at the old address.
- **Versions carry `siteRevision`** (the site's revision when the version was made, never changed afterwards);
  the Publish dialog shows "site-wide changes" when `site.revision` is greater.
- **`GET /sites?q=`** searches names and addresses; the list stays paginated.

## Everything from server commands (asked by the user 2026-12-30)

Rule: whatever the Console can do to a site, the `site` server command can do too, on all three servers, with the
same permissions, the same validation and the same errors as the routes (commands call the service, never the
store). Found on 2026-12-30: the command covered only lists, publish, removal and redirects; creating or changing a
site, page, part, menu, form, data set, theme or setting was Console-only.

Conventions for every sub-command:
- `list` commands are paginated (`--page`, `--size`, default 1 and 20) and print `total`; `--q` where the route has it.
- `--json` prints the route's JSON instead of the table or text.
- A target is an id, or for sites the name or address, for pages `<site>:<path>`; an ambiguous reference is an error
  that lists the candidates.
- Structured values (a page document, menu items, form fields, a theme) come as `--json '<text>'` or
  `--file <path in Files>` (read through the file service with the caller's `files:read`); `show --json` prints what
  `set --file` accepts, so a round trip is always possible.
- Simple values are `key=value` pairs after the target (`site sites set shop name="Shop" language=de indexable=false`).
- A command that deletes or replaces live content asks for `--yes`; without it, it prints what it would do.
- Optimistic checks: `--revision <n>` where the route takes one; without it the command reads the current revision
  first (last writer wins, said in the help).

Commands (existing ones marked *):
- `site info`, `site stats`
- `site sites list*|show|create|set|rm|check-address` (set covers name, title, description, language, address:
  `path=`, `hosts=`, `base-url=`, `indexable`, logo, favicon, header and footer parts, menus, footer text, media
  folder; a move of a live site says whether it was rebuilt)
- `site pages list*|show|create|set|mv|cp|rm*|publish*|unpublish*|revisions|restore`, `site pages doc get|set`
- `site parts list*|show*|create|set|cp|rm*|usage`, `site parts doc get|set`
- `site menus list|show|create|set|rm`, `site menus items get|set`
- `site media list*|show|link <site> <path in Files>|set (alt)|usage|rm*` (a terminal cannot upload: put the file
  in Files, then link it)
- `site forms list*|show|create|set|rm|submissions*`, `site forms submission show|mark|rm`, `site forms export`
- `site data collections*|sets*`, `site data sets show|create|set|rm|test`, `site data rows <site> <collection>`
- `site theme show|set|presets|apply-preset` (later: `site themes list|install|apply|export|rm` with the themes work)
- `site publish*` (`--pages`, `--unpublish`, `--all`, `--note`), `site versions list*|show|activate*|rm|export`
- `site redirects list*|add*|rm*`, `site export*`
- with the flows plugin: `site flows list <site>`; with error pages: `server error-pages show|set|reset` and
  `server maintenance on|off|status` in the admin plugin's commands.

Each command has help text with one example. Tests: every command against the same cases as its route (success,
validation error, permission refusal, not found), plus one round-trip test per document kind.

## The canvas runs no script (decided 2026-12-30, built in the Console)

The builder's canvas reads and changes the page's DOM from the Console, so its frame must share the Console's origin. It therefore never runs page script:

- the frame is a `srcdoc` frame with `sandbox="allow-same-origin"` exactly;
- the first element of its head is the policy `script-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'`;
- before the HTML is written, and again on every in-place update, the Console removes `script`, `on*` attributes, `javascript:` addresses, `<base>`, refresh metas, `object`, `embed`, `iframe` and `target=_top`.

A block whose pack has a script shows a hint, and "Preview with scripts" opens the page in a second frame with `sandbox="allow-scripts"` (opaque origin, the engine's policy) at desktop, tablet or phone width. The theme preview uses the same kind of frame. A frame never has both `allow-scripts` and `allow-same-origin`.

## Site scripts (asked by the user 2026-12-31; design, not built)

A site's owner can add scripts to the site: analytics, tag managers, chat widgets, consent banners, their own code. This is separate from theme and block-pack scripts: those come with a package and are checked; these are the owner's own choice and are trusted as the owner is.

### Model

`site.scripts` is a list (at most 20), kept in the site document and therefore versioned, published and rolled back with it:

| Field | Meaning |
|---|---|
| `id`, `name` | identity and the label in the list |
| `enabled` | off keeps the entry without sending it |
| `kind` | `preset`, `external` or `code` |
| `preset`, `values` | for a preset: its id and the few values it asks for (a measurement id, a domain) |
| `src`, `attributes` | for `external`: an absolute `https` address; `async`/`defer`/`type="module"`, `crossorigin`, `integrity` and `data-*` attributes |
| `code` | for `code`: JavaScript text, at most 64 KB |
| `placement` | `head` or `bodyEnd` |
| `pages` | `all`, or a list of page ids, or all except a list |
| `consent` | `none`, or a category (`analytics`, `marketing`, `preferences`) |

Presets live in the engine's catalogue (`siteScriptPresets`), each a small template of the two other kinds: Google Analytics 4, Google Tag Manager, Plausible, Matomo, Umami, Fathom, Microsoft Clarity, Meta Pixel, Hotjar, Cloudflare Web Analytics. A preset states the hosts it talks to.

### Rendering (engine)

- The built page never holds inline script. Code of kind `code`, and the inline part of a preset, is written to a file `/assets/site.<hash20>.js` and loaded with `<script src>`; `external` is a `<script src>` to its address. `checkBuiltScripts` receives these addresses as allowed, so the rule "every script of a page is one the build knows" stays true.
- Order: theme script, pack scripts, then site scripts in list order, each at its placement.
- `buildSite` returns the outside hosts the site's scripts use (`scriptHosts`), from `src` and from the presets. A server that sends a Content-Security-Policy for the site adds them to `script-src`, `connect-src` and `img-src`.
- Consent: a script with a category is written as `<script type="text/plain" data-qs-consent="analytics" data-src="…">`, which a browser does not run. The engine's small consent script (same file mechanism, only present when a script has a category) shows a banner from the site's texts, stores the choice in `localStorage`, and activates the scripts of the accepted categories. Without any categorised script there is no banner and no extra file.
- Previews and the canvas never include site scripts, so editing a page is not counted as a visit. The canvas stays script-free.

### Servers

- Permission `site:scripts`, separate from `site:edit` and held by administrators by default: whoever has it can run code in every visitor's browser. Without it the list is readable but a change to `scripts` in a site save is refused (403) and the rest of the save is unaffected only when `scripts` is unchanged.
- Every change is audited with the entry's name and kind (never the code itself beyond a hash).
- Routes: the list travels with the site document; `GET /site/script-presets` lists the presets. Commands `site scripts list|add|set|enable|disable|remove|presets`, MCP `site_scripts_list` and `site_script_set`.
- A theme export leaves site scripts out; applying a theme never touches them.

### Console

Site → Settings → Scripts: a list (name, kind, where, pages, consent, on/off switch), "Add script" with the presets as cards first and "External script" and "Custom code" after them; a preset asks only for its values. A person without `site:scripts` sees the list read-only with the reason. The consent texts sit on the same screen once a script has a category.

### Not in the first version

`<noscript>` fallbacks, inline HTML snippets that are not scripts (pasting a vendor's whole snippet is turned into `external` or `code` where the Console can recognise it, refused with an explanation otherwise), server-side tagging, and per-visitor conditions.

## Buttons that start a flow (asked by the user 2026-12-31; design, not built)

A button on a site can start a flow: "Request a callback", "Notify me", "Vote", "Start my trial". It needs the flows plugin; without it the option shows the "install Flows" offer and a published button of this kind is left out of the page.

### Model

A visitor never names a flow. The site owns **actions** (`site.actions`, at most 50, part of the site document):

| Field | Meaning |
|---|---|
| `id`, `name` | identity and label |
| `flowId` | the flow to start (its trigger is the event `site:action-pressed` of this action) |
| `input` | fixed values handed to the flow |
| `fields` | optional: names the visitor may send (from `data-*` of the button or the item of a data list it sits in, e.g. the product id), each with a type and a length limit |
| `confirm` | optional question asked before it runs |
| `success` | what the visitor sees: a message, or a page of the site to go to |
| `failure` | message when it could not be started |
| `limit` | runs per visitor address per hour (default 10) and per site per hour (default 1,000) |
| `enabled` | off answers 404 |

The button block, and every block field of type link, gets a third kind of target beside "page" and "address": `{ type: 'action', actionId }`.

### How it runs

- The engine writes such a button as a small `<form method="post" action="…/actions/<actionId>">` holding the button, the allowed values as hidden inputs, and the same honeypot and time check as site forms. It works without any script. With the engine's forms script present the post is sent in place and the message is shown beside the button; without it the server answers with a redirect back to the page (message in a short-lived cookie the page shows) or to the success page.
- Public route `POST /api/qd/site/public/sites/{siteId}/actions/{actionId}` (anonymous): checks enabled, the limits, the honeypot, the origin (the site's own addresses only), and the fields; publishes the event `site:action-pressed` (declared in the event catalogue like `site:form-submitted`, so the flow's trigger is an ordinary event trigger filtered to this site and action) with the payload `{ siteId, actionId, actionName, pageId, input, fields, visitor: { addressHash, userAgent, language } }`; answers 303 (form post) or JSON `{ ok, message, redirect }`. It never waits for the flow to finish and never returns anything the flow produced.
- Flows side: the event `site:action-pressed` with its fields in the event catalogue; the flow editor offers it with the site and the action as pickers. Site flows starters gain "Button pressed → notify me" and "Button pressed → create a task".
- Each press is counted on the action (total, last pressed, last refused and why), shown in the site's Flows tab; nothing personal is kept beyond the hashed address used for the limit.

### Rules

- Permission to create or change actions: `site:edit` plus `flows:read` on the chosen flow; a person cannot attach a flow they may not see.
- A flow started this way runs as the site's system caller with the flow's own grants, never with a person's permissions.
- An action whose flow is deleted or disabled answers the `failure` message and shows a warning in the Console.
- Commands `site actions list|add|set|enable|disable|remove|stats`; MCP `site_actions_list`.
- Themes may ship buttons with an action placeholder (`action: "<name>"`); on apply they become plain disabled buttons until the owner binds an action. An exported theme carries no action.

### Not in the first version

Showing the flow's result to the visitor, signed-in visitors, payments, and actions on elements other than buttons and links.

### How a person sets it up (the user asked for this to be easy, 2026-12-31)

Nobody should have to know what an "action", a "trigger" or an "event" is to make a button do something. The model above stays, but a person meets it like this:

- **In the builder, on the button itself.** The inspector of a button (and of any link field) has one control, "When clicked": *Go to a page*, *Open an address*, *Do something*. *Do something* opens a short list of plain choices, each a recipe that makes the action and its flow in one step and asks only what it needs:
  - *Email me*: to whom (default: the signed-in person), subject.
  - *Notify me in the Console*.
  - *Create a task*: project, title.
  - *Add a row*: to one of the site's content types (phase 5) or a database table.
  - *Call a web address*: URL, method.
  - *Run one of my flows*: a picker of existing flows, with "Create a new flow" that opens the flow editor in a side panel, already holding the trigger for this button, and returns to the builder on save.
  Then two fields about the visitor: "Ask first?" and "Afterwards show" (a message, or a page).
- **The same control for forms**: the form editor's "After someone submits" uses the same recipes (it replaces today's separate flows section), so both read alike.
- **No separate bookkeeping.** The action is created, named after the button's text and the page, and removed when the last button using it is deleted (after a confirmation that names its flow). Site → Flows lists everything the site does in one table, written as sentences: "When *Request a callback* on *Pricing* is pressed → email sales@…", with an on/off switch, the count of the last 7 days, the last run with its state, and "Edit" (the recipe's own small form for recipe-made flows; the flow editor for others).
- **Feedback where the person is.** A button with an action shows a small lightning mark in the canvas; its inspector shows the last press and, when the last run failed, the reason with a link to that run. "Try it" in the inspector runs the action as a test (marked as a test in the flow's payload, not counted, limits not applied).
- **A flow made by a recipe stays an ordinary flow**: it can be opened in the flow editor at any time; once changed there beyond what the recipe's form can show, the recipe form steps aside ("Edited in the flow editor") and the sentence in the list falls back to the flow's title.
- **When something is missing** the choice is still shown with what it needs: no flows plugin → the "install Flows" offer; no messaging provider → "Email needs a mail provider" with a link to set one up; no permission → who can grant it.
- The server offers the recipes (`GET /site/action-recipes`: id, label, the fields each asks, what it needs installed) and one call that does it all (`POST /sites/{id}/actions/from-recipe`), so the commands (`site actions add --recipe email-me --to …`) and the Console use the same thing, on all three servers.

### The routes behind it (contract for the servers and the Console, 2026-12-31)

All under `/api/v1/qd/site`. Lists are paged (`page`, `size`, `{ items, total }`).

- `GET /action-recipes` → `{ items: [Recipe] }`. `Recipe = { id, label, description, icon, for: ('button'|'form')[], needs: [{ plugin, installed, permission?, allowed?, hint }], fields: [Field] }`. `Field = { name, label, type, required, default?, options?, help? }` with `type` one of `text`, `email`, `textarea`, `url`, `select`, `flow` (a flow picker), `project` (a tasks project), `table` (a writable table or content type), `mapping` (visitor field → column). Ids of the first set: `email-me`, `notify-me`, `create-task`, `add-row`, `call-url`, `run-flow`. Labels and help texts are translated by the Console from the id; the server's English text is the fallback.
- `POST /sites/{id}/actions/from-recipe` with `{ recipe, params, target, confirm?, success?, failure?, name? }`, where `target` is `{ kind: 'button', pageId, blockId, field }` or `{ kind: 'form', formId }`, and `success` is `{ type: 'message', text }` or `{ type: 'page', pageId }`. For a button it makes the action and its flow and answers `{ action, flow: { id, name }, link: { type: 'action', actionId } }`; the Console writes `link` into the block's field with the page save. For a form it makes the flow only and answers `{ flow }`. Errors: `recipe_unknown`, `recipe_needs` (with the unmet needs), `invalid_params` (per field).
- `GET /sites/{id}/automations` → everything the site does, as rows the Flows tab shows as sentences: `{ id, kind: 'action'|'form'|'event'|'schedule', enabled, flow: { id, name, title }, recipe: { id, params } | null, when: { kind, label, pageId?, pageTitle?, formId?, formName?, actionId?, event?, schedule? }, then: { text }, usedBy: [{ pageId, pageTitle, blockId }], stats: { last7Days, lastAt, lastRun: { id, status, error } | null }, editable: 'recipe'|'flow' }`. `then.text` is the server's sentence for the effect (from the recipe, or the flow's title).
- `GET /sites/{id}/actions`, `GET|PUT|DELETE /sites/{id}/actions/{actionId}`, `PUT /sites/{id}/actions/{actionId}/enabled { enabled }`, `PUT /sites/{id}/actions/{actionId}/recipe { params }` (edits a recipe-made flow through its form; 409 `recipe_detached` once the flow was changed in the flow editor).
- `POST /sites/{id}/actions/{actionId}/test` → `{ runId, status }` (a test run: payload `test: true`, not counted, limits not applied). `POST /sites/{id}/forms/{formId}/flows/{flowId}/test` does the same for a form with sample values.
- `GET /sites/{id}/actions/{actionId}/usage` → where it is used; deleting the last button that uses an action asks the Console to offer removing the action and its recipe-made flow (`DELETE …/actions/{actionId}?flow=1`).
- Public: `POST /api/qd/site/public/sites/{siteId}/actions/{actionId}` as described above.

## A site and the Console on one address (found 2026-12-31, designer's call)

Checked in a browser on the Node demo: a script of a site page (the owner's script, a trusted theme's, a plugin pack's, and whatever a tag manager loads) runs on the server's own origin when the site is served on the host that also serves the Console. It can read `localStorage` (`qd_admin_token`) and call the API (`connect-src 'self'`) as any administrator who visits the site while signed in. So on a shared host `site:scripts`, trusting a theme and installing a block pack are administrator-level acts, and a third-party vendor of a script is trusted with the Console. A path is no boundary: only another origin (or the sandbox) separates them. The sandbox is not an answer for owner scripts, because analytics need cookies.

Rules:

1. **Site-only host.** A site setting `isolateHost` (Address screen: "Keep the Console off this address"). When on, a request whose Host is one of the site's hosts is answered only with the site: its pages, built assets, the anonymous public routes (`/api/qd/site/public/...`, the public routes packs declare) and the site's 404 page for everything else, the Console, the private API and the sockets included. Needs at least one host on the site. It is refused (409 `would_lock_out`) when the request that sets it arrives on one of those hosts, so nobody removes the Console from under themselves; a server command can always turn it off.
2. **The server says when the two share an address.** `GET /sites/{id}` and list items report `sharesConsoleAddress: boolean` (the site can be reached on a host that serves the Console: no hosts, or `isolateHost` off; scripts or not) and `scriptsShareConsole: boolean` (that, and live pages run a script without the sandbox). The first lets the Console warn before the decision (the first script, a theme not yet trusted); the second says it is happening now.
3. **The Console says it in words** where the decision is made, on `sharesConsoleAddress`: the Scripts screen, the theme trust confirmation, the Plugin blocks screen, the Address screen; and on `scriptsShareConsole` on the site's Overview (one line with a link to Address): "Scripts on this site run on the same address as the Console. Anyone who can add a script here, and the companies whose scripts you add, could act as an administrator who visits the site while signed in. Give the site its own address and keep the Console off it."
4. **Docs** say that on a shared address `site:scripts`, theme trust and block packs are administrator-level.
5. Demos run on one host (localhost), so they show the warning; that is correct.

Not chosen: moving the Console's session to a cookie (a same-origin script still calls the API with it), sandboxing owner scripts (breaks analytics), a path-scoped anything.
