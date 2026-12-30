# Setup wizard for plugins installed from the Plugin store

Status: design, 2026-12-30, corrected the same day after a builder's read of the code (section "Decided after the
builder check"). Issue: qodalis-console#131. All three servers (Node is the reference), the Console and
its kit, docs. Shared vectors: `2026-12-30-plugin-setup-vectors.json` (written with the Node implementation, copied
into each server's fixtures like the plugin dependencies vectors).

## Why

A plugin installed from the Plugin store installs and then sits unconfigured. The person has to know which settings
it needs (a connection, a secret, an API key), find its settings page, and for a server plugin restart twice: once to
load the plugin so its settings exist, once more after filling them in. Since 3.0.0 a plugin already states most of
what it needs (`required` settings, `connection` settings with a kind, `secret` settings, choices), so the Console can
ask for it in order, right after the install.

## Goals

1. After a store install of a plugin that needs setup, the Console opens a wizard for it: connections, secrets,
   settings, permissions, finish.
2. The wizard is **derived from the settings the plugin already declares** (`qodalis.config.entries`). Every plugin
   in the store today gets it without being republished.
3. An optional `qodalis.setup` block adds what settings cannot say: an intro and permissions to grant.
4. A server plugin needs **one restart**, not two: answers given before the plugin first loads are kept by the
   server and applied when it loads.
5. The wizard can be skipped. A plugin with unfinished setup shows that on the Plugins page and reopens the wizard
   from there.
6. A plugin with nothing to ask installs exactly as it does now.
7. One contract in the Node, Python and .NET servers, checked by shared vectors.

## Non-goals

- Plugins mounted from code. The host configures those in code; they keep the `needs-configuration` badge and the
  Configure link they have today.
- Author-defined step layouts, custom step components, or step order. Authors shape the wizard with the settings'
  existing `group`, `advanced` and `visibleWhen`.
- A wizard in the terminal (`admin plugins`). It keeps its "needs configuration" callout.
- Opening the wizard on its own for other administrators or on later visits. It opens once, for the person who
  installed, and by hand after that.
- **Console plugins.** They cannot declare `connection` or `secret` settings, and the Plugin store only accepts a
  required setting of theirs with a valid default, so they never have anything missing; their install dialog
  already shows their settings. A wizard for them would also need the Plugin store to index a new manifest block.
  This design covers **server plugins**; a Console plugin installed together with its server plugin gets the server
  plugin's wizard.
- Answers before the first load for plugins that load before the server's settings store and vault are ready (load
  order 20 or lower: `users-postgres`, `users`, `config-redis`). See "Early plugins".

## Anti-goals

- A second schema for settings. The wizard never asks for something that is not a declared setting or a declared
  permission.
- A secret value written anywhere outside the vault, including the answers kept before the first load.
- A wizard that blocks. Closing it, skipping it or losing the page must leave the plugin installed and the server
  in the state it has today (`needs-configuration` with a Configure link).

## Approaches

1. **Derive the steps from the declared settings, plus an optional `qodalis.setup` block** (chosen by the owner,
   2026-12-30). One source of truth, works for every published plugin, small manifest addition. Less author control
   over layout.
2. **An explicit steps contract** in the manifest. Full control, but it repeats the settings schema in a second
   place in three servers, the two drift, and existing plugins get nothing until republished.
3. **Console only**: reuse the Config form in a dialog after install, no server change. Rejected: it cannot remove
   the second restart, cannot keep "skipped" across browsers, and cannot grant permissions.

## The contract

### What makes a plugin "need setup"

A store plugin has setup when at least one is true:

- a declared setting is `required` and has an empty default (the rule `qodalis.config.needsConfiguration` already
  uses);
- a declared setting has type `connection` or `secret` (or is `sensitive`);
- its manifest has a `qodalis.setup` block with an `intro` or at least one permission.

Otherwise it has none: no wizard, no `setup` field anywhere, today's behaviour.

### `qodalis.setup` (optional, server plugin manifests)

```json
"qodalis": {
  "kind": "server",
  "config": { "entries": [ ... ] },
  "setup": {
    "intro": "Weather needs an Open-Meteo region and a cache connection.",
    "intros": { "ro": "..." },
    "docs": "https://example.com/weather/setup",
    "permissions": [
      { "name": "weather:read", "description": "See the weather page", "groups": ["users"] }
    ]
  }
}
```

- `intro`: one or two sentences shown at the top of the first step. `intros`: the same per language, like `titles`
  on a Console page. Plain text, at most 500 characters.
- `docs`: an `https` link shown as "Setup guide".
- `permissions`: permissions the plugin wants granted. `groups` are the groups preselected in the wizard; a group
  that does not exist on the server is dropped. At most 20 permissions. Ignored (the step is left out) when the
  server has no users plugin.
- Unknown fields are ignored. A malformed block is ignored as a whole and logged; it never fails an install.

The block lives only in the package manifest (not in the entry's `plugin` export): the server must read it before
the plugin has ever loaded.

### Where the manifest is, per platform

The wizard needs the declared settings and the `setup` block **before the plugin has loaded**, so they must be in
the package, not only in code:

| Platform | Where | Notes |
|---|---|---|
| Node | `qodalis` in `package.json` | exists since the store; `scripts/sync-plugin-config.ts` writes `config` |
| Python | `<import package>/qodalis.json` in the wheel (package data) | new |
| .NET | `qodalis.json` at the root of the `.nupkg` | new |

`qodalis.json` holds the same object as Node's `qodalis` block, limited to what the wizard reads (`order`,
`config.entries`, `config.needsConfiguration`, `setup`), with the same JSON names. Each server reads it at install
and from the installed package afterwards; a package without it has no setup, as today. It is generated from the
settings the plugin declares in code (a script per repository, with a test that fails when a file is behind), and
the Plugin store is not involved. At most 256 KiB; a malformed file is ignored and logged.

### The setup plan (derived on the server)

The server, not the Console, turns the manifest into a plan, so the three servers agree and the Console stays a
renderer. Steps, in this fixed order, each left out when it would be empty:

| Step id | Holds |
|---|---|
| `connections` | every visible setting of type `connection` |
| `secrets` | every visible setting of type `secret` (or `sensitive`) |
| `settings` | every other setting that is `required`, then the other non-`advanced` ones; `advanced` ones are in the same step, collapsed |
| `permissions` | the manifest's `setup.permissions` that the caller may grant (see Grants); left out without a users plugin |

A `finish` page always closes the wizard; it is not a step in the plan.

A setting belongs to exactly one step. `visibleWhen` is evaluated by the Console against the current answers, as on
the Config page; the plan lists every setting and the Console hides the ones not visible (and a step whose settings
are all hidden).

The vectors file holds manifests and the plan each must produce (step ids, keys per step, `hasSetup`).

### Setup state

Stored on the installed server plugin's record (`<dataDir>/server-plugins/installed.json`), field `setup`:

```ts
setup?: { state: 'pending' | 'skipped' | 'done'; at: string; by: string }
```

- Written as `pending` at install when the plugin has setup. Absent when it has none.
- `skipped` when the person skips or closes the wizard before finishing.
- `done` when the wizard's last step is submitted with no required setting missing. Never reverts.
- A plugin installed before this feature has no `setup` field and is treated as having none: no badge appears on
  existing installs after the upgrade. (Their `needs-configuration` badge is unchanged.)
- Updating a plugin keeps the field. If the new version adds a required setting, `needs-configuration` covers it as
  today; the wizard can be reopened from the card.

"First start" in the issue therefore means: the first time after install, for the person who installed. A server
restart in the middle changes nothing: the state and the kept answers are on disk.

### Answers given before the plugin loads (server plugins)

A server plugin's settings provider exists only after its first load. Answers submitted before that are kept and
applied at load:

- Non-secret answers go in `<dataDir>/server-plugins/setup-answers.json` (mode 0600, atomic write), keyed by plugin
  name, each answer under its manifest key.
- A secret answer typed as a value is written to the vault at once under the name `setup:<plugin id>:<key>` with
  `owner: <plugin id>` (only that plugin and the core read it; it is not a shared secret); the file holds only that
  name. A secret answer that references a saved secret is kept as `{ secretRef }`. When the vault cannot be written
  (read-only copy), the save answers 409 `vault-read-only` and nothing of that step is kept.
- **Mapping to sections.** The manifest is a flat list with no section, and a plugin's provider id is not always
  its plugin id. So a kept answer applies to whichever `context.settings(...)` call of that plugin declares its key,
  in any section and under any provider id. A key declared in two sections is ambiguous and dropped. Keys no call
  claimed are dropped when the plugin's load ends (not at the first call). Every drop is logged.
- **Applying.** Inside `context.settings(...)`, between `provider.ready()` and returning the provider (nothing reads
  a value before that), the loader writes the kept answers for that call's keys through `QdConfigService.update`
  with a system context, which is where the Config page's validation, secret handling and audit live (the
  provider's own `update()` validates nothing). A choice provider the plugin registers later does not exist yet at
  that moment: such an answer was already checked against the manifest at save and is written without the choices
  check. A `setup:` secret is moved: its value is written as the setting's value (which makes the usual managed
  `config:` secret) and the `setup:` secret is deleted.
- An answer rejected at load is dropped and logged, the rest are applied; the plugin then loads or reports
  `needs-configuration` exactly as it would have. The wizard shows the key as missing when reopened.
- Applied answers are removed from the file as they are written; the plugin's entry is removed when its load ends.
- Uninstalling a plugin deletes its kept answers and any `setup:<id>:*` secrets.

Once the plugin has loaded, the same endpoint writes through `QdConfigService.update` to the provider the record
names; nothing is kept.

### Early plugins

A plugin whose load order is 20 or lower loads before the settings store and the vault are settled: a write during
its load can be lost when its provider is moved to the store, and a secret would be stored as plain text. For these
the server keeps no answers before the first load: the setup view has `preload: false`, the wizard's first page says
the plugin has to load once before it can be set up and offers "Restart server", and after the restart the wizard is
reopened from the card and writes through the loaded provider (two restarts, as today). The threshold is the one
the loader already uses, not a new constant.

### Validation before load

The server validates a submitted answer against the manifest entry: type, `validation` (min, max, pattern, options,
required), and that a `connection` value is empty, `none` (only when `optional`) or an existing connection of the
kind. Errors come back as the existing 400 `ConfigValidationError` shape (per-key messages), so the Console puts
them under the fields with the code it already has.

### Routes

Same on the three servers, under `/api/v1/qd/server/marketplace`, permission `plugins:install` (as with a Console
plugin's settings at install, `config:write` is not asked for as well).

| Route | Purpose |
|---|---|
| `GET /installed/{name}/setup` | the plan and current state |
| `PUT /installed/{name}/setup` | save answers and grants; `{ finish: true }` marks it done |
| `POST /installed/{name}/setup/skip` | mark it skipped |

`GET` answers 404 `no-setup` for a plugin without setup.

```ts
interface PluginSetupView {
    name: string; title: string;
    state: 'pending' | 'skipped' | 'done';
    intro?: string;            // already picked for the request's language
    docs?: string;
    steps: { id: 'connections' | 'secrets' | 'settings' | 'permissions'; keys: string[] }[];
    entries: ConfigEntryView[]; // the existing entry view: value, isSet, secretRef, resolved, required, choices...
    missing: string[];          // required keys with no value yet
    permissions?: { name: string; description?: string; groups: string[]; suggested: string[] }[];
    groups?: { name: string; description?: string }[];  // groups that can be chosen
    applied: boolean;           // false: answers are kept until the plugin loads
    preload: boolean;           // false: an early plugin that has not loaded yet; no answers are taken
    restartRequired: boolean;
}

interface PluginSetupSave {
    values?: Record<string, unknown | { secretRef: string } | null>;
    grants?: Record<string, string[]>;   // permission -> group names it should be granted to
    finish?: boolean;
}
```

- `entries` reuses the server's existing config entry view, so `ConfigInput` renders it unchanged. Before load,
  values come from the kept answers over the manifest defaults; a secret is only ever `isSet`.
- `PUT` is partial: each step saves its own keys. With `finish: true` and nothing missing the state becomes `done`;
  with something missing it answers 400 listing the keys.
- **Grants.** Only permissions named in the manifest's `setup.permissions` are accepted. They go through the users
  plugin's group service as the caller, so its rules hold unchanged: the caller needs `groups:update` and must hold
  each permission granted, and the `admin` group cannot be changed. The view therefore lists only the permissions
  the caller holds and the groups other than `admin`; without `groups:update` the step is left out. The group
  service replaces a group's list, so a grant reads the group and adds to it; a permission is only added, never
  removed. A permission need not be in the catalog yet (the plugin has not loaded): the group service checks only
  its format.
- Every save writes the audit event `server.plugin.setup` (keys changed, never values).

Existing responses gain `setup?: 'pending' | 'skipped' | 'done'`: the install result (`ServerPluginChangeResult`)
and `InstalledServerPlugin`.

## The Console

### The wizard

`PluginSetupWizard` in the app (`src/pages/plugins/setup/`), one `Modal size="lg"` with the stepper, built on the
shared form components (`useForm`, `SubmitButton`), so Next and Finish are disabled while the step is invalid.

```
┌ Set up Weather ───────────────────────────────────────────── ✕ ┐
│ ● Connections   ○ Secrets   ○ Settings   ○ Permissions          │
│                                                                 │
│ Weather needs an Open-Meteo region and a cache connection.      │
│ Setup guide ↗                                                   │
│                                                                 │
│ Cache connection *                                              │
│ [ Default (redis-main)                                    ▾ ]   │
│   Default (redis-main) · redis-eu · New connection…             │
│                                                                 │
│ [ Skip setup ]                              [ Back ]  [ Next ]  │
└─────────────────────────────────────────────────────────────────┘
```

- **Connections**: `ConnectionSelect` per setting. A setting that is not required starts on the default (empty
  value). A **required** one follows the product's rule for `needs-configuration` (`missingRequired()`: an empty
  required value is missing for every type): the server's default of the kind is preselected **by name**, so it is
  sent as an explicit answer; with no default the field is empty, Next is disabled, and "New connection…" opens the
  shared `ConnectionDialog`. `none` is a value where the setting is `optional`.
- **Secrets**: `SecretInput` per setting: type a value, or use a saved secret. The picker gains "New secret…",
  which opens a small create dialog (name, value) in the kit, so a shared secret can be made without leaving the
  wizard. The full `SecretWizard` stays on the Secrets page.
- **Settings**: `ConfigInput` per setting, grouped with `layoutEntries` as on the Config page; advanced settings
  behind "Show advanced".
- **Permissions**: one row per permission (name, description) with a multi-select of groups, the suggested ones
  preselected.
- **Finish**: what was set, what is still missing (none, if it got here through Finish), and for a server plugin
  the existing `RestartNotice` with "Restart server". After the restart the Plugins page shows it loaded.
- Next saves the step (`PUT` with that step's keys). Server errors land under the fields. Back never loses answers.
- "Skip setup", the close button and Escape all call `skip` when the state is still `pending`, then close.
- `StepList` is exported from the kit (it is private to the connections folder today) and used here.

### Where it opens

- After a store install whose result has `setup: 'pending'`: the install dialog closes and the wizard opens. This
  replaces the current jump to the Config page for a server plugin that reports `needs-configuration`.
- When a Console plugin is installed together with its server plugin ("also install the server plugin"), the
  server plugin's wizard opens after both installs.
- From the Plugins page: a store server plugin whose `setup` is `pending` or `skipped` shows a "Setup not finished"
  badge and a **Continue setup** button on its card and on its details page. With `done` nothing is shown.
- The existing `needs-configuration` hint stays; when the plugin also has unfinished setup, its Configure button
  becomes Continue setup.

### Text

New keys in `src/i18n/messages/plugins.ts` (area `plugins`, prefix `setup.`), in all 11 languages; kit strings in
the kit's messages. "Plugin store", never "marketplace" or "dashboard".

## Servers

Node first, then Python and .NET as ports with the vectors:

- abstractions: `QdPluginSetupManifest` on the server plugin manifest; `pluginSetupPlan(manifest,
  options)` (pure: the function the vectors test); `setup` on the record types.
- server-plugins loader: apply kept answers inside `context.settings(...)`.
- admin plugin: `PluginSetupService` (plan, state, kept answers, grants), the three routes, `setup` on the install
  results and lists, cleanup on uninstall, audit events.
- upgrade: nothing to migrate (new optional fields, one new file).

## Example and docs

- The `weather` plugin (all three servers) gets a `qodalis.setup` block with an intro and one permission, as the
  worked example of the block; `cache-redis` (a `connection` setting) is the worked example of a derived wizard.
  Both are used in the local run.
- Docs: a "Setup wizard" section in the plugin author guide of the Console site and in `web-cli/docs/ai` (the
  manifest block, what makes a plugin need setup), then `npm run sync-docs` in mcp-cli. `qd init --kind server`
  templates are not changed.
- Each server's `CHANGELOG.md` and the Console's.

## Release

One version for everything (3.2.0, a feature release). Order: Console and kit to npm first, then the servers with
the admin plugin's Console pin raised. Work on one `feature/plugin-setup-wizard` branch per repo, off `develop`,
after 3.1.1 is out.

## Testing

- Vectors for the plan in each server; unit tests for kept answers (apply at load, secret moved to a managed
  secret, rejected answer dropped, cleanup on uninstall), state transitions, grants (only declared permissions,
  needs `groups:update`), validation errors.
- Console: Vitest for the wizard (steps left out when empty, Next disabled while invalid, server errors under
  fields, skip on close, restart notice), for the install flows opening it, and for the cards' badge and button.
- A local run on the Node demo server with the weather plugin installed from a local store, before any PR.

## Left to the builder

- File layout inside each server's admin plugin, and names of private helpers.
- Whether the kept answers share `installed.json`'s lock or get their own.
- The exact wording of the new strings and their translations.
- How the loader skips the choices check for a provider that is not registered yet.

## Decided after the builder check

A builder read the first version against server-node and the Console. What changed, all decided by the author of
this text (the owner chose only approach 1):

1. Console plugins are out (nothing of theirs is ever missing, and the Plugin store would have to change).
2. "Required" counts only with an empty default.
3. Kept answers are matched to sections by key, not by a section in the manifest.
4. Kept answers are applied through `QdConfigService.update`, not the provider.
5. Early plugins (order 20 or lower) take no answers before their first load.
6. Grants follow the users plugin's existing rules; the wizard offers only what the caller may grant.
7. A kept secret is owned by the plugin, and a read-only vault is an error of the save.
8. Corrected: a Console plugin install never rejected a missing required setting.
9. `missing` in the view is the provider's own rule (`missingRequired()`), so a finished wizard never leaves a
   plugin that loads as `needs-configuration`. The first build let an empty required connection through.
10. `PUT` and skip answer with the fresh view; a refused finish is 400 `setup-incomplete` with `missing`.
11. Python and .NET plugins declared their settings only in code, so the two ports had nothing to read before the
    first load. They get `qodalis.json` inside the package (section "Where the manifest is, per platform").
12. Groups the host application manages (the users plugin's read-only groups mode): the wizard has no permissions
    step, as without `groups:update`, and a `PUT` that carries grants answers 501 `Groups are managed by the host
    application` before anything is saved. Found in the review of the Python port; Node wrote past the group
    routes' own refusal.
13. An unreadable `qodalis.json` in a Python or .NET package (corrupt entry, larger than 256 KiB counted on the
    bytes read, malformed JSON) is logged and ignored: the install succeeds and the plugin has no wizard.
