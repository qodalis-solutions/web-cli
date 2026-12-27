# Content plugin: one article per address (URL identity)

Date: 2026-12-17. Servers 1.0.0-beta.48. Extends `2026-12-14-content-plugin-design.md`. Found on
RateBell's dev after the #238 move: the ECB feed writes links as `https://www.ecb.europa.eu//press/...`
(double slash) and BNM's feed alternates `http://` and `https://` for the same page, so the importer
stored the same article twice.

## Canonical address

Every server has one function, `canonicalSourceUrl(url)` (.NET `ContentUrls.Canonical`, Node
`canonicalSourceUrl`, Python `canonical_source_url`), exported for hosts:

1. Parse as an absolute http(s) URL (anything else: unchanged, compared as is).
2. Scheme `https` (an `http` address becomes `https`).
3. Host lower-cased, default port dropped.
4. Path: runs of `/` collapsed to one (`//press/x` -> `/press/x`); an empty path is `/`.
5. Query kept as is; fragment dropped.

The importer stores `sourceUrl` in canonical form and dedupes on it: an item whose canonical address is
already an article's `sourceUrl` (any status) is skipped. Before comparing, the importer also looks up
the item's **original** address and its `http`/`https` twin, so articles stored before beta.48 (not
canonical) still match. Admin create/update of an article stores `sourceUrl` canonical too, and the
uniqueness check (409 conflict) compares canonical forms.

No migration rewrites stored rows (hosts may do so with the exported function).

## Tests (each server)

`canonicalSourceUrl`: http -> https, double slashes, host case, default port, fragment, query kept,
non-http unchanged. Importer: an item with `//` and one with `http://` whose canonical twin exists
(stored canonical, and stored non-canonical from before) are skipped; a new item is stored canonical.
Admin: creating an article whose canonical `sourceUrl` exists answers 409.
