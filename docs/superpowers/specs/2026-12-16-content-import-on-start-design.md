# Content plugin: import on start, Vary on comment answers

Date: 2026-12-16. Servers 1.0.0-beta.47. Extends `2026-12-14-content-plugin-design.md` and
`2026-12-16-content-import-options-design.md`. Found in the ratebell#238 review.

## 1. Import on start

Option `importOnStart` (.NET `ContentOptions.ImportOnStart`, Node `importOnStart`, Python
`import_on_start`; builder method too), default **false** (unchanged behaviour). When true, the
background process runs each enabled source's import once shortly after start instead of waiting a
full interval:

- With a jobs registry: the `content-import:<id>` jobs are registered with run-on-start (the jobs
  plugin's own RunOnStart), so a restart before the first interval no longer pushes the first import back.
- Without a registry (timer loop): the first tick runs right after start.
- Only in the process with `background` true. Dedupe by URL makes a repeated run harmless.

## 2. Comment answers vary by caller

Public comment list answers (`GET articles/{slug}/comments`) send `Vary: Authorization, Cookie` on
every answer (signed out too), so a shared or browser cache never reuses an anonymous answer for a
signed-in caller. Signed-in / commenter answers stay `private, no-store`.

## Tests

importOnStart true: the import jobs are registered with run-on-start (or the timer runs at start);
false: unchanged. The `Vary` header on an anonymous and a signed-in comment list answer.
