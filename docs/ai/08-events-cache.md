## Events

The server has one event bus: everything that changes something announces it, and sockets, flows, jobs and plugin code react; the contract is the same on the Node, .NET and Python servers, and the code samples here are Node (Python and .NET samples follow when their ports land).

- **Declare every type** a browser or an automation should see. The declaration decides who receives it: `audience` is `'internal'` (default: code in the server only), `'authenticated'`, `{ permission: 'jobs:read' }`, `{ user: true }` (the user the publish names with `{ userId }`) or `{ permission, user: true }`. `schema` is a JSON Schema of `data`: only the top-level properties it names leave the server (a result over 16 KB is `{ "truncated": true }`). Other flags: `local` (never leaves this process), `triggers: false` (never starts a flow or job), `publishable: true` (a person or flow may publish it).
- **Ownership:** the bus stamps `source`; a plugin's view cannot name another source, and a declared type belongs to its plugin: another source's publish is refused unless the type is `publishable`.
- **Chains:** an event published inside a handler takes the handled event as its cause (`causationId`, `correlationId`, `hops + 1`); a chain over 16 hops is dropped.
- **Limits:** `type` 200 characters, `id` 64, `source` 100, `data` 256 KB (400 `invalid_event`).
- **Custom types:** `events:admin` declares `app:<name>` types at runtime (at most 200): `POST /api/v1/qcli/events/types`, `events types add`.

```ts
builder.pluginServices.get('events.catalog').add('billing', [
    { type: 'invoice:paid', description: 'An invoice was paid', group: 'Billing', audience: { permission: 'billing:read' }, schema: eventFields('invoiceId', 'actor') },
]);
eventBus.subscribe('job:failed', async (event) => alerts.send(event.data.jobId));                        // broadcast: this copy
eventBus.subscribe('invoice:paid', async (e) => ledger.record(e.id, e.data), { group: 'billing.ledger', maxAttempts: 5 }); // group: once across copies, at least once
eventBus.subscribeBatch('order:*', async (events) => store.insertMany(events), { group: 'billing.orders', maxBatch: 100 });
await eventBus.publish('invoice:paid', { invoiceId: 'inv-42' });
```

## Event sockets

Sockets send the events a person may see, checked against their permissions now and again every 30 seconds.

- **Paths:** `/ws/v2/qcli/events` (v2) and `/ws/v1/qcli/events` (deprecated: flat messages, subscribed to `*`).
- **Connect:** with sign-in a socket needs `?ticket=` from `POST /api/v1/qcli/sessions/ws-ticket` (single use, 30 seconds; 401 without). An `Origin` that is not the server's own or in `allowedOrigins` gets 403. A server without sign-in answers only `localhost`, IP addresses and `QCLI_ALLOWED_HOSTS` (`403 host_not_allowed`).
- **v2 frames:** server `{ op: 'hello', v: 2, instanceId, limits }`; client `{ op: 'subscribe', id, patterns }` → `{ op: 'subscribed', id }` (at most 32 subscriptions of 16 patterns), `unsubscribe`, `ping`/`pong`; events `{ op: 'event', subs: [ids], event: { id, type, time, source, correlationId?, causationId?, data } }`; `{ op: 'lagged', dropped }`; `{ op: 'error', code: 'bad_frame' | 'bad_pattern' | 'too_many_subscriptions' }`. Nothing arrives before `subscribe`.
- **Limits:** 20 sockets per user, 1,000 in all (429), 1,000 queued events or 4 MB per socket (a full queue for 30 seconds closes with 4409), inbound frames 8 KB (1009) and 20 per 10 seconds (4408). A session that ends closes its socket with 4401.

## Event delivery and transports

A group handler gets each event once across all copies, at least once; the transport decides what survives a restart.

- **Retries:** a handler that throws, runs over 60 seconds or whose copy dies is tried again after 5 s, 30 s, 3 min, 18 min and 18 min; after `maxAttempts` (default 5) the event is a dead letter (`events dead-letters --group g`, `events replay`, `events discard --yes`). Make handlers idempotent with the event `id`.
- **Transports:** `memory` (default, one process, nothing survives a restart), `events-database` (needs the databases plugin; copies see each other, groups act once, retries and dead letters survive restarts; a lease of 120 s per claim), `events-rabbitmq` (signed CloudEvents, HMAC-SHA256 with a secret of 32+ characters, broadcast messages older than 5 minutes dropped). Set with `QCLI_EVENTS_TRANSPORT` or the plugin.
- **Measured** (25,000 flow runs from events, laptop): memory about 1,150 runs/s, database on SQLite 890, on PostgreSQL 740, RabbitMQ 930.
- **Outbox:** `context.outbox(db).enqueue(session, type, data?, audience?, options?)` writes the event in the caller's transaction; a relay publishes rows in order from one copy at a time. A plugin's handle stamps that plugin as the source and the relay applies ownership: a plugin cannot publish another plugin's type through it.
- **Several copies:** use a database or RabbitMQ transport, a shared cache, and a distinct `QCLI_DEPLOYMENT_ID` per deployment that shares a Redis or a broker.

## Server cache

The server has one cache with tags, single flight and stores for memory or Redis; a plugin gets `context.cache`, already the namespace of its id.

- **API:** `get(key)` (`undefined`: not there, `null` is a value), `set(key, value, { ttl, slidingTtl, tags, staleWhileRevalidate })`, `delete`, `getOrCreate(key, factory, options)` (single flight: concurrent callers run the factory once; a throwing factory caches nothing), `deleteByTag`, `deleteByPrefix`, `namespace(name)`, `invalidateOn(pattern, event => tags)`. Values are JSON; keys 1 to 512 characters, namespace is the text before the first `:`; at most 16 tags; entries over 1 MB are not stored; default ttl `QCLI_CACHE_DEFAULT_TTL` (300 s).
- **Stores:** `memory` (default, bounded, least recently used out), `redis` and `hybrid` (plugin `cache-redis`; hybrid keeps a small memory in front and emits `cache:invalidated` so other copies drop their memory; use a shared events transport with several copies). `QCLI_CACHE_BACKEND`. Redis Cluster is not supported.
- **Plugin identity is not a boundary against a hostile plugin:** stamping, namespaces and the read-only catalog stop mistakes and plugins that follow the rules, not code that reaches for the host's objects in the same process. Install only plugins you trust. With several deployments on one Redis set `deploymentId`.
- **Never cache identity in a shared store.** `cache.local` is always this process's memory (5,000 entries, 16 MB; listed in the API as the store `local`, but its private entries, the users' principals, never show their value); the users plugin keeps who a session or token is there (`principalCacheSeconds`, 0 to 60, default 10).
- **HTTP:** `cliEtag`, `cliWeakEtag`, `cliNotModified`, `cliSendCached`, `CliCacheControl`. `cliResponseCache({ cache, ttl, tags })` stores public GET answers and never stores or serves a request with `Authorization`, `Cookie`, `X-Api-Key` or a signed-in caller, nor an answer that is not 200, sets a cookie, or is `private`, `no-store` or `no-cache`. A public API route opts in with `publicApi.guard(permission, { cache: { ttl } })`: the entry is the token's own unless `shared: true`.
- **API and commands:** `GET /api/v1/qcli/cache/stats|keys|entry`, `POST /clear` (`cache:read`, `cache:manage`); `cache stats|keys|get|clear`. Each takes `store` (`--store`): `main` (default), `memory` (two-level mode) or `local`; `stats` lists them in `stores`. A private entry answers `{ private: true, size }`.
