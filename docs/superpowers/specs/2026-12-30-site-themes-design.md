# Site themes

Issue: server-node#107 (themes as packages). Builds on the site builder
(`2026-12-30-site-builder-design.md`) and on Files (`2026-12-30-files-and-media-design.md`).
Status: design, nothing built.

## Intent

A site picks a theme the way a WordPress site does: one package gives it a complete look (colours, type, fonts,
block designs, header and footer, ready pages), and the site can change theme without losing content. Themes are
files that travel: downloaded from one server, uploaded to another, published to the Plugin store. A custom theme
may go beyond what the builder offers, with its own stylesheet, its own block types and its own scripts, so an
agency can deliver a site whose UI the builder alone could not produce.

The first release ships three themes made by Qodalis Solutions.

Decided by the user (2026-12-30):

- a theme carries the look, the layouts and ready pages with demo content;
- a theme may ship CSS, its own blocks and JavaScript for visitors;
- themes come from the Plugin store and from a file uploaded in the Console; every theme can be downloaded.

## Goals, non-goals, anti-goals

Goals

- One package format, the same bytes whether it is uploaded, downloaded, bundled with a server or published.
- Changing theme keeps every page, menu, form and file of the site.
- "Download this site as a theme": the current look and chosen pages of a site become a theme package.
- Three official themes of a quality that sells the product.
- The Plugin store lists themes with screenshots, and a server installs one in two clicks.

Non-goals (later)

- Child themes that keep inheriting from a parent. A copy ("Duplicate") is a theme of its own.
- Editing a theme's CSS, scripts and block templates inside the Console. First release: download, edit, upload.
- A settings schema per theme (a "customizer" form defined by the theme). The site's theme form (colours, fonts,
  spacing) is the customizer.
- Code that runs on the server or while publishing. A theme never runs outside a visitor's browser.
- Demo sites hosted by the Plugin store. A theme names its own demo address.

Anti-goals

- A theme's script must never reach the Console's session, the server's API as a signed-in person, or another
  site on the same server. This replaces the site builder's anti-goal "a visitor's browser never runs script from
  a site", which no longer holds for sites whose theme has scripts.
- The three servers never accept different packages: one validator (the engine's) and shared vectors.
- Installing a theme never changes a site by itself. Only applying it does, and that goes through publishing.

## Approaches

1. **A theme is a data package the engine understands; scripts are plain files it links** (chosen). Tokens,
   block styles, parts and pages are JSON in the engine's formats. Own blocks are HTML templates with declared
   fields, rendered by the engine with its own escaping. CSS and JS are static files, checked, hashed and linked.
   Nothing of a theme executes on a server, so Python and .NET (which do not run the engine) only store, check
   and serve. Pages with theme scripts are served in a browser sandbox.
2. Themes as code plugins of the engine (render functions in JavaScript, as #107's "optional code"). Most freedom,
   but code from an uploaded file would run inside the Node server and inside the Console's page (the Console
   renders for Python and .NET), which breaks the first anti-goal. Rejected.
3. Themes as full static site templates (any HTML, the builder only fills text holes). Easy for designers, but
   the builder could no longer move, add or style blocks, and changing theme would lose the page structure.
   Rejected.

## The package

A folder, packed as a `.zip` (upload and download) or as the npm tarball of the same folder (Plugin store).
Both are read into the same in-memory file list; the validator sees no difference.

```
package.json          name, version, "qodalis": { "kind": "site-theme" }, keyword "qodalis-site-theme"
theme.json            the manifest (below)
screenshots/          cover.(png|jpg|webp) 1600x1000 required; up to 8 more
fonts/                woff2 only
assets/               images and svg the CSS, blocks or pages refer to
css/                  stylesheets
js/                   scripts (optional)
blocks/<type>.html    templates of the theme's own blocks (optional)
parts/<id>.json       header and footer designs: { kind, name, document }
pages/<id>.json       ready pages: { name, description, slug, document, seo? }
sections/<id>.json    ready sections: { name, category, blocks }
```

Limits: 20 MB packed, 40 MB unpacked, 400 files, one file 5 MB (script and stylesheet 512 KB each, at most 8 of
each), paths `[a-z0-9._/-]`, no `..`, no leading `/`, no symlinks, no entry outside the list above (unknown files
are an error, so a package cannot smuggle a file onto a site's address). Allowed besides the list and never
served: `README.md`, `LICENSE`, `LICENSE.md` and `licenses/*.txt` at the root (fonts under the SIL Open Font
Licence must travel with their licence text).

### `theme.json`

```ts
interface ThemeManifest {
    api: 1;                                   // siteThemeApi; a server refuses a higher number
    id: string;                               // [a-z][a-z0-9-]{1,39}; the identity of the theme on a server
    name: string; version: string;            // semver; with package.json these must agree
    author: string; description: string; license?: string; homepage?: string; demo?: string;
    engine: string;                           // range of @qodalis/site-engine the theme was made for
    tokens: ThemeTokens;                      // the complete theme of the site builder spec, palette included
    schemes?: Array<{ id; name; tokens: Partial<ThemeTokens> }>;   // colour variations the site can pick
    fonts?: Array<{ family: string; file: string; weight: string; style: 'normal' | 'italic' }>;
    css?: string[];                           // in order, after the engine's stylesheet
    js?: string[];                            // in order, each linked with `defer`
    blockStyles?: Record<string, Array<{ id; name; className }>>;  // per catalogue block type
    blocks?: ThemeBlock[];                    // own block types
    parts?: string[]; pages?: string[]; sections?: string[];       // ids of the files above
    defaults?: { header?: string; footer?: string; home?: string }; // which part and page a new site gets
}

interface ThemeBlock {
    type: string;                             // `<theme id>:<name>`, so it can never collide with the catalogue
    name: string; category: string; icon?: string; description?: string;
    template: string;                         // blocks/<name>.html
    fields: FieldDefinition[];                // the catalogue's own field types, so the inspector, on-canvas
                                              // editing, data binding and translations work without new code
    container?: boolean;                      // takes child blocks
}
```

### Own blocks: the template language

Deliberately small and logic-free, rendered by the engine in the browser and in Node with one implementation:

- `{{field}}` escaped text; `{{md field}}` Markdown through the engine's renderer; `{{link field}}` a checked
  link address; `{{media field}}` the address of a media item, `{{media field "alt"}}` its alt text;
  `{{asset "assets/x.svg"}}` the built address of a package file; `{{children}}` the child blocks.
- `{{#if field}}…{{else}}…{{/if}}`, `{{#each list}}…{{/each}}` with `{{@index}}`.
- No expressions, no helpers from the theme, no raw output.

The template is parsed as HTML when the theme is checked. Refused: `<script>`, `<style>`, `<iframe>`, `<object>`,
`<embed>`, `<base>`, `<meta>`, `<link>`, `<form>` (forms stay the builder's block), any `on*` attribute, `style`
attributes, `javascript:` and `data:` addresses outside `img`. Allowed: any other element, `class`, `id`,
`data-*`, `aria-*`, `role`. Scripts attach behaviour through `data-*` attributes. The engine adds the editor's
markers (`data-block-id`, `data-qs-field`) to the root and to elements that hold exactly one text field, so
on-canvas editing works for own blocks.

A document that uses a block type no installed theme of the site provides stays valid: the editor shows a
placeholder ("Block from theme X") and the built page leaves it out, with a publish warning.

### CSS

Checked, not sandboxed: no `@import`, `url()` only to a path inside the package (rewritten to the hashed built
address) or a `data:` image, no `expression`, no `behavior`. Theme CSS is appended to the site stylesheet after
the engine's rules, so it can restyle anything. Block styles are plain classes: choosing "Hero: split" puts
`className` on the block's root. `StyleSet` stays enumerated.

### Scripts

Classic scripts only, linked as `<script src defer>` from the built address `/assets/theme.<hash>.js`. No inline
script, anywhere. A theme with scripts is flagged `hasScripts` on every listing.

## Safety of theme scripts

A site with a path prefix shares its origin with the Console and the API, so a script there could act as the
signed-in administrator. Therefore every HTML response of a site whose active version links a theme script is
sent with:

```
Content-Security-Policy: default-src 'none'; script-src <origin>/<prefix>/assets/; style-src <origin>/<prefix>/assets/;
  img-src 'self' data: https:; font-src <origin>; connect-src <origin>/api/qd/site/public/; media-src 'self' https:;
  form-action 'self'; frame-ancestors 'self'; base-uri 'none';
  sandbox allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox allow-top-navigation-by-user-activation
```

`sandbox` without `allow-same-origin` gives the page an origin of its own: its scripts cannot read the Console's
storage or cookies, and a request to the API arrives without the person's session. What the theme loses: cookies,
`localStorage`, service workers. What the servers add: `Access-Control-Allow-Origin: *` on a site's fonts, assets
and anonymous public routes (they carry no credentials). Sites without theme scripts keep today's headers,
`script-src 'none'` included. Origins are written out because `'self'` is unreliable in a sandboxed page.

Spike, 2026-12-30, Chromium (a local server with exactly these headers): the sandboxed page loaded its
stylesheet, its font (with `Access-Control-Allow-Origin: *`) and its script; an inline script did not run; the
script's origin was `null`; reading `localStorage` (where the Console keeps `qd_admin_token`) and
`document.cookie` threw `SecurityError`; a request to a private route was blocked; a request to a public route
with `Access-Control-Allow-Origin: *` worked; the builder-style form post and a link worked. Firefox and Safari
are not tried yet and must be before release.

Still to be proven in Firefox and Safari: the sandboxed page loads its stylesheet, fonts
and script, submits a builder form, follows links, and cannot read `localStorage` of the Console.
If a browser fails it, scripts are served only on a host that does not serve the Console, and the Address screen
says so.

Further rules:

- Installing or uploading a theme needs the new permission `site:themes`. The dialog of a theme with scripts
  says in plain words that it runs its own scripts on the site's pages and names the files.
- Server option `themeScripts: 'allow' | 'official' | 'deny'` (default `allow`). `official` accepts scripts only
  from themes whose package integrity the Plugin store vouches for and whose publisher is verified; `deny`
  installs such themes without their scripts and says so.
- The Console's preview and the builder's canvas run theme scripts only inside the existing sandboxed frame.
- Python and .NET check built files by form. Their rule "no `<script`" becomes: only
  `<script src="<prefix>/assets/theme.<hash>.js" defer></script>` where the hash is a script of the theme the
  version was built with.

## Blocks from other plugins

Asked by the user (2026-12-30): any plugin can add blocks and builder components through the kit, and those
blocks may run JavaScript for visitors. A store plugin brings a product grid and a cart button, a calendar plugin
a booking widget, without the site plugin knowing them.

It is the theme mechanism without the look: a **block pack** is `{ id, name, blocks: ThemeBlock[], css?, js?,
files }`, the same block format, template language and checks as a theme's own blocks. Block types are
`<plugin id>:<name>`.

- **Server side.** The site plugin publishes the service `site.blocks` (as `server.hosts` is published):
  `register(pack)` and `unregister(id)`. A server plugin calls it when it loads (Node `services.get('site.blocks')`,
  the same in Python and .NET; optional dependency, so the plugin works without the site plugin). Packs are held
  in memory, not in the database: they live and die with their plugin. `GET /block-packs` lists them for the
  Console, `GET /block-packs/{id}/files/{path}` serves their files to the preview. A pack may also name data
  sources of its plugin (the phase 3 source contract), so its blocks bind to the plugin's data like any other.
- **Kit side (`@qodalis/console-kit`).** `registerSiteBuilderExtension({ id, fieldEditors?, blockPreviews?,
  inspectorPanels? })` lets a plugin's Console page add React components to the builder: an editor for a field
  type of its own (`type: '<plugin id>:<name>'`, e.g. a product picker), a richer canvas preview for a block, a
  panel in the inspector. The site module looks extensions up through the kit's registry; without one, the
  block's fields get the standard editors. The kit also exports the types of the pack format.
- **Engine.** `SiteBundle.packs` next to `theme`; the catalogue the editor shows is the engine's blocks, the
  theme's and every registered pack's ("From plugins" group in the palette, grouped by plugin). A page that uses
  a pack's block gets the pack's CSS in the site stylesheet and its scripts linked, and only those pages do.
- **Removed plugin.** Its blocks become placeholders in the editor and are left out of the built page with a
  publish warning, like blocks of a theme that is gone.
- **Scripts and trust.** A server plugin already runs with the server's full rights, so its scripts are trusted
  and a page that has only plugin scripts is served **without** the sandbox (cookies and `localStorage` work: a
  cart needs them), with `script-src` limited to the site's assets and `connect-src` to the public routes the
  pack declares (`publicRoutes: ['/api/qd/store/public/']`). A page that also has scripts of an uploaded theme
  is sandboxed, as above; a pack whose block says `needsStorage: true` then gives a publish warning that names
  the block and the theme. A server may mark an installed theme as trusted (`site:admin`), which lifts the
  sandbox for it: the person vouches for its scripts as they would for a plugin.
- **Permissions.** Registering needs none (it is server code). Using a pack's block in a page is `site:edit`.

## Site flows (optional)

Asked by the user (2026-12-30): a site can have flows. The flows plugin stays an optional dependency of the site
plugin: without it nothing below is shown and nothing fails.

- **Events as triggers.** The site plugin declares its events in the event catalogue with their data, so the
  flow editor offers them with fields to pick: `site:form-submitted` (`siteId`, `formId`, `formName`,
  `submissionId`, `data`, `pagePath`), `site:published`, `site:page-saved`, `site:page-published`,
  `site:theme-applied`, `site:address-changed`, and with managed data `site:data-changed` (`collection`, `rowId`,
  `action`). Every event carries `siteId` and `siteName`, so a flow filters on its site.
- **Steps.** Registered with the flows plugin's step registry when it is present: `site.publish` (a site, or
  chosen pages), `site.page.unpublish`, `site.rebuild`, `site.submission.mark` (read, spam), and with managed
  data `site.data.add`, `site.data.update`, `site.data.remove`, `site.data.find`. Each checks the permission of
  the run's identity, as other plugin steps do.
- **Flows of a site.** A flow belongs to a site through a generic `scope` on the flow definition
  (`{ plugin: 'site', id: '<site id>' }`; added to the flows plugin for every plugin to use, listed and filtered
  by `GET /flows?scope=site:<id>`). The site workspace gets a **Flows** entry under Publishing: the site's flows
  with their state, last run and a link into the flow editor, and **New flow** from starters ("Email me every
  form submission", "Save submissions to a collection", "Publish every night at 02:00", "Ask for approval before
  publishing", "Tell the team channel when the site is published"). A starter creates a normal flow with the
  trigger's filter set to this site; deleting a site disables its flows and says so.
- **Forms.** The form editor shows "When someone submits this form" with the flows that react to it and
  **Add a flow** (the first starter with `formId` filled in). The visitor's answer never waits for a flow.
- **Actions for visitors (second step).** A site can name actions (`id`, a flow, an input schema, a success
  message, a rate limit). `POST /api/qd/site/public/sites/{id}/actions/{actionId}` starts the flow with the
  checked input, anonymously, under the site's run identity, and answers only "accepted". A button block and
  plugin or theme scripts can call it. Nothing a flow returns is sent to the visitor in the first release.
- **Approval before publishing (second step).** Site setting `publishMode: 'approval'` with a flow: Publish
  starts the flow, which holds a task for a person (the flows plugin's tasks) and ends in `site.publish`.

## Server (Node is the reference; rules go into `plugins/site/CHOICES.md`)

### Data

```
QdSiteThemes      Id, Version, Name, Author, Description, Source ('bundled'|'store'|'upload'|'export'),
                  Package (npm name, null), Integrity (sha512 of the packed file), Manifest (JSON), HasScripts,
                  Size, InstalledAt, InstalledBy                                  PK (Id)
QdSiteThemeFiles  ThemeId, Path, ContentType, Size, Hash (sha256), in the media storage    PK (ThemeId, Path)
QdSiteSites       + ThemeId (null = the built-in look), ThemeVersion, ThemeScheme
```

One version of a theme per server. Installing another version replaces it (an update); sites pick it up at their
next publish, and each site version records the theme id and version it was built with, so activating an older
site version still serves the old theme's files (they are part of the version's built files).

The site's `theme` column keeps holding the tokens in use. Applying a theme copies the theme's tokens into it;
the theme form edits the copy; "Reset to the theme" copies again.

The built-in look of today is the theme with id `base`: no files, cannot be removed, the eight presets become its
colour schemes. Existing sites are on `base` after the migration, unchanged.

### Admin API (`/api/v1/qd/site`)

| Route | Permission | |
|---|---|---|
| `GET /themes?page&size&q` | `site:read` | `{ items, total }`; item: id, name, version, author, description, source, hasScripts, cover address, `usedBy` (count of sites), `update` (version in the store, when newer) |
| `GET /themes/{id}` | `site:read` | the manifest, the file list, the sites using it |
| `GET /themes/{id}/files/{path}` | `site:read` | a file (screenshots, assets for the preview); `nosniff`, CSP `default-src 'none'; sandbox` |
| `POST /themes/check` (multipart) | `site:themes` | validates a file without installing: `{ ok, manifest, errors, warnings, replaces? }` |
| `POST /themes/upload?replace=1` (multipart) | `site:themes` | installs; 409 `theme_exists` without `replace` when the id is installed; 409 `theme_newer` when replacing with a lower version unless `downgrade=1` |
| `POST /themes/install` `{ name, version? }` | `site:themes` | from the Plugin store: resolves, downloads the tarball, verifies the integrity the store answered, then as upload |
| `DELETE /themes/{id}` | `site:themes` | 409 `theme_in_use` with the sites; `base` and bundled themes: 409 `theme_builtin` |
| `GET /themes/{id}/download` | `site:themes` | the `.zip`, byte-identical content to what was installed |
| `POST /sites/{id}/theme` `{ themeId, scheme?, tokens: 'theme'|'keep', chrome: 'theme'|'keep', revision }` | `site:design` | applies (below) |
| `POST /sites/{id}/theme/export` `{ id, name, version, author, description, pages: [pageId], sections: [partId] }` | `site:design` + `site:themes` | builds a theme from the site and installs it with source `export`; download it like any other |
| `POST /sites` gains `themeId`, `pages: [theme page id]` | `site:admin` | a new site starts from a theme |

403 before 400, as everywhere in the plugin. Every changing route is audited (`site.theme.install`, `.update`,
`.remove`, `.apply`, `.export`) and raises the matching event.

### Applying a theme to a site

Inside the site's lock, in one transaction:

1. `ThemeId`, `ThemeVersion`, `ThemeScheme` are set; with `tokens: 'theme'` the tokens are copied (custom fonts
   the site uploaded stay).
2. With `chrome: 'theme'` the theme's default header and footer are added as new parts and become the site's
   default ones. The old parts stay in the library. They take the site's own menus (the header and footer menu
   of the site), never the demo menus.
3. Blocks keep their settings. A block style id the new theme does not have falls back to the block's default
   look. Own blocks of the old theme become placeholders.
4. Nothing is published. The answer lists what changed and the warnings; the site shows "unpublished changes".
   With `publishMode: 'auto'` the usual publish follows.

Ready pages and sections of a theme are offered where pages and sections are added ("From the theme"); adding
one copies its document, bringing its images into the site's files (folder `theme/<id>/`).

### Exporting a site as a theme

Tokens as edited, the site's uploaded fonts, the default header and footer parts, the chosen pages and shared
sections, the media they use (copied into `assets/`), and from the current theme its CSS, scripts, block styles
and own blocks (so the copy keeps working alone). Forms, menus' items, submissions, collections' rows, redirects
and addresses are not included: a theme is a look, not a backup. Links to pages that are not in the export
become `#`.

### Bundled themes

The three official themes are in the site plugin's package (copied at build time like the Console build) and
installed on start when missing or older than the bundled copy, with source `bundled`. A server without internet
has them; the Plugin store delivers their later versions.

## Engine (`@qodalis/site-engine`)

- `readThemePackage(files) → { manifest, errors, warnings }`, `validateTheme` grows into the package validator:
  manifest schema, every referenced file present, templates, CSS, parts/pages/sections validated as documents
  against the catalogue plus the theme's own blocks, contrast warnings, size limits.
- `SiteBundle` gains `theme?: { id, version, css: string[], js: Array<{ path, content }>, files, blocks,
  blockStyles }`. `buildSite` emits the theme CSS into the site stylesheet, scripts and referenced assets as
  hashed files, and the script tags. `renderPreview` does the same with addresses the Console gives it.
- `catalogFor(theme)` merges the theme's own blocks and block styles into the catalogue the editor shows.
- `BlockNode` gains `variant?: string` (a block style id).
- Command line: `site-engine theme check <folder|file>`, `theme pack <folder>`, `theme dev <folder>` (a local
  preview of every page, part, section and block of the theme with its demo content, reloading on change).
- Vectors for the three servers: valid and invalid packages (each refusal above), built-file form checks with
  script tags.

## Console (`modules/site`)

- **Themes** (new entry in the site module's navigation, next to Sites): a grid of cards with the cover, name,
  version, "Official"/"Uploaded"/"From this server" and a "Scripts" badge; tabs **Installed** and **Store**;
  **Upload theme** (drop a file, the check result with errors in plain words, then Install); card menu: Details,
  Download, Update, Remove. Paginated, search in the address.
- **Theme details**: screenshots, description, what it contains (pages, sections, header and footer designs, own
  blocks, colour schemes), the sites using it, **Use on a site**.
- **A site's Design screen**: the current theme with its cover and **Change theme**. Changing opens a full-screen
  preview of this site's own pages rendered with the candidate theme (desktop, tablet, phone), the two choices
  (colours and fonts: the theme's or keep mine; header and footer: the theme's or keep mine), then Apply. Below:
  colour scheme picker, the existing tokens form, **Reset to the theme**, **Download this site as a theme**.
- **New site**: step "Pick a theme" with the three covers, then "Pick the pages" from the theme's ready pages.
- **Builder**: the block inspector gets a **Style** picker with small previews when the theme has styles for the
  block; the block palette gets a "From the theme" group; "Add section" and "New page" offer the theme's ones.
- `site:themes` gates install, upload, remove, download and export.

## Plugin store (`plugins-store`) and the developer tool

- New kind `site-theme` (wire value as written; clients that send no `kind` keep getting only CLI plugins).
  Found by `qodalis.kind` or the keyword `qodalis-site-theme`. The indexer reads `theme.json` and the cover from
  the CDN and records: theme id, `api`, `engine`, `hasScripts`, screenshots, demo address, counts of pages,
  sections and blocks, and the tarball's `dist.integrity` and size.
- `GET /plugins?kind=site-theme&siteThemeApi=1`; `GET /resolve` answers the tarball address and integrity.
- Site: a **Themes** chip, cards with the cover, a theme page with the screenshot gallery, "Live demo",
  "Contains scripts" and the install hint ("Console → Site → Themes → Store").
- Review: a theme with scripts from a publisher that is not verified waits for a moderator before it is listed.
- `qd init --kind site-theme` scaffolds a theme folder (manifest, one block, one page, the check script);
  `qd publish` in a theme folder runs `theme check`, then publishes as for other kinds.

## The ten first themes

Asked by the user on 2026-12-30: the first release ships **ten** themes, each a complete example site, not three.

Sources in the `site-engine` repo under `themes/<id>`, published as `@qodalis/site-theme-<id>` at the shared
version. Each: light and dark tokens meeting AA, 3 colour schemes, a self-hosted font pair (SIL OFL, licence texts
under `licenses/`), 2 header and 2 footer designs, 6 ready pages with real-sounding copy for a made-up business,
about 12 sections, styles for the main blocks, 2 own blocks, one small script, own SVG pictures (no stock photos).
No two themes share a font pair, a palette or a layout idea: a person choosing must see ten different sites.

| Theme | For | Character | Own blocks |
|---|---|---|---|
| **Harbor** | studios, services, local business | calm, roomy, rounded, warm serif headings | opening hours, plan comparison |
| **Lumen** | software and product landing | dark-first, bold type, glow, dense feature grids | terminal, changelog |
| **Quill** | journal, magazine, writing | editorial serif, masthead, narrow measure, strong article page | contents list, margin note |
| **Atlas** | consulting, finance, law, B2B | sober, navy and stone, strict grid, numbers and case studies | key-figures band, case-study card |
| **Ember** | restaurant, café, bakery, bar | warm dark, large food pictures, handwritten accent | menu with prices and dietary marks, reservation strip |
| **Folio** | personal portfolio, freelancer, designer | oversized type, lots of white, project case studies | project cover with facts, experience timeline |
| **Market** | shop window, product catalogue, makers (no checkout) | bright, tidy product grids, price tags, badges | product card with variants, price list |
| **Summit** | conference, event, launch, course | loud colour, big dates, diagonal shapes | schedule by day and track, speaker card |
| **Verde** | clinic, wellness, care, local trades | soft green, friendly, rounded, very readable | service with duration and price, team member |
| **Manual** | documentation, help centre, handbook | quiet, dense, sidebar navigation, code-friendly | callout (note, tip, warning), step list |

Each is reviewed like the administration screens: every ready page in a real browser, light and dark, at 1440,
1024 and 390, before it is called done.

## Order of work

On `feature/site` in every repo, after site media on Files, one builder at a time:

1. Spike: the sandbox headers in three browsers (an hour, decides the fallback).
2. Engine: package format, validator, template language, build and preview, command line, vectors.
3. Node: tables, routes, apply, export, bundled themes, headers, the `site.blocks` service; `CHOICES.md`.
4. Console: Themes, details, change-theme preview, new-site steps, builder pickers; the kit's
   `registerSiteBuilderExtension` and one example pack (the content plugin: latest articles carousel).
5. The three themes, one after another, each with the browser review.
6. Plugin store kind and site; `qd init` / `qd publish`.
7. Site flows: events in the catalogue, steps, the `scope` on flows, the Flows entry and starters.
8. Python and .NET ports from `CHOICES.md` and the vectors.

## Left to the builder

File names inside the modules, the exact wording of errors (codes are fixed above), the parser used for
templates and CSS in the engine (no DOM dependency at runtime), how the Console draws block style previews.

## Calls made by the designer (not asked)

- The archive is `.zip` for people and the npm tarball for the store, one reader for both.
- Scripts are made safe by a browser sandbox on every address instead of being limited to separate hosts.
- No child themes, no in-Console theme code editor and no per-theme settings schema in the first release.
- An exported theme carries look and chosen pages, not the site's data.
- One installed version of a theme per server.
- Today's look becomes the built-in theme `base`; its presets become colour schemes.
- Scripts of server plugins' block packs are trusted and run unsandboxed; scripts of uploaded themes are
  sandboxed unless an administrator marks the theme as trusted.

## Rules after the security review of 2026-12-30

The first engine build of themes was reviewed by code reading (`wt-site/_reviews/engine-themes-review-2026-12-30.md`). The findings showed that checking a template as a string is not enough: a branch of `{{#if}}` could open an element that the other branch closed, a value could land inside an attribute, and an SVG file could carry script. These rules replace the looser wording above wherever they differ. A package that breaks one is refused by `theme check`, by the upload and by the store, with the file and line.

### Block templates

- `{{#if}}`, `{{#each}}` and their closers stand only in element content, never inside a tag or an attribute value. The body of each block is balanced on its own: every element opened in a branch is closed in the same branch.
- `{{children}}` and `{{md …}}` stand only in element content. `{{children}}` appears at most once in a template.
- No `<svg>` and no `<math>` in a block template. An icon is a package file shown with `<img src="{{asset …}}">`.
- An unbalanced element is an error, not a warning.
- An absolute `http(s)` address is allowed only in `<a href>`. `target` is `_blank` or `_self`. No `form*` attributes and no `ping`.
- Rendering has a work budget (nodes and expansions). A template that exceeds it fails the build with an error; it never hangs and never yields an empty page silently. A file over the size limit is an error too.

### SVG files of a package

Checked by an allow-list, not by looking for bad words:

- No `<style>`, no `style` attribute, no `<a>`, `<image>`, `<foreignObject>`, `<script>` or animation elements.
- No prefixed names except `xlink:href` and `xml:space`. `href` is only `#id`. `url()` is only `url(#id)`.
- No event attributes.

### Stylesheets

- Each stylesheet is balanced on its own (braces, parentheses, strings, comments).
- The processed CSS never contains `<`, so no value can close the `<style>` element it is placed in.
- The CSS of a block pack is sent only on pages that use a block of that pack.

### Built addresses and the script check

- Built files of a theme are `/assets/theme.<hash20>.<ext>`, those of a block pack `/assets/pack.<id>.<hash20>.<ext>` (20 hex characters of the SHA-256; two different files with one address fail the build).
- `checkBuiltScripts(html, allowedAddresses)` is one pass over the built page with ASCII case folding: every script element must load one of the allowed addresses, and no inline script, event attribute or `javascript:` address may exist. Its result does not depend on the order of the elements.
- `renderPreview` returns the Content-Security-Policy for the preview frame together with the page; the Console uses that value and does not write its own.

### How the servers send theme and pack files

Every file of a theme or a block pack, published or in a preview, is sent with `Content-Security-Policy: sandbox; default-src 'none'; style-src 'unsafe-inline'` and `X-Content-Type-Options: nosniff`. An SVG opened directly in a tab then runs nothing, even on the Console's origin.

### Other files of a package

A package may hold `README.md`, `LICENSE`, `LICENSE.md` and `licenses/*.txt` (text, at most 64 KB each), so font and picture licences travel with the theme. `theme pack` and `theme check` skip entries whose name starts with a dot, `node_modules` and `*.zip`.

### For the ports

Python and .NET do not run the engine, but they receive uploads. They implement the package checks (file list, sizes, manifest, the SVG allow-list, the template rules, the stylesheet balance) from the engine's vectors under `vectors/site-theme/`, and the headers above. The order of work comes from the engine fixer's report.

## Rules after the reviews of 2026-12-30 (round 2) and 2026-12-31 (round 3)

Two more reviews attacked the fixed engine (`wt-site/_reviews/engine-themes-rereview-2026-12-30.md`, `engine-review-3-2026-12-31.md`). Round 3 found nothing Critical or High. These rules add to the section above.

### Block templates

- A bare `<` in template text is refused (`bare_less_than`); the author writes `&lt;`. A raw `<` inside an attribute value is refused too, so `theme check` and the build agree (a `data:image/svg+xml` picture is percent-encoded).
- Character references are decoded before an address is checked, so `&#47;&#47;host` is read as `//host`.
- Attributes that carry an address are a closed list. An attribute the engine does not know as address-free is refused when its value can be an address (`attributionsrc`, `itemtype`, `itemid`, `ping`, and so on). `name` is refused on `img`, `form`, `embed`, `object` and `iframe`, and an `id` or `name` that is a property of `document` or `window` is refused, so markup cannot replace a DOM function that a pack's script calls.
- Content model. HTML closes some elements by itself, so string balance is not enough. `li` stands only inside a `ul`, `ol` or `menu` opened in the same template; `dt` and `dd` only inside a `dl` of the same template (`root_needs_parent`). `{{children}}` stands only inside flow containers (`div`, `section`, `article`, `aside`, `main`, `header`, `footer`, `nav`, `figure`), never inside `p`, `a`, `button`, `select`, `option`, `datalist`, `li`, `dt`, `dd`, a heading or a table part (`children_in_restricted_element`). The build checks the tree of every block's output a second time (`block_output_unsafe`), and that check accepts the inline SVG the engine itself writes for icons.
- `{{#if (eq field "value")}}` compares a text or choice field with a literal. Nothing else is callable.
- Field type `anchorRef` renders `#` plus `[a-z0-9-]{1,64}`, or `#`.
- A picture field has a sibling setting `<field>Alt`. An empty string means decorative; a missing one is the warning `missing_alt`. Hosts copy it to the media item when a theme is imported.

### Work budget

The budget is per page, with a total proportional to the number of pages, sized so the worst accepted theme costs under five seconds of CPU for a whole build. Hosts run `buildSite` off the request path.

### Stylesheets

- A stylesheet must end between rules (after a block's `}` or an at-rule's `;`); otherwise `css_unfinished`.
- The preview writes each stylesheet in its own `<style>` element, so one package can never swallow a rule of another.

### Preview

`renderPreviewDocument` returns `{ html, csp, sandbox }`. With scripts `sandbox` is `allow-scripts` and never `allow-same-origin`; the policy lists the exact script addresses and holds `form-action 'none'` and `base-uri 'none'`. Without scripts `sandbox` is empty. The frame is always a `srcdoc` frame. The servers make the preview self-sufficient (fonts and pictures inline, the script at a public immutable address) and cap it at 8 MB. A theme's script can read whatever its preview shows and can navigate its own frame, so a preview carries only the draft page and sample rows, never a token or data of another site. Setting `themeScripts` (`allow`, `official`, `deny`) decides whether a preview and a published site run a theme's script at all.

### Zip

The engine reads and writes packages itself (`@qodalis/site-engine/zip`, Node only): `readThemeZip` never throws and refuses trailing or prepended bytes, `..`, absolute paths, backslashes, links, nested zips, wrong checksums and sizes that lie. Duplicate names and upper-case names are refused one level up, by the package reader (`readThemePackage`), not by the zip reader.

### Addresses a theme may not take

A page or link of a package under a reserved prefix of the server (`/api`, `/ws`, the Console's prefix, `/assets`, a plugin's own paths) is refused at install and at apply with `reserved_address`. The engine does not know the host's prefixes; each server checks.

### Bundled themes

The ten themes ship inside the engine package (`@qodalis/site-engine/themes`: `listBundledThemes()`, `bundledThemeDir(id)`), not as packages of their own. A server packs them at build time (`scripts/pack-themes.js`) into a git-ignored folder and installs them on start. A bundled theme cannot be deleted (409 `theme_builtin`); a newer upload with the same id supersedes it, an older one is refused.

### Blocks that need another plugin

The kit component `PluginRequired` shows what a missing plugin would add and, for someone who may install plugins, a button that installs it. The Flows tab of a site is always shown and uses it when the flows plugin is absent; the form editor shows a one-line version.

## More flow steps and events from the site plugin (allowed by the user 2026-12-31)

The visitor's only real interaction with a site goes through flows, so the site plugin offers flows enough steps and events to build those interactions without code. All are registered only when the flows plugin is present, carry the site's permission checks, and are scoped to one site.

Steps (beside publish, unpublish page, rebuild, apply theme, mark submission read/spam):

| Step | Does |
|---|---|
| `site.submission.get` | reads a submission's values |
| `site.submission.set_status` | `new`, `approved`, `rejected`, `spam`, `done`; only `approved` ones appear in a public list of submissions when the form has moderation on |
| `site.submission.update` | sets fields a flow may write (declared on the form as "set by a flow", e.g. `estimate`, `reply`) |
| `site.submission.delete` | removes one |
| `site.page.create` | from a template or a theme page, as draft |
| `site.page.update` | title, address, SEO fields, and the fields of one block by id |
| `site.page.duplicate`, `site.page.delete` | |
| `site.block.set` | sets fields of a block on a page or a shared part (e.g. an announcement bar's text) |
| `site.menu.set_item` | adds, changes or removes a menu item |
| `site.media.add` | from a file of Files or a URL of an allowed host |
| `site.setting.set` | a named site text (see below) |
| `site.maintenance.set` | on or off with a message |
| `site.respond` | for a flow started by a button or a form: the message or page the visitor is shown, when the action is marked "wait for the flow" (limit 10 seconds, then the default message) |

Events (in the catalogue with their fields, so the flow editor shows pickers): `site:form-submitted`, `site:submission-status-changed`, `site:action-pressed`, `site:page-published`, `site:page-unpublished`, `site:site-published`, `site:publish-failed`, `site:theme-applied`, `site:media-added`, `site:page-not-found` (sampled, with the address and referrer, for "tell me about broken links").

Site texts: a small list of named values (`site.texts`, e.g. `announcement`, `opening_hours`) that any block field can show with a binding and a flow can change with `site.setting.set`; changing one republishes the pages that use it.

Forms gain two settings used by these steps: **moderation** (public lists show only approved submissions) and **fields set by a flow**.

## Themes from the Plugin store: rules after three reviews (2026-12-31)

Reviews: `wt-site/_reviews/store-themes-review-2026-12-31.md`, `…-review-2-…`, `…-review-3-…`. This section replaces what the "Plugin store" section above says about trust.

### The one trust rule

A theme's own JavaScript runs unsandboxed on visitors' pages only when one of these holds for the installed bytes:

1. **Store review.** The server reaches the store over https, the store answers `theme.scriptsReviewed === true` for the exact installed version, and the installed script files (every file the manifest names in `js` plus every file under `js/`) equal `theme.scripts` exactly, by path and sha256.
2. **Administrator.** An account with `site:admin` granted trust for exactly those bytes: the call is `POST /themes/{id}/trust {trusted, version, integrity}` and is refused with 409 `theme_changed` when the record under the lock differs.

Nothing else gives trust: not a verified publisher, not an earlier version's trust, not a client field. An administrator's "yes" follows equal script hashes across an update and is dropped (and audited) when they change; an administrator's "no" stays until an administrator changes it.

### What "reviewed" means on the store

- `scriptsReviewed` needs a moderator's approval of that version, for every publisher, the organisation's own included. A verified publisher's scripted version is listed at once with `scriptsReviewed: false`.
- The approval is refused until that moderator opened every part of every script file (served whole, in parts), and carries the `{path, sha256}` list shown; it is refused when the list differs.
- An approval is for bytes: it records the package integrity and the script hashes, is compared again whenever `scriptsReviewed` is read, and is cleared by flagging, unlisting, rejecting, unpublishing or other bytes under the same version.
- It counts only when the engine's own check validated the package (`validatedBy: 'engine'`).

### One reader for a package

The store and every server read an npm tarball through the same strict reader (`npm-tarball.ts`, copied byte for byte in Node, ported elsewhere) and must pass every case of `site-engine/vectors/npm-tarballs.json`. It accepts only what every tar reader reads the same way: POSIX `ustar` only, no GNU long names, an allow-list of pax keys, no links, names of printable ASCII only (bytes 0x20 to 0x7e, no backslash; checked as bytes before any decoding), no duplicates after ASCII case folding, no path under a file (in either order), a gzip stream parsed by hand member by member, nothing after the archive but up to 1024 zero bytes. No second reader may sit on any theme path. The file's header lists the numbered rules a port must copy; the limits are in "Rules after the port reviews" below.

### The periodic re-check

Each server re-asks the store about its installed store themes at start and every ten minutes:

| Answer | Effect |
|---|---|
| That version, listed, reviewed, same script hashes | trust kept; trust the store had withdrawn is given back |
| That version with `listed: false`, or not reviewed, or other hashes | store trust withdrawn at once |
| Not found, empty, unknown shape, another package | kept, `trust.unconfirmedSince` set; withdrawn after 7 days of only such answers |
| Network failure, 5xx, 429 | nothing changes |

Every transition is audited, and a write happens only if the record still has the version and integrity that were checked.

### Downloads and pictures

Downloads are https, follow at most three redirects each checked against the host allow-list, refuse IP literals and private ranges, connect to the address that was checked, and are refused when the process uses an environment proxy. Store pictures reach the Console through the server (`GET /themes/store/pictures`), which takes the address from the store's answer, applies the same guards and sends only PNG, JPEG, WebP or AVIF up to 2 MB.

### What the Console says

A store card and the install confirmation say what this server would do (`willTrustScripts`), not what the store says. A theme's details show one of: reviewed by the Plugin store, trusted by an administrator, an administrator said no, the store withdrew its review, sandboxed.

### Calls made by the designer (not asked)

- Every scripted version needs a moderator, with no exception for the organisation's own themes (told to the user 2026-12-31; an exception can be added).
- Seven days of unclear store answers before trust is withdrawn.
- A store on plain http never gives trust, a local one included.

## Rules after the port reviews (2026-12-31)

Found while porting the store themes to Python and .NET and reviewing both ports. They bind all three servers and the store.

### Limits of the package reader

Besides the size limits (files, bytes per file, total bytes, name length, inflated bytes), the reader refuses a package with more than 1600 entries of any kind (`too_many_entries`), a path deeper than 32 folders (`too_deep`) or more than 4 gzip members (`too_many_members`). The reason: a 409 KB package of 80,000 folders took 1.57 GB and 4.8 s on the first reader. Every limit can be lowered through `options`, never raised above the default by a caller on a theme path. The shared corpus (`site-engine/vectors/npm-tarballs.json`, 234 cases, some with `options`) is the contract: a reader that passes it and has no second code path is conformant. A port that writes its own inflate must cross-check it against the platform's decoder on generated inputs.

The engine's zip reader follows the same name rule (bytes checked before decoding) and refuses `duplicate_path` and `path_conflict`.

### The trust record

`theme.trust` carries only fields that are set, never `null`:

| Case | Record |
|---|---|
| Installed, not trusted | `{publisher?, verified, storeReviewed}` |
| Trusted through the store | the above plus `givenBy: "store"`, `at` |
| The store withdrew | `givenBy: "store"`, `withdrawnAt`, `storeReviewed: false`, `at` |
| An administrator decided | `givenBy: "admin"`, `by?`, `at` |

Plus `scripts` (the hashes the decision is bound to) and `unconfirmedSince`. `storeReviewed` is what the store answered, never this server's decision; `givenBy` is absent until someone gave trust. `installedBy` and `installedAt` sit on the theme, not in the record. A store list item says `willTrustScripts`: what this server would do on install.

A download has one deadline (60 s) across every redirect and the body, plus a timeout per read. One store install runs at a time.

### Block packs and plugin services

- A plugin registers blocks through a facade bound to it by the loader. A pack's id is the plugin's id or starts with `<id>-`, else `invalid_pack_id`; an id equal to a bundled theme's is refused (`pack_id_is_theme`), and those ids are reserved before any pack registers. The full `site` service is not handed to plugins.
- A plugin cannot replace a service of the host or of another plugin unless that service was declared `replaceable`; a plugin that tries does not load. The host's own `set` always takes the service over.
- A disabled pack's public route answers 404: the plugin that owns a pack applies `blocks.gate` to its public routes (to be said in the plugin kit docs).
- What a pack can do (outside calls, public routes, visitor scripts) is recorded when the plugin is discovered, and the Console shows it with words, not icons alone.
- Whether a block is used is decided by walking the block tree, never by searching the stored JSON for a substring.

### Addresses and origins

- The origin a page is built for comes from the request's Host only when it is one of the site's hosts (a plain host pattern, the port read from the header); otherwise from the site's `baseUrl`, else its first host. A raw Host header never reaches a header or the page.
- A port in a script or preset address is `[1-9]` and up to four more digits, at most 65535 (`invalid_src`, `invalid_preset_value`).
- The page policy (CSP) is sent on the 404 and 503 pages too.

### Maintenance

`site maintenance <site> [on|off] [--message] [--retry-after 1..86400]` (default 300). While on, pages answer the 503 page with `Retry-After`, and so do public form posts and action presses, before the body is read.

### Actions and flows

- A press is accepted only from an origin (scheme, host and port) of the site; https is always accepted for a site host. A press that finds no flow to run answers `flow_unavailable` and does not use the rate budget. The 303 after a press goes only to a live page of the site or its root.
- Removing an action switches off every flow it triggers, all or nothing.
- A flow step of the site plugin checks the caller's permission before any lookup, so an answer never tells whether something exists.
- Without `flows:read` an account sees a site's automations masked: `recipe: {id, params: {}, masked: true}` and the sentence without its values, read-only, with no link into Flows.

### Servers that cannot render

.NET and Python do not build pages. A change that needs a build (a text, a setting, a script, a menu) answers `{rebuilt: false, live: false, reason: "render_on_client"}`; the Console builds in the browser and uploads. The Console then treats the change as waiting: "Publish now" opens the publish dialog with the rebuild already chosen and the reason, and "Everything is published" is never shown while visitors see the old content.

### One migration step

Every schema change of this branch lives in the one unreleased step 7 of the site plugin on all three servers (the flows plugin's recipe column is flows step 13). No step is added until the branch is released.

### Parity

Every site operation is a server command on all three servers. The MCP tool set is smaller on purpose (22 tools); the rest is open (told to the user).
