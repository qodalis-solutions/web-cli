## Connections, secrets and choices

### Connections: what they are and how a person adds one (all servers)

A connection is a named, typed way for the server to reach a database or another service, kept once on the server and picked by name by every plugin that needs it.

- Where: the Qodalis Console, System page, **Connections** tab (permission `connections:read` to see, `connections:write` to change). The same list is the `connections` server command and the REST API. Written against the Node server; Python and .NET follow the same routes, JSON and commands.
- A connection has a **name** (letters, digits, `_`, `.`, `-`, at most 64 characters, unique across all types, never changeable, never `none` or `default`), a **type**, a **kind** (the type's family: `sql`, `redis`, `mongodb`, `elasticsearch`, `rabbitmq`) and a few fields. Secret fields (passwords, API keys, connection strings of MongoDB) are kept in the secrets vault as managed secrets named `connection:<name>:<field>`; no answer of the API carries them.
- Types that ship: `postgres`, `mysql`, `mssql`, `sqlite` (kind `sql`), `mongodb`, `redis`, `elasticsearch`, `rabbitmq`. A type with a `connectionString` field (all but SQLite, MongoDB and Elasticsearch) treats it as an override: when set, the other fields are ignored and the string is handed to the driver as written. A URL pasted there with `user:password@` is split on save, so the credentials end in their own fields.
- **Add one** (Console): *New connection*, pick the type (cards grouped as Databases, Document & search, Cache & messaging, Other), fill the details or paste a connection string and choose *Fill the fields*, open *Advanced* for the rest, press **Test**, then *Create*. The first connection of a kind becomes the **default** of that kind; tick *Default <kind> connection* to make a later one the default. A type with no installed plugin that can open it is tested only by reaching the host: the dialog says "The host answers" and "This means only that the host answers: nothing logged in, because no installed plugin opens this type", and the test of a row in the list says "<name>: the host answers, but sign-in was not checked." The test result carries `level: "reachable"`, which tells that from a real test.
- **Default and none.** There is one default per kind, and none until the first connection of the kind exists. Deleting the default makes the oldest remaining connection of the kind the default. A default set in code cannot be changed in the Console ("Default set in code").
- **Use one**: a plugin's setting of type `connection` is a select. It offers **Default (name)** (or "Default: none yet"), **None** when the plugin allows it, every matching connection with its type and last test, and **New connection…** which opens the dialog and selects the result. An empty value means the default of the kind; `none` means no connection, and each plugin says what that is (in memory, its own file, or needs configuration).
- **Delete**: refused with the list of what uses it unless forced; a setting that is empty and only falls back to this connection as the default does not block the deletion. A connection declared in code or by a plugin is listed ("From code", "From a plugin") and can only be tested.
- Credentials go where the address says: when an update or a test changes the host, port, SSL/TLS or trust settings of a saved connection, its stored passwords are not reused and must be entered again.

```bash
# the server command (permissions as the routes)
connections types
connections add main --type postgres --set host=db.example.com --set database=app --set username=app --ask password --default
connections add cache --type redis --set host=cache.example.com --set tls=true --ask password
connections test main
connections list --kind sql
connections set main --set host=db2.example.com --ask password   # a changed host asks for the password again
connections default cache
connections rm cache --force
```

### Connections: the `connection` setting for plugin authors (Node)

A plugin that needs a database, Redis or a broker declares a setting of type `connection` and reads the resolved connection, instead of keeping a connection string of its own.

```typescript
import type { QdConfigSettingDefinition, QdPluginContext, QdPluginEntryResult } from '@qodalis/server-abstractions';

export const settings: QdConfigSettingDefinition[] = [
    {
        key: 'connection',
        label: 'Redis',
        description: 'The Redis connection (kind redis). Empty: the default Redis connection',
        type: 'connection',
        connection: { kind: 'redis', optional: true, noneLabel: 'None (the cache stays in memory)' },
        requiresRestart: true,
    },
];

export async function createPlugin(context: QdPluginContext): Promise<QdPluginEntryResult> {
    await context.settings({ title: 'My cache', description: 'A cache on Redis', settings });
    // context.connections is undefined on a server older than connections and for a plugin of load order 20 or less: keep a fallback
    const resolved = context.connections?.forSetting('connection');
    if (!resolved?.connectionString) {
        return context.needsConfiguration(['settings.connection: no Redis connection chosen']);
    }
    // resolved: { name, type, kind, settings, connectionString } with secrets resolved
}
```

- A `connection` setting also adds a step to the setup wizard of a plugin installed from the Plugin store: see "Setup wizard for Plugin store plugins (all servers)" in the server plugins guide.
- The definition: `type: 'connection'` and `connection: { kind?, types?, optional?, noneLabel?, legacy? }`. `kind` (or `types`) narrows what the picker offers and what a write accepts: the API refuses a name that does not exist or does not match.
- Stored value: a connection name; `''` is the default of `kind`; `none` is no connection (the picker offers it when `optional` is true, with `noneLabel` as its words). The config API's entry carries `resolved: { name, type, isDefault } | null`, so a form can show "Default (main)".
- Reading: `context.connections.forSetting(key)` gives the connection the setting names (the default of the kind when empty; nothing for `none`). `context.connections` also has `resolve(name?, { kind, types })`, `get`, `list`, `defaultOf(kind)`, `onChange(listener)` and `registerExternal(...)`.
- **SQL consumers** never open a `sql` connection from `connectionString` themselves: they ask the `databases` plugin (`databases.database(name)`), which returns the registered runner for a connection declared by code and opens a stored one on first use. A `sql` connection whose driver plugin is missing gives the usual "needs configuration" naming the missing plugin.
- React to a change with `context.connections.onChange((name, change) => …)` (`created`, `updated`, `deleted`, `default`; the event `connections:changed` carries no value). A setting marked `requiresRestart` is listed in the update answer (`restartNeeded`) and the Console says so.
- Order for a plugin that also reads an environment variable: the named connection, then the variable, then the default of the kind, then needs configuration.

### Connections: types, testers and connections declared in code (Node)

A plugin adds a connection type and a tester with the builder, and a host declares connections in code that the Console shows read-only.

```typescript
// a type: a form (fields as setting definitions) and the driver's connection string
builder.addConnectionType({
    id: 'nats',
    title: 'NATS',
    kind: 'nats',                                  // a new kind is a new string; one default per kind
    fields: [
        { key: 'host', label: 'Host', type: 'string', validation: { required: true }, endpoint: true },
        { key: 'port', label: 'Port', type: 'number', default: 4222, endpoint: true },
        { key: 'token', label: 'Token', type: 'secret' },
    ],
    compose: (s) => `nats://${String(s.host)}:${String(s.port)}`,
});

// what tries it: connect, ask the server's version, close; never put a credential in the message
builder.addConnectionTester('nats', async (resolved) => ({ ok: true, serverVersion: '2.10' }));

// a connection in code: read-only in the Console; default: true fixes the default of its kind
builder.addConnection('reporting', { type: 'postgres', settings: { host: 'db.example.com', database: 'reports', username: 'ro', password: { secretRef: 'prod/reporting-db#password' } }, default: true });
```

- Mark a field `endpoint: true` when it decides where the credentials are sent (host, port, region, address, TLS and trust settings). When it changes on a saved connection the stored secrets are not reused.
- A tester returns `{ ok, message?, serverVersion? }` (latency is added). Without a tester for the type the core only checks that the host answers and says so (`level: "reachable"`, "sign-in was not checked"). Tests take at most ten seconds, share a limit of 10 a minute per caller and the message goes through `scrubSecrets`. The result is kept as `lastTest`.
- A connection with `opaque: true` is a live object a host or plugin registered (a database of the `databases` plugin): no fields, no connection string, tested through its plugin. Creating a stored connection with the name of a code connection is refused (`exists`).
- Options in code under the old setting keys (`{ connectionString, dialect }` for a database, `{ url }` for `cache-redis`) keep working: the plugin turns them into a code connection and logs a deprecation warning once.

### Connections: what an upgrade does to plugins that kept their own connection (all servers)

On the first start with connections, every plugin that existed keeps using the storage it used before, and nothing is moved.

- The conversion runs **once for each plugin, when its settings attach**, and only if the loaded version declares the new settings (`connection: { legacy: … }`). A plugin version that does not know connections keeps its own settings, and what it registers is listed with origin `plugin`, read-only.
- A plugin's old connection string or URL becomes a connection named after the plugin (or after its `name` setting for a data explorer provider, `-2`, `-3` on a clash), its secret moved into the vault, the old setting cleared, and the plugin's `connection` setting holds that name. Identical strings of one type share one connection.
- Every plugin that existed ends with an **explicit value** in each connection setting: the name its old value became, an old explicit name kept, nothing when a code option gives the value, otherwise `none` (what it did before: memory, its own file, or needs configuration). `events-database` keeps its old default as the explicit name `main`.
- Connections created by the upgrade are created **without becoming the default**. When every plugin of that start has been upgraded, each kind that has stored connections and no default gets the first created one as its default. By then every existing plugin has an explicit value, so the default only serves plugins installed later and fresh servers, where an empty value means the default. For an administrator: **Default (name)** in a plugin's picker follows whatever connection is the default of the kind (change the default and the plugin follows), and **None** means no connection at all, so the plugin keeps doing what it did before. A plugin installed after the upgrade starts on **Default**.
- Whether the plugins of a start predate connections is decided once for the whole server (an `era` marker in the connection store). A failure leaves that plugin's old settings in place and the next start tries again. Back up the data folder first: a server older than this release cannot read settings that moved into the vault. The files to back up: `connections.json` (`QD_CONNECTIONS_FILE` or the createQdServer option `connections: { file }` moves it), `data-explorer/sources.json` (option `dataExplorerSources: { file }`), `secrets.json`, `secrets.key`, `secret-mounts.json` and `secrets-usage.json`; a shared settings store holds the same records itself.

### Connections: REST API (all servers)

Connections have a REST API under `/api/v1/qd/connections` that the Console, the `connections` command and scripts share.

| Route | Permission | Notes |
|---|---|---|
| `GET /types` | `connections:read` | descriptors with their fields; `testable` says a tester is registered; a field has `endpoint: true` when it is part of the address, and a form asks for the secret fields again when one changes |
| `GET /` | `connections:read` | paged `{ items, total }` (`page`, `size`, `q`, `kind`, `type`); each item carries `usedBy: { total, settings, sources }` |
| `GET /choices?kind=&types=` | `connections:read`, `config:read` or `data:admin` | `[{ name, type, kind, description?, isDefault, lastTest? }]` for pickers |
| `GET /{name}` | `connections:read` | the record and `usedBy` (settings and sources, with `requiresRestart`); `defaultInCode: true` when the default is fixed in code |
| `POST /` | `connections:write` | `{ name, type, description?, settings, default? }`, 201 |
| `PUT /{name}` | `connections:write` | `{ description?, settings, expectedVersion? }`; the answer carries `restartNeeded` |
| `DELETE /{name}?force=true` | `connections:write` | 409 `in_use` with `usedBy` unless forced |
| `PUT /{name}/default` | `connections:write` | 409 `default_in_code` when the host fixed it |
| `POST /{name}/test`, `POST /test` | `connections:write` | the second tests an unsaved `{ type, settings, name? }` |

- A secret field in `settings` takes text (stored in the vault), `{ "secretRef": "<shared secret name>" }` (a reference, needs the right to use that secret) or `null` (clear it). A field left out is unchanged. Answers show a secret field as `{ isSet, secretRef? }`.
- Errors are `{ error, code }`; `code` is `invalid` (400, with `fields`), `forbidden` (403, a missing permission), `not_found` (404), `exists`, `in_use`, `read_only_origin`, `default_in_code`, `version_conflict` (409), `rate_limited` (429) or `not_ready` (503, before the service started). A body with a key the request does not take is a 400, and so is a key given twice in the JSON (`invalid`, `fields.<key>: "given twice"`, nested as `settings.host`; the same on `/secrets` and `/data-explorer/admin/sources`). A body is read up to 1 MB (413 beyond). Audited: create, update, delete, default and test (name and actor only).

```bash
curl -s -X POST http://localhost:8047/api/v1/qd/connections -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"name":"main","type":"postgres","settings":{"host":"db.example.com","database":"app","username":"app","password":"pw-demo-1"},"default":true}'
```

### Data explorer sources on connections (all servers)

A data explorer source is a stored record that points at a connection, so one provider plugin serves many sources and sources are added, changed and removed while the server runs.

- A provider plugin (`data-explorer-postgres`, `-mysql`, `-mssql`, `-sql` for SQLite, `-mongo`, `-redis`, `-elasticsearch`) no longer has settings: it registers a **source type** and a connection tester. A source is `{ name, description, type, connection, readOnly (default true), timeoutMs (30000), maxRows (1000), masking, maskColumns, dropColumns, allowedObjects, requiredPermissions, exportPermissions, audit }`. Several sources may share a connection (one read-only with masking, one for administrators). `connection` is a name, never empty.
- In the Console, the Data Explorer page's source picker ends with **Add data source…** and **Manage sources…** (both need `data:admin`). The dialog picks or creates the connection, then name, description, the source type (only when several fit), read-only, rows at most, timeout, and a "Limits and protection" group. Manage sources lists stored and code sources with their state (`ready` or `error` with a message) and edits or deletes the stored ones.
- A source that cannot be opened (missing connection, missing provider plugin, unreadable secret) stays in the list with `state: "error"` and a message that holds no credential, and is not offered for queries. Create, update, delete and a change of the connection apply at once, without a restart; open tabs and saved queries of a deleted source keep their text and ask for another source.
- Sources declared in code (`builder.addDataExplorerProvider(provider, options)`) are unchanged and read-only in the Console (`origin: "code"`).
- Routes under `/api/qd/data-explorer` (the prefix keeps needing `data:query`; managing needs `data:admin`): `GET /source-types`, `GET|POST /admin/sources`, `GET|PUT|DELETE /admin/sources/{name}` (`PUT` needs `expectedVersion`, an update names only what it changes, the name cannot change, a code source answers 409 `read_only_origin`), `POST /admin/sources/test` (`{ connection, type? }`). Before the source manager has started every admin route answers 503 `not_ready`. `GET /sources` is unchanged and each item gains `type` and `origin`.
- Terminal: `data sources list`, `data sources types`, `data sources add <name> --connection <name> [--type] [--description] [--read-write] [--max-rows] [--timeout]`, `data sources set <name> …` (only the options given change), `data sources rm <name>`.

```bash
data sources add billing --connection main --max-rows 500
data sources set billing --read-write
```

### Data explorer: writing a source type (Node)

A provider plugin for a new kind of data registers a source type that builds a provider on a resolved connection.

```typescript
import { DataExplorerLanguage, DataExplorerOutputFormat, dataExplorerConnectionTester, type QdPluginContext, type QdPluginEntryResult, type DataExplorerSourceType } from '@qodalis/server-abstractions';

export const sourceType: DataExplorerSourceType = {
    type: 'postgres',
    title: 'PostgreSQL',
    connectionTypes: ['postgres'],            // which connections it can open
    language: DataExplorerLanguage.Sql,
    dialect: 'postgres',
    kind: 'relational',
    defaultOutputFormat: DataExplorerOutputFormat.Table,
    create: (connection, source) => new PostgresDataExplorerProvider({ connectionString: connection.connectionString! }),
    check: async (provider) => ({ serverVersion: '16' }),   // the cheapest check that the source answers
};

export async function createPlugin(context: QdPluginContext): Promise<QdPluginEntryResult> {
    context.builder.addDataExplorerSourceType?.(sourceType);
    context.builder.addConnectionTester?.('postgres', dataExplorerConnectionTester(sourceType));
    await context.settings({ title: 'Data explorer: PostgreSQL', description: 'A PostgreSQL source type', settings: [] });
}
```

- `create` receives the resolved connection (secrets resolved, `connectionString` composed) and the source record, and returns an `IDataExplorerProvider`; it opens nothing until used. A provider implements `disposeAsync()` to close pools and clients, which the registry calls when a source is replaced or removed.
- Without `connectionString` on the connection (a live object) throw an error that says what is missing; the source then shows `error`.
- `legacySource` on the plugin's `context.settings` converts the settings of an earlier version of the plugin (one source) into a connection and a stored source once.

### Choice providers: settings that pick from a list (Node)

A setting whose value names something that exists on the server is a select fed by a choice provider, so a person picks instead of typing.

```typescript
builder.addChoiceProvider(
    'billing.plans',
    async ({ q, params, caller }) => plans.filter((p) => !q || p.id.includes(q)).map((p) => ({ value: p.id, label: p.title, description: p.note, group: p.group, badge: p.tag })),
    { permission: 'billing:read' },   // without it the caller gets an empty list, so a form degrades to free text
);

export const settings: QdConfigSettingDefinition[] = [
    { key: 'plan', label: 'Plan', type: 'string', choices: { provider: 'billing.plans', params: { group: 'team' }, allowCustom: false } },
    { key: 'hosts', label: 'Hosts', type: 'string[]', choices: { provider: 'docker.hosts' } },
];
```

- A choice is `{ value, label?, description?, group?, badge?, disabled? }`. An answer holds at most **50** options and the `total` that matched; `q` filters on `value` and `label`. A provider answers for the caller (`request.caller`): a list never shows what the caller may not see or grant.
- `choices: { provider, params?, allowCustom? }` works on `string` (one) and `string[]` (several). On write the server checks each value against the provider unless `allowCustom` (suggestions only: patterns and names that do not exist yet stay possible). A provider whose answer is cut by `q` should pass `has(value, request)` in its options, which says whether it offers exactly that value.
- `addChoiceProvider(id, provider, { permission?, has?, replace? })`; an id is lower case letters, digits, `_`, `-`, `.`. A second registration of an id throws unless `replace`.
- Route: `GET /api/v1/qd/choices/{provider}?q=&<params>` → `{ items, total }` for any signed-in caller; `GET /api/v1/qd/config/choices/{provider}` (`config:read`) is the alias. An unknown provider is 404 `unknown_choice_provider`. A step input of a flow or a job parameter takes the same keyword (`choices: { provider, paramsFrom?, allowCustom? }`; `paramsFrom: { project: 'project' }` takes a provider parameter from another input of the form).
- Providers the server ships: `connections` (`kind`, `types`, `none=<label>`), `secrets`, `permissions` (only the caller's), `mcp-tools`, `cache-namespaces`, `time-zones`, `event-types`, `data-sources`, and those of plugins (`groups`, `users`, `docker.hosts`, `docker.containers`, `flows`, `jobs`, `reports`, `messaging.templates`, `tasks.projects`, …).
- Other hints a definition can carry for the form: `placeholder`, `unit`, `group`, `endpoint`, `advanced: true` (under a collapsed "Advanced"), `visibleWhen: { key, equals? | in? | notEmpty? | startsWith? | anyOf? }` (a hidden setting is not required and keeps its stored value) and `items: { fields, keyField? }` on a `json` setting (edited as rows). Older Consoles ignore them. To add such hints to definitions that already exist, `addConfigHints(settings, { apiKey: { group: 'Access', advanced: true } })` (from `@qodalis/server-abstractions`) sets them by key and throws on a key the settings do not have.

### Secrets vault: what it is, the master key and references (all servers)

The secrets vault keeps passwords, tokens, keys and certificates encrypted on the server, and settings, connections and plugins point at them by name.

- Where: Console, System page, **Secrets** tab (permission `secrets:read`), the `secrets` server command and `/api/v1/qd/secrets`. Four permissions: `secrets:read` (names and metadata), `secrets:write`, `secrets:reveal` (see a value, with an audit entry) and `secrets:admin` (rules, rekey, migrate, export, restore, mounts, deleting versions). A value is never in an API answer except a reveal, a version reveal and the generator (an export carries values only encrypted with the passphrase), never in a log line, audit entry, error or event.
- Encryption: every secret has its own random 32-byte data key (AES-256-GCM), wrapped by the **master key**. Set the master key with, first one that is set wins: `QD_SECRETS_KEY` (32 bytes as base64, base64url or hex; anything else stops the server at start), `QD_SECRETS_KEY_FILE` (a file holding the same), the host's code option `secrets: { key }`, else a key generated into `<dataDir>/secrets.key` (mode 0600) on the first secret, with a warning: the key then sits next to the data it protects. Several copies of a server sharing one settings store need one of the first three; without a key writes are refused (409 `no_key`). A key generated on a shared settings store makes the vault read-only until one of the first three is set (the copies would not share it).
- Master key rotation: put the old keys in `QD_SECRETS_KEY_PREVIOUS` (comma separated), then run `secrets rekey` (or `POST /rekey`), which re-wraps every data key (values are not re-encrypted). A secret whose key is unknown is listed **Unreadable** with the key id it needs and is left as it is.
- Files in the data folder: `secrets.json` (`QD_SECRETS_FILE` moves it), `secret-mounts.json`, `secrets-usage.json`, and `secrets-input/` for the files the commands read. A shared settings store (Redis, a database) keeps the same records instead.
- **A reference** is the text `secret://<name>`, or `secret://<name>#<field>` for a field of a typed secret (`secret://prod/db#password`, a `json` secret takes a dot path `#smtp.user`). Where a setting, a connection field or a mount credential takes a secret, the Console offers **Use a saved secret** (it stores a reference) or a typed value (it stores the managed secret `config:<provider>:<section>:<key>`, `connection:<name>:<field>` or `mount:<id>:<field>`). A setting of type `secret` that still holds plain text from before works until **Move them into the vault** (`secrets migrate`, `secrets:admin`); new writes always go to the vault.
- In flows: `{{ secrets["prod/db"].password }}` beside `{{ secrets.NAME }}`.
- Who may point at a secret: a reference is resolved only for someone who may **use** the secret by the vault's rules, and it is checked when it is saved (settings, connections, mount credentials, flows, jobs). Anyone who is not an administrator hears one answer, "that secret does not exist or you may not use it", whether the secret is missing, hidden, owned by a plugin, managed or an environment record. `name@env` is never resolved by a reference.

### Secrets vault: types, versions, expiry and rotation (all servers)

A secret has a type that says what it holds, keeps its older versions, can expire and be rotated, and a generator makes values on the server.

- Types: `text` (one value), `login` (`username`, `password`, `url`, `notes`), `keyvalue` (up to 100 keys matching `[A-Za-z_][A-Za-z0-9_.-]{0,63}`, like environment variables), `json` (any JSON document), `certificate` (PEM `certificate`, `privateKey`, `chain`, `passphrase`; the server reads subject, issuer, dates and fingerprint, and refuses a key that does not match), `file` (base64 `content`, `fileName`, `contentType`). A type cannot change after creation; its fields can. Limits: 64 KiB, 256 KiB for `certificate` and `file`. Without `#`, a reference gives the text of a `text` secret, the `password` of a `login`, and the JSON text of the others.
- **Names are paths**: segments of letters, digits, `.`, `_`, `-` (1 to 64 characters) joined by `/`, at most 8 segments and 200 characters (`prod/db/password`). Managed names (`config:…`, `connection:…`, `mount:…`) are shown under the built-in folders Settings and Connections. Names starting with `folders`, `environments`, `overview`, `import`, `export`, `restore`, `generate` or `-` as the first segment are reserved for the API, as are the one-segment names `status`, `migrate` and `rekey`; they are compared without case (`Export/x` is refused), and a new folder's path and a folder rename target cannot start with one either.
- **Versions**: every change of the value makes a new version (a change of metadata or the same value makes none). The last `secrets.secrets.keepVersions` (default 10, 0 to 50) are kept: a setting of the server's own `secrets` settings provider (section `secrets`, the Config page), not of a plugin; `config set secrets.secrets.keepVersions 20`. The Versions tab shows who changed it, when and which fields (never values), reveals a version, **Restores** one as a new version, and deletes one (`secrets:admin`). An update can carry `expectedVersion`: a conflict is 409 `version_conflict`.
- **Expiry and rotation**: `expiresAt` (a certificate's `notAfter` by default), `rotateEveryDays` (1 to 3650) and `onExpiry`: `warn` (still resolves; administrators are notified) or `block` (stops resolving, and what uses it reports it by name). Status: `ok`, `due_soon` (within `secrets.secrets.dueSoonDays`, default 14), `overdue` (rotation date passed), `expired`. A check at start and every hour sends one notification per secret and change of state to the holders of `secrets:admin`, the event `secrets:expiring` `{ name, status, at }` and an entry in the server health list.
- **Rotate** (`POST …/-/rotate`, the Rotate button, `secrets rotate`) makes a new version with a generated or typed value and sets `rotatedAt`. Rotation changes the stored value only: the password at the database or service itself is not changed, change it there too.
- **Generator**: `POST /secrets/generate` `{ kind, length?, upper?, lower?, digits?, symbols?, excludeAmbiguous?, words? }` → `{ value, entropyBits }`, nothing stored or logged (`secrets:write`). Kinds: `password` (default 24 characters, all four classes), `token` (32 bytes, base64url), `hex` (16 bytes), `base64` (24 bytes), `uuid`, `passphrase` (5 words, 2 to 32).
- **Reveal**: per field, masked by default, hidden again after 30 seconds. A reveal is audited; the value is withheld when it cannot be audited. At most 30 reveals a minute per person (429 with `retryAfterSeconds`).

```bash
secrets set prod/db --type login --field username,password   # each field is asked for without echo
secrets generate password --length 32
secrets rotate prod/db --field password --generate password --comment "quarterly"
secrets versions prod/db
secrets restore prod/db --version 2
secrets list --status due_soon
```

### Secrets vault: folders, access rules and environments (all servers)

Folders group secrets by path, rules say who may do what in them, and a secret can have one value per environment.

- A **folder** is a path prefix, made explicitly or implied by a secret's path. An empty folder can be deleted. **Rename** a folder (`secrets:admin`) and its secrets move with it and the references to them in settings and connections are rewritten in one operation; references in flow definitions and code are reported, not rewritten.
- A **rule** is `{ subject: { kind, id }, actions }` with `kind` one of `user`, `group`, `plugin`, `flow`, `token` and actions from `use` (resolve at run time), `read` (see it listed), `reveal`, `write`, `admin` (rules and deletion). `reveal` also gives `read`; `write` gives `use` and `read`; `admin` gives all five. Rules sit on a folder or on a secret; a secret's effective rules are its own plus those of every folder above it, unless `inherit: false` cuts the chain at that level.
- For people, the four global permissions stay the ceiling. A path with no rule for people behaves as without rules; once a rule for a user, group or token applies, a person needs the global permission **and** a matching rule. A holder of `secrets:admin` always passes. For plugins and flows, without rules a plugin reads what it owns and what is shared and a flow reads shared secrets; a rule can grant either `use` on something it does not own, and `inherit: false` with no `use` rule denies it. Managed secrets and secrets in a mounted vault take no rules of their own (set them on the folder).
- A secret a person may not read answers 404, exactly as a missing one, in every route and command, and is absent from lists and counts. Changing the **owner** of a secret is a change of its rules (the `admin` right on it or `secrets:admin`). The Access tab shows the rules with where each comes from and a "who can use this" check (`GET /secrets/-/access/check?name=&subject=kind:id&action=`).
- **Environments**: the server has an environment name (`QD_ENVIRONMENT` or the host option `environment`; lower case letters, digits, `-`, at most 32; none set means the base). The known ones are the setting `secrets.secrets.environments` (default `dev, staging, prod`) plus the current. A secret has a base value and optionally a value per environment, each with its own versions, expiry and rotation; type, description, rules and folder are shared. `secret://name` resolves to the current environment's value, else the base. The Console's environment selector and `?env=` on the secret routes (and `--env` on the commands) read and write one environment's value.

```bash
secrets folder-set prod --description "Production" --rule "group:ops=read,use;user:ann=admin" --no-inherit
secrets rules prod/db
secrets access prod/db --check plugin:reports --action use
secrets folder-rename prod --to production
secrets envs
secrets set prod/db --env staging --field password   # the staging value only
```

### Secrets vault: import, export and restore (all servers)

Secrets come in from `.env` or JSON files after a preview, and leave only as an encrypted file; there is no plain export.

- **Import** (`secrets:write`): `POST /secrets/import/preview` `{ format: "env" | "json", content, folder?, env?, type?, name?, keepNames? }` answers `{ items, counts }`, one row per entry `{ name, action: "create" | "update" | "same" | "invalid", reason?, type, fields }` and never a value; `POST /secrets/import` takes the same body plus `names` (the rows chosen) and `comment`. `.env` rules: `KEY=value`, an `export` prefix, quotes, `#` comments. A key becomes a name by lower-casing and `_` → `-` unless `keepNames`; a row whose name differs carries `originalName`. With `type: "keyvalue"` and a `name` the whole file becomes one secret. The content is never logged or kept.
- **Export** (`secrets:admin`): `POST /secrets/export` `{ paths?: [secret names or folders], passphrase, history? }` answers a file (`application/vnd.qd.secrets`, `secrets-<day>.qd`, with the header `X-Qd-Secrets-Count`; a 3.0.0 `.qcli` file still imports and restores): JSON `{ format: 1, kdf: { name: "pbkdf2-sha256", iterations: 600000, salt }, iv, data }`, `data` being AES-256-GCM of the records with their values (and older versions when asked). The passphrase needs 12 characters, is in no log or audit entry, and at most 3 exports an hour per person are allowed; when the export cannot be audited the file is not returned.
- **Restore** (`secrets:admin`): `POST /secrets/restore/preview` and `POST /secrets/restore` with `{ file | content, passphrase, names?, comment? }`: the preview answers `{ items, counts, overwrites, total, historyRestored: false }` and the chosen rows are written under **this** server's key, so a file moves secrets between servers with different keys. **Only the current value of each secret comes back, never its history, even from a file made with history.** A wrong passphrase and a file that is not an export both answer one 400 error.
- The Console has **Import**, **Export** and **Restore** dialogs with the preview table (and an overwrite confirmation). In the terminal the files are names inside `<dataDir>/secrets-input/`.

```bash
secrets import --file app.env --folder apps/billing --env staging          # preview
secrets import --file app.env --folder apps/billing --env staging --apply
secrets export --paths apps/billing --passphrase-file export-pass            # written to secrets-input/
secrets restore-file --file secrets-2026-01-05.qd --passphrase-file export-pass
secrets restore-file --file secrets-2026-01-05.qd --passphrase-file export-pass --apply
```

### Secrets vault: connecting HashiCorp Vault, AWS Secrets Manager and Azure Key Vault (all servers)

A mount attaches an external vault to a folder of this vault, so its secrets appear in lists, references and rules without ever being written to this server's disk.

- Install the backend plugin from the Plugin store or in code: `secrets-hashicorp` (backend `hashicorp-vault`: KV version 2 or 1, token or AppRole), `secrets-aws` (`aws-secrets-manager`; no SDK, requests signed with Signature V4) and `secrets-azure` (`azure-key-vault`; app registration with a client secret). Each registers only the backend: nothing is mounted by itself.
- In the Console, the Secrets tab has two views, **Secrets** and **Connected vaults**; **Connect a vault** asks which vault, a folder path (for example `vault/prod`; mounts cannot nest and the folder must not hold secrets yet), the backend's own form (with **Test**), refresh interval and read-only. A mount's path has 1 to 7 segments and at most 150 characters. The same is `secrets mount-add <path> --backend <id> [--setting key=value] [--secret key] [--read-only]`, `mount-test`, `mount-refresh`, `mount-rm`, `mounts`, `mount-backends`.
- Values are read into memory at start and every `refreshSeconds` (default 300, 30 to 86400; **Refresh now** does it on demand). A mount is `pending`, `ok`, `stale` (the last refresh failed: the last values are served, for at most `maxStaleSeconds`, default 86400; 60 to 2592000, and not less than `refreshSeconds`) or `error` (nothing is served; it shows in the health list and notifications). Types, expiry and rotation dates are kept locally for mounted secrets; a secret that disappears from the backend is listed **Missing** until its local metadata is removed.
- Credentials of a mount are managed secrets `mount:<id>:<field>` (or a `secret://` reference). **When the address changes** (the HashiCorp address, the AWS region or endpoint, the Azure vault URL or sign-in address, a CA certificate, skipping TLS verification) the saved credentials are not reused and must be entered again.
- A mount is read-only when its setting says so or when the backend cannot write; otherwise a change writes through to the backend and versions come from it. A mount declared in code or by a plugin is read-only in the Console. A host declares one with `builder.addSecretMount(id, { path, backend, settings })` (the builder of createQdServer; it is not on `context.builder` of a plugin). Removing a mount removes its secrets from this server and its credentials, never anything in the external vault.

| Backend | Settings (secrets in bold) |
|---|---|
| `hashicorp-vault` | `address` (`https://vault.example.com:8200`), `namespace`, `mountPath` (`secret`), `kvVersion` (`2` or `1`), `pathPrefix`, `auth` (`token` or `approle`), **`token`**, `roleId`, **`secretId`**, `approleMount`, `caCert`, `skipTlsVerify` |
| `aws-secrets-manager` | `region` (`eu-north-1`), `useServerCredentials`, `accessKeyId`, **`secretAccessKey`**, **`sessionToken`**, `namePrefix`, `endpoint` |
| `azure-key-vault` | `vaultUrl`, `tenantId`, `clientId`, **`clientSecret`**, `separator` (default `--`, stands for `/`), `authorityHost`, `scope` |

- AWS: with `useServerCredentials` off (the default) the access keys are required and an empty form never falls back to the credentials the server runs with; on, the mount signs with the server's own `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY`, so it reaches everything that account can reach. A `SecretString` that is a JSON object becomes a `keyvalue` secret (`secret://aws/prod/db#password`).
- HashiCorp: a KV entry with one key `value` is a `text` secret, any other map a `keyvalue` secret. Azure: `prod--db` appears as `prod/db`.

```bash
secrets mount-backends
secrets mount-add vault/prod --backend hashicorp-vault --setting address=https://vault.example.com:8200 --setting pathPrefix=apps/prod --secret token --read-only
secrets mount-test vault-prod
```

### Secrets vault: REST API (all servers)

The vault's API is under `/api/v1/qd/secrets`; because a name holds `/`, a secret's own actions sit behind `/-/`.

| Route | Permission | |
|---|---|---|
| `GET /?page=&size=&q=&folder=&direct=&type=&status=&managed=&owner=&readable=&neverUsed=&sort=&dir=&env=&resolved=` | `secrets:read` | `{ items, total }`; never a value; `sort` is `name`, `updatedAt`, `lastUsedAt` or `expiresAt` |
| `GET /status`, `GET /overview`, `GET /environments`, `GET /folders` | `secrets:read` | key state and counts; known environments; folders (`$settings`, `$connections` are the managed ones) |
| `GET /{name}` | `secrets:read` | metadata and `usedBy` |
| `PUT /{name}` | `secrets:write` | `{ value }` for `text`, `{ fields }` for other types (`json`: `fields: { "$": <document> }`; a field left out keeps its value, `null` removes it), `type`, `description`, `owner`, `expiresAt`, `rotateEveryDays`, `onExpiry`, `expectedVersion`, `comment`; 201 or 200 |
| `DELETE /{name}?force=true` | `secrets:write` | 409 `in_use` with the users, 409 `managed` |
| `POST /{name}/-/reveal` | `secrets:reveal` | `{ field?, reason? }` → `{ value }` (`…/reveal` of a one-segment name requires the reason, 3 to 200 characters) |
| `GET …/-/versions`, `POST …/-/versions/{v}/reveal`, `POST …/-/versions/{v}/restore`, `DELETE …/-/versions/{v}` | read, reveal, write, admin | versions never carry values |
| `POST …/-/rotate` | `secrets:write` | `{ generate?, field?, value?, comment? }`, answers metadata |
| `GET …/-/access`, `PUT …/-/rules` | read; `secrets:admin` or the admin right | `{ rules, inherit? }` |
| `GET …/-/activity?kind=audit\|usage` | `secrets:read` | audit entries of this exact name and usage per consumer |
| `GET\|PUT\|DELETE /folders/<path>`, `POST /folders/<path>/-/rename` `{ to }` | read, write, admin | a folder's description, rules, `inherit` |
| `GET /-/access/check?name=&subject=&action=` | `secrets:read` | `{ allowed, reason, effective }` |
| `POST /generate`, `/migrate`, `/rekey`, `/import[/preview]`, `/export`, `/restore[/preview]` | see above | |
| `/-/backends`, `/-/mounts[/{id}[/test\|/refresh]]`, `POST /-/mounts/test` | `secrets:read` to read, `secrets:admin` otherwise | the mounts; a backend's field data has `endpoint: true` on the address and trust fields, and a form asks for the secret fields again when one changes |

- Errors are `{ error, code }`: `invalid` (400, `fields`), `forbidden`, `scope` (403), `not_found` (404), `exists`, `in_use`, `not_empty`, `mounted`, `managed`, `unreadable`, `version_conflict`, `type_change`, `no_key`, `overlaps`, `read_only_origin` (409), `too_large` (413), `rate_limited` (429, `retryAfterSeconds`), `backend` (502, the external vault failed), `unavailable` (503, a mount that cannot be reached) and `not_ready` (503, before the vault started). Every body refuses a key the request does not take and a key given twice (400 `invalid`, `fields.<key>: "given twice"`); a body is read up to 1 MB. `secrets reveal` in the terminal always requires `--reason`. Every answer carries `Cache-Control: no-store`.
- The `secrets` command has the flat sub-commands `list`, `status`, `set`, `rm`, `reveal`, `versions`, `restore`, `rotate`, `generate`, `activity`, `folders`, `folder`, `folder-set`, `folder-rm`, `folder-rename`, `rules`, `rules-set`, `access`, `envs`, `mounts`, `mount-backends`, `mount-add`, `mount-test`, `mount-refresh`, `mount-rm`, `import`, `export`, `restore-file`, `migrate`, `rekey`. A value is asked for without echo or read from a file of `secrets-input/`, never taken from an argument (except `secrets set --value`, which warns that the terminal history keeps it). A command answers exactly what its route does, for a hidden and a missing name alike.
- Events: `secrets:changed` `{ name, change, kind }` (`kind`: `value`, `metadata`, `rules`, `mount`, `folder`; never the value) and `secrets:expiring`. Audited: set, change, delete, reveal (with the reason), restore, rotate, rule change, import, export, rekey, mount change, with the secret's name and the actor.

### Secrets for plugin authors: secret settings, references and backends (Node)

A plugin keeps no credential of its own: it declares a `secret` setting, reads secrets through `context.secrets`, and can bring a backend for an external vault.

```typescript
// a secret setting: a literal written through the config API goes into the vault; the store keeps a reference
{ key: 'apiKey', label: 'API key', type: 'secret', required: true }

// in the plugin: the value is resolved for you; a missing or unreadable secret reads as empty, so `required` yields "needs configuration"
const provider = await context.settings({ title: 'Billing', description: 'Billing', settings });
const apiKey = String(provider.value('settings', 'apiKey') ?? '');

// the plugin's own view of the vault: it reads shared secrets and its own, writes only its own
const token = await context.secrets?.get('billing/token');            // or getSync(name, field)
const resolved = await context.secrets?.resolve('secret://billing/token');   // any other text gives itself
await context.secrets?.set('billing/session', 'pw-demo-1', { description: 'Session key' });
context.secrets?.onChange((name, change) => { /* 'set' | 'deleted': never a value */ });
```

- A literal in a `secret` setting becomes the managed secret `config:<provider>:<section>:<key>`; the config API accepts `{ "secretRef": "<name>" }` instead, which stores `secret://<name>` (it needs the right to use that secret). The API answer shows `value: null`, `isSet` and `secretRef` when it points at a shared secret. A plain-text value from before keeps working until `secrets migrate`.
- `context.secrets` is undefined for a plugin of load order 20 or less and on a server older than the vault (keep a fallback). It is scoped: it reads shared secrets and the plugin's own, writes and deletes only its own (a write to another owner throws `scope`), and the rules of the vault can grant a plugin `use` on a folder or secret it does not own, or deny it (`inherit: false`). A plugin creates its own secrets only where the rules allow it: not in a folder that cuts it off, not in a mount.
- `resolveSync(valueOrReference)` and `getSync(name, field?)` read the in-memory map the vault keeps current, for code that cannot await (settings are read synchronously). Reference an environment-specific value by name only (`secret://billing/key`): the server picks its own environment's value.
- The service is also published to flows as `flows.secrets` (`{{ secrets.NAME }}` and `{{ secrets["a/b"].field }}`).
- **A backend** for an external vault implements `IQdSecretBackend` and is registered by the plugin; a mount of it is made by the administrator.

```typescript
import type { QdPluginContext, QdPluginEntryResult, IQdSecretBackend } from '@qodalis/server-abstractions';

const backend: IQdSecretBackend = {
    id: 'my-vault',
    title: 'My Vault',
    settings: [                                            // the mount's form: fields as setting definitions
        { key: 'address', label: 'Address', type: 'string', validation: { required: true }, endpoint: true },
        { key: 'token', label: 'Token', type: 'secret' },  // kept as the managed secret mount:<id>:token
    ],
    capabilities: { write: true, versions: false, list: true },
    connect: (settings, context) => ({                     // context: { mount, readOnly, timeoutMs, logger }
        health: async () => ({ ok: true }),
        list: async (prefix) => [{ name: 'prod/db', type: 'keyvalue', fields: { password: 'pw-demo-1' } }],
        get: async (name) => undefined,
        put: async (name, item) => undefined,
        delete: async (name) => true,
    }),
};

export async function createPlugin(context: QdPluginContext): Promise<QdPluginEntryResult> {
    context.builder.addSecretBackend?.(backend);           // an older server has no backends: say so
}
```

- `list(prefix)` returns everything under the prefix, nested folders included, each with its content (the mount keeps them all in memory; the shipped backends stop at 5000. Cap your own list). An item is `{ name, type?, value?, fields?, version?, createdAt?, updatedAt?, expiresAt?, description? }`; the mount maps the backend's names to vault names (segments of letters, digits, `.`, `_`, `-`; a name that cannot be mapped is counted as skipped). Optional `versions(name)`/`getVersion(name, v)` give versions, `dispose()` releases sessions. `put` and `delete` are optional too: with `capabilities.write: true` but no `put`, a write fails, so a writable backend implements `put` and `delete` (and says `write: true`).
- Calls reject with an `Error` whose message holds **no credential** (the mount scrubs known values, but do not rely on it). Honour `context.timeoutMs` and `context.readOnly`. Mark fields that decide where credentials go `endpoint: true`, and use `group`, `advanced` and `visibleWhen` to shape the form.
- A host declares a mount in code instead of asking an administrator, with `builder.addSecretMount(...)` on the builder of createQdServer (not on `context.builder` of a plugin, which has no such method): `builder.addSecretMount('prod', { path: 'vault/prod', backend: 'hashicorp-vault', settings: { address: 'https://vault.example.com:8200', token: { secretRef: 'vault/bootstrap-token' } } })`. It is read-only in the Console.
