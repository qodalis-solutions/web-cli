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

## Who subscribes to what

`GET /api/v1/qcli/events/subscribers?type=&kind=&q=&page=&size=` (`events:admin`, `size` 1 to 500) and `events subscribers [--type] [--kind]` list every reaction to events, which the Console draws as the Events **Map** tab (publishers, types, subscribers) and in the Catalog's "Who reacts". Answer: `{ items, total, incomplete? }`.

- **Kinds:** `flow` (enabled, published flow with an event trigger), `flow-wait` (runs waiting for a type, `count` = runs, at most 200), `job` (enabled job with an event trigger), `handler` (code of the core or a plugin, with its `group`), `socket` (this copy's events sockets by pattern, `count` = connections, never who). Order: kind, pattern, title.
- **Fields:** `pattern`, `source` (stamped by the server: `core`, `cache`, a plugin's package name; never set by a plugin), `id`, `title`, `link`, `group`, `count`, `system`, `key`. `system: true` marks the server's own subscriptions (sign-in cache, sockets, cache store, custom types, restart notice, report schedules, identity on `user:deleted`); it is honoured only for the core and official plugins. `key` is a stable URL-safe name (a group's name, else `<source>~<pattern>`; `flow~<id>`, `flow-wait~<flowId>~<type>`, `job~<id>`, `socket~<pattern>`); handlers that share a key are one entry.
- **Redaction:** a flow or job the caller may not read (`flows:read`, `jobs:read`) has no `id`, `title`, `link` or `key`; that is done before filtering and ordering. `incomplete: true`: a plugin did not answer in 2 s or threw.
- **A plugin describes its subscriptions** with a `title` on `subscribe(pattern, handler, { title })` (Python `CliEventSubscribeOptions(title=...)`, .NET `Title =`), and, for a catch-all group, a provider: `registrar.register(group, () => [{ kind, pattern, id, title, link, readPermission }])` (Node `plugin.setEventSubscribers(registrar)` or `context.eventSubscribers`; Python `set_event_subscribers`, `context.event_subscribers`; .NET `ICliEventSubscribers.ForSource(id).Register(group, provider)`). The provider is asked on every request, replaces its group's `handler` entry, and is left out when it throws or takes over 2 s.

## Event numbers

The bus counts per type and per subscriber in memory of each copy; the Console shows them on the Events **Overview** tab (first tab with `events:admin`) and a page per type (`/events/types/<type>`) and subscriber (`/events/subscribers/<key>`). All routes need `events:admin` and answer `{ enabled: false }` when off (`eventStats: false`, Python `event_stats=False`, .NET `EventStats = false`, `QCLI_EVENT_STATS=0`).

- **Routes:** `GET /events/stats?types&subscribers` (1 to 100, default 10; totals `published, delivered, failed, pending, inFlight, dead, scheduled, socketsSent, socketsDropped, connections, rates`; busiest `types`; `subscribers` with failures, dead letters or backlog first), `GET /events/stats/history?from&to&step&type&subscriber` (epoch seconds, default last hour; step 10 within the hour, else 300; the first three values count the interval ending at `t`, the rest are gauges; 404 `no_history` if never among the 50 busiest), `GET /events/types/<type>/stats` (404 `unknown_type`), `GET /events/subscribers/<key>/stats` (404 `unknown_subscriber`), `GET /events/history?subscriber=<key>` (`{ items: [], total: 0, recorded: false }`: no bundled transport records deliveries). A bad query is 400 `invalid_request`. Command: `events stats [--type] [--subscriber] [--top] [--json]`.
- **Meaning:** `delivered` = successful calls of listed broadcast handlers plus successful group deliveries (a flow or job counts started and resumed as delivered); `failed` = every failed attempt including retries; `pending`, `inFlight`, `dead` are the transport's, not counted; `rate` is per second from the last six 10-second samples; `since` is the answering copy's start. Counters and samples are lost on restart. A subscriber's last error is at most 300 characters.

## Groups are the queues

There is no queue product: a consumer group on a durable transport is the queue. Pick a **job** (one command or task, run history), a **flow** (steps, waits, branches, debugging), a **group handler** (code, once across copies, retries, dead letters) or a **broadcast subscriber** (each copy's own state).

- **Life of a delivery:** pending, in flight, done; a throw, 60 s or a dead copy fails the attempt, waits 5 s, 30 s, 3 min, 18 min, then 18 min, and goes back to pending; the attempt number `maxAttempts` (default 5, 1 to 10) that fails makes a dead letter; replay returns it with no attempts, discard deletes it.
- **Delay:** `publish(type, data, audience, { notBefore })` (ISO time with a zone, at most 7 days; not after now = at once), `POST /events/publish` with `notBefore` or `delaySeconds` (not both; 201 `{ id, type, notBefore? }`), `events publish --delay <s>`, the `publish_event` step's `delaySeconds`, the outbox's `delaySeconds`. Data at most 16 KB; 500 scheduled events per person or token (429 `too_many_scheduled`). The event waits in the scheduled store (memory 10,000, lost on restart; database 100,000; RabbitMQ needs the setting `scheduleDatabase`, else 409 `delay_needs_database`), a sweep every 5 s lets one copy claim due rows (60 s, pages of 20) and publishes an ordinary event with the same id, `timestamp` = release time and `requestedAt` = request time. `GET /events/scheduled?type&page&size` (`events:read`), `DELETE /events/scheduled/<id>` (`events:operate`; 204, 404 `unknown_scheduled`), `events scheduled`, `events cancel <id>`.
- **Rate and parallel (per copy):** `subscribe(..., { group, parallel, ratePerSecond })` (`parallel` 1 to 100, default 10; `ratePerSecond` 0.1 to 1,000, in code only; N copies give N times the rate).
- **Pause and resume** (`events:operate`): a paused group starts no new deliveries, what runs finishes, claimed but unstarted deliveries go back without an attempt. Memory: this copy only, lost on restart; database: a column all copies see within 1 to 5 s, survives; RabbitMQ: the plugin settings store plus the event `events:group-changed`, survives only if the store is persistent (`durable: false` says otherwise).
- **Purge** drops pending deliveries only (never in flight, dead letters, the event or other groups; memory and RabbitMQ also drop waiting retries, the database leaves them); a group with `purge: false` refuses (409 `not_purgeable`). **Replay all** and **Discard all** take at most 500 dead letters per call and answer `{ group, count, more, before }`: repeat while `more`, sending `before` back.
- **API (`/api/v1/qcli/events`):** `GET /groups?q&page&size` (`events:admin`; `group, pattern, source, title?, system?, purge, pauseEffect?, state, durable, parallel, ratePerSecond?, maxAttempts, pending, inFlight, dead, consumers`); `POST /groups/<g>/pause|resume|purge`, `/dead-letters/replay-all|discard-all` (`events:operate`, held by administrators only). System groups (`flows.triggers`, `flows.waits`, `jobs.events`, `identity.links`) need `confirm=<group>` (409 `confirm_required`); an `instance.*` group is 404 `unknown_group`; 409 `not_supported_by_transport`. Commands: `events groups`, `events group pause|resume|purge|replay-all|discard-all <group> [--confirm <group>]`. Every attempt is audited (`events.group.*`). Console: Events **Queues** tab (the old Delivery tab) and Actions on a group's page.

## Several copies

On a shared transport every copy publishes `server:heartbeat` every 15 s (version, plugins, what it runs, failing health entries, CPU, memory, event numbers); a copy keeps the last one of each copy 2 minutes. This is in the Node.js server; Python and .NET do not send heartbeats yet. Roles (`web`, `worker`) are planned: every copy is `all` today.

- `GET /api/v1/qcli/status/copies` (`admin:access`): `{ instanceId, transport, heartbeatSeconds, keptSeconds, droppedHeartbeats, items, problems }`; the Console shows it on System, Server. `GET /events/stats` is summed over the copies (`copies`; `?copy=<instanceId>` one copy, 404 `unknown_copy`).
- **Problems** (reported after holding 60 s, health entries `copies:<key>`): `no_consumer:<group>` (backlog, nobody consumes; error), `jobs_not_run`, `flows_not_run`, `outbox_not_run`, `versions`, `plugin_sets` (warnings). A plugin says what it runs with `copyRuns` and `ready`.
- **Probes:** `GET /status/live` (200 while the process serves), `GET /status/ready` (200 when the transport, cache and every plugin's `ready` have started; 503 before); no sign-in.
- **Logs:** warnings and errors of other copies arrive as `log:remote` (20 a second per copy) with the copy's host and id.
- **Share:** a durable transport, the plugins' database, a config store (a RabbitMQ pause lives in the settings store; a file is per host), the cache in `redis` or `hybrid`, a distinct `QCLI_DEPLOYMENT_ID` per deployment. WebSocket tickets are in the memory of the issuing copy: use sticky sessions.

## Server cache

The server has one cache with tags, single flight and stores for memory or Redis; a plugin gets `context.cache`, already the namespace of its id.

- **API:** `get(key)` (`undefined`: not there, `null` is a value), `set(key, value, { ttl, slidingTtl, tags, staleWhileRevalidate })`, `delete`, `getOrCreate(key, factory, options)` (single flight: concurrent callers run the factory once; a throwing factory caches nothing), `deleteByTag`, `deleteByPrefix`, `namespace(name)`, `invalidateOn(pattern, event => tags)`. Values are JSON; keys 1 to 512 characters, namespace is the text before the first `:`; at most 16 tags; entries over 1 MB are not stored; default ttl `QCLI_CACHE_DEFAULT_TTL` (300 s).
- **Stores:** `memory` (default, bounded, least recently used out), `redis` and `hybrid` (plugin `cache-redis`; hybrid keeps a small memory in front and emits `cache:invalidated` so other copies drop their memory; use a shared events transport with several copies). `QCLI_CACHE_BACKEND`. Redis Cluster is not supported.
- **Plugin identity is not a boundary against a hostile plugin:** stamping, namespaces and the read-only catalog stop mistakes and plugins that follow the rules, not code that reaches for the host's objects in the same process. Install only plugins you trust. With several deployments on one Redis set `deploymentId`.
- **Never cache identity in a shared store.** `cache.local` is always this process's memory (5,000 entries, 16 MB; listed in the API as the store `local`, but its private entries, the users' principals, never show their value); the users plugin keeps who a session or token is there (`principalCacheSeconds`, 0 to 60, default 10).
- **HTTP:** `cliEtag`, `cliWeakEtag`, `cliNotModified`, `cliSendCached`, `CliCacheControl`. `cliResponseCache({ cache, ttl, tags })` stores public GET answers and never stores or serves a request with `Authorization`, `Cookie`, `X-Api-Key` or a signed-in caller, nor an answer that is not 200, sets a cookie, or is `private`, `no-store` or `no-cache`. A public API route opts in with `publicApi.guard(permission, { cache: { ttl } })`: the entry is the token's own unless `shared: true`.
- **API and commands:** `GET /api/v1/qcli/cache/stats|keys|entry`, `POST /clear` (`cache:read`, `cache:manage`); `cache stats|keys|get|clear`. Each takes `store` (`--store`): `main` (default), `memory` (two-level mode) or `local`; `stats` lists them in `stores`. A private entry answers `{ private: true, size }`.
