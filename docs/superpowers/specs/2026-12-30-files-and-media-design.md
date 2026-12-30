# Files: a full file manager, a shared picker, and files as the site's media store

Issues: qodalis-console#78 (Files page), server-node#94 / server-dotnet#119 / server-python#99 (filesystem API). Related, **not** built here: the media library server-node#115 / server-dotnet#139 / server-python#119 (tags, focal point, responsive variants).

Decided by the user on 2026-12-30:

1. **Files are the media store.** The site builder no longer keeps its own uploads. A site's media is a link to a file in the server's file storage; the picker browses Files.
2. **Both issues are built in full** (#78 and #94), including the shared code editor.

## Intent

A person building a site picks pictures, videos, documents and fonts from the same place where every other file of the server lives, uploads there, and organises there. Every other plugin gets the same picker. The Files page becomes a real file manager, because it is now where media is managed.

## Approaches

- **Files are the store (chosen).** One copy of each file, one place to manage it. Cost: a file can change or vanish under a site, so links carry a version, Files warns before breaking a used file, and renames are followed.
- Copy into the site's own store when picked: safe from later changes but two copies and two places. Rejected by the user.
- A separate media library plugin (#115) first: the right home for variants and tags, but large; it can be added later on top of this without changing the link model.

## Part A. Filesystem API (`/api/qd/fs`, all three servers; Node is the reference)

Existing routes keep working unchanged for existing callers (`ls` without paging still answers `{ entries }`). Every route goes through the path validation of the provider, the existing read or write permission, and audit; every successful change publishes `fs:changed` as today. Errors are JSON `{ error, code }` with a stable `code`.

### Provider contract

`IFileStorageProvider` gains members. Each has a default implementation in a shared base/helper in the filesystem plugin, so a third-party provider that only has today's members keeps working; the built-in providers (os, in-memory, read-only, json, sqlite, s3) implement them natively where that is cheaper.

| Member | Default when the provider lacks it |
|---|---|
| `roots(): {path, name, writable}[]` | one root `/`, writable unless read-only |
| `etag(path): string` | hex SHA-256 of `"<size>:<modified ISO>"`, first 32 chars; S3 uses its ETag; never a content hash of a large file |
| `readRange(path, start, end): Readable` | full stream, skipped and cut |
| `readBytes(path, max): Buffer` | from the stream |
| `writeFileIf(path, content, {ifMatch?, ifNoneMatch?})` | compare `etag` then write, under a per-path in-process lock; a provider with a native condition (S3 `If-Match`, SQL `WHERE`) uses it |
| `search(root, q, {limit, maxVisited})` | bounded breadth-first walk over `list` |

`FileEntry` and `FileStat` gain `etag` (files only) and `mime` (from the extension, one shared table in the three servers; unknown: `application/octet-stream`).

### Routes

| Route | Behaviour |
|---|---|
| `GET /roots` | `{ items: [{ path, name, writable }] }` |
| `GET /ls?path&page&size&q&sort=name\|size\|modified\|type&dir=asc\|desc&kind=all\|file\|directory\|image\|video\|audio\|font\|document&hidden=0\|1` | with `page`: `{ items, total }`; directories first for every sort; `kind` filters files by mime group and always keeps directories unless `kind=file`; names starting with `.` are left out unless `hidden=1` |
| `GET /stat?path` | adds `etag`, `mime`; header `ETag` |
| `GET /cat?path` | text; header `ETag`; over `maxTextBytes` (default 2 MiB, setting): 413 `too_large`; bytes that are not valid UTF-8: 415 `not_text` |
| `PUT /write?path` | body: raw bytes (`application/octet-stream`) or JSON `{ content }`. `If-Match: "<etag>"` → 412 `conflict` with `{ etag }` of the current file when it differs or the file is gone; `If-None-Match: *` → 409 `exists` when present; neither header: 428 `precondition_required`. Answers `{ etag, size, modified }`. Limit `maxUploadBytes` → 413 |
| `POST /rename` `{ path, name }` | new name in the same folder; name rules below; 409 `exists` |
| `POST /move` `{ from: string[] , to, overwrite? }` | `to` is a folder; per item result `{ from, path?, error?, code? }`, 200 when at least one worked, else the first error's status; moving a folder into itself: 400 `invalid_target` |
| `POST /copy` | same shape; a name clash without `overwrite` gets ` (2)`, ` (3)` … before the extension |
| `GET /download?path` | `ETag`, `Accept-Ranges: bytes`, `Range` (single range) → 206 / 416, `If-None-Match` → 304, `If-Range`. `inline=1` → `Content-Disposition: inline` with `X-Content-Type-Options: nosniff` and `Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; sandbox`; without it `attachment`. HTML, SVG and XML are only ever `inline` under that sandbox policy. A PDF sent `inline` gets the same policy without the `sandbox` directive, since browsers refuse to show a sandboxed PDF |
| `POST /upload` (multipart) | several `file` parts (≤ `maxUploadFiles`, default 50), `path` = folder, `conflict=fail\|replace\|rename` (default `fail`), optional `relativePath` per file for folder uploads (validated, folders created). Per file result as in `move`. The single-file form of today keeps working |
| `POST /zip` `{ paths, name? }` | streams a zip; limits `maxZipEntries` (10 000) and `maxZipBytes` (1 GiB) checked **before** the first byte → 413 `too_large`; entries are stored relative to their common folder; symlinks are never followed out of a root |
| `GET /search?path&q&page&size` | recursive name match under `path`; `{ items: [{ path, ...entry }], total, truncated }`; stops at `maxVisited` (20 000) or 5 s and says `truncated: true` |
| `POST /ticket` | needs the read permission; answers `{ ticket, expiresIn }`: a random token (256 bits, kept hashed in memory, or in the shared cache when the server runs several copies) valid 300 s for that user. Accepted **only** by `GET /download?path&ticket=<t>` with exactly one of `inline=1` or `attachment=1`, in place of the usual sign-in, so `<img>`, `<video>` and `<audio>` can load and stream with ranges, a PDF can open in a new tab, and a large download goes straight to the browser instead of through memory. A ticket can be used again until it expires. The path is validated and the ticket user's read permission re-checked on every request; the sandbox headers of `inline` apply, plus `Cache-Control: private, max-age=300` and `Referrer-Policy: no-referrer`. A wrong, expired or foreign ticket: 401 `invalid_ticket`. Tickets are never logged or audited with their value. Ended sessions and disabled users invalidate theirs |
| `POST /usage` `{ paths }` | `{ items: [{ path, usages: [{ plugin, label, link? }] }] }` (below) |
| `DELETE /rm?path&recursive&force` | a used file, or a folder with one inside, without `force=1`: 409 `in_use` with `usages`. `POST /rm` `{ paths, recursive?, force? }` deletes several with per item results |

Batch answers (`move`, `copy`, `POST /rm`, `upload`) are `{ results: [...] }`, one entry per item in request order. The reference for every detail is the Node plugin's `plugins/filesystem/CONTRACT.md`.

Name rules for `rename`, `mkdir`, uploads and `write`: 1–255 code points, no `/`, `\`, or characters U+0000–001F and U+007F–009F, not `.` or `..`, no leading or trailing space, no trailing dot. 400 `invalid_name`.

### File usage (generic, for every plugin)

The filesystem plugin holds a registry: `registerFileUsageProvider({ plugin, usages(paths): Promise<Map<path, Usage[]>>, onMoved?(from, to), onRemoved?(path), onChanged?(path) })`. `rm`, `move`, `rename` consult it: delete asks as above; move and rename call `onMoved` for every file moved (a folder move reports each used file inside, found through `usages` with a prefix query `usagesUnder(folder)`), so links follow the file. A provider that throws does not block the operation: the error is logged and the item's result carries `warning: 'usage_unknown'`. Changes made outside the API (someone edits the disk or the bucket) are not seen; links then show as missing or changed (Part C).

### Commands and MCP

The server's file commands and the MCP `fs_*` tools gain the same operations (`write` with a precondition, `rename`, `move`, `copy`, `search`, `usage`), sharing the route's service code, not calling HTTP.

## Part B. Console

### Kit (`@qodalis/console-kit`)

- **`CodeEditor`**: controlled CodeMirror 6 editor (`value`, `onChange`, `language`, `readOnly`, `height`, `onSave` with Ctrl/Cmd+S, word wrap, search/replace), lazy-loaded so CodeMirror is fetched only when one opens; languages loaded on demand by extension or mime; follows the Console's light and dark tokens; translated.
- **`FileEditor`**: wraps it with an adapter `{ load(): {content, etag}, save(content, etag): {etag} }`: dirty state, unsaved-changes guard, 412 → a side-by-side diff with "Overwrite" or "Reload".
- **`FilePicker`** (dialog) and **`FileField`** (form field built on it, for the shared form components and for plugin settings schemas as field type `file`): props `kind` (`image|video|audio|font|document|any`), `accept` (extensions), `multiple`, `startPath`, `value`. Inside: roots and folder tree on the left, grid (thumbnails for images) or list on the right, search, sort, paging (`page`/`size`, `{items,total}`), upload by button and by drop into the open folder, new folder. Returns `{ path, name, size, mime, etag }[]`. Read-only users can pick but not upload. Keyboard: arrows, Enter, Escape; focus trapped; labelled.
- Both own tests in the kit and an entry in the kit README with an example for plugin authors.

### Files page (`modules/filesystem`)

Everything in #78: folder tree (lazy per level, roots as top nodes, expanded state kept, keyboard, drawer on phones, "Reveal in tree"); table with type icon, size, modified, sort, name filter, hidden-files switch, **and a grid view** for folders of pictures; paging in the URL; multi-select with bulk delete, move, copy and download as zip; upload of many files and whole folders with a progress row per file and a fail/replace/rename choice; context menu; previews (images with fit/100% and next/previous, SVG only as `<img>`, PDF as "Open in a new tab" and Download (the Console's own policy does not allow an embedded viewer), audio, video through ranges, Markdown with `skipHtml`, text and code read-only through `CodeEditor`, hex of the first KiB for binary); editing text files through `FileEditor`; new file, rename, move, copy, drag between folders; live updates from `fs:changed`; empty, loading, error states; a "Used by" line in the details of a file and the `in_use` confirmation listing where it is used, with links. Write actions hidden without the write permission. Eleven languages.

## Part C. Site media on Files

- The site plugin **depends on** the filesystem plugin (declared plugin dependency). `mediaDir` is removed (the site plugin was never released, so there is no migration of stored files; the media table is redefined in its existing migration step, not a new one).
- **Site setting `mediaFolder`**: a folder path in Files where uploads made from the site editor go. Default: `<first writable root>/site-media/<site slug>`, created on first upload.
- **Media item** = `{ id, siteId, path, name, mime, size, width?, height?, alt, etag, status: 'ok'|'changed'|'missing' }`. `POST /sites/{id}/media` takes `{ path, alt? }` (link an existing file) — idempotent per `(site, path)`: the same file gives the same id. The multipart form stays as a convenience: it uploads into `mediaFolder` through the file service (conflict: rename) and links. Linking checks: the caller may read the path; type sniffed from the first bytes exactly as today (images, video, audio, pdf, woff2 `wOF2`), size limits as today; `width`/`height` read by the Console and sent, as today.
- **Status** is computed when media is listed or a page is validated: file gone → `missing`; etag differs → `changed` (the item is refreshed: new etag, size, re-sniffed type; a file that no longer passes the checks counts as `missing`). The engine's validation reference list contains only `ok` and `changed` ids, so a page that uses a missing file fails validation with the existing unknown-media code; the Console shows the item as missing with "Choose another file".
- **Public address** stays `…/public/media/<id>/<name>`; the server appends `?v=<first 8 of etag>` when it builds the bundle, serves the bytes from the file storage with the same safe headers as today, `ETag`, ranges, and `Cache-Control: public, max-age=31536000, immutable` only when the request's `v` equals the current etag prefix, else `max-age=300`. A published static export copies the file as today. Only linked files are reachable, by id; file permissions do not apply to the public route.
- **Usage provider** registered by the site plugin: `usages` answers "Site <name>: <n> pages" with a link to the site's Media tab; `onMoved` updates `path` and `name`; `onRemoved` marks the item missing; `onChanged` refreshes it. Removing a media item from a site only removes the link, never the file.
- **Console site module**: the media tab and every media field use the kit's `FilePicker` (`kind` from the field: image, video, font…), then link; the tab lists linked media with status, alt text, usage, "Open in Files".
- The content plugin's cover images and other plugins may adopt `FileField` later; not part of this work.

## Left for later (#115)

Tags, captions, focal point, responsive variants and `srcset`, EXIF stripping, upload from a URL, virus scan hook, several storage providers mounted at once.

## Verification

Contract tests for every route on every built-in provider (Node), ported to Python and .NET with the same cases; conflict, range, zip limit, search truncation, usage guard and rename-follows-link cases; the site's contract tests updated for linked media; kit and module tests; a hand run on the Node demo: upload a folder of pictures in Files, pick one in the site editor, rename it in Files, see the site still show it, delete it and see the warning.

## Decisions after the review of 2026-12-30 (Node; the ports follow `plugins/filesystem/CONTRACT.md`)

The independent review is kept at `wt-site/_reviews/files-node-review-2026-12-30.md`. What it changed:

- Paths are canonical before anything else: one slash, no `.` or `..` segment (403 `forbidden`); locks use the
  canonical path. On disk storage, aliases (symlinks, case variants) are compared by real path.
- Move or copy with overwrite is refused (400 `invalid_target`) when the destination is the source or contains
  it, before anything is removed. Overwriting runs the same "in use" guard as a delete of the destination.
- SQLite matches a folder's contents by exact, case-sensitive prefix; `%` and `_` are ordinary characters.
- Deleting `/` is 400 `invalid_target` on every storage.
- Disk storage never writes through a link that leaves the root; a dangling link is refused.
- S3 copy sources are percent-encoded per key segment.
- A folder walk that cannot visit every entry (over 20 000) does not skip silently: the operation goes through
  and the item carries `usage_unknown`, logged. (Decided: no refusal, since move has no `force`.)
- Multipart text fields at most 4 KiB each; a JSON write at most the text limit.
- Zip: at most 65 535 entries and under 4 GiB (no ZIP64); entry names are made safe.
- `HEAD /download` needs `files:read`; the ticket flag check comes before any file access; 500 answers are
  generic; a move in the JSON storage keeps the etag; a write checks the name of every folder it creates.
- Known limits, documented and not changed: narrow windows where two simultaneous conditional writes can clash,
  case-only renames on case-insensitive disks, Unicode look-alike names, Windows path separators.

Site media (Part C), decided during the build: uploading from a site needs `site:edit` only (the media folder
is the site's own, set by an administrator); linking an existing file needs `site:edit` and `files:read`; without
the file service the media routes answer 503 `files_unavailable`; without a writable root an upload is 409
`no_writable_root` while linking still works.

## SVG in site media (decided 2026-12-30)

An SVG is accepted from every source (upload, a link to a file, a theme import) when the engine's SVG check finds nothing; otherwise the answer is 400 `unsafe_svg`. The type is decided from the content, not the name. The public media route always sends an SVG as `image/svg+xml` with `Content-Security-Policy: sandbox; default-src 'none'; style-src 'unsafe-inline'` and `X-Content-Type-Options: nosniff`, so one opened directly in a tab runs nothing. The engine writes a media SVG only as `<img>` or CSS `url()`, never inline. Python and .NET, which do not run the engine, implement the same check from the engine's vectors.
