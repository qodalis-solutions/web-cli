# UI refresh, part 6: inline images and links that open on click Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A command can put a real image in the terminal (`writer.writeImage`), charts and QR codes use it, and links open on click without xterm's confirm dialog.

**Architecture:** `writeImage` is a small eager method on the writers that loads one lazy chunk; the chunk loads `@xterm/addon-image` on first use, turns the source into PNG bytes and writes iTerm's inline image sequence, so the image lives in the terminal buffer (scrolls, reflows, clears with it). Links get one small eager handler shared by OSC 8 links and the web-links addon; the hover tooltip is lazy.

**Tech Stack:** TypeScript, xterm.js 6, `@xterm/addon-image` (new, loaded dynamically), canvas, Jasmine on Karma ChromeHeadless.

**Spec:** `docs/superpowers/specs/2027-01-01-ui-refresh-design.md`, section 6. Read it before any task.

## Global Constraints

- Size: this part may add at most **220 B** gzip to the eager `core` entry (the ledger holds the number after part 5). Nothing of the image code, the addon, or the tooltip may be reachable without `import()`. The chunk must not import eager modules of `@qodalis/cli` except as types (a shared module is split out of the entry and costs eager bytes).
- No breaking change for hosts and plugins. `writeImage` is a required member of `ICliTerminalWriter` (the engine always provides it); code outside this repository that implements the whole writer interface by hand must add it, and the changelog says so. `writeLink` is unchanged.
- `@xterm/addon-image` is declared for `@qodalis/cli` the way the other xterm addons are; if those are peer dependencies, it is an **optional** peer. A host without it, or a failed load, gets the fallback text; nothing throws.
- The addon is created with `enableSizeReports: false`, `sixelSupport: false`, `kittySupport: false`, `iipSupport: true`, `storageLimit: 32`, `iipSizeLimit: 8388608`, and only on the first `writeImage` of a terminal. Terminals that never show an image never load it.
- Limits: a source larger than 4 MB (4,194,304 bytes of image data) is refused with the fallback text; default size is the image's natural size, at most the terminal's width in cells and 20 rows, aspect ratio kept; `width`/`height` options are in cells.
- Fallback text, exact: `[image: <alt>]`, or `[image]` without an alt. It is what a pipe, a file, `$(...)`, a captured run and the test harness receive, and what a terminal shows when the image cannot be drawn.
- Links: http, https and mailto open in a new tab with `noopener,noreferrer`; every other scheme is ignored. The hover tooltip shows the real target as text (`textContent`).
- TypeScript: 4 spaces, single quotes, semicolons.
- Tests: one spec file at a time with a glob include, `pnpm exec nx test <project> --include="**/<file>.spec.ts"`. Whole `cli` suite at the end of each cli task, and the whole suite of each plugin touched. After every test run: `pkill -f "karma|ChromeHeadless"`. Never start a dev server.
- Work only in `/Users/nicolaelupei/Documents/Personal/wt-ui-refresh/web-cli`, branch `feature/ui-refresh`. Commit after each task; do not push. Commit messages: plain sentence ending with `(#272)`, no attribution lines. Stage only your files; no prettier over whole files.

## Review Focus

1. A remote image URL that fails to load, is cross-origin without CORS (a tainted canvas), or is not an image: the fallback text, no unhandled rejection, no broken sequence written.
2. A command writes text, an image, then text: the three appear in that order, and the prompt comes after the image (the promise of `writeImage` resolves when the sequence has been written).
3. Output captured by a pipe or `$(...)`: the fallback text only; the addon is not loaded for a muted capture.
4. A link whose text is `https://bank.example` and whose target is `https://evil.example`: the tooltip shows the target; `javascript:` and `data:` targets do nothing.
5. The terminal is disposed while an image is still loading: nothing is written to a disposed terminal and nothing throws.

---

### Task 1: `writeImage`

**Files:**
- Modify: `packages/core/src/lib/interfaces/terminal-writer.ts` (`writeImage`), `packages/cli/src/lib/services/cli-terminal-writer.ts`, `packages/cli/src/lib/services/capturing-terminal-writer.ts`, `packages/testing/src/lib/cli-test-harness.ts` (its writer), any other writer implementation found by `grep -rn "implements ICliTerminalWriter" packages --include=*.ts` outside `node_modules`
- Create: `packages/cli/src/lib/images/index.ts` (lazy entry), `packages/cli/src/lib/images/image-source.ts`, `packages/cli/src/lib/images/image-size.ts`, `packages/cli/src/lib/images/inline-image.ts`
- Modify: `packages/cli/package.json` and `packages/cli/tsup.config.ts` (the addon as an external), the root `package.json` (dev dependency for the workspace), `pnpm-lock.yaml` through `pnpm install`
- Test: `packages/cli/src/tests/image-size.spec.ts`, `image-source.spec.ts`, `write-image.spec.ts`

**Interfaces:**
- cli-core:
  ```ts
  export interface CliImageOptions { alt?: string; width?: number; height?: number }
  /** Draws an image in the terminal. `source`: a Blob, a canvas, or a data:, blob: or http(s) URL. Resolves when it is written (or the fallback text is). Never rejects. */
  writeImage(source: Blob | HTMLCanvasElement | string, options?: CliImageOptions): Promise<void>;
  ```
- Eager (`cli-terminal-writer.ts`): `export const imageChunks = { writer: () => import('../images') };` and
  `writeImage(source, options) { return imageChunks.writer().then((m) => m.writeImage(this.terminal, source, options), () => this.writeln(imageFallback(options))); }` with a tiny `imageFallback(options)` (exported for the other writers) returning the exact fallback text.
- `CapturingTerminalWriter.writeImage`: captures the fallback text as a text line (as `writeln` captures) and, when its output is shown (not muted), passes the call to the inner writer and returns its promise; when muted it resolves at once.
- The harness writer records `images: { alt?: string; width?: number; height?: number }[]` and writes the fallback text.
- Lazy:
  ```ts
  // image-size.ts (pure)
  export interface CellMetrics { cols: number; rows: number; cellWidth: number; cellHeight: number }
  /** Size in cells: natural size by default, capped at `cols` wide and 20 rows, aspect kept; an explicit width or height wins and the other follows the aspect; both given are used as given (capped at cols). At least 1 × 1. */
  export function imageCells(natural: { width: number; height: number }, metrics: CellMetrics, options?: CliImageOptions): { cols: number; rows: number };
  // image-source.ts
  /** PNG bytes and natural size of the source; rejects with a reason for an unusable source or one over the limit. */
  export function loadImage(source: Blob | HTMLCanvasElement | string, limitBytes: number): Promise<{ png: Uint8Array; width: number; height: number }>;
  // inline-image.ts
  /** `ESC ] 1337 ; File=inline=1;size=<bytes>;width=<cols>;height=<rows>;preserveAspectRatio=0 : <base64> BEL` followed by a newline. */
  export function inlineImageSequence(png: Uint8Array, cells: { cols: number; rows: number }): string;
  // index.ts
  export function writeImage(terminal: Terminal, source: Blob | HTMLCanvasElement | string, options?: CliImageOptions): Promise<void>;
  ```
  `loadImage`: a canvas → `toBlob('image/png')`; a Blob → kept when its type is PNG, JPEG, GIF or WebP (natural size through `createImageBitmap`), otherwise rejected; a string → only `data:`, `blob:`, `http:` and `https:` are accepted, fetched with `fetch` (so CORS applies) and treated as a Blob. The byte limit is checked before decoding.
  `writeImage` (index): loads the addon once per terminal (a `WeakMap`), with the options from Global Constraints; cell metrics from the terminal's screen element size and `cols`/`rows` (public API and DOM only); writes the sequence with `terminal.write(sequence, resolve)`; on any failure (load, decode, limit, no pixel size, disposed terminal) writes the fallback text instead, unless the terminal is disposed (then nothing).

- [ ] **Step 0: Confirm the addon works with the installed xterm**: `pnpm add -w -D @xterm/addon-image` (and the entry in `packages/cli/package.json` beside the other addons), then a throwaway spec that opens a real `Terminal` in the Karma page, loads `ImageAddon`, writes a 2 × 2 PNG with the inline sequence and checks the addon stored an image (its public API, or a canvas layer added to the terminal element). If it does not work with xterm 6, stop and report NEEDS_CONTEXT with the error; do not switch approach on your own.
- [ ] **Step 1: `image-size.spec.ts`**: metrics `{ cols: 80, rows: 24, cellWidth: 10, cellHeight: 20 }`; a 200 × 100 image → `{ cols: 20, rows: 5 }`; a 2000 × 1000 image → `{ cols: 80, rows: 20 }` (800 px wide is 400 px tall, 20 rows); a 1000 × 2000 image → the 20-row cap wins: `{ cols: 20, rows: 20 }` (400 px tall is 200 px wide); `{ width: 10 }` on 200 × 100 → `{ cols: 10, rows: 3 }` (rounded up from 2.5); `{ height: 4 }` → `{ cols: 16, rows: 4 }`; both given → as given; a 1 × 1 image → `{ cols: 1, rows: 1 }`; width above cols → cols.
- [ ] **Step 2: `image-source.spec.ts`**: a canvas 4 × 2 → PNG bytes starting with the PNG signature and size 4 × 2; a PNG Blob → same bytes; a `text/plain` Blob rejects; a `data:image/png;base64,…` URL works; `javascript:alert(1)` and `file:///etc/passwd` reject; a Blob over the limit rejects before decoding (spy on `createImageBitmap`: not called).
- [ ] **Step 3: `write-image.spec.ts`** with a real `Terminal` opened in the page: `await writer.writeImage(canvas, { alt: 'chart' })` after `writeln('before')`, then `writeln('after')`: the buffer has `before`, blank image rows, `after` in that order (Review Focus 2) and the addon holds one image; `imageChunks.writer` rejecting → the line `[image: chart]`; a failing URL (fetch rejected) → `[image: chart]` and no unhandled rejection (Review Focus 1); no alt → `[image]`; a `CapturingTerminalWriter` with `muted: true` → captured text `[image: chart]`, the chunk is not requested (Review Focus 3); not muted → captured and drawn; a terminal disposed before the source resolves → nothing written, nothing thrown (Review Focus 5); two terminals each get their own addon; the harness writer records `images[0].alt === 'chart'`.
- [ ] **Step 4: Run each, fail, implement, pass. Build `core`, `cli`, `testing`; whole `cli` suite; `node tools/check-size.mjs` (report `core`); `pnpm exec nx lint cli`. Commit (the lockfile included).**

### Task 2: Links

**Files:**
- Modify: `packages/cli/src/lib/engine/cli-terminal-setup.ts` (the handler; also stop creating `OverlayAddon` there: the class stays exported, with `@deprecated` in its JSDoc)
- Create: `packages/cli/src/lib/overlays/link-tooltip.ts` (lazy, in the overlays chunk)
- Test: `packages/cli/src/tests/link-handler.spec.ts`

**Interfaces:**
- Eager, in `cli-terminal-setup.ts`:
  ```ts
  /** Opens http, https and mailto links in a new tab; ignores every other scheme. */
  export function openTerminalLink(_event: MouseEvent, uri: string): void;
  ```
  used as `terminal.options.linkHandler = { activate: openTerminalLink, hover, leave }` and as `new WebLinksAddon(openTerminalLink)`. `hover(event, uri)` / `leave()` load the overlays chunk and show / hide the tooltip; when the chunk cannot load there is no tooltip.
- Lazy: `showLinkTooltip(container: HTMLElement, terminal: Terminal, event: MouseEvent, uri: string): void`, `hideLinkTooltip(container: HTMLElement): void`: one small element per terminal, placed above the pointer inside the terminal element, text = the URI (`textContent`), styled with the overlay variables, `role="tooltip"`, removed on leave, on scroll and on terminal dispose.

- [ ] **Step 1: `link-handler.spec.ts`**: `window.open` spied: `https://example.com` → called with `('https://example.com', '_blank', 'noopener,noreferrer')`; `http://…` and `mailto:a@b.c` likewise; `javascript:alert(1)`, `data:text/html,…`, `file:///x`, `vbscript:…`, and a URI with leading spaces or mixed case (`JaVaScRiPt:…`) → not called (Review Focus 4); `HTTPS://EXAMPLE.COM` → called; the tooltip for an OSC 8 link whose text differs from its target shows the target; leave removes it; an initialized terminal has `options.linkHandler.activate === openTerminalLink`; no `OverlayAddon` element is added to the terminal by `initializeTerminal` any more, and `OverlayAddon` is still exported from the package.
- [ ] **Step 2: Run, fail, implement, pass. Whole `cli` suite; `node tools/check-size.mjs`: `core` at most 220 B over the ledger's number for the whole part; commit.**

### Task 3: chart, qr, text-to-image

**Files:**
- Create: `packages/plugins/chart/src/lib/chart-canvas.ts`
- Modify: `packages/plugins/chart/src/lib/processors/*` (`bar`, `line`), `packages/plugins/qr/src/lib/processors/cli-qr-command-processor.ts`, `packages/plugins/text-to-image/src/lib/processors/cli-text-to-image-command-processor.ts`
- Test: each plugin's specs (new cases)

**Interfaces:**
- `chart-canvas.ts`: `drawBarChart(data: { label: string; value: number }[], theme: ChartTheme, size: { width: number; height: number }): HTMLCanvasElement` and `drawLineChart(values: number[], theme, size)`; `ChartTheme = { background: string; foreground: string; muted: string; series: string[] }` built from the terminal's theme (background, foreground, brightBlack, then blue, green, yellow, magenta, cyan, red). Own drawing code on a 2D canvas, no library: axes and grid in `muted`, labels in `foreground`, bars or the line in `series[0]`, device-pixel-ratio aware. Default size: 64 columns × 16 rows of the terminal's cells (less on a narrower terminal).
- `chart bar` and `chart line`: draw the canvas and `await context.writer.writeImage(canvas, { alt: 'bar chart of N values' })`; the flag `--text` (boolean, described in the command's parameters and help) gives today's character chart; when the output is captured the character chart is written (so a pipe gets text, not the placeholder): use `--text` behaviour when `context.writer` is a capturing writer whose output is not shown; find how commands in this repository detect that (the view does it in packages/cli/src/lib/view/cli-output-view.ts) and use the smallest public signal available to a plugin; if there is none, write the character chart through `context.process.output(...)` alongside the image so pipes receive text. `chart sparkline` is unchanged.
- `qr`: generates the code as today, shows it with `writeImage` (`alt: 'QR code for <text>'`, 12 rows), and no longer downloads by default; `--download` (boolean) saves the PNG as before; the result line says `Save it with --download`. (A changed default: today it always downloads.)
- `text-to-image`: shows a preview with `writeImage` (at most 12 rows) and still downloads the file as before.

- [ ] **Step 1: Specs** (harness `images`): `chart bar` with three values records one image with the alt and writes no bar characters; `chart bar --text` writes the character chart and no image; piped `chart bar | <echo input>` passes the character chart; `drawBarChart` returns a canvas of the requested size with non-background pixels where bars are (sample a few pixels); `qr hello` records an image and triggers no download (spy on the download call), `qr hello --download` downloads; `text-to-image` records an image and downloads.
- [ ] **Step 2: Run, fail, implement, pass. Whole suite of the three plugins; stub sizes under 3,072 B where they have a stub entry; commit per plugin.**

### Task 4: Docs and changelog

**Files:**
- Modify: `docs/ai/02-web-plugins.md` (the writer section: `writeImage`, its fallback, limits, what pipes receive; links), the docs site pages for the writer and for the chart and qr plugins, `CHANGELOG.md` (Unreleased, "Images and links": `writeImage`, `@xterm/addon-image` loaded on first use and how it is declared, `chart --text`, `qr --download` and the changed default, the link handler replacing xterm's confirm dialog and the schemes it opens, `OverlayAddon` deprecated and no longer loaded, `ICliTerminalWriter.writeImage` required for hand-written writers).

- [ ] **Step 1: Write the texts; `node tools/build-llms.js` runs.**
- [ ] **Step 2: Commit.**
