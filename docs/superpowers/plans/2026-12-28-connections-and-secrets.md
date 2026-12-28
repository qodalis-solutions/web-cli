# Connections, Data Sources, Secrets Vault and Settings Choices Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give the Qodalis servers a secrets vault, shared connections with a default per kind, data explorer sources managed at run time, and settings forms where a person selects instead of guessing.

**Architecture:** Three core services (secrets, connections, config choices) created once the default settings store has settled; plugins bring drivers and pick connections by name through a `connection` setting; the data explorer registry becomes live and is fed by stored source records. Node is the reference; Python and .NET port it against shared vectors; the Console gets two pages, shared pickers and a reworked settings form.

**Tech Stack:** Node (TypeScript, Express, vitest), Python (FastAPI, pytest), .NET 10 (ASP.NET Core, xUnit), Console (React 18, Vite, vitest, Playwright).

**Spec:** `docs/superpowers/specs/2026-12-28-connections-and-secrets-design.md` (this repo). Section numbers below (`§2.3`) refer to it. Every task's implementer reads the sections its task names before writing code.

## Global Constraints

- Branch `feature/connections-and-secrets` in every repo, from `develop`. Linear history, one commit per step group, no merge commits. No PR, no version bump and no push to `develop`/`main` in this plan.
- Node first. A port task (Part C, D) starts only after the Node task it mirrors is reviewed; Console tasks (Part B) may run next to Node ones (the HTTP contract is the spec).
- Server packages share one version: do not touch any `version` field.
- A secret value never appears in an API response (except `POST /secrets/{name}/reveal`), a log line, an audit entry, an error message or an event payload (§anti-goals).
- An upgrade moves no data: after a plugin's upgrade step it resolves the storage it used before (§2.7).
- Nothing is created implicitly: a kind has no default until its first **stored** connection (§2.3).
- Names: secret `^[A-Za-z0-9][A-Za-z0-9_.:-]{0,159}$`; connection `^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$`, never `none` or `default`. Reference prefix `secret://`. Managed prefixes `config:` and `connection:`.
- Files `secrets.json`, `secrets.key`, `connections.json`, `data-explorer/sources.json`: temp file + rename, mode 0600.
- Every list route is paged (`page`, `size`, `{ items, total }`, helpers of `packages/abstractions/src/paging.ts`).
- Console: all new texts in the 11 languages; lists keep the pager in the URL; every Save is disabled while its form is invalid, through the shared form components. Never the word "dashboard" for the product; the marketplace is "Plugin store" in visible text.
- Node code style: 4 spaces, single quotes, semicolons. Tests: vitest in `src/__tests__/`, run with `npx vitest run src/__tests__/<file>`; type check with `npm run build`.
- Kill every process a task starts (test runners, servers, browsers) before reporting.

## Review Focus

1. **Wrong or lost master key** after secrets exist (key file deleted, `QCLI_SECRETS_KEY` changed): the server must start, list the secrets as unreadable with the `kid` they need, leave the records untouched, and plugins depending on them must report "needs configuration", not crash. Test in Task A1 and A3.
2. **A connection string or password with URL-special characters** (`@ : / ? # %`, spaces, non-ASCII) entered through the fields: the composed string must reach the right host and sign in. Test in Task A5 (vectors) and every port.
3. **Deleting or breaking a connection that running things use** (a data explorer tab mid-query, a plugin that needs a restart): the query is cancelled with a clear message, the source shows state `error`, the server keeps running. Test in Task A10.
4. **Two server copies sharing a settings store**: a secret or connection written on one is usable on the other within 30 seconds, and a generated key is refused. Test in Task A1 and A5 (two service instances over one in-memory `ICliConfigStore`).
5. **An older store plugin on the new server and a new plugin on stored old settings**: the old one keeps its single source untouched; the new one converts once, and a second start changes nothing. Test in Task A7 and A11.

---

## File map (Node, `cli-server-node`)

| File | Responsibility |
|---|---|
| `packages/abstractions/src/secrets.ts` | secret types, `ICliSecrets`, `ICliSecretStore`, reference helpers |
| `packages/abstractions/src/connections.ts` | connection types, `ICliConnections`, `ICliConnectionStore`, tester and descriptor types |
| `packages/abstractions/src/config/config-choices.ts` | `CliConfigChoice`, `CliConfigChoicesDeclaration`, `CliConfigVisibleWhen`, `CliConfigItems`, `CliConfigConnectionDeclaration` |
| `packages/abstractions/src/data-explorer-sources.ts` | `DataExplorerSourceType`, `DataExplorerSourceRecord`, `DataExplorerSourceStore` |
| `src/secrets/secret-crypto.ts`, `secret-key.ts`, `secret-stores.ts`, `cli-secrets.ts` | envelope crypto, master keys, the two stores, the service |
| `src/secrets/secret-settings.ts` | secret settings as references, plain-text scan, migrate |
| `src/secrets/secrets-controller.ts`, `secrets-command.ts` | HTTP API, `secrets` command |
| `src/connections/connection-types.ts`, `connection-stores.ts`, `cli-connections.ts`, `connection-test.ts`, `connection-upgrade.ts` | descriptors and composers, stores, the service, testers and TCP fallback, the per-plugin upgrade step |
| `src/connections/connections-controller.ts`, `connections-command.ts` | HTTP API, `connections` command |
| `src/config/cli-config-choices.ts` | choice provider registry and the core providers |
| `plugins/data-explorer/sources/` (`store.ts`, `json-store.ts`, `config-store.ts`, `manager.ts`, `controller.ts`) | stored sources, live registry manager, admin routes |

---

# Part A: Node server (reference)

### Task A1: Vault core (crypto, keys, stores, service)

**Spec:** §0, §1.1 to §1.3.

**Files:**
- Create: `packages/abstractions/src/secrets.ts` (export from `packages/abstractions/src/index.ts`), `src/secrets/secret-crypto.ts`, `src/secrets/secret-key.ts`, `src/secrets/secret-stores.ts`, `src/secrets/cli-secrets.ts`, `src/secrets/index.ts`
- Test: `src/__tests__/secrets-crypto.test.ts`, `src/__tests__/secrets-service.test.ts`
- Create: `src/__tests__/fixtures/2026-12-28-connections-and-secrets-vectors.json` (section `crypto`)

**Interfaces (produces):**

```ts
// packages/abstractions/src/secrets.ts
export const CLI_SECRETS_SERVICE = 'secrets';
export const CLI_SECRET_REFERENCE_PREFIX = 'secret://';
export const CLI_SECRET_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,159}$/;
export function isSecretReference(value: unknown): value is string;
export function secretReferenceName(reference: string): string;          // 'secret://a:b' → 'a:b'
export function secretReference(name: string): string;
export interface CliSecretInfo { name: string; description?: string; owner: string | null; managed: boolean; version: number; createdAt: string; updatedAt: string; rotatedAt: string; kid: string; readable: boolean; }
export interface CliSecretRecord extends Omit<CliSecretInfo, 'readable'> { wrappedKey: string; value: string; }
export interface CliSecretFilter { page?: number; size?: number; q?: string; owner?: string | null; managed?: boolean; }
export interface CliSecretSetOptions { description?: string; owner?: string | null; managed?: boolean; }
export interface ICliSecrets {
    get(name: string): Promise<string | undefined>;
    getSync(name: string): string | undefined;
    resolve(valueOrReference: string): Promise<string | undefined>;
    resolveSync(valueOrReference: string): string | undefined;
    describe(name: string): Promise<CliSecretInfo | undefined>;
    list(filter?: CliSecretFilter): Promise<{ items: CliSecretInfo[]; total: number }>;
    set(name: string, value: string, options?: CliSecretSetOptions): Promise<CliSecretInfo>;
    delete(name: string): Promise<boolean>;
    onChange(listener: (name: string, change: 'set' | 'deleted') => void): () => void;
}
export interface ICliSecretStore { readonly shared: boolean; list(): Promise<CliSecretRecord[]>; get(name: string): Promise<CliSecretRecord | undefined>; put(record: CliSecretRecord, expectedVersion?: number): Promise<void>; delete(name: string): Promise<boolean>; }

// src/secrets/secret-crypto.ts
export function secretKid(key: Buffer): string;                                         // first 16 hex of SHA-256
export function sealSecret(name: string, version: number, value: string, masterKey: Buffer, random?: (n: number) => Buffer): { kid: string; wrappedKey: string; value: string };
export function openSecret(record: Pick<CliSecretRecord, 'name' | 'version' | 'kid' | 'wrappedKey' | 'value'>, keys: ReadonlyMap<string, Buffer>): string;   // throws SecretUnreadableError { reason: 'unknown_key' | 'tampered', kid }
export function rewrapSecret(record: CliSecretRecord, keys: ReadonlyMap<string, Buffer>, masterKey: Buffer, random?: (n: number) => Buffer): CliSecretRecord;

// src/secrets/secret-key.ts
export type CliSecretKeySource = 'env' | 'file' | 'code' | 'generated' | 'none';
export function parseSecretKey(text: string): Buffer;      // base64, base64url or hex of exactly 32 bytes, else throws
export function loadSecretKeys(options: { env: NodeJS.ProcessEnv; dataDir: string; code?: { key?: string | Buffer; previousKeys?: Array<string | Buffer> }; allowGenerated: boolean }): { current?: Buffer; source: CliSecretKeySource; keys: Map<string, Buffer> };

// src/secrets/secret-stores.ts
export class JsonFileSecretStore implements ICliSecretStore { constructor(file: string); readonly shared = false; }
export class ConfigStoreSecretStore implements ICliSecretStore { constructor(store: ICliConfigStore); readonly shared = true; }   // provider 'qcli.secrets', section 'items'

// src/secrets/cli-secrets.ts
export class CliSecrets implements ICliSecrets {
    constructor(options: { store: ICliSecretStore; keys: ReturnType<typeof loadSecretKeys>; logger: CliPluginLogger; publish?: (name: string, change: 'set' | 'deleted') => void; refreshMs?: number; redact?: (value: string) => void });
    start(): Promise<void>;                       // loads and decrypts every readable record into memory
    refresh(): Promise<void>;                     // re-reads the store (other copies)
    stop(): void;
    status(): { keySource: CliSecretKeySource; kid?: string; previousKids: string[]; unreadable: number; needsRekey: number; writable: boolean };
    rekey(): Promise<{ rewrapped: number; unreadable: number }>;
    scoped(pluginId: string): ICliSecrets;        // reads shared + own, writes own only
}
```

AAD: wrapped key `qcli-secret-key:<name>`; value `qcli-secret:<name>:<version>`. Encoding `base64(iv12 | ciphertext | tag16)`. Value limit 64 KiB (UTF-8 bytes). `set` on a scoped view throws `SecretScopeError` for a name owned by another plugin; `get` returns `undefined` for it. A store with `shared: true` and `source: 'generated'` gives `writable: false` and `set` throws `SecretNoKeyError` (code `no_key`).

- [ ] **Step 1: Failing crypto tests** in `secrets-crypto.test.ts`: `seals and opens a value`, `the same input with an injected random gives the vector's bytes` (writes nothing; compares with fixture section `crypto.records`), `a record under a previous key opens and rewrap moves it to the current kid without changing the value field`, `a flipped byte in value or wrappedKey throws tampered`, `an unknown kid throws unknown_key with the kid`, `a record moved to another name does not open` (AAD), `parseSecretKey accepts base64, base64url and hex of 32 bytes and refuses 31 bytes and a passphrase`.
- [ ] **Step 2: Run** `npx vitest run src/__tests__/secrets-crypto.test.ts`; expected: fails on missing modules.
- [ ] **Step 3: Implement** `secret-crypto.ts` and `secret-key.ts` (`node:crypto` `aes-256-gcm`). Generate the fixture section `crypto` with a fixed key (`00…1f` hex), fixed IVs and data key, three records (ASCII value, UTF-8 value with emoji, empty string), one under a previous key; commit the fixture, the test reads it.
- [ ] **Step 4: Failing service tests** in `secrets-service.test.ts`: `set then getSync and get return the value; list never carries a value field`, `the JSON file is mode 0600 and holds no plain value`, `a scoped view cannot read or overwrite another plugin's secret and can read a shared one`, `managed secrets are listed with managed true`, `onChange fires for set and delete`, `a second service on the same ConfigStoreSecretStore sees a write after refresh()` (Review Focus 4), `a shared store with a generated key is not writable and set throws no_key`, `starting with a different key lists the secret as unreadable, keeps the record bytes, getSync is undefined` (Review Focus 1), `a corrupt secrets.json is moved aside and the service starts empty`, `values of 8+ characters are passed to redact, shorter are not`, `a value over 64 KiB is refused`.
- [ ] **Step 5: Run**; expected: fail.
- [ ] **Step 6: Implement** `secret-stores.ts` and `cli-secrets.ts`. The refresh timer (`refreshMs`, default 30000) is `unref`'d and stopped by `stop()`.
- [ ] **Step 7: Run both test files and `npm run build`**; expected: pass.
- [ ] **Step 8: Commit** `Secrets: envelope crypto, master keys, stores and the service`.

### Task A2: Vault wiring, API, command

**Spec:** §0 ("When the services exist"), §1.2, §1.5, §1.7, §5.

**Files:**
- Create: `src/secrets/secrets-controller.ts`, `src/secrets/secrets-command.ts`
- Modify: `src/create-cli-server.ts` (create the service, mount the router, register the command, `flows.secrets`), `src/server-plugins/cli-server-plugins.ts` (`settleConfigStore` calls a new `host.coreStoresSettled()`; `context.secrets`), `packages/abstractions/src/plugin-entry.ts` (`CliPluginContext.secrets?: ICliSecrets`), `src/permissions/cli-permission-catalog.ts` (`secrets:read`, `secrets:write`, `secrets:reveal`, `secrets:admin`), `src/auth/cli-server-auth-gate.ts` (prefix `/api/v1/qcli/secrets` needs `secrets:read`), the server logger (redaction of registered values; find it via `RemoteLogs` / the logger factory in `create-cli-server.ts`)
- Test: `src/__tests__/secrets-api.test.ts`, `src/__tests__/secrets-command.test.ts`

**Interfaces:**
- Consumes: Task A1.
- Produces: `createSecretsRouter(options: { secrets: CliSecrets; usedBy: (name: string) => CliSecretUse[]; audit?: (entry) => Promise<void>; plainTextSettings: () => Promise<CliPlainTextSetting[]>; migrate: () => Promise<{ moved: number; failed: number }> }): Router`; `CliSecretUse { kind: 'setting' | 'connection'; provider?: string; section?: string; key?: string; connection?: string }`; `CliBuilder.secrets` getter (the unscoped service, `undefined` before the stores settle); server option `secrets?: { key?, previousKeys?, store?, file? }` on `createCliServer`; env `QCLI_SECRETS_FILE`. `usedBy`, `plainTextSettings` and `migrate` are passed as stubs returning empty results here; Task A3 and A5 supply them.

- [ ] **Step 1: Failing API tests** (supertest, a server with the users plugin and three accounts: one with `secrets:read`+`secrets:write`, one adding `secrets:reveal`, one with none): every route and status code of the §1.5 table; `PUT` then `GET /` shows the secret without a `value` key anywhere in the body; `POST /{name}/reveal` without `reason` is 400, with a 2-character reason 400, with a valid one returns the value and `Cache-Control: no-store`; reveal without `secrets:reveal` is 403; `DELETE` of a managed secret is 409 `managed`; every change and the reveal produce an audit entry that contains the name and the actor and does not contain the value; a log line written with the value in it comes out with `••••`; `GET /status` has `keySource: "generated"` for a default test server.
- [ ] **Step 2: Run**; expected: fail (404).
- [ ] **Step 3: Implement** the wiring: the service starts in `coreStoresSettled()` (file store at `QCLI_SECRETS_FILE ?? <dataDir>/secrets.json`, or `ConfigStoreSecretStore` when `configRegistry.hasDefaultStore`, or the host's `secrets.store`); publishes `secrets:changed` `{ name, change }` and subscribes to it to call `refresh()`; sets plugin services `secrets` (unscoped) and `flows.secrets` (`{ get: name => secrets.getSync(name) ?? null }`) unless a host already set `flows.secrets`; `context.secrets = secrets.scoped(candidate.name)` for plugins that load after the settle. Then the router and the gate.
- [ ] **Step 4: Failing command tests**: `secrets list`, `status`, `set <name> --value`, `rm`, `reveal --reason`, `rekey` each check the permission of their route and print no value except `reveal`. Before writing `set`, read how a server command can ask for hidden input (search `readPassword`, `prompts` in `src/` and `plugins/users`); use it when present, else `--value` with the history warning in the help (§1.7). `secrets migrate` is registered here and calls the `migrate` hook.
- [ ] **Step 5: Implement** `secrets-command.ts` following `src/config/config-command.ts`.
- [ ] **Step 6: Run** the two files, `src/__tests__/flows*.test.ts` and `npm run build`; expected: pass.
- [ ] **Step 7: Commit** `Secrets: service wiring, API, permissions, audit and the secrets command`.

### Task A3: Secret settings as references, migration

**Spec:** §1.4, §1.6.

**Files:**
- Create: `src/secrets/secret-settings.ts`
- Modify: `packages/abstractions/src/config/stored-config-provider.ts` (a `secretResolver` hook), `packages/abstractions/src/config/config-types.ts` (`CliConfigEntry.secretRef?: string`; write value `{ secretRef: string }`), `src/config/cli-config-service.ts`, `src/extensions/cli-builder.ts` (hands the hook to every stored provider once the vault exists), `src/create-cli-server.ts` (real `usedBy` for settings, `plainTextSettings`, `migrate`)
- Test: `src/__tests__/secret-settings.test.ts`

**Interfaces:**
- Consumes: `CliSecrets` (A1), router hooks (A2).
- Produces: `interface CliConfigSecretResolver { resolve(stored: string): string | undefined; store(provider: string, section: string, key: string, value: string | { secretRef: string } | null): Promise<string | null>; }` (`store` returns what the config store keeps: a reference, or `null` for cleared); `CliStoredConfigProvider.setSecretResolver(resolver)`; `managedSettingSecretName(provider, section, key): string` = `config:<provider>:<section>:<key>`; `findPlainTextSettings(registry): Promise<CliPlainTextSetting[]>`; `migratePlainTextSettings(registry, secrets): Promise<{ moved, failed }>`; `settingsUsing(registry, name): CliSecretUse[]`.

- [ ] **Step 1: Failing tests**: `writing a literal to a secret setting stores secret://config:<p>:<s>:<k> in the config store and the value in the vault as managed`; `provider.value() returns the literal`; `the API entry has value null, isSet true, no secretRef for a managed one`; `writing { secretRef: 'shared-x' } stores secret://shared-x, value() resolves it, the entry shows secretRef 'shared-x'`; `secretRef to a missing secret is a 400 on that key`; `clearing deletes the managed secret and leaves a shared one`; `a reference to a deleted or unreadable secret reads as empty: missingRequired() lists the key` (Review Focus 1); `a plain literal already in the store keeps working and is counted by findPlainTextSettings`; `migrate moves it, a second migrate moves 0`; `without a vault (shared store, generated key) literals are stored as today`; `GET /secrets/{name}` lists the settings that reference it.
- [ ] **Step 2: Run**; expected: fail.
- [ ] **Step 3: Implement.** In `CliStoredConfigProvider`: for entries of type `secret`, `value()`/`apply` pass the stored string through `secretResolver.resolve`; `update()` calls `secretResolver.store` before writing. Providers without a resolver behave as today.
- [ ] **Step 4: Run** this file plus `config-api.test.ts`, `config-service.test.ts`, `config-providers.test.ts`, `admin-console-plugin-config.test.ts`, `npm run build`; expected: pass.
- [ ] **Step 5: Commit** `Secrets: secret settings are kept in the vault as references; migrate and usage`.

### Task A4: Setting definitions: choices, connection type, form hints

**Spec:** §2.5 (type only; resolution comes in A5), §3b.1, §3b.2 (server side).

**Files:**
- Create: `packages/abstractions/src/config/config-choices.ts`, `src/config/cli-config-choices.ts`
- Modify: `packages/abstractions/src/config/config-types.ts` (`CliConfigEntryType` adds `'connection'`; `CliConfigEntry` carries the new properties), `stored-config-provider.ts` (`CliConfigSettingDefinition` adds them), `config-validation.ts`, `packages/abstractions/src/plugin-entry.ts` (`CliPluginConfigManifestEntry` and `cliPluginConfigManifest` carry `choices`, `connection`, `placeholder`, `unit`, `group`, `advanced`, `visibleWhen`, `items`, `editor`; `CliPluginBuilder.addChoiceProvider`), `src/extensions/cli-builder.ts` (`readonly choices = new CliConfigChoices()`, `addChoiceProvider`), `plugins/admin/controllers/config-controller.ts` (route), `scripts/sync-plugin-config.ts` if it filters properties
- Test: `src/__tests__/config-choices.test.ts`, `src/__tests__/config-form-hints.test.ts`

**Interfaces (produces):**

```ts
export interface CliConfigChoice { value: string; label?: string; description?: string; group?: string; badge?: string; disabled?: boolean; }
export interface CliConfigChoicesDeclaration { provider: string; params?: Record<string, string | number | boolean>; allowCustom?: boolean; }
export interface CliConfigChoiceRequest { q?: string; params: Record<string, string>; caller?: CliConfigContext; }
export type CliConfigChoiceProvider = (request: CliConfigChoiceRequest) => Promise<CliConfigChoice[]> | CliConfigChoice[];
export interface CliConfigVisibleWhen { key: string; equals?: CliConfigValue; in?: CliConfigValue[]; notEmpty?: boolean; }
export interface CliConfigItems { fields: CliConfigSettingDefinition[]; keyField?: string; }
export interface CliConfigConnectionDeclaration { kind?: string; types?: string[]; optional?: boolean; legacy?: CliConnectionLegacy; }   // legacy: Task A7
// CliConfigSettingDefinition gains: choices?, connection?, placeholder?, unit?, group?, advanced?, visibleWhen?, items?
export class CliConfigChoices { add(id: string, provider: CliConfigChoiceProvider): void; has(id: string): boolean; list(id: string, request: CliConfigChoiceRequest): Promise<CliConfigChoice[]>; }   // at most 200, filtered by q on value and label when the provider did not
```

Route: `GET /api/v1/qcli/config/choices/:provider?q=&<params>` (`config:read`), 404 `unknown_choice_provider`. Core providers registered in `create-cli-server.ts`: `permissions` (catalog entries the caller holds), `mcp-tools` (`collectMcpTools`), `cache-namespaces` (`CliCache.statistics().namespaces`), `time-zones` (`Intl.supportedValuesOf('timeZone')`), `secrets` (shared, non-managed names; needs `secrets:read`, else an empty list).

- [ ] **Step 1: Failing tests** `config-choices.test.ts`: `the route lists a registered provider and filters by q`; `more than 200 are cut to 200`; `an unknown provider is 404`; `a string setting with choices refuses a value outside the list (400 on the key) and accepts one inside`; `string[] checks every item`; `allowCustom accepts anything`; `permissions lists only what the caller holds`; `the config API entry and cliPluginConfigManifest() carry choices, connection and editor`.
- [ ] **Step 2: Failing tests** `config-form-hints.test.ts`: `a required setting hidden by visibleWhen is not in missingRequired()` (cases `equals`, `in`, `notEmpty`); `a hidden setting keeps its stored value on an update of another key`; `items: an array whose row breaks a field's validation is refused with the row index and key in the message; a valid one is stored unchanged`; `items with keyField accepts an object keyed by that field and refuses a row whose key differs`; `placeholder, unit, group, advanced are returned by the API as declared`; `type connection accepts '' and a name matching the connection name pattern, and 'none' only when optional` (existence is checked in A5).
- [ ] **Step 3: Run**; expected: fail.
- [ ] **Step 4: Implement.**
- [ ] **Step 5: Run** the two files, every `config-*.test.ts`, `admin-*.test.ts`, `npm run build`; expected: pass.
- [ ] **Step 6: Commit** `Config: choice providers, the connection setting type and form hints on setting definitions`.

### Task A5: Connections core

**Spec:** §0, §2.1 to §2.3, §2.5.

**Files:**
- Create: `packages/abstractions/src/connections.ts`, `src/connections/connection-types.ts`, `connection-stores.ts`, `cli-connections.ts`, `connection-test.ts`, `index.ts`
- Modify: `src/extensions/cli-builder.ts` (`addConnection`, `addConnectionType`, `addConnectionTester`, `connections` getter), `packages/abstractions/src/plugin-entry.ts` (same three on `CliPluginBuilder`; `CliPluginContext.connections?: CliPluginConnections`), `src/server-plugins/cli-server-plugins.ts`, `src/create-cli-server.ts` (service after the vault in `coreStoresSettled()`, choice provider `connections`, connection usage in the secrets `usedBy`), `stored-config-provider.ts`/`cli-config-service.ts` (`connection` entries: existence and kind check on API writes, `resolved` in the entry)
- Test: `src/__tests__/connections-core.test.ts`, `src/__tests__/connection-settings.test.ts`; fixture sections `connectionStrings`, `connectionValidation`, `defaults`

**Interfaces (produces):**

```ts
export const CLI_CONNECTIONS_SERVICE = 'connections';
export const CLI_CONNECTION_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;
export interface CliConnectionTypeDescriptor { id: string; title: string; kind: string; dialect?: string; fields: CliConfigSettingDefinition[]; compose?(settings: Record<string, CliConfigValue>): string | undefined; defaultPort?: number; }
export interface CliConnectionRecord { name: string; type: string; kind: string; description?: string; settings: Record<string, CliConfigValue>; secrets: Record<string, { isSet: boolean; secretRef?: string }>; isDefault: boolean; origin: 'stored' | 'code' | 'plugin'; opaque?: boolean; version: number; createdAt: string; updatedAt: string; lastTest?: { ok: boolean; at: string; message?: string }; }
export interface CliResolvedConnection { name: string; type: string; kind: string; settings: Record<string, CliConfigValue>; connectionString?: string; opaque?: boolean; }
export interface CliConnectionTestResult { ok: boolean; level?: 'reachable'; message?: string; serverVersion?: string; latencyMs: number; }
export type CliConnectionTester = (connection: CliResolvedConnection) => Promise<Omit<CliConnectionTestResult, 'latencyMs'> & { latencyMs?: number }>;
export interface CliConnectionInput { name: string; type: string; description?: string; settings: Record<string, CliConfigValue | { secretRef: string } | null>; default?: boolean; }
export interface CliConnectionUse { kind: 'setting' | 'source' | 'plugin'; provider?: string; section?: string; key?: string; source?: string; plugin?: string; requiresRestart?: boolean; }
export interface ICliConnections {
    types(): CliConnectionTypeDescriptor[];
    list(filter?: { page?: number; size?: number; q?: string; kind?: string; type?: string }): { items: CliConnectionRecord[]; total: number };
    get(name: string): CliConnectionRecord | undefined;
    defaultOf(kind: string): CliConnectionRecord | undefined;
    resolve(name?: string, options?: { kind?: string; types?: string[] }): CliResolvedConnection | undefined;     // sync; '' or undefined = default of kind; 'none' = undefined
    create(input: CliConnectionInput): Promise<CliConnectionRecord>;
    update(name: string, input: Pick<CliConnectionInput, 'description' | 'settings'>, expectedVersion: number): Promise<{ record: CliConnectionRecord; restartNeeded: CliConnectionUse[] }>;
    delete(name: string, options?: { force?: boolean }): Promise<boolean>;
    setDefault(name: string): Promise<void>;
    test(target: string | { type: string; settings: CliConnectionInput['settings']; name?: string }): Promise<CliConnectionTestResult>;
    usedBy(name: string): CliConnectionUse[];
    addUsageProvider(provider: (name: string) => CliConnectionUse[]): void;
    registerExternal(record: { name: string; type: string; kind: string; origin: 'code' | 'plugin'; opaque?: boolean; settings?: Record<string, CliConfigValue | { secretRef: string }>; default?: boolean; description?: string }): void;
    onChange(listener: (name: string, change: 'created' | 'updated' | 'deleted' | 'default') => void): () => void;
}
export interface CliPluginConnections extends Pick<ICliConnections, 'resolve' | 'get' | 'defaultOf' | 'onChange'> { forSetting(key: string, section?: string): CliResolvedConnection | undefined; }
```

Errors carry codes: `invalid` (with `fields`), `exists`, `not_found`, `in_use` (with `usedBy`), `read_only_origin`, `default_in_code`, `version_conflict`. Composers (Node forms): postgres `postgres://user:pass@host:port/db` + `?sslmode=require|verify-full`; mysql `mysql://…` + `?ssl=true`; mssql `Server=host,port;Database=db;User Id=…;Password=…;Encrypt=…;TrustServerCertificate=…` (values with `;` or leading/trailing space wrapped in `{}` with `}` doubled); redis `redis://` / `rediss://user:pass@host:port/db`; rabbitmq `amqp://` / `amqps://user:pass@host:port/vhost` (vhost percent-encoded, `/` → `%2F`); sqlite: the absolute file; mongodb and elasticsearch: no composition (`connectionString` / `node` as given). User names and passwords use `encodeURIComponent`. The override wins when set.

- [ ] **Step 1: Write the fixture sections**: `connectionStrings` (per type: fields → expected Node string; include a password `p@ss:w/rd?#% é` and an IPv6 host `::1`, which is bracketed in URL forms), `connectionValidation` (per type: a valid input, each required field missing, `none`/`default` names, a 65-character name), `defaults` (sequences of create/delete/setDefault → expected default per kind).
- [ ] **Step 2: Failing tests** `connections-core.test.ts`: vector-driven tests for the three sections; `secret fields land in the vault as connection:<name>:<key> and the record carries only isSet`; `get/list never include a secret value`; `update with a secret key left out keeps it, null clears it, { secretRef } points at a shared secret`; `expectedVersion mismatch is version_conflict`; `the first stored connection of a kind becomes default, a code one does not, code default: true fixes the kind and setDefault throws default_in_code`; `delete of the default promotes the oldest remaining`; `delete in use throws in_use and force deletes`; `delete removes the managed secrets`; `code and plugin records are read-only`; `resolve() of an opaque record has no connectionString`; `test uses the registered tester, falls back to TCP reachability with level 'reachable' against a local net.Server, fails with a scrubbed message that does not contain the password, stops at the time limit (limit injected as 200 ms)`, `lastTest is kept`; `two services over one ConfigStoreConnectionStore agree after refresh()` (Review Focus 4); `a connection whose secret is unreadable resolves with that field empty`.
- [ ] **Step 3: Failing tests** `connection-settings.test.ts`: `'' resolves to the default of the declared kind, and to nothing when the kind has none`; `'none' resolves to nothing`; `the config API refuses an unknown name and a connection of another kind (400)`; `the entry carries resolved { name, type, isDefault }`; `context.connections.forSetting(key)` returns the resolved connection; `the choice provider connections honours kind and types and marks the default`; `usedBy lists the setting with its requiresRestart`.
- [ ] **Step 4: Run**; expected: fail.
- [ ] **Step 5: Implement.** Stores mirror Task A1's two (`JsonFileConnectionStore`, `ConfigStoreConnectionStore`, provider `qcli.connections`), plus `defaults` and `upgraded` in the same document. The service holds records in memory (sync reads), refreshes like the vault, publishes `connections:changed`.
- [ ] **Step 6: Run** both files and `npm run build`; expected: pass.
- [ ] **Step 7: Commit** `Connections: types, stores, the service, defaults, testing and the connection setting`.

### Task A6: Connections API and command

**Spec:** §2.4, §2.8, §5.

**Files:**
- Create: `src/connections/connections-controller.ts`, `src/connections/connections-command.ts`
- Modify: `src/create-cli-server.ts`, `src/auth/cli-server-auth-gate.ts`, `src/permissions/cli-permission-catalog.ts` (`connections:read`, `connections:write`, `data:admin`)
- Test: `src/__tests__/connections-api.test.ts`, `src/__tests__/connections-command.test.ts`

**Interfaces:** Consumes `ICliConnections` (A5). Produces `createConnectionsRouter(options: { connections: ICliConnections; audit?; rateLimit?: { max: number; windowMs: number } })`.

- [ ] **Step 1: Failing API tests**: each route, permission and status of the §2.4 table; `GET /choices` works with `config:read` alone and with `data:admin` alone and is 403 with neither; 400 bodies carry field keys; `POST /test` with `name` takes left-out secrets from the stored record; the 11th test call within a minute is 429; `PUT /{name}/default` on a code-fixed kind is 409 `default_in_code`; no response body contains the password used in the test; audit entries for create, update, delete, default, test.
- [ ] **Step 2: Failing command tests**: every sub-command of §2.8, `--set key=value` repeated, secret fields as in `secrets set`.
- [ ] **Step 3: Run**; expected: fail.
- [ ] **Step 4: Implement.**
- [ ] **Step 5: Run** the two files and `npm run build`; expected: pass.
- [ ] **Step 6: Commit** `Connections: API, permissions, audit and the connections command`.

### Task A7: Per-plugin upgrade step and old code options

**Spec:** §0 ("Older plugin versions"), §2.6 (last bullets), §2.7.

**Files:**
- Create: `src/connections/connection-upgrade.ts`
- Modify: `packages/abstractions/src/config/config-choices.ts` (`CliConnectionLegacy`), `src/server-plugins/cli-server-plugins.ts` (`context.settings` runs the step; `CliPluginSettingsOptions.legacySource?`), `packages/abstractions/src/plugin-entry.ts`
- Test: `src/__tests__/connection-upgrade.test.ts`; fixture section `upgrade` (before/after pairs)

**Interfaces (produces):**

```ts
export interface CliConnectionLegacy {
    from?: string;                 // old key holding the URL / connection string
    type?: string;                 // fixed type …
    typeFrom?: string;             // … or the key holding the dialect
    nameFrom?: string;             // key holding the connection's name; default: the plugin id
    extra?: Record<string, string>;// old key → connection field (mongo database, sqlite filename → file)
    emptyMeans?: 'none' | 'default' | string;   // what an empty old value resolved to: 'none' (memory/file), 'default', or a fixed name ('main')
}
export interface CliLegacySourceDeclaration { nameFrom: string; descriptionFrom?: string; options: Record<string, string>; }   // old key → source field
export function upgradePluginSettings(args: { pluginId: string; provider: CliStoredConfigProvider; sections: CliConfigSectionDefinition[]; legacySource?: CliLegacySourceDeclaration; codeOptions: Readonly<Record<string, unknown>>; connections: ICliConnections & { upgraded(): string[]; markUpgraded(id: string): Promise<void> }; sources?: { createStored(record): Promise<void> }; dataDir: string; logger: CliPluginLogger }): Promise<void>;
```

Rules it implements, in order: recorded already → return; nothing stored for the plugin → record and return; for each `connection` setting with `legacy`: a non-empty old value → find a stored connection of that type with the same string (reuse) or create one named `nameFrom`'s value / the plugin id (suffix `-2`, `-3` on a name clash with a different connection), settings = the override only (`connectionString`; sqlite `file` made absolute against `dataDir`), plus `extra`; write the new setting; clear the old one; an empty old value → write `emptyMeans` (`none`, or the fixed name when that connection exists, else leave empty); `legacySource` → `sources.createStored`. Old-key **code options** (present in `codeOptions`, nothing stored): `connections.registerExternal({ origin: 'code', … })` with the same naming, one `logger.warn` deprecation line; not recorded as upgraded. A thrown error: log, leave old settings, do not record.

- [ ] **Step 1: Write fixture section `upgrade`**: one pair per rule of §2.7 (databases one database; a provider with a source; cache-redis url; two plugins with the same string sharing one connection; a name clash; empty optional → `none`; empty with convention `main` existing / not existing; nothing stored; already upgraded).
- [ ] **Step 2: Failing tests**: one per pair; plus `running twice changes nothing` (Review Focus 5); `a failure while creating the connection leaves the old settings and does not record the plugin`; `the moved secret is in the vault and the old setting is cleared`; `a plugin version without legacy declarations is not touched`; `code options under old keys become a code connection and warn once`.
- [ ] **Step 3: Run**; expected: fail.
- [ ] **Step 4: Implement.**
- [ ] **Step 5: Run** this file, `admin-console-plugin-config.test.ts`, `npm run build`; expected: pass.
- [ ] **Step 6: Commit** `Connections: per-plugin upgrade of old connection settings and code options`.

### Task A8: The `databases` plugin on connections

**Spec:** §2.2 (opaque), §2.6 (row `databases`), §2.4 (tester).

**Files:**
- Modify: `plugins/databases/plugin.ts`, `databases.ts`, `builder.ts`, `commands.ts` (default when no name), `package.json` (`qodalis.config` via `npm run sync:plugin-config`), `README.md`
- Test: `src/__tests__/databases-connections.test.ts` (uses SQLite files in a temp folder)

**Interfaces:**
- Consumes: `context.connections`, `builder.addConnectionTester`, `CliConnectionLegacy` (A5, A7).
- Produces: `CliDatabases.database(name?: string): CliMigrationRunner | undefined` (no name = the default `sql` connection; a stored `sql` connection is opened on first call with the existing `openConnection` and cached; a changed or deleted connection disposes its runner); every runner registered in code appears through `connections.registerExternal({ origin, opaque: true, type: <dialect>, kind: 'sql' })`; settings: `connection` (`connection`, kind `sql`, `legacy: { from: 'connectionString', typeFrom: 'dialect', nameFrom: 'name' }`), `migrationsFolder`, `applyOnStartup` (both apply to that connection); testers for `postgres`, `mysql`, `mssql`, `sqlite` (`SELECT 1`, server version).

- [ ] **Step 1: Failing tests**: `database() with no name returns a runner on the default sql connection`; `two stored sqlite connections give two runners`; `updating a connection's file reopens the runner on the next call`; `a database added in code is listed as an opaque connection and database(name) returns the same runner`; `the tester reports ok and a version for sqlite and a scrubbed failure for an unreachable postgres`; `an install with the old settings (name: 'main', dialect: 'sqlite', connectionString: 'app.db') ends with connection main, setting connection = 'main', and the same file is opened` ; `migrationsFolder applies to the chosen connection only`.
- [ ] **Step 2: Run**; expected: fail.
- [ ] **Step 3: Implement.** Keep `services.set('databases', …)`. With no `connections` service (plugin loaded before the settle, or a host without it) the plugin behaves as today.
- [ ] **Step 4: Run** this file plus every `databases*.test.ts`, `npm run build`; expected: pass.
- [ ] **Step 5: Commit** `Databases: migration runners on any SQL connection, default when no name, opaque connections for databases in code`.

### Task A9: Consumers pick a connection

**Spec:** §2.6, §2.7 rules 3 and 4.

**Files (each plugin's `plugin.ts`, its settings file when separate, `package.json` through `npm run sync:plugin-config`, `README.md`):** `plugins/data-explorer` (saved queries `database`), `events-database`, `events-rabbitmq`, `reports`, `flows`, `content`, `jobs`, `messaging`, `tasks`, `cache-redis`, `users-postgres`
- Test: `src/__tests__/plugin-connections.test.ts`, and the existing suite of each plugin

**Interfaces:** Consumes A5, A7, A8. Each setting becomes:

| Plugin, key | Definition |
|---|---|
| `data-explorer.database`, `content`, `flows`, `jobs`, `messaging`, `reports` `.database` | `type: 'connection', connection: { kind: 'sql', optional: true, legacy: { emptyMeans: 'none' } }` |
| `tasks.database` | `connection: { kind: 'sql', legacy: { emptyMeans: 'main' } }` |
| `events-database.database` | `connection: { kind: 'sql', legacy: { emptyMeans: 'main' } }`, default `''`, still required to resolve (else needs configuration) |
| `events-rabbitmq.scheduleDatabase` | `connection: { kind: 'sql', optional: true, legacy: { emptyMeans: 'none' } }` |
| `events-rabbitmq.connection` (new; old `url` hidden, deprecated) | `connection: { kind: 'rabbitmq', legacy: { from: 'url', type: 'rabbitmq' } }` |
| `cache-redis.connection` (new; old `url`) | `connection: { kind: 'redis', legacy: { from: 'url', type: 'redis' } }` |
| `users-postgres.connection` (new; old `connectionString`) | `connection: { types: ['postgres'], legacy: { from: 'connectionString', type: 'postgres' } }` |

Resolution in every SQL consumer: `const c = context.connections?.forSetting('database'); const runner = c && databases?.database(c.name);` with today's fallback when `c` is undefined. Redis / RabbitMQ order: the named connection, the environment variable, the default of the kind, needs configuration. `cache-redis` and `events-rabbitmq` register testers (`PING`; open and close a channel).

- [ ] **Step 1: Failing tests** `plugin-connections.test.ts`, table-driven over the plugins above: `with a default sql connection and an empty setting the plugin uses it` (optional ones too: a fresh install picks the default); `with 'none' it uses memory / its file`; `with a name it uses that one`; `an install upgraded from an empty setting stays on memory (value becomes none)`; `tasks and events-database upgraded from empty use main`; `cache-redis: connection wins over QCLI_CACHE_REDIS_URL, the variable wins over the default`; `the old url is moved into a connection named cache-redis and the plugin connects to the same server` (driver faked as in `cache-redis.test.ts`); `the Plugin store manifest of each (package.json qodalis.config) carries type connection`.
- [ ] **Step 2: Run**; expected: fail.
- [ ] **Step 3: Implement** plugin by plugin; run that plugin's existing tests after each.
- [ ] **Step 4: Run** the whole suite `npm test` and `npm run build`; expected: pass. Kill leftovers.
- [ ] **Step 5: Commit** one commit per plugin group: `SQL consumers pick a connection (default when empty)`, `Redis and RabbitMQ plugins pick a connection`, `users-postgres picks a connection`.

### Task A10: Data explorer: source types, stored sources, live registry, admin API

**Spec:** §3.1 to §3.4, §0.

**Files:**
- Create: `packages/abstractions/src/data-explorer-sources.ts`, `plugins/data-explorer/sources/store.ts`, `json-store.ts`, `config-store.ts`, `manager.ts`, `controller.ts`
- Modify: `packages/abstractions/src/data-explorer-provider.ts` (`disposeAsync?(): Promise<void>`), `data-explorer-types.ts` (`DataExplorerSourceInfo` gains `type?`, `origin?`), `plugin-entry.ts` (`CliPluginBuilder.addDataExplorerSourceType`), `plugins/data-explorer/data-explorer-registry.ts` (`add`, `replace`, `remove`, `entries()`), `data-explorer-running.ts` (cancel by source), `data-explorer-controller.ts` (`GET /source-types`, mounts the admin router), `src/extensions/cli-builder.ts` (`addDataExplorerSourceType`), `src/create-cli-server.ts` (`wireDataExplorer`: mount when a source **or a source type** exists; create the manager after the connections service; connection usage provider; choice provider `data-sources`)
- Test: `src/__tests__/data-explorer-sources.test.ts`, `src/__tests__/data-explorer-sources-api.test.ts`

**Interfaces (produces):**

```ts
export interface DataExplorerSourceType { type: string; title: string; connectionTypes: string[]; language: DataExplorerLanguage; dialect?: DataExplorerDialect; kind?: DataExplorerKind; defaultOutputFormat: DataExplorerOutputFormat; terms?: DataExplorerTerms; templates?: DataExplorerTemplate[]; create(connection: CliResolvedConnection, source: DataExplorerSourceRecord): IDataExplorerProvider; check?(provider: IDataExplorerProvider): Promise<void>; }
export interface DataExplorerSourceRecord { name: string; description?: string; type: string; connection: string; readOnly: boolean; timeoutMs: number; maxRows: number; masking?: DataExplorerMaskingMode; maskColumns?: string[]; dropColumns?: string[]; allowedObjects?: string[]; requiredPermissions?: string[]; exportPermissions?: string[]; audit?: boolean; origin: 'stored' | 'code' | 'plugin'; version: number; createdAt: string; updatedAt: string; }
export interface DataExplorerSourceState extends DataExplorerSourceRecord { state: 'ready' | 'error'; message?: string; }
export interface DataExplorerSourceStore { list(): Promise<DataExplorerSourceRecord[]>; get(name: string): Promise<DataExplorerSourceRecord | undefined>; put(record: DataExplorerSourceRecord, expectedVersion?: number): Promise<void>; delete(name: string): Promise<boolean>; }
export class DataExplorerSourceManager {
    constructor(options: { registry: DataExplorerRegistry; store: DataExplorerSourceStore; connections: ICliConnections; types: () => DataExplorerSourceType[]; policy: () => DataExplorerSourcePolicy | undefined; cancelRunning: (source: string) => void; logger: CliPluginLogger });
    start(): Promise<void>;
    list(filter: { page?: number; size?: number; q?: string }): { items: DataExplorerSourceState[]; total: number };
    get(name: string): DataExplorerSourceState | undefined;
    create(input): Promise<DataExplorerSourceState>; update(name: string, input, expectedVersion: number): Promise<DataExplorerSourceState>; delete(name: string): Promise<boolean>;
    createStored(record): Promise<void>;        // used by the upgrade step (A7)
    test(input: { connection: string; type?: string }): Promise<CliConnectionTestResult>;
}
```

Defaults: `readOnly: true`, `timeoutMs: 30000`, `maxRows: 1000`. Admin router at `/api/qcli/data-explorer/admin/sources` behind `data:admin`. Errors: 400 `invalid` (fields), 409 `exists`, 409 `read_only_origin`, 409 `version_conflict`, 404.

- [ ] **Step 1: Failing manager tests** (a fake source type whose providers record `create` and `disposeAsync` calls): `start opens every stored source lazily and lists code sources with origin code`; `two stored sources on one connection are both served`; `create is queryable at once (executor against the fake) without a restart`; `update replaces the provider, disposes the old one and drops the schema cache of that name`; `delete removes it from GET /sources and cancels its running query` (Review Focus 3); `a connections:changed for the source's connection reopens it`; `a source whose connection is missing, whose type is not installed or whose secret is unreadable is listed with state error and a message and is not offered for queries; it becomes ready when the cause is fixed`; `type is inferred when exactly one type fits and required when two fit`; `the policy (forceReadOnly, maxRows cap) applies to stored sources`; `a name used by a code source is refused`; `usage: the connection lists the source in usedBy`.
- [ ] **Step 2: Failing API tests**: the §3.4 table (status codes, `data:admin` required, `data:query` alone is 403 on admin routes); `GET /sources` items carry `type` and `origin`; the routes are mounted when only a source type is registered; paging of `GET /admin/sources`.
- [ ] **Step 3: Run**; expected: fail.
- [ ] **Step 4: Implement.**
- [ ] **Step 5: Run** the two files, every `data-explorer*.test.ts`, `npm run build`; expected: pass.
- [ ] **Step 6: Commit** `Data explorer: source types, stored sources, a live registry and the sources admin API`.

### Task A11: The seven provider plugins and the `data sources` commands

**Spec:** §3.1, §3.5, §2.7 rule 2, §2.4 (testers).

**Files:** `plugins/data-explorer-{postgres,mysql,mssql,mongo,redis,elasticsearch,sql}/plugin.ts`, their provider classes (`disposeAsync`), `package.json` (config synced: no entries, `needsConfiguration` gone), `README.md`; `plugins/data-explorer/data-command.ts`; `demo/src/index.ts` (one stored-style example via `addConnection`)
- Test: `src/__tests__/data-explorer-provider-plugins.test.ts`, `src/__tests__/data-command-sources.test.ts`

**Interfaces:** Consumes A5, A7, A10. Each plugin's `createPlugin`: `builder.addDataExplorerSourceType({ type, connectionTypes, …, create })`, `builder.addConnectionTester(type, …)`, then `await context.settings({ settings: [], legacySource: { nameFrom: 'name', descriptionFrom: 'description', options: { readOnly: 'readOnly', timeoutMs: 'timeoutMs', maxRows: 'maxRows' } }, legacy… })` so the upgrade step converts old stored settings. Types: `postgres`→[`postgres`], `mysql`→[`mysql`], `mssql`→[`mssql`], `mongodb`→[`mongodb`], `redis`→[`redis`], `elasticsearch`→[`elasticsearch`], `sqlite`→[`sqlite`]. The provider receives `connection.connectionString` (mongo also `settings.database`; elasticsearch `settings.node`, `username`, `password`, `apiKey`; sqlite `settings.file`).

- [ ] **Step 1: Failing tests** (drivers faked the way the existing provider tests do): per plugin `registers its source type and a tester and no settings`; `a stored install with name, connectionString, readOnly false, maxRows 500 becomes a connection and a stored source with those values, and a second start changes nothing` (Review Focus 5); `code options { connectionString } give a code connection and a code source and one deprecation warning`; `disposeAsync closes the pool`; `an old version of the plugin (simulated: createPlugin that calls addDataExplorerProvider from its own settings) still serves its source, listed with origin plugin and read-only`.
- [ ] **Step 2: Failing command tests**: `data sources list|types|add|set|rm` with the flags of §3.5, `data:admin` checked.
- [ ] **Step 3: Run**; expected: fail.
- [ ] **Step 4: Implement.**
- [ ] **Step 5: Run** `npm test`, `npm run build`; kill leftovers.
- [ ] **Step 6: Commit** `Data explorer providers register a source type and a tester; data sources commands`.

### Task A12: Choices and clearer forms across the plugins

**Spec:** §3b.1 table, §3b.2 table.

**Files:** `plugins/users` (provider `groups`; `serverAccessPermission` → `choices: { provider: 'permissions' }`), `plugins/identity/settings.ts` (`signUpGroups`), `src/config/providers/runtime-config-providers.ts` (`mcp.tools`, `mcp.exclude`), `plugins/admin/services/admin-config-providers.ts` (provider `console-pages`; `hiddenPages`), `plugins/flows/plugin.ts`, `plugins/jobs/plugin.ts`, `plugins/tasks/plugin.ts`, `plugins/reports/plugin.ts`, `plugins/docker/settings.ts` (+ providers `docker.hosts`, `docker.containers`), `plugins/data-explorer/plugin.ts`, `plugins/messaging/plugin.ts`; every touched plugin's `package.json` through `npm run sync:plugin-config`
- Test: `src/__tests__/settings-forms.test.ts`

- [ ] **Step 1: Failing tests**: one per row of the two spec tables, asserting the declared properties through the config API (for example `docker tlsCa is hidden for endpoint unix:///var/run/docker.sock and visible for tcp://host:2376`; `docker.hosts has items with fields name, endpoint, tlsCa, tlsCert, tlsKey, tlsVerify and keyField name, and the stored JSON of an existing install still validates`; `tasks.defaultStatuses rows validate the category enum and the existing rules (one todo, one done, at most 20)`; `tasks.timeZone refuses Mars/Phobos`; `identity.signUpGroups refuses a group that does not exist`; `messaging.secret is type secret and is no longer returned`; `messaging.devProvider is an enum`); `each provider lists what exists on a test server`; `no stored key changed: a settings file written by beta.59 loads with the same effective values` (fixture copied from a beta.59 run of the demo, or built by hand from the old definitions).
- [ ] **Step 2: Run**; expected: fail.
- [ ] **Step 3: Implement.** Keys and stored values do not change.
- [ ] **Step 4: Run** `npm test`, `npm run build`; kill leftovers.
- [ ] **Step 5: Commit** per plugin group.

### Task A12b: Choices inside flows, jobs and tasks (server)

**Spec:** §3c.

**Files:** `src/config/cli-config-choices.ts` (provider permission; `paramsFrom` is client-side only), a core router `src/config/choices-controller.ts` mounted at `/api/v1/qcli/choices` (the admin route becomes an alias calling the same handler), `src/create-cli-server.ts` (providers `event-types`; `connections` also readable with `databases:query` for `kind=sql`), `packages/abstractions/src/config/config-choices.ts` (`paramsFrom`), `packages/abstractions/src/definitions/parameters.ts` (`choices` on a `select` parameter; `parametersToSchema` carries it), `packages/abstractions/src/flows/flow-step.ts` (doc), `plugins/flows/steps/registry.ts` (catalog carries `secrets`; built-in steps declare `choices`; providers `flows`, `flows.cache-namespaces`), `plugins/databases/flow-steps.ts` (`connection`: empty = default SQL connection, `choices: { provider: 'connections', params: { kind: 'sql' } }`), `plugins/jobs/flow-steps.ts` + provider `jobs`, `plugins/reports/flow-steps.ts` + providers `reports`, `reports.formats`, `plugins/messaging/flow-steps.ts` + providers `messaging.templates`, `messaging.channels`, `plugins/docker/flow-steps.ts` (providers from A12), `plugins/users/flow-steps.ts` + providers `users`, `groups` (A12 added `groups`), `plugins/tasks/flow-steps.ts` + providers `tasks.projects|statuses|people|labels|tasks`
- Test: `src/__tests__/choices-in-flows.test.ts`

**Interfaces:** `CliConfigChoicesDeclaration` gains `paramsFrom?: Record<string, string>`; `CliConfigChoices.add(id, provider, options?: { permission?: string | string[] })` (any one of the listed permissions; the route answers `{ items: [], total: 0 }` without it); route answer unchanged `{ items, total }`.

- [ ] **Step 1: Failing tests**: `GET /api/v1/qcli/choices/{provider}` works for a signed-in caller without config:read and the /config alias answers the same`; `a provider with a permission answers an empty list to a caller without it`; one test per row of the §3c.2 table that the provider lists what exists on a test server and honours its params (`tasks.statuses?project=`, `docker.containers?host=`, `tasks.projects` shows only the caller's projects); `GET /flows/steps` entries carry secrets: true for http, command, messaging.send, databases.query and the declared choices of each input in the table`; `databases.query with an empty connection runs on the default SQL connection, and with no default fails with the existing "unknown database" error`; `a select parameter with choices passes through parametersToSchema`; `the format keywords are still present`.
- [ ] **Step 2: Run**; expected: fail.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm test`, `npm run build`; kill leftovers.
- [ ] **Step 5: Commit** `Choices for flow step inputs, parameters and page filters; the step catalog carries secrets`.

### Task A13: Vectors, parity run, documentation

**Files:** copy the finished fixture to `wt-conn-web-cli/docs/superpowers/specs/2026-12-28-connections-and-secrets-vectors.json`; `src/__tests__/integration/data-explorer-parity.test.ts` and its spec JSON (new routes); `README.md` (environment variables table, Connections, Secrets, upgrade note), `demo/`
- [ ] **Step 1:** Add the new routes (secrets, connections, choices, source admin) to the parity description and make the Node run pass.
- [ ] **Step 2:** README sections; `npm test`, `npm run build`.
- [ ] **Step 3: Commit** `Docs and parity: connections, secrets, sources`.

---

# Part B: Console (`qodalis-console`)

Contract: the spec's §1.5, §2.4, §3.4, §3b.1 and §4. Before the Node branch serves a route, tests use mocked `fetch` (the pattern of the existing page tests). Run `npm run build` and the unit tests after each task; kill Vite and browsers.

### Task B1: Kit: API clients, `SecretInput`, `ChoiceSelect`, `ConnectionSelect`, `ConnectionDialog`

**Files:** Create `kit/src/connections/{api.ts,ConnectionSelect.tsx,ConnectionDialog.tsx,types.ts}`, `kit/src/secrets/{api.ts,SecretInput.tsx}`, `kit/src/form/ChoiceSelect.tsx`; export from `kit/src/index.ts`; move the secret input out of `src/pages/config/ConfigInput.tsx`; messages in the kit's i18n for 11 languages; tests next to each.

**Produces:** `listConnectionTypes(api)`, `listConnectionChoices(api, { kind?, types? })`, `createConnection`, `updateConnection`, `testConnection`, `<ConnectionSelect kind? types? optional? value onChange allowCreate />` (first option "Default (name)" or "Default: none yet", "None" when `optional`, each option with type and last test dot, "New connection…" when the caller holds `connections:write`), `<ConnectionDialog open connection? types? onSaved onClose />` (§4.1: type cards, fields from the descriptor, "Use a connection string instead", Test before save, "Default for <kind>" ticked and disabled for the first of a kind, name editable only on create, Save disabled while invalid), `<SecretInput value isSet secretRef onChange allowReference />`, `<ChoiceSelect provider params allowCustom multiple value onChange />` (server search beyond 20 options).

- [ ] Tests: dialog validation per type (required fields, switch to connection string drops the field requirements), Test shows the result inline and does not close, first-of-kind default; select options and the create flow selecting the new name; secret input never renders a stored value; choice select custom entry only with `allowCustom`.
- [ ] Implement, build, commit `Kit: connection and secret inputs, choice select`.

### Task B2: Settings form (`ConfigEditor`, `ConfigSectionCard`, `ConfigInput`, install dialog)

**Files:** `src/pages/config/*`, `src/pages/plugins/pluginSettings.ts`, `PluginDetailsPage.tsx`, the install/update dialogs, a new `src/pages/config/ItemsEditor.tsx`, `src/i18n/messages/*`.

- [ ] Tests: `connection` entry renders `ConnectionSelect`; an entry with `choices` renders `ChoiceSelect`; `visibleWhen` hides and shows as the other value changes and a hidden required entry does not block Save; `group` headings and a collapsed Advanced; `unit` and `placeholder`; `items` rows add/remove/reorder with per-field validation and the JSON it emits (array and `keyField` object); the needs-configuration band lists missing settings and focuses one on click; keys hidden until "Show keys"; secret entry "Use a saved secret" sends `{ secretRef }`; the install dialog renders the same inputs from a manifest.
- [ ] Implement, build, commit `Settings forms: choices, connection picker, conditional fields, rows editor, what is missing`.

### Task B3: Connections page

**Files:** `src/pages/connections/ConnectionsPage.tsx` (+ tests), `src/App.tsx`, `src/components/navItems.ts` (next to Configuration, permission `connections:read`), `src/i18n/messages/connections.ts`.

- [ ] Tests: paged table with the pager in the URL; row actions by origin (code and plugin rows: Test only, badge); default badge per kind and "default set in code"; delete confirmation lists users and offers force; restart notice after an update with `restartNeeded`; hidden without the permission.
- [ ] Implement, build, commit `Connections page`.

### Task B4: Secrets page

**Files:** `src/pages/secrets/SecretsPage.tsx` (+ tests), routes, nav (permission `secrets:read`), `src/i18n/messages/secrets.ts`.

- [ ] Tests: table and filters; New / Replace never pre-fill; Reveal asks for a reason, shows the value, hides it after 30 seconds (fake timers), absent without `secrets:reveal`; status band cases (`generated` warning, unreadable, plain-text count with the Move action for `secrets:admin`, rekey).
- [ ] Implement, build, commit `Secrets page`.

### Task B5: Data Explorer module

**Files:** `modules/data-explorer/src/{SourcePicker.tsx,SourceDialog.tsx,SourcesPanel.tsx,api.ts,DataExplorerPage.tsx,messages.*.ts}`, `modules/data-explorer/e2e`.

- [ ] Tests: picker shows "Add data source…" and "Manage sources…" only with `data:admin`; dialog (connection select limited to installed providers' connection types, type shown only when several fit, advanced group collapsed, Test, Save disabled while invalid, the new source selected in the current tab); panel paged, error state message, code sources read-only; empty states (provider installed → button; none → Plugin store link; no "restart" text); a tab whose source was deleted keeps its text and asks for another.
- [ ] e2e spec `adds a source from the page and queries it` (run by hand against the Node demo, as the existing specs).
- [ ] Implement, build, commit `Data Explorer: add and manage data sources from the page`.

### Task B6: Choices in step forms, the jobs editor and page filters

**Spec:** §3c, §4.3 (last bullet).

**Files:** `kit/src/form/schema/*` (`SchemaForm` draws a property with `choices` as `ChoiceSelect`, with `paramsFrom` read from sibling values and typed text always accepted), `kit/src/form/ChoiceSelect.tsx` (route `/api/v1/qcli/choices/{provider}`, falling back to `/api/v1/qcli/config/choices/{provider}` on 404; an empty answer degrades to a text input), the variables menu in `kit/src/form/schema/fields.tsx` (a "Secrets" group listing saved secrets when the step allows secrets), `modules/flows/src` (`SettingsPanel.tsx` `WebhookSecret` as a secret select; `users.notify` through `ActorsPicker`; `RunsTab.tsx` and `tasks/TasksPage.tsx` flow filters as selects; `blockChoices.ts`, `taskChoices.ts`, `jobChoices.ts`, `actions/flowChoices.ts` kept only as the fallback for a server whose schemas carry no `choices`, and `blockChoices.ts` fixed to read `{ databases }`), `modules/jobs/src/definitions/JobEditorPage.tsx` ("on event" as an event select; step forms get selects through the kit), `src/pages/events` (History filter, custom type permission), `modules/messaging/src/LogTab.tsx` (template filter), `modules/reports/src/SchedulesTab.tsx` (channel), messages in 11 languages.

- [ ] Tests: `SchemaForm` renders a `choices` property as a select, passes `paramsFrom` values, accepts a typed template; an old schema with only `format` still uses the registered loader; the database picker reads `{ databases }`, a bare array and `{ items }`; the variables menu lists secrets only for steps with `secrets: true` and inserts `{{ secrets.<name> }}`; the webhook secret select stores `{{ secrets.<name> }}`; the jobs editor shows a select for `databases.query.connection` and `tasks.create.project` from a catalog carrying `choices`; each converted filter queries its provider with `q`.
- [ ] Implement, build, lint, whole suite, commit `Step forms, the jobs editor and page filters select from the server`.

---

# Part C: Python server (`cli-server-python`)

Port of Part A, one task per Node task (C1 = A1 … C13 = A13), same order, same commit subjects. Each task's implementer reads the spec sections of the Node task, the Node commit of that task (`git -C ../cli-server-node log --oneline feature/connections-and-secrets`), and ports its tests first (`tests/test_<same name>.py`, pytest), then the code, following the Python equivalents the first investigation mapped: abstractions in `packages/abstractions/src/qodalis_cli_server_abstractions/`, core in `src/qodalis_cli/` (new packages `secrets/`, `connections/`), plugin loader `src/qodalis_cli/server_plugins/cli_server_plugins.py`, data explorer in `plugins/data-explorer/qodalis_cli_data_explorer/` with `data_explorer_source_entry.py` as the source type shape. The fixture `tests/fixtures/2026-12-28-connections-and-secrets-vectors.json` is a byte copy of Node's; sections `crypto`, `connectionStrings`, `connectionValidation`, `defaults`, `upgrade` must pass unchanged. Differences to respect: no `users-postgres`; snake_case members; `cryptography`'s AESGCM (already a dependency if present, else add it to the core package) for the envelope. Run `pytest` for the touched area after each task and the whole suite at C9, C11, C12.

# Part D: .NET server (`cli-server-dotnet`)

Port of Part A with these mapped differences (spec §2.6, §3.3):
- D1 to D7 as A1 to A7 in `src/Qodalis.Cli.Abstractions` and `src/Qodalis.Cli` (`Secrets/`, `Connections/`, config choices); `AesGcm` from `System.Security.Cryptography`; services registered in DI and created when the settings store has settled; synchronous reads for boot settings.
- D5 composers produce ADO.NET forms (Npgsql `Host=…;Port=…;Database=…;Username=…;Password=…;SSL Mode=…`, SqlClient `Server=host,port;…`, StackExchange.Redis `host:port,user=…,password=…,ssl=…,defaultDatabase=…`); the `connectionStrings` fixture section has a `dotnet` expectation per case, added by this task and copied back to the spec vectors.
- D8: `CliDatabaseDrivers` resolves a `sql` connection (default when empty); `database-postgres` / `database-mssql` keep only the driver; a `mysql` or `sqlite` connection answers "no driver installed for this type".
- D9: every `*-efcore` plugin except `config-efcore` takes `connection` (`CliEfPluginEntries.DatabaseSettings` becomes the `connection` setting with `legacy: { from: 'connectionString', typeFrom: 'dialect', emptyMeans: 'default' }`); `cache-redis`, `events-rabbitmq` as Node.
- D10: `IDataExplorerRegistry` becomes mutable; `CliDataExplorerSourceSpec.Create` takes the resolved connection; stored sources are added at start.
- D11 to D13 as Node.
Tests in `tests/Qodalis.Cli.Tests` (xUnit), same names in PascalCase; `dotnet test tests/Qodalis.Cli.Tests/Qodalis.Cli.Tests.csproj` after each task; `dotnet format` before each commit.

# Part E: Documentation (web-cli worktree `wt-conn-web-cli`)

- [ ] `docs/ai/` topics: Connections, Secrets, data sources, the `connection` setting type and `choices` for plugin authors (keep existing topic headings stable); docs site pages; then `npm run sync-docs` in `mcp-cli` on its own feature branch.
- [ ] Follow-up issues (text only, filed at release time): Docker registry passwords and messaging secrets in the vault; external vault backends (already #109); a folder browser for path settings; database tables for the records.

# Part F: Vault, second round (spec §1b, §4.0)

Order: F1 → F2 → F3 → F4 → F5 → F6 on Node (each: failing tests first, whole suite, one commit); the Console tasks
G1 after F2's routes, G2 after F4, G3 after F5; then the same six as Python C14–C19 and .NET D14–D19, each reading
the Node commit and the fixture. Every task adds its fixture section before its code.

### Task F1: Paths, types, fields, versions (§1b.1, §1b.2)
Files: `packages/abstractions/src/secrets.ts` (path pattern, `CliSecretType`, `fields`, `history`, `ICliSecrets.versions|revealVersion|restore|deleteVersion`, `resolveSync` with `#field`), `src/secrets/{secret-types,secret-versions}.ts` (new), `cli-secrets.ts`, `secret-stores.ts` (format 2, first-round records read), `secret-settings.ts`, `secrets-controller.ts`, `secrets-command.ts`, the flows plugin's secrets lookup (`secrets["a/b"].field`). Tests `secrets-types.test.ts`, `secrets-versions.test.ts`; fixture `secretPaths`, `secretFields`.
Tests: every row of the path rules; each type's validation and limit; canonical JSON bytes; `#field` and dot paths incl. missing; certificate parse, mismatch of key and certificate; a first-round store loads and is rewritten on change; version made only on a value change; `keepVersions` 0, 10, trimmed order; restore; reveal of a version audited and rate limited; rekey re-wraps history; an unreadable history entry does not block the current value; no value in any list, audit entry or error.

### Task F2: Expiry, rotation, generator, usage, activity, overview (§1b.3, §1b.5)
Files: `src/secrets/{secret-expiry,secret-generate,secret-usage}.ts` (new), service, controller, command, `core-event-declarations.ts`, the health list and notifications hooks, settings `secrets.keepVersions|dueSoonDays`. Tests `secrets-expiry.test.ts`, `secrets-generate.test.ts`, `secrets-usage.test.ts`; fixture `generate`.
Tests: each status at its boundaries with a fake clock; `onExpiry: block` unresolved by name; one notification per state change, not per check; generator lengths, classes, `excludeAmbiguous`, entropy, fixed-random vectors, nothing logged; `rotate` with `generate` never returns the value; usage counted per consumer and day, flushed, trimmed at 90 days, record not rewritten by use; activity merges and pages; overview counts.

### Task F3: Folders, access rules, environments (§1b.4, §1b.6)
Files: `src/secrets/{secret-folders,secret-access,secret-environments}.ts` (new), store (folders, rules; records keyed by name and environment), crypto AAD for an environment, service, controller, command, `create-cli-server.ts` (`environment`, `QCLI_ENVIRONMENT`). Tests `secrets-access.test.ts`, `secrets-folders.test.ts`, `secrets-environments.test.ts`; fixture `accessRules`, `envelopeEnv`.
Tests: the fixture's rule table (inheritance, `inherit: false`, admin always passes, hidden secrets are 404 and absent from counts); plugin and flow `use` grants and denials; managed secrets refuse rules; folder rename rewrites references in settings and connections atomically and reports flow references; environment resolution order; envelopes of an environment do not open as the base (AAD); per-environment versions; `?env=` on every route.

### Task F4: Import, export, restore (§1b.7)
Files: `src/secrets/{secret-import,secret-export}.ts` (new), controller, command. Tests `secrets-import.test.ts`, `secrets-export.test.ts`; fixture `dotenv`, `exportFile`.
Tests: the `.env` grammar cases of the fixture; preview rows without values; import applies only chosen rows; one keyvalue secret from a file; export file opens with the fixture's passphrase on every server; wrong passphrase and a tampered file give the same error; rate limit; audit without passphrase or values; restore under another master key.

### Task F5: Backends and mounts; `secrets-hashicorp` (§1b.8)
Files: `packages/abstractions/src/secret-backends.ts` (new), `src/secrets/secret-mounts.ts` (new), service, controller, command, builder `addSecretBackend`; `plugins/secrets-hashicorp/` (scaffold as the other plugins; HTTP only). Tests `secrets-mounts.test.ts` (a fake backend), `secrets-hashicorp.test.ts` (a fake HTTP server).
Tests: values under a mount never reach a file of the data folder; refresh interval and "refresh now"; `stale` while unreachable, unresolved at a start without the backend; write-through and read-only; versions from the backend; a mount inside a mount refused; mount settings' secrets are built-in secrets; token and AppRole sign-in, token renewal, KV v2 paths with awkward names.

### Task F6: `secrets-aws`, `secrets-azure`
Files: `plugins/secrets-aws/`, `plugins/secrets-azure/`. Tests against fakes of each API: list with paging, get, put, delete, versions, throttling answered with a retry, credentials never in an error.

### Task G1 (Console): the vault page (§1b.10 header, tree, list, Value and Versions tabs, new-secret wizard with types and generator)
### Task G2 (Console): Access, Activity and Used-by tabs, folders and rules, environments, import and export dialogs
### Task G3 (Console): mounts ("Connect a vault"), backend forms, states
Each: tests first, all 11 languages, build, lint, whole suite, the page checked against the running Node demo.

## Next, after this plan (owner, 2026-12-28)

A **first-run wizard for a plugin installed from the Plugin store**: when such a plugin starts for the first time, the
Console walks the person through setting it up (its connection, its required settings, a test) instead of leaving
them on the settings form. Not part of this plan; it gets its own design once everything above is complete. It builds
on this plan's pieces: connection pickers, choices, `visibleWhen`, the needs-configuration list and connection tests.

## Execution order

A1 → A2 → A3 → A4 → A5 → A6 → A7 → A8 → A9 → A10 → A11 → A12 → A12b → A13, each reviewed before the next. B1 may start with A1; B2 after B1; B3, B4, B5 after B1 (B5 after A10's routes are stable); B6 after B2. C and D start after A13, each in order, the two in parallel. E last. Release (versions, changelogs, PRs) is a separate step the owner asks for.
