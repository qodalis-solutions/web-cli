# Connections, data sources and the secrets vault

Status: contract, 2026-12-28. All three servers (Node is the reference), the Console, docs. Issues: cli-server-node#109
(secrets vault; mirrored as cli-server-dotnet#133 and cli-server-python#113). Shared vectors:
`2026-12-28-connections-and-secrets-vectors.json` (written with the Node implementation, copied into each server's
fixtures like the data explorer vectors).

## Why

Reported by the owner while using a server set up from the Plugin store:

- A data explorer provider installed from the store gives exactly **one** data source. Its settings are one flat form
  (one name, one connection string), `createPlugin` registers one source, and the same package cannot be installed
  twice. In code a host can already register many sources per provider; the store path cannot.
- Sources cannot be managed while the server runs: the registry is an in-memory map filled at start, with no add,
  remove or stored list. The Data Explorer page tells the person to "install one, set its connection, then restart".
- The same weakness is in every plugin that needs a database. `events-database`, `reports`, `flows`, `tasks`,
  `content`, `jobs`, `messaging`, `events-rabbitmq` (`scheduleDatabase`) and the data explorer's saved queries have a
  free-text `database` setting holding the name of a database of the `databases` plugin: no picker, no check that the
  name exists. `users-postgres`, `cache-redis`, `config-redis`, `events-rabbitmq` and each data explorer provider keep
  a connection string of their own. From the store the `databases` plugin itself holds one database.
- There is no default. Node and Python only share the convention that the one store database is called `main`; .NET
  has a connection string per dialect in its driver plugins.
- Every `secret` setting is stored in plain text (`<dataDir>/plugin-settings.json`, mode 0600, or whichever config
  store is active). The flows plugin already looks up a `flows.secrets` service "provided by the secrets plugin",
  which does not exist.

## Goals

1. **Secrets vault** in the server core: values encrypted at rest, referenced by name, never returned by an API
   without the reveal permission.
2. **Connections** in the server core: named, typed records that every plugin picks from, credentials in the vault,
   managed from the Console and the terminal while the server runs, one **default per kind**.
3. A **`connection` setting type**, rendered as a picker, used by every plugin that needs a database or another
   external service. Empty means "the default".
4. **Data explorer sources as stored records** that point at a connection: several per provider, several per
   connection, added, changed and removed from the Data Explorer page without a restart.
5. **Settings a person can fill in without guessing** (owner's note, 2026-12-28): any setting whose value names
   something that exists on the server is a select fed by a **choice provider**, and the settings forms say what is
   missing, hide what does not apply and edit lists as rows instead of raw JSON (section 3b).

## Non-goals (this round)

- External vault backends (HashiCorp Vault / OpenBao, AWS, Azure, GCP, environment, Docker/Kubernetes secret files),
  rotation reminders per secret. They stay in #109; the backend interface below is what they will implement.
- Dedicated database tables for secrets and connections. Their records live in a JSON file, or in the server's
  shared settings store when there is one (section 0); a host can supply its own store in code.
- The settings stores themselves (`config-redis`, .NET `config-efcore`, Node/Python `CliDatabaseConfigStore`): they are
  needed before any setting can be read, so they keep their own connection setting as it is.
- A folder browser for settings that hold a path on the server's disk.
- Moving Docker registry passwords (`registries.json`) and the messaging plugin's own encrypted provider secrets into
  the vault. Follow-up issue.
- Connections for AWS (`aws`, `filesystem-s3`), Docker endpoints, GitHub OAuth. Their `secret` settings are covered by
  the vault like every other secret setting; they do not become connections.
- An environment variable that declares a connection. Hosts declare connections in code.
- Secrets or connection management through MCP.
- Changes to the web terminal plugin `@qodalis/cli-data-explorer` (web-cli is mid 3.0 refactor). The terminal side is
  the servers' own commands.

## Anti-goals

- An upgrade must not move anyone's data: a plugin that kept its data in memory or in a JSON file before the upgrade
  keeps doing so until a person changes its setting.
- Nothing is created implicitly. No built-in database: a kind has **no default** until its first connection exists.
- A secret value never appears in an API response (except reveal), a log line, an audit entry, an error message or
  an event payload.

## Approaches considered

- **A. Lists inside each plugin** (as messaging keeps provider records): solves several sources per provider, but
  every plugin would hold its own credentials and form, and nothing is shared. Rejected: the owner asked for one list
  to select from.
- **B. Extend the `databases` plugin** to hold many connections and a default: least new surface, but it is SQL only
  (Redis, MongoDB, Elasticsearch and RabbitMQ would be forced in or left out) and every consumer would depend on it.
- **C. Connections and secrets in the server core**, plugins bring drivers and pick by name. **Chosen** (owner,
  2026-12-28): one list for every kind, usable without the `databases` plugin, and the place a hosted setup
  (qodalis-console#112) can later restrict.

Decided by the owner on 2026-12-28: C; default = none until the first connection of a kind is added, that one becomes
the default, and the default can be changed; existing installs keep their storage on upgrade; vault scope = built-in
backend, references, Console page, commands, migration, master key rotation.

Everything else in this document is the designer's call.

---

## 0. Rules that hold for all parts

**Where the records are kept.** Secrets, connections and data explorer sources each sit behind a store interface with
two shipped implementations:

- a JSON file in the data folder (`secrets.json`, `connections.json`, `data-explorer/sources.json`), used when the
  server's default settings store is the file or memory one;
- the server's default settings store itself (`ICliConfigStore`), used automatically when that store is a shared one
  (Redis, database): reserved provider ids `qcli.secrets`, `qcli.connections`, `qcli.data-sources`, section `items`,
  one key per record holding its JSON. Several copies of a server then see the same records. In this case a
  **generated** master key is refused: the server needs `QCLI_SECRETS_KEY` (or the key file or code option) and says
  so in the log, on `GET /secrets/status` and in the Console; until then the vault holds nothing, writes to it are
  refused (409 `no_key`) and secret settings keep today's literal behaviour.

A host can pass its own store for each in code.

**When the services exist.** The three services are created by the core once the default settings store has settled
(after the settings-store plugins of load order 20, before every other plugin). Plugins that load earlier do not get
them.

**Reads are synchronous.** Settings are read synchronously today (`provider.value()` on Node and Python, .NET boot
settings, the flows secrets proxy). The vault therefore decrypts every readable record into memory when it starts and
keeps that map current: on its own writes at once, on writes of another copy through the `secrets:changed` event and
a re-read of the store at most every 30 seconds. `getSync(name)` / `resolveSync(value)` read the map; the async
members of `ICliSecrets` are the same reads plus the writes. Connections are held in memory the same way.

**Older plugin versions keep working.** A server is upgraded before the plugins installed from the Plugin store are.
A plugin version that does not know connections keeps its own settings, which nothing touches; what it registers
(a data explorer source, a database) is listed with origin `plugin` and is read-only in the Console. The conversion of
a plugin's settings (2.7) happens only when a version that declares the new settings loads.

---

## 1. Secrets vault

### 1.1 Model

```
Secret { name, description, owner, managed, version, createdAt, updatedAt, rotatedAt }
```

- `name`: `^[A-Za-z0-9][A-Za-z0-9_.:-]{0,159}$`, unique, immutable. `:` separates namespaces. Names beginning with
  `config:` and `connection:` are reserved for managed secrets.
- `owner`: `null` (shared: anything may reference it) or a plugin id.
- `managed`: created by the server for a setting or a connection field (1.4, 2.2); removed with its owner record.
- `rotatedAt`: last time the **value** changed. `version` grows with every change.
- The value is a UTF-8 string of at most 64 KiB.

### 1.2 Service and scopes

Core service `secrets` (Node `ICliSecrets` in the abstractions; Python and .NET equivalents):

```ts
interface ICliSecrets {
    get(name: string): Promise<string | undefined>;        // the value
    describe(name: string): Promise<CliSecretInfo | undefined>;
    list(filter): Promise<{ items: CliSecretInfo[]; total: number }>;   // never values
    set(name: string, value: string, options?: { description?: string; owner?: string | null; managed?: boolean }): Promise<CliSecretInfo>;
    delete(name: string): Promise<boolean>;
    resolve(valueOrReference: string): Promise<string | undefined>;     // "secret://name" → value, anything else → itself
    getSync(name: string): string | undefined;                          // from the in-memory map (section 0)
    resolveSync(valueOrReference: string): string | undefined;
    onChange(listener: (name: string, change: 'set' | 'deleted') => void): () => void;
}
```

- The object a plugin receives (`context.secrets`) is **scoped to that plugin**: it reads shared secrets and its own,
  writes only its own (owner forced to the plugin id). The host and the core use the unscoped service.
- The same object is published as the service `flows.secrets` (`{ get(name) }`), so `{{ secrets.NAME }}` in flows
  resolves from the vault after the host map and `QCLI_FLOW_SECRET_<NAME>`, as `plugins/flows/secrets.ts` already
  expects.
- Event `secrets:changed` `{ name, change }` on the event bus (never the value).

### 1.3 Encryption at rest

Envelope encryption, AES-256-GCM, identical bytes on the three servers (vectors: fixed key, stored record, expected
plain text; and the reverse with a fixed IV injected in tests).

- **Master key**: 32 bytes. Sources, first that is set wins:
  1. `QCLI_SECRETS_KEY`: base64, base64url or hex of exactly 32 bytes; anything else stops the server at start with
     a clear error.
  2. `QCLI_SECRETS_KEY_FILE`: path of a file holding the same encoding.
  3. The host's code option (`secrets: { key }`).
  4. Generated on first use and kept in `<dataDir>/secrets.key` (mode 0600). The server logs a warning once and the
     Console's Secrets page shows it: the key sits next to the data it protects, so this guards a leaked settings file
     or backup of the store, not a leaked data folder.
- `kid` = first 16 hex characters of SHA-256(key).
- Per secret: a random 32-byte data key. Stored record:

```json
{ "name": "...", "description": "...", "owner": null, "managed": false, "version": 3,
  "createdAt": "...", "updatedAt": "...", "rotatedAt": "...",
  "kid": "9f2c...", "wrappedKey": "<base64(iv12 | ciphertext | tag16)>", "value": "<base64(iv12 | ciphertext | tag16)>" }
```

  `wrappedKey` = data key under the master key, AAD `qcli-secret-key:<name>`. `value` under the data key, AAD
  `qcli-secret:<name>:<version>`. A record that fails authentication is reported as unreadable (in the list and on
  `get`), never returned as garbage and never deleted.
- **Master key rotation**: previous keys in `QCLI_SECRETS_KEY_PREVIOUS` (comma-separated, same encodings; code option
  `previousKeys`). A record whose `kid` is a previous key is readable; `secrets rekey` (command, API) re-wraps every
  such data key under the current key. Values are not re-encrypted. A record whose `kid` matches no known key is
  unreadable and says which `kid` it needs.
- **Store**: `ICliSecretStore` (`list`, `get`, `put` with expected version, `delete`), default
  `JsonFileSecretStore(<dataDir>/secrets.json)` (`{ "format": 1, "items": [...] }`, temp file + rename, mode 0600,
  a corrupt file is moved aside and reported). A host can pass its own store. `QCLI_SECRETS_FILE` moves the file.
- **Backend interface** (`ICliSecretBackend`: `get`, `put`, `delete`, `list`, `describe()`) is what the service calls;
  the built-in backend is "store + envelope". No other backend ships now.

### 1.4 References and secret settings

- A reference is the string `secret://<name>`.
- **Settings of type `secret`** (server config providers and plugin settings):
  - A literal written through the config API is put in the vault as the managed secret
    `config:<provider>:<section>:<key>` and the config store keeps `secret://config:<provider>:<section>:<key>`.
    Clearing the setting deletes the managed secret.
  - A person may instead point the setting at an existing shared secret: the config API accepts
    `{ "secretRef": "<name>" }` as the value; the store keeps `secret://<name>`.
  - Reading for the plugin (`settings.get`, `value()`): references are resolved; a missing or unreadable secret reads
    as empty and the setting is reported as not set, so a required one yields "needs configuration".
  - Reading through the API: as today (`value: null`, `isSet`), plus `secretRef: "<name>"` when it points at a
    non-managed secret.
  - A literal that is still in the store from before (plain text) keeps working unchanged until migrated (1.6).
- `resolve()` is available to any code that accepts a value which may be a reference (connections use it).
- **Redaction**: every value the service returns in this process, when it is 8 characters or longer, is registered
  with the server logger and replaced by `••••` in log output. `scrubSecrets` (data explorer errors) keeps working.

### 1.5 API, permissions, audit

Routes under `/api/v1/qcli/secrets`:

| Route | Permission | |
|---|---|---|
| `GET /` | `secrets:read` | paged `{ items, total }` (`page`, `size`, `q`, `owner`, `managed`); items carry `usedBy` counts and `readable` |
| `GET /status` | `secrets:read` | `{ backend, keySource: "env" \| "file" \| "code" \| "generated", kid, previousKids, unreadable, needsRekey, plainTextSettings }` |
| `GET /{name}` | `secrets:read` | metadata and `usedBy` (settings `provider/section/key`, connections) |
| `PUT /{name}` | `secrets:write` | `{ value?, description?, owner? }`; creates or replaces; a body without `value` changes only metadata |
| `DELETE /{name}` | `secrets:write` | 409 `in_use` with the users unless `?force=true`; managed secrets are refused (409 `managed`) |
| `POST /{name}/reveal` | `secrets:reveal` | `{ reason }` (required, 3 to 200 characters) → `{ value }` |
| `POST /migrate` | `secrets:admin` | moves plain-text secret settings into the vault → `{ moved, failed }` |
| `POST /rekey` | `secrets:admin` | re-wraps data keys → `{ rewrapped, unreadable }` |

- The four permissions join the catalog. `usedBy` is computed by scanning config stores and connections for references.
- Audited (audit store, when one is present): set, metadata change, delete, reveal (with the reason), migrate, rekey.
  Entries name the secret and the actor, never a value.
- Reveal answers with `Cache-Control: no-store`. Responses of this API never include a value elsewhere.

### 1.6 Migration of existing plain-text values

Not automatic, because an older server version cannot read a reference (a rollback would break).

- `GET /status` reports `plainTextSettings` (count; the Console lists them by provider/section/key).
- `POST /migrate` / command `secrets migrate`: for every `secret` setting of every config provider that holds a
  literal, apply the rule of 1.4. Idempotent.
- New writes always go to the vault, migrated or not.

### 1.7 Commands

Server command `secrets` (each sub-command checks the permission of its route):
`secrets list [--owner] [--q]`, `secrets status`, `secrets set <name> [--description]`, `secrets rm <name> [--force]`,
`secrets reveal <name> --reason <text>`, `secrets migrate`, `secrets rekey`.

`secrets set` must not put the value in the command line when it can be avoided: the builder checks whether the server
command protocol offers a hidden prompt and uses it; if it does not, the value comes from `--value` and the help text
warns that the terminal history keeps it. Help texts in English (as the `data` command).

---

## 2. Connections

### 2.1 Types and kinds

A **type** describes a form and a way to build a driver's connection string. Descriptors live in the core, with no
driver dependency; drivers come from plugins.

| Type | Kind | Fields (`*` = secret) |
|---|---|---|
| `postgres` | `sql` | `host` (required), `port` 5432, `database` (required), `username`, `password*`, `ssl` (`off`, `require`, `verify-full`; default `off`), `connectionString*` |
| `mysql` | `sql` | `host`, `port` 3306, `database`, `username`, `password*`, `ssl` (`off`, `require`), `connectionString*` |
| `mssql` | `sql` | `host`, `port` 1433, `database`, `username`, `password*`, `encrypt` (true), `trustServerCertificate` (false), `connectionString*` |
| `sqlite` | `sql` | `file` (required; relative: under `<dataDir>/connections/`) |
| `mongodb` | `mongodb` | `connectionString*` (required, `mongodb://` or `mongodb+srv://`), `database` (required) |
| `redis` | `redis` | `host`, `port` 6379, `username`, `password*`, `database` 0, `tls` (false), `connectionString*` |
| `elasticsearch` | `elasticsearch` | `node` (required, URL), `username`, `password*`, `apiKey*` |
| `rabbitmq` | `rabbitmq` | `host`, `port` 5672, `vhost` `/`, `username`, `password*`, `tls` (false), `connectionString*` |

- Where a type has `connectionString`, it is an **override**: when set, the other fields are not required and are
  ignored, and the string is handed to the driver as written. It exists for options the form does not cover and for
  migrated values. It is specific to the server platform (Node's `postgres://…` is not Npgsql's `Host=…;`).
- A type's fields use the existing setting definition shape (`CliConfigSettingDefinition`: key, label, type,
  default, validation), so the Console renders them with the inputs it has.
- Plugins can add types: `builder.addConnectionType(descriptor)` (kind may be a new string).
- **Resolving**: `connections.resolve(name?)` → `{ name, type, kind, settings, connectionString }` with secrets
  resolved and `connectionString` composed by the server for its own drivers (the override when set). Composition is
  a pure function per type in the core; user names and passwords are percent-encoded in URL forms. The vectors pin
  Node's and Python's composed strings; .NET pins its ADO.NET forms in its own tests.

### 2.2 Records

```
Connection { name, type, kind, description, settings, secrets: { <key>: { isSet } }, isDefault,
             origin: "stored" | "code" | "plugin", opaque?, version, createdAt, updatedAt, lastTest? }
```

- `name`: `^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$`, unique across all types, **immutable** (settings and sources refer to
  it by name). `none` and `default` are refused.
- Secret fields are managed secrets `connection:<name>:<key>`; the record holds only the references.
- `origin: "code"`: declared by the host (`builder.addConnection(name, { type, settings, description?, default? })`,
  secret fields as literals or references). Shown in the Console, not editable or deletable there.
- `origin: "plugin"`, and code connections **without fields**: a database a host or plugin registered as a live
  object (`CliDatabasesBuilder.addDatabase(name, { connection })`, the `databases` plugin's `configure` option, an old
  plugin version's own database). It is listed with its dialect as type, kind `sql`, `opaque: true`: no fields, no
  connection string, tested only through the `databases` plugin. SQL consumers therefore **always** open a `sql`
  connection through `databases.database(name)` (Node, Python) and never from `connectionString` themselves; that call
  returns the registered runner for an opaque one and opens a stored one on first use.
- A setting may name a connection that does not exist yet when it is written at start (a plugin that loads later
  registers it); write validation through the API checks existence, resolution at use decides.
- Store: `ICliConnectionStore` (section 0); the file form is `{ format: 1, items, defaults: { <kind>: <name> },
  upgraded: [...] }`; `QCLI_CONNECTIONS_FILE` moves the file.

### 2.3 The default

- One default **per kind**, kept in the store (`defaults`).
- A kind has no default until a connection of that kind exists. The first **stored** connection of a kind becomes
  its default. A connection from code or from a plugin becomes the default only when the host says `default: true`.
- A host's `default: true` fixes the default of that kind: `PUT /{name}/default` for that kind answers 409
  `default_in_code`, and the Console shows "default set in code" instead of the action.
- Otherwise `PUT /{name}/default` makes another one the default. Creating a connection with `"default": true` does
  the same.
- Deleting the default makes the oldest remaining connection of that kind the default; with none left the kind has no
  default again.
- `connections.resolve()` without a name and with `{ kind }` returns the default of that kind or nothing.

### 2.4 API and permissions

Routes under `/api/v1/qcli/connections`:

| Route | Permission | |
|---|---|---|
| `GET /types` | `connections:read` | descriptors, each with `testable` (a tester is registered) |
| `GET /` | `connections:read` | paged `{ items, total }` (`page`, `size`, `q`, `kind`, `type`); `usedBy` counts |
| `GET /choices` | `connections:read`, `config:read` or `data:admin` | `?kind=&types=` → `[{ name, type, kind, description, isDefault }]`, for pickers |
| `GET /{name}` | `connections:read` | the record and `usedBy` (settings, data explorer sources, each with `requiresRestart`) |
| `POST /` | `connections:write` | `{ name, type, description?, settings, default? }` |
| `PUT /{name}` | `connections:write` | `{ description?, settings, expectedVersion }`; a secret key left out is unchanged, `null` clears it, `{ "secretRef": "<name>" }` points it at a shared secret |
| `DELETE /{name}` | `connections:write` | 409 `in_use` with the users unless `?force=true` |
| `PUT /{name}/default` | `connections:write` | |
| `POST /{name}/test`, `POST /test` | `connections:write` | test a stored one, or an unsaved body (`{ type, settings, name? }`; with `name`, secret keys left out are taken from the stored record) |

- Responses never carry secret values; a secret field is `{ isSet, secretRef? }`.
- Validation errors answer 400 with the field keys, as the config API does.
- **Testing**: plugins register testers, `builder.addConnectionTester(type, async resolved => ({ ok, message?,
  serverVersion?, latencyMs }))`. Each data explorer provider registers one for its type; the `databases` plugin for
  the SQL types; `cache-redis` for `redis`; `events-rabbitmq` for `rabbitmq`. Without a tester the
  core tries a TCP connection to `host:port` (or the URL's host) and answers
  `{ ok, level: "reachable", message: "The host answers; sign-in was not checked: no installed plugin can test this type" }`.
  Ten-second limit, error text through `scrubSecrets`, the result kept as `lastTest { ok, at, message }`.
- **Changes while running**: service `onChange`, event `connections:changed` `{ name, change: "created" | "updated" |
  "deleted" | "default" }`. Data explorer sources on a changed connection are reopened (3.3). A consumer whose setting
  is `requiresRestart` is listed in the update response (`restartNeeded: [...]`) and the Console says so.
- Audited: create, update, delete, default change, test (name and actor only).

### 2.5 The `connection` setting type

`CliConfigEntryType` gains `'connection'`. A definition adds `connection: { kind?: string; types?: string[];
optional?: boolean }`.

- Stored value: a connection name; **empty = the default** of `kind` (or of the first matching type's kind);
  `none` = explicitly no connection (only when `optional`).
- Validation on write: the name exists and matches `kind` / `types`.
- The config API's entry gains `resolved: { name, type, isDefault } | null`, so the form can show "Default (main)".
- A plugin reads it through `context.connections.forSetting(key)` → the resolved connection or nothing.
- What "nothing" means stays each plugin's rule of today (in memory, JSON file, or needs configuration).
- The Plugin store manifest (`qodalis.config.entries`) carries the type and `connection` object; servers and Consoles
  older than this release show such an entry as a string, which still works (a typed name).

### 2.6 Consumers

Every one of these switches, on the three servers (where the plugin exists):

| Plugin | Today | After |
|---|---|---|
| `databases` | settings `name`, `dialect`, `connectionString` (one database) | `database(name?)` gives a migration runner for **any** `sql` connection, opened on first use; no name = the default. New setting `connection` (`connection`, kind `sql`): the database that `migrationsFolder` and `applyOnStartup` apply to |
| `data-explorer` (saved queries; Node, Python) | `database` (string) | `database`: `connection`, kind `sql`, optional |
| `events-database` | `database` (string, default `main`) | `connection`, kind `sql` |
| `reports`, `flows`, `content`, `jobs`, `messaging` | `database` (string; empty = memory or JSON file) | `connection`, kind `sql`, optional |
| `tasks` | `database` (string) | `connection`, kind `sql` |
| `events-rabbitmq` | `url` (secret), `scheduleDatabase` (string) | `connection` (kind `rabbitmq`), `scheduleDatabase` (`connection`, kind `sql`, optional) |
| `cache-redis` | `url` (secret) | `connection` (kind `redis`) |
| `users-postgres` (Node) | `connectionString` (secret) | `connection` (types `postgres`) |
| .NET `*-efcore` plugins except `config-efcore` (`audit`, `content`, `data-explorer`, `events`, `filesystem`, `flows`, `jobs`, `messaging`, `public-api`, `reports`, `tasks`, `users`), `database-postgres`, `database-mssql` | `dialect` + `connectionString` each, driver default per dialect | `connection` (kind `sql`); the driver plugins keep only the driver. A `mysql` or `sqlite` connection on .NET resolves to "no driver installed for this type" |
| data explorer providers | one source in the settings | no settings; a source type and a tester (section 3) |

- Settings that already hold a name keep their key (`database`, `scheduleDatabase`), so stored values stay valid.
- A plugin whose setting was a secret URL gets the new key `connection`; the old key stays readable as a hidden,
  deprecated setting until the upgrade step has run.
- Order for those with an environment fallback (`QCLI_CACHE_REDIS_URL`, `QCLI_RABBITMQ_URL`): the named connection,
  then the environment variable, then the default of the kind, then needs configuration.
- SQL consumers still need a driver: on Node and Python the `databases` plugin (its dependency declarations stay as
  they are), on .NET the driver plugins. A `sql` connection whose driver is missing gives the existing "needs
  configuration" result naming the missing plugin.
- Options in code that pass live objects (`options.pool`, `options.client`, `useDatabase(databases, name)`,
  `addDatabase(name, …)`) keep working unchanged.
- Options in code under the **old setting keys** (`addPlugin(databasesEntry, { connectionString, dialect })`, a data
  explorer provider's `{ connectionString }`, `cache-redis` `{ url }`: today they become the settings' defaults) keep
  working for this release: the plugin turns them into a code connection (and, for a provider, a code source) of the
  old name and logs a deprecation warning once.

### 2.7 Upgrade step (once per plugin)

Not one global pass: a plugin's settings may live in a store that is readable only after other plugins loaded, and an
installed plugin may still be an older version (section 0). The step runs **for one plugin, when its settings provider
attaches** (Node `context.settings(...)`, the Python and .NET equivalents, including .NET boot settings), and only if
the loaded version declares it: the new setting definitions carry the conversion, for example
`connection: { kind: 'redis', legacy: { from: 'url', type: 'redis' } }` or
`legacy: { from: 'connectionString', typeFrom: 'dialect', nameFrom: 'name' }`, and a provider plugin declares
`legacySource: true`. The plugin id is then recorded in the connection store's `upgraded` list and the step never runs
for it again. A plugin with nothing stored (installed after this release) is only recorded.

It writes connections and settings only; it moves no data. The rule: **after the step, the plugin resolves exactly
the storage it used before.** The numbered rules below are what the declarations express.

1. `databases` settings with a `connectionString` → connection `<name>` (default `main`) of the dialect's type, with
   only the `connectionString` override (SQLite: `file`, made absolute against the old plugin data folder).
2. Each data explorer provider's settings with a connection → connection named after its `name` setting (suffix
   `-2`, `-3` on a clash with a different connection) and a stored source of that name with its `description`,
   `readOnly`, `timeoutMs`, `maxRows` (section 3). MongoDB carries `database`; Elasticsearch's `node` becomes `node`;
   SQLite's `filename` becomes an absolute `file`.
3. Secret URL settings (`cache-redis`, `events-rabbitmq` `url`, `users-postgres` `connectionString`; .NET: each
   converted `*-efcore` plugin's and driver plugin's non-empty `connectionString`) → a connection
   named after the plugin id (identical strings of one type share one connection, named after the first), and the
   plugin's `connection` setting set to it.
4. Settings that hold a name are left alone when the name now exists. A setting that is **empty and optional** on a
   plugin that is installed at this moment is written as `none`. A setting that was empty and fell back to a
   convention (`main`, the .NET driver default) is written as that connection's name.
5. Defaults: per kind, the connection the conventions pointed at (`main`; on .NET the driver plugin's string) when
   it exists, else the first created.
6. The secret values moved in steps 1 to 3 go into the vault as the new connections' managed secrets; the old setting
   is cleared. (Other plain-text settings wait for `secrets migrate`.)

The step is idempotent, logs what it did in one summary line per item, and a failure leaves that plugin's old
settings in place (they keep being used, the plugin is not recorded, the next start tries again) without stopping the
server. The vectors hold before/after pairs of `plugin-settings.json` for each rule.

### 2.8 Commands

Server command `connections`: `list [--kind]`, `show <name>`, `add <name> --type <type> [--set key=value ...]
[--default]` (secret fields: as `secrets set`), `set <name> --set key=value ...`, `rm <name> [--force]`,
`test <name>`, `default <name>`, `types`.

---

## 3. Data explorer sources

### 3.1 Source types

A provider plugin no longer registers a source from its settings. It registers a **source type**:

```ts
builder.addDataExplorerSourceType({
    type: 'postgres',                    // id
    title: 'PostgreSQL',
    connectionTypes: ['postgres'],       // which connections it can open
    language, dialect, kind, defaultOutputFormat, terms,
    create(connection: CliResolvedConnection, source: DataExplorerSourceRecord): IDataExplorerProvider,
});
```

.NET's `CliDataExplorerSourceSpec` and Python's `DataExplorerSourceEntry` already have this shape; they take the
resolved connection instead of the plugin's own settings. The provider contract gains an optional `disposeAsync()`;
every shipped provider implements it (close pools and clients).

`builder.addDataExplorerProvider(provider, options)` (sources declared in code) is unchanged.

### 3.2 Source records

```
Source { name, description, type, connection, readOnly (default true), timeoutMs (30000), maxRows (1000),
         masking, maskColumns, dropColumns, allowedObjects, requiredPermissions, exportPermissions, audit,
         origin: "stored" | "code" | "plugin", version, createdAt, updatedAt }
```

- `name`: the existing source name pattern, unique among stored and code sources, immutable (saved queries and open
  tabs refer to it).
- `connection`: a connection name (not empty, not the default: a source names its connection). `type`: a source type
  that lists the connection's type; left out when exactly one fits.
- Several sources may share a connection (for example one read-only with masking, one for administrators).
- Store: `DataExplorerSourceStore` (`list` paged, `get`, `create`, `update` with expected version, `delete`), a core
  store as in section 0 (`<dataDir>/data-explorer/sources.json` or the shared settings store). It does not depend on
  the saved queries settings, which may be `off` or `memory`, nor on the `data-explorer` plugin being installed.
- The data explorer routes (and the admin routes) are mounted as soon as a source or a **source type** is registered.
- The server policy (`forceReadOnly`, `maxRows` cap, default rate limit) applies to stored sources as to code ones.

### 3.3 Live registry

The registry gains `add`, `replace`, `remove`:

- Start: after source types are registered, every stored source is opened. One that cannot be opened (missing
  connection, missing provider plugin, unreadable secret) is kept in the list with `state: "error"` and a message,
  and is not offered for queries.
- Create, update, delete and a change of the source's connection apply at once: the old provider is disposed after
  its running queries are cancelled, the schema cache of that name is dropped, the new provider is created lazily on
  first use.
- .NET: the registry becomes mutable (today the list is fixed when the container is built); stored sources are added
  to it at start, code ones as today.
- MCP `data_*` tools, the `data` command, reports' data sources and flows steps read the same registry and need no
  change.

### 3.4 API

Added under `/api/qcli/data-explorer` (the prefix keeps requiring `data:query`); managing needs the new permission
**`data:admin`**:

| Route | |
|---|---|
| `GET /source-types` | `[{ type, title, connectionTypes, language, dialect, kind }]` (installed providers) |
| `GET /admin/sources` | paged `{ items, total }` (`page`, `size`, `q`): stored and code sources, with `connection`, `type`, `origin`, `state`, `message` |
| `POST /admin/sources` | create; 400 for an unknown connection, a type that does not fit, a taken name |
| `GET /admin/sources/{name}`, `PUT` (expected version), `DELETE` | code sources: 409 `read_only_origin` on change |
| `POST /admin/sources/test` | `{ connection, type? }` → opens a provider and runs the provider's cheapest check |

`GET /sources` (what a person may query) is unchanged except that each item gains `type` and `origin`.

### 3.5 Commands

The servers' `data` command gains `data sources list`, `data sources add <name> --connection <name> [--type]
[--read-write] [--max-rows] [--timeout]`, `data sources set <name> ...`, `data sources rm <name>`,
`data sources types`.

---

## 3b. Choices and clearer settings forms

Owner's note (2026-12-28): "make configuration more intuitive and also provide selector providers for an input so
user can select a source and not guess". A survey of every setting of the Node core and plugins found about thirty
whose value names something on the server, typed as free text today, and four forms that are hard to fill in
(docker, reports, tasks, flows).

### 3b.1 Choice providers

A setting definition gains

```ts
choices?: { provider: string; params?: Record<string, string | number | boolean>; allowCustom?: boolean };
```

and the core gains a registry: `builder.addChoiceProvider(id, async ({ q, params, caller }) => CliConfigChoice[])`
with `CliConfigChoice { value, label?, description?, group?, badge?, disabled? }` (at most 200 per answer; `q` filters).

- Route `GET /api/v1/qcli/config/choices/{provider}?q=&<params>`, permission `config:read`; a provider may ask for
  more and always answers for the **caller** (a list never shows what the caller may not see or grant).
- Works for `string` (one) and `string[]` (several). On write the server checks each value against the provider,
  unless `allowCustom` (suggestions only: patterns and names that do not exist yet stay possible).
- The config API's entry carries `choices` as declared, and so does the Plugin store manifest
  (`qodalis.config.entries`; the manifest also starts carrying `editor`, which it drops today), so the install dialog
  shows the same select. An older Console shows a text box, an older server ignores the property.
- The `connection` type (2.5) is the provider `connections` plus its own meaning of empty and `none`.

Providers that ship, and the settings that use them (three servers, where the setting exists):

| Provider (params) | Supplied by | Settings converted |
|---|---|---|
| `connections` (`kind`, `types`) | core | every setting of 2.6 |
| `secrets` | core | the "Use a saved secret" list of secret inputs |
| `data-sources` (`language?`, `kind?`) | data explorer | none yet; for plugins and hosts (reports data sources in definitions are not settings) |
| `groups` | users plugin | `identity.signUpGroups` |
| `permissions` | core (only those the caller holds) | `users.serverAccessPermission` |
| `mcp-tools` (`allowCustom`) | core | `mcp.tools`, `mcp.exclude` |
| `console-pages` | admin plugin | `console.hiddenPages` |
| `cache-namespaces` (`allowCustom`) | core | `flows.cacheNamespaces` |
| `time-zones` | core | `tasks.timeZone` (which also gains validation) |
| `docker.hosts` | docker plugin | `docker.composeHosts` |
| `docker.containers` (`allowCustom`) | docker plugin | `docker.hide`, `docker.protect` |

Fixed while here: `messaging.devProvider` becomes an `enum` (`''`, `console`, `capture`); `messaging.secret` becomes
type `secret` (today it is a `string` returned in clear text).

### 3b.2 Clearer forms

Optional additions to a setting definition, all carried by the config API and the store manifest, all ignored by
older Consoles:

- `placeholder`: an example shown in the empty input (`/var/data/reports`, `Europe/Chisinau`).
- `unit`: shown after a number (`ms`, `seconds`, `days`, `rows`).
- `group`: a sub-heading inside the section; `advanced: true`: under a collapsed "Advanced" at the end.
- `visibleWhen: { key, equals? | in? | notEmpty? }` (a setting of the same section): hidden while the condition is
  false; a hidden setting is not required and keeps its stored value.
- `items: { fields: CliConfigSettingDefinition[]; keyField?: string }` on a `json` setting: the Console edits it as
  rows (add, remove, reorder) with one input per field and the fields' validation; the stored value stays the same
  JSON (an array, or with `keyField` an object keyed by that field). The server validates rows against the fields.

Console (`ConfigEditor`, `ConfigSectionCard`, `ConfigInput`, the plugin settings tab and the install dialog):

- A band at the top of a plugin's settings when it needs configuration: "2 settings are needed before this plugin
  can start" with each missing one as a link that scrolls to and focuses its input.
- Required settings first within their group, marked; the raw key is shown only behind a "Show keys" switch.
- Inline validation as the person types, Save disabled while anything is invalid (shared form components).
- A choice select shows label, description and badge of each option, searches through `q` beyond 20 options, and
  for `allowCustom` accepts typed text.
- Flows, jobs and page filters (3c): `SchemaForm` draws `choices` properties as selects in every module; the
  variables menu lists the saved secrets; the webhook trigger picks its secret; `users.notify` uses the actors
  picker; the flow filters (runs, human tasks), the Events history filter, the job editor's event and the message
  log's template filter are selects.

Forms reworked with these (same keys and stored values, so nothing migrates):

| Plugin | Change |
|---|---|
| `docker` | groups Engine / TLS / Compose / Safety; TLS settings visible only for a `tcp://` or `https://` endpoint; `hosts` as rows (`name`, `endpoint`, TLS files, `tlsVerify`); `composeHosts` and `hide`/`protect` as choices; placeholders on the path lists |
| `reports` | groups Storage / Definitions / Links; `definitionUrlToken` visible when `definitionUrls` is set, `definitionMode` when any definition source is set; `database` a connection; placeholders |
| `tasks` | `defaultStatuses` as rows (`name`, `category` enum, `color`); `timeZone` a choice; the notify switches in a group "Notifications"; `database` a connection |
| `flows`, `jobs` | groups Storage / Definitions / Limits; `unit` on the limits; `definitionMode` visible when definitions are set; `cacheNamespaces` a choice |
| `data-explorer` | `database` visible when `savedQueries` is `auto` or `database`; `unit` on the limits |
| `databases`, `events-database`, `events-rabbitmq`, `content`, `messaging`, `cache-redis`, `users-postgres` | the connection picker; placeholders |

---

## 3c. Choices inside plugins: flows, jobs, tasks and page filters

Owner's note (2026-12-28): "make sure flows, tasks get that too". Their settings are covered by 2.6 and 3b; this
section covers the **inside**: flow step inputs, triggers, job definitions and page filters. A survey found that the
tasks pages already select everything from the server, and that the flow editor does so for events, permissions,
jobs, flows, reports, task fields, but through loaders that live in the flows module only, keyed by a schema `format`.
Still typed by hand: the users and groups of `users.notify`, the messaging template, the cache namespace, the docker
host, the report format, the webhook secret name, every `{{ secrets.NAME }}`, the flow filters of the runs and
human-tasks pages, the event filters of jobs and Events history. Three defects make it worse: the `databases.query`
database picker never loads on Node (it reads `{ items }`, the server answers `{ databases }`), the step catalog
drops the `secrets` flag so the variables menu never offers secrets, and the jobs editor (which draws the same step
forms) has none of the flows module's loaders because each module bundles its own kit.

### 3c.1 One mechanism

- The **choices** keyword of 3b.1 is also valid on a property of a flow step's `configSchema` and on a parameter of
  the shared parameter model (`trigger.manual` params, `human.task` forms, custom action inputs, job params: type
  `select` with `choices` instead of static `options`): `choices: { provider, params?, paramsFrom?, allowCustom? }`.
  `paramsFrom: { <param>: "<sibling key>" }` takes a parameter from another input of the same form (the project of a
  task status, the host of a docker container).
- The choices route moves to the core and is open to every signed-in caller:
  `GET /api/v1/qcli/choices/{provider}?q=&<params>`; `/api/v1/qcli/config/choices/{provider}` stays as an alias.
  A provider is registered with the permission its list needs
  (`addChoiceProvider(id, provider, { permission? })`); without it the answer is an empty list, not an error, so a
  form degrades to free text.
- The kit's `SchemaForm` renders any property with `choices` as a `ChoiceSelect`. In a step form a typed value is
  always accepted (a template such as `{{ trigger.data.project }}` is valid there), so the client treats step inputs
  as `allowCustom`; the server validates a literal at run time as today.
- The module-side loaders (`blockChoices`, `taskChoices`, `jobChoices`, `flowChoices`) are replaced by `choices` on
  the server's schemas, so the jobs editor and any future host of a step form get the selects with no code of their
  own. The `format` keywords stay in the schemas for older Consoles.
- The step catalog (`GET /flows/steps`) carries `secrets` and each schema's `choices`.

### 3c.2 Providers and the inputs they feed

| Provider (params) | Supplied by | Permission | Inputs |
|---|---|---|---|
| `connections` (`kind`, `types`) | core | `connections:read`, `config:read` or `data:admin`; with `kind=sql` also `databases:query` | `databases.query.connection` (empty = the default SQL connection) |
| `secrets` | core | `secrets:read` | `trigger.webhook.secret`; the "Secrets" group of the variables menu on template fields of steps that allow secrets (inserts `{{ secrets.<name> }}`) |
| `event-types` | core | signed in | `trigger.event.event`, `control.waitForEvent.event`, `action.publishEvent.event`, the job editor's "on event", the Events history filter (server search instead of the first 100) |
| `users`, `groups` | users plugin | `users:read` (the plugin's existing read permission) | `users.notify.actors` (the same picker as `human.task`), report schedule recipients `user:` |
| `permissions` | core | signed in (only the caller's) | custom event type's permission |
| `flows` | flows plugin | its read permission | `control.subflow.flow`, custom action's flow, the runs and human-tasks flow filters, job kind flow |
| `flows.cache-namespaces` | flows plugin | its read permission | `cache.invalidate.namespace` (`flows.steps` plus the `cacheNamespaces` setting) |
| `jobs` | jobs plugin | its read permission | `jobs.trigger.job` |
| `reports`, `reports.formats` | reports plugin | its read permission | `reports.generate.report`, `.format` |
| `messaging.templates`, `messaging.channels` | messaging plugin | its read permission | `messaging.send.template`, the message log's template filter, report schedule channel |
| `docker.hosts`, `docker.containers` (`host`) | docker plugin | its read permission | `docker.container.host`, `.container` (`paramsFrom: { host: 'host' }`) |
| `tasks.projects`, `tasks.statuses` (`project`), `tasks.people` (`project`), `tasks.labels` (`project`), `tasks.tasks` (`project`, `allowCustom`) | tasks plugin | its read permission, limited to the projects the caller sees | `tasks.*` step inputs and `trigger.task` (project, status, assignees, labels, ref, parent) |
| `time-zones` | core | signed in | `trigger.schedule.timeZone` |

Not in this round: a folder picker for `filesystem.*.path`; completion of server lists in the YAML editor; "use a
saved secret" for messaging provider credentials and docker registry passwords (the same follow-up as their move
into the vault).

---

## 4. Console

All new texts in the 11 languages. Lists are paged with the pager in the URL; every form uses the shared form
components and keeps Save disabled while it is invalid.

### 4.1 Connections page (shell page, `/connections`, permission `connections:read`)

```
Connections                                                   [ New connection ]
┌────────────┬────────────┬─────────┬───────────────┬──────────┬──────────────┐
│ Name       │ Type       │ Default │ Used by       │ Last test│              │
│ main       │ PostgreSQL │ ● SQL   │ 6 plugins, 2 sources │ ✓ 2 min │ Test ⋯ │
│ reporting  │ PostgreSQL │         │ 1 source      │ ✓        │ Test ⋯      │
│ cache      │ Redis      │ ● Redis │ cache-redis   │ ✗ refused│ Test ⋯      │
└────────────┴────────────┴─────────┴───────────────┴──────────┴──────────────┘
```

- Row menu: Edit, Make default, Delete (confirmation lists what uses it). Code connections show a "from code" badge
  and only Test.
- **Connection dialog** (kit component, reused by the pickers and the Data Explorer): type as a row of cards, then the
  type's fields from `GET /types`; "Use a connection string instead" swaps the fields for the override; secret fields
  use the secret input (4.3); "Default for <kind>" checkbox (ticked and disabled for the first of a kind); a **Test**
  button that works before saving and shows the result inline. Name is editable only when creating.
- After saving a change that needs restarts, a notice names the plugins.

### 4.2 Secrets page (shell page, `/secrets`, permission `secrets:read`)

- Table: name, description, owner (Shared, a plugin, "Managed"), used by, last changed. Filter: search, "show managed".
- New / Replace value (password input, never pre-filled) / Edit description / Delete (lists users).
- Reveal (permission `secrets:reveal`): asks for the reason, shows the value for 30 seconds with a copy button, then
  hides it.
- Status band: where the key comes from (a warning for `generated`), unreadable secrets, "N settings still hold their
  secret as plain text: Move them into the vault" (`secrets:admin`), "N secrets are under a previous key: Re-wrap".

### 4.3 Settings forms (`ConfigInput`)

- Everything in 3b.2, and choice selects (3b.1) for every setting that declares `choices`.
- `connection` entry: a select with "Default (main)" first (or "Default: none yet"), "None" when optional, the
  matching connections with type and last test result, and "New connection…" which opens the dialog and selects the
  result.
- `secret` entry: as today (Replace / Clear), plus "Use a saved secret" which lists shared secrets (`secrets:read`)
  and stores a reference; a referenced setting shows the secret's name.
- The kit exports `ConnectionSelect`, `ConnectionDialog`, `SecretInput`, so module pages and plugin pages use the same.
- Plugin install and update dialogs get both through the same inputs.

### 4.4 Data Explorer module

```
Source [ main-db            ▾ ]
       │ main-db              │
       │ reporting (read-only)│
       │──────────────────────│
       │ + Add data source…   │      ← data:admin
       │ Manage sources…      │
```

- **Add data source** dialog: name, description, connection (`ConnectionSelect` limited to the connection types of the
  installed providers, with "New connection…"), type (only when several fit), Read-only (on), Rows at most, Timeout;
  an "Access and masking" group collapsed by default (masking mode, masked and dropped columns, allowed objects,
  required permissions). Test button. On save the source is selected in the current tab.
- **Manage sources** side panel: paged list with state (an error state shows its message), Edit, Delete; code sources
  are read-only.
- Empty state: with a provider installed, "Add a data source" (button); with none, the link to the Plugin store as
  today; the "then restart the server" text goes away.
- A tab whose source was deleted keeps its text and asks for another source.

---

## 5. Security

- `connections:write` and `data:admin` let a person make the server open network connections to hosts they choose.
  Both are administrator permissions (members of `admin` hold everything); the test routes share one rate limit
  (10 per minute per caller) and a ten-second limit. Restricting reachable hosts belongs to hosted mode
  (cli-server-node#144).
- Connection and source responses never carry secret values. There is no reveal on the connections API: a value is
  revealed only on the Secrets page with `secrets:reveal`.
- Error messages from drivers pass through `scrubSecrets` with the connection's resolved secrets.
- The files `secrets.json`, `secrets.key`, `connections.json` are written with mode 0600.

## 6. Tests

Each server: crypto vectors (decrypt a record written by the reference, rekey, wrong key, tampered record); scoped
access (a plugin cannot read another plugin's secret); references in settings (literal becomes a managed secret,
`secretRef`, cleared, missing secret reads as not set); migrate and its idempotence; reveal needs the permission and
a reason and is audited; no value in list, status, audit or log output. Connections: validation per type, composed
connection strings (vectors), default rules (first of a kind, change, delete), in-use refusal, masked secrets,
tester and the TCP fallback, code connections read-only. `connection` settings: empty = default, `none`, wrong kind
refused. Upgrade step: every before/after vector, twice. Data explorer: several stored sources on one connection,
create/update/delete take effect without a restart, a broken source is listed with its error, code sources
unchanged, `data:admin` required. Choices: each shipped provider's list, filtering by `q`, a value outside the list
refused and accepted with `allowCustom`, `permissions` limited to the caller's; `visibleWhen` (a hidden required
setting does not make the plugin need configuration); `items` validation of rows. HTTP parity run (the data explorer parity harness) extended with the new routes.

Console: unit tests of the dialogs' validation and of the pickers; the data explorer end-to-end specs gain "add a
source from the page and query it".

## 7. Documentation and release

- AI guide (`docs/ai`), docs site pages for Connections and Secrets, each server README (environment variables
  `QCLI_SECRETS_KEY`, `QCLI_SECRETS_KEY_FILE`, `QCLI_SECRETS_KEY_PREVIOUS`, `QCLI_SECRETS_FILE`,
  `QCLI_CONNECTIONS_FILE`), the provider plugins' READMEs and Plugin store descriptions (no settings any more).
- One shared server version (next `1.0.0-beta.N`), one Console version; order Console → servers (the servers embed
  the Console). web-cli: documents only.
- Upgrade note in the changelogs: back up the data folder first; a server older than this release cannot read
  settings that have been moved into the vault.

## 8. Left to the builder

- Exact names of the Python and .NET members (follow each platform's existing naming next to the Node names here).
- How each driver's connection string is composed from the fields, as long as the Node and Python vectors hold.
- Whether `secrets set` / `connections add` can prompt for a hidden value (1.7).
- The Console pages' place in the menu (next to Configuration) and their icons.
- Which cheapest check each provider's tester runs (`SELECT 1`, `PING`, cluster info).
