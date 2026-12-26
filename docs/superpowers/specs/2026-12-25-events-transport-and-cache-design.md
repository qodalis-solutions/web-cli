# Event transport and cache: design contract

Date: 2026-12-25. Issues: events are part 1 of cli-server-node#103, cli-server-python#108, cli-server-dotnet#128
(releases R3 and R4 of `2026-12-24-flows-and-events-design.md`); the cache is cli-server-node#104,
cli-server-python#109, cli-server-dotnet#129.

This contract binds the three servers (Node is the reference; Python and .NET port it) and the Console. Names are
given for Node; Python uses the same names in snake_case and .NET in PascalCase with `Async` suffixes unless a
section says otherwise. JSON on the wire is identical on the three servers. Shared vectors
(`2026-12-25-events-cache-vectors.json`, written with the Node implementation) are the judge.

## 1. Intent

Today the event bus is in-process: an event reaches only the subscribers of the server copy that published it, and
nothing survives a restart. Each plugin that caches rolls its own cache, per process, with no shared invalidation.

After this work:

- **Events are redesigned for security** (section 3A): every type declares who may see it and nothing else leaves
  the server; sockets get a new protocol with server-side subscriptions, live permission checks and limits; the
  Console's Events page is rebuilt on it.
- The bus keeps its API and gains a **transport** underneath. The default transport is in memory and behaves as
  today. A database transport and a RabbitMQ transport are plugins: with one of them an event reaches every server
  copy, a subscriber that must act once acts once, and a failed delivery is retried and then kept as a dead letter
  that a person can replay.
- The core has **one cache** every plugin uses: in memory by default, Redis or two-level through a plugin, with tags,
  protection against stampedes, HTTP caching helpers, a response cache for public GETs, and a Console page.

Out of scope: other transports (Redis Streams, NATS, Kafka, cloud queues), a database cache backend, ordered
delivery, a distributed lock for the jobs scheduler (cron jobs still fire on every copy; a separate issue).

## 2. Packaging

| Piece | Node | Python | .NET |
|---|---|---|---|
| Transport and cache contracts | `@qodalis/cli-server-abstractions` (`events`, `cache`) | `qodalis-cli-server-abstractions` | `Qodalis.Cli.Abstractions` (`Events`, `Cache`) |
| Memory transport, bus, cache, HTTP helpers, API, commands | core | core | `Qodalis.Cli` |
| Database transport, plugin id `events-database` | `@qodalis/cli-server-plugin-events-database` (needs the `databases` plugin) | `qodalis-cli-server-plugin-events-database` | plugin id `events-efcore`, `Qodalis.Cli.Plugin.Events.EfCore` (the `*-efcore` pattern of `flows-efcore`) |
| RabbitMQ transport, plugin id `events-rabbitmq` | `@qodalis/cli-server-plugin-events-rabbitmq` (`amqplib`) | `qodalis-cli-server-plugin-events-rabbitmq` (`aio-pika`) | `Qodalis.Cli.Plugin.Events.RabbitMq` (`RabbitMQ.Client` 7) |
| Redis cache, plugin id `cache-redis` | `@qodalis/cli-server-plugin-cache-redis` (`ioredis`) | `qodalis-cli-server-plugin-cache-redis` (`redis.asyncio`) | `Qodalis.Cli.Plugin.Cache.Redis` (`StackExchange.Redis`) |

All packages carry the servers' shared version. The Console changes are in the core app (`src/pages/events`,
`src/pages/cache`), not in a module.

## 3. Instance id

Each server process has an `instanceId`: the option `instanceId`, else `QCLI_INSTANCE_ID`, else a random UUID made
at start. It is in `CliServerResult` / the DI service `CliServerInstance`, in `GET /api/v1/qcli/status` as
`instanceId`, and given to transports and the cache. It never goes into an event's envelope.

## 3A. Events redesigned: who may see what

An independent security review of today's events (report `review-events.md`, 16 findings) is the reason for this
section. Events were built for one trusted administrator: an event without an audience went to every socket, a socket
kept the permissions it had when it opened, the browser received everything and filtered for display, any site could
read an unprotected server's stream, and on two servers anyone allowed to publish could forge another plugin's
events. The redesign's rule is **deny by default, decided once, in the bus, the same on the three servers**.

### 3A.1 Declarations decide

`CliEventDeclaration` becomes `{ type, description, group, audience, schema?, sample?, local?, publishable?,
triggers? }`.

- **`audience`** (required) is who may receive the event outside the server's own code:

  | Value | Receivers |
  |---|---|
  | `"internal"` | nobody: in-process subscribers and groups only |
  | `"authenticated"` | every signed-in user |
  | `{ "permission": "<p>" }` | holders of the permission |
  | `{ "user": true }` | the user the publisher names (`audience.userId` of the publish call); without one, nobody |
  | `{ "permission": "<p>", "user": true }` | that user, or a holder of the permission |

  The declaration is the outer limit. The `audience` argument of `publish` can only **narrow** it: an event reaches a
  person when the declaration admits them **and**, if the publisher gave an audience, that audience admits them too
  (its `userId` or one of its `userIds` is that user, or they hold its `permission`; with users and a permission,
  either). `CliEventAudience` gains `userIds?: string[]` for this. So a type declared
  `"authenticated"` can be published for one user, or for the holders of a permission chosen at run time
  (`notification:changed` does both), and a publisher can never widen what the declaration allows. For
  `{ "user": true }` the publisher's `userId` names the user.
- **An undeclared type is internal.** It reaches in-process subscribers and groups and never a socket, the history
  API of someone without `events:admin`, or another system. Publishing one logs nothing; it is the normal case for
  events a flow invents.
- **`schema`** (JSON Schema of `data`, required unless internal): only the top-level properties it names leave the
  server (sockets, history for people without `events:admin`). Other fields are dropped there, silently in
  production and with a warning per type in development. Data on the wire is at most 16 KB as JSON; a larger one is
  sent as `{ "truncated": true }`.
- **Ownership.** A declared type belongs to the source that declared it. A publish of it from another plugin's bus
  view, from `events publish`, from the HTTP route or from a `publish_event` step is refused (logged as an error,
  delivered to nobody; the command and route answer `reserved_event_type`) unless the declaration says
  `publishable: true`. The bus sets `source`: a plugin's view always stamps its own id (`options.source` is ignored
  there); only the host's own bus reference may name a source, and it is not bound by ownership. A host may let one
  named plugin publish a type of the core (the admin plugin and `config:changed`); nothing else crosses ownership.
  A declaration without a `schema` (an older plugin) gets one from the keys of its `sample`, with a warning; the
  core and the plugins of the server repositories always declare a schema. This replaces the per-command checks of the flows
  contract's section 22.1, which stay as the early, readable refusal.
- **`triggers`** (default true): whether the type may start or resume automation. `false` for `log:*`, `audit:*`,
  `command:*`, `cache:invalidated` and every `local` type: flows event triggers, `wait_for_event` and `on_event`
  jobs never receive them (a trigger that names one literally is the validation issue `event_not_triggerable`).
- **What automation may read.** A flow or job triggered by an event stores its data, readable by `flows:read` or
  `jobs:read`. So: a type whose audience has a permission triggers a flow or job only when that permission is in the
  flow's or job's `permissions`; a type that is `internal` and declared only when they hold `events:admin`; a type
  whose audience is only `{ user: true }` never. A literal type that fails this is the validation issue
  `event_permission` naming what is missing; with a pattern, such events are skipped. Undeclared types and
  `authenticated` ones are free.
- **Chains.** While a handler runs, the bus keeps the event it is handling in the async context (Node
  `AsyncLocalStorage`, Python `contextvars`, .NET `AsyncLocal`); an event published from there without its own
  `causationId` gets that event's id as `causationId`, its `correlationId` (the event's own id when it has none),
  and `hops + 1`. The bus drops an event
  with `hops` over 16 and logs it once per type per minute.
- **Every existing publish is reviewed** against a declaration: each type gets its audience and schema in the
  catalog (the audiences of the README tables; `reports:source-error` and export events without a user become
  permission-scoped as on .NET; `session-kicked` is `{ user: true }`; `notification:changed` is `authenticated`, narrowed at each publish to the
  notification's own user or permission). The catalog test
  of each server fails for a type published in its code and not declared.

### 3A.2 Custom event types

So a flow's own events can reach the Console, an administrator declares types at runtime: stored declarations
(config store section `events.types`), type `^app:[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)*$`, `description`, `audience`
(`internal`, `authenticated` or a permission), `schema` (written in the Console as a list of fields: name, type,
description), `sample?`; always `publishable`, source `custom`, group "Custom". At most 200. API in section 9.

### 3A.3 The raw paths end

`broadcastMessage` (Node), `broadcast_message` and the `broadcast_fn` plugin parameter (Python),
`BroadcastMessageAsync` and the private bus of the legacy `CliJobScheduler` constructor (.NET) and
`cliEventBusFromBroadcast` publish through the bus (`type` from the message, the rest as data) and so follow the
catalog. `NAMESPACE_PERMISSIONS` and the per-namespace defaults are removed. All are marked deprecated.

### 3A.4 Sockets

Rules for every server socket (events v1 and v2, shell, logs, plugin sockets):

- **Origin.** An upgrade that carries an `Origin` header is refused (HTTP 403) unless the origin is the server's own
  or listed in `allowedOrigins`. This holds on a server without sign-in too (it was only checked when
  `allowedOrigins` was set). A client without the header (not a browser) is not affected.
- **Sign-in.** When the server has an auth provider, an events upgrade needs a ticket, whether or not the provider
  protects the HTTP routes. Without any auth provider (a development server) the connection is the local
  administrator.
- **Live permissions.** What a socket may receive is checked against the principal's permissions now, not at
  connect: the auth provider tells the socket manager when a principal changed (`principalChanged(userId)`: user,
  group, token and session changes of the users plugin), and each socket's principal is resolved again then and at
  least every 30 seconds. A socket whose session ended is closed (as today).
- **Limits** (options `sockets: { perUser, total, queueEvents, queueBytes }`): at most 20 events sockets per user
  and 1,000 per server (HTTP 429 at the upgrade); inbound frames at most 8 KB and 20 a 10 seconds (close 4408);
  per socket at most 1,000 queued events or 4 MB: beyond that events for it are dropped and counted, it is told
  (v2) when it drains, and a socket that does not drain for 30 seconds is closed (4409). Sends never block the
  publisher or other sockets, and one socket's events keep their order.
- Personalizers (`notification:changed`) and log redaction are the same on the three servers (.NET gains Node's
  redaction list for `log:entry` and the logs socket).

**Protocol v2**, `/ws/v2/qcli/events` (text frames of JSON):

| Direction | Frame |
|---|---|
| server | `{ "op": "hello", "v": 2, "instanceId": "…", "limits": { "subscriptions": 32, "patterns": 16 } }` on open |
| client | `{ "op": "subscribe", "id": "<1 to 64 chars>", "patterns": ["job:*", "flow:run-failed"] }` |
| server | `{ "op": "subscribed", "id": "…", "patterns": [...] }` (the patterns kept; a malformed one is an `error`) |
| client | `{ "op": "unsubscribe", "id": "…" }` → `{ "op": "unsubscribed", "id": "…" }` |
| server | `{ "op": "event", "subs": ["<ids that match>"], "event": { "id", "type", "time", "source", "correlationId"?, "causationId"?, "data" } }` |
| server | `{ "op": "lagged", "dropped": <n> }` after drops, when the queue drained |
| both | `{ "op": "ping" }` → `{ "op": "pong" }` |
| server | `{ "op": "error", "code": "bad_frame" \| "too_many_subscriptions" \| "bad_pattern", "message": "…", "id"? }` |

A socket receives nothing until it subscribes; the server filters by subscription and by audience. Subscribing to a
pattern never fails for lack of permission: events the person may not see simply do not arrive.

`GET /api/v1/qcli/capabilities` gains `sockets: { "events": [1, 2] }` (the protocol versions of the events socket).
A client reads it before connecting: without the field (an older server) it uses v1 and never tries v2. An upgrade
to a path the server does not serve under `/ws/v<n>/qcli/` or `/ws/qcli/` is refused at once with HTTP 404.

**v1** (`/ws/v1/qcli/events`, `/ws/qcli/events`) stays for the web CLI's packages: the flat message
`{ ...data, type, timestamp }`, an implicit subscription to `*`, the same audience, schema, origin and limit rules.
Deprecated; not removed before servers 1.0. The Console moves to v2.

### 3A.5 Signed events between copies

The RabbitMQ transport signs each message: setting `secret` (default `QCLI_EVENTS_SECRET`, at least 32 characters,
required: without it the plugin reports `needs_configuration`), header `x-qcli-signature` = hex HMAC-SHA256 of the
body. A message without a valid signature is never delivered: it goes to the group's dead queue with the error
`bad signature` (a broadcast one is dropped and counted). The database transport trusts its database, as every
store does.

## 4. The bus over a transport

### 4.1 Subscribing

`subscribe(pattern, handler, options?)` gains `CliEventSubscribeOptions { group?: string; maxAttempts?: number }`.

- **Without `group`: broadcast.** Every server copy that subscribes receives every matching event, whichever copy
  published it. Best effort: a copy that is down misses what was published meanwhile, a failing handler is logged
  and not retried. This is what `subscribe(pattern, handler)` meant so far, extended across copies.
- **With `group`: one handler acts.** Among all copies that subscribe with the same group name, one receives each
  matching event. Delivery is at least once: an event is delivered again when its handler throws, exceeds 60 seconds,
  or its copy dies. Handlers must be idempotent (`event.id` is stable across deliveries). After `maxAttempts`
  failed deliveries (default 5, 1 to 10) the event becomes a **dead letter** of that group. Order is not kept.
- A group name is `^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)+$` (`<plugin>.<purpose>`, e.g. `flows.triggers`), has one
  pattern and one handler per process; a second subscription with the same group in one process throws. Two copies
  subscribing one group with different patterns is a configuration error the transport logs once; each copy keeps
  what it asked for.
- `unsubscribe` of a group stops this copy consuming; the group and its pending events stay (another copy, or this
  one after a restart, continues). Groups that no copy subscribed for 7 days are removed with their dead letters.

- **`parallel`** (option, 1 to 100, default 10): how many deliveries of the group run at once in one copy.
- **Batches.** `subscribeBatch(pattern, handler, { group, maxBatch?, maxAttempts? })` is a group whose handler
  receives a list of events (at most `maxBatch`, 1 to 200, default 50; one call at a time per copy). It succeeds or
  fails as a whole: when it throws, every event of the call is delivered again by the rules above, each counting an
  attempt. A transport hands over what is ready, without waiting to fill a batch. For consumers that answer many
  events with one query.

The delays between deliveries of one event to one group are fixed: 5 s, 30 s, 3 min, 18 min, then 18 min each.

### 4.2 Publishing

`CliEventPublishOptions` gains `local?: boolean`. A local event never leaves the process: it reaches this copy's
broadcast subscribers and nobody else (no groups, no transport). `log:entry`, `server:restart-required` and
`server:plugins-changed` are published local. `CliEventDeclaration` gains `local?: boolean`, shown by the catalog; a
declared local type is published local whatever the caller passes.

`publish` still never rejects. It resolves when the transport accepted the event. On the memory transport it first
awaits every broadcast subscriber of this process in subscription order (as today), then starts the first delivery
to each group inside the call without waiting for it: a group handler that does not await has finished when
`publish` resolves, one that awaits finishes later, and a failure is retried either way. `bus.idle()` resolves when
no group delivery is pending or running (for tests and shutdown). Code must not rely on
handlers having finished when `publish` resolves on another transport. When the transport refuses an event (broker
down, database down) the bus logs it, reports the service `events` as failing (`serviceHealth`), still delivers it to
this copy's broadcast subscribers, and drops it for the rest. A publisher that must not lose an event uses the
outbox (section 7).

The audience travels with the event, so the sockets of every copy apply it.

### 4.3 Start and stop

Plugins subscribe while they mount, possibly before a transport plugin mounted. The bus therefore attaches to the
transport when the server finished mounting (`bus.start()`, called by the server; .NET: a hosted service that starts
before every other hosted service of the plugins). Events published before that are held (at most 10,000; then the
oldest are dropped with one warning) and sent in order at start. A group subscribed after start (a plugin installed
at runtime) is added to the running transport. At shutdown the bus stops consuming, waits up to 10 seconds for
running handlers, and stops the transport; an event whose handler was cut is delivered again later.

### 4.4 The transport contract

```ts
interface ICliEventTransport {
    readonly name: string;                 // 'memory', 'database', 'rabbitmq'
    readonly durable: boolean;             // groups and dead letters survive a restart
    start(host: CliEventTransportHost): Promise<void>;
    stop(): Promise<void>;
    /** Accepts events for every group and every other copy. Rejects when it could not. */
    publish(events: CliEvent[]): Promise<void>;
    addGroup(group: CliEventGroup): Promise<void>;
    removeGroup(name: string): Promise<void>;
    stats(): Promise<CliEventTransportStats>;
    deadLetters(group: string, page: number, size: number): Promise<{ items: CliEventDeadLetter[]; total: number }>;
    replay(group: string, ids?: string[]): Promise<number>;    // ids omitted: all of the group
    discard(group: string, ids?: string[]): Promise<number>;
}
interface CliEventTransportHost {
    instanceId: string;
    /** Delivers an event another copy published to this copy's broadcast subscribers. */
    deliverBroadcast(event: CliEvent): Promise<void>;
    log: { warn(message: string, error?: unknown): void; error(message: string, error?: unknown): void };
    health: { ok(): void; failing(message: string): void };
}
interface CliEventGroup { name: string; pattern: string; maxAttempts: number; source: string; handler: CliEventHandler }
interface CliEventGroupStats { group: string; pattern: string; source: string; pending: number; inFlight: number; dead: number; lastDeliveredAt?: string }
interface CliEventTransportStats { name: string; durable: boolean; instances?: number; groups: CliEventGroupStats[] }
interface CliEventDeadLetter { id: string; group: string; event: CliEvent; attempts: number; error: string; failedAt: string }
```

The bus delivers an event to the publishing copy's own broadcast subscribers itself; a transport delivers a published
event to the **other** copies' broadcast subscribers and to groups. `error` of a dead letter is the last failure's
message, at most 2,000 characters. A dead letter's `id` is unique within its group.

A host or plugin sets the transport with `builder.setEventTransport(transport)` (Python `set_event_transport`, .NET
`services.AddCliEventTransport<T>()`). Two plugins setting one is a mount error naming both. `QCLI_EVENTS_TRANSPORT`
(or the option `events: { transport }`): unset, the mounted transport plugin wins, else memory; `memory` ignores
transport plugins; `database` or `rabbitmq` fails the start when that plugin is not mounted.

### 4.5 Memory transport (default)

One process: broadcast to others is nothing; groups are queues in memory with the same retries, the same delays and
dead letters (at most 1,000 per group, oldest dropped). `durable` is false: everything is lost at restart. The first
delivery to a group starts inside `publish` (section 4.2); retries run on timers.

### 4.6 History

Each copy keeps the last 1,000 non-local events it published or received (a ring in memory, whatever the transport)
for `events list` and the Console. It is a view for people, not a log.

## 5. Database transport

Storage through the `databases` plugin (Node, Python: setting `database`, the name of one of its databases) or EF
Core (.NET `events-efcore`, settings as `flows-efcore`). Migration source `qcli-events`. Providers: SQLite,
PostgreSQL, MySQL, SQL Server (.NET: the EF providers the `*-efcore` plugins have).

| Table | Columns |
|---|---|
| `QcliEvents` | `Id` (event id, key), `Type`, `Source`, `Timestamp`, `DataJson`, `AudienceJson`, `CorrelationId?`, `CausationId?`, `Hops`, `CreatedAt` |
| `QcliEventGroups` | `Name` (key), `Pattern`, `Source`, `Kind` (`group` or `instance`), `MaxAttempts`, `SeenAt`, `DeliveredAt?` |
| `QcliEventDeliveries` | `Id` (key), `EventId`, `GroupName`, `Status` (`pending`, `dead`), `Attempts`, `AvailableAt`, `ClaimToken?`, `LeaseUntil?`, `Error?`, `FailedAt?` |

- **Publish:** one transaction inserts the event and one delivery per row of `QcliEventGroups` whose pattern matches
  (the group list is read from the table and cached for 5 seconds). An event no group takes is not stored. An event
  id that exists already is skipped (publishing is idempotent by id). Publishes are written in batches without a
  timer: a batch is written after one turn of the event loop, and what arrives while it commits forms the next one
  (at most 100 events each); `publish` resolves when its batch committed. (A fixed 20 ms window was measured to cut
  flow throughput to 40%, since every flow step awaits its publishes.)
- **Broadcast** uses the same rows: each copy registers the group `instance.<instanceId>` (`Kind = instance`,
  pattern `*`, one attempt, no dead letters) and consumes it; a publisher writes no delivery for its own instance.
  A copy refreshes `SeenAt` of its instance group every 20 seconds; instance groups not seen for 2 minutes are
  deleted with their deliveries by any copy.
- **Consume:** every copy polls each group it subscribes (setting `pollMs`, default 1,000; a publish in the same
  process wakes its poll at once): the claim is the flows store's pattern (candidates by `AvailableAt <= now` and no
  live lease, then one conditional `UPDATE` setting `ClaimToken` and `LeaseUntil = now + 120 s`, then read by token),
  at most 50 per claim (a batch group: its `maxBatch`), handlers run with the group's `parallel`. A claim counts as an
  attempt, so an event whose copy dies in the handler every time ends as a dead letter. Success deletes the delivery
  and sets the group's last delivery time (`QcliEventGroups.DeliveredAt`); failure sets `Attempts`, `Error`, and `AvailableAt` by section 4.1, or `Status = dead`.
- **Replay** sets a dead delivery back to `pending` with `Attempts = 0`; **discard** deletes it.
- **Retention:** events older than `retentionHours` (default 72) that have no delivery left are deleted hourly, 1,000
  per statement. A dead letter keeps its event.
- **Stats** are counts by group and status (`inFlight`: a live lease); `instances`: live instance groups.
- Settings: `database`, `pollMs`, `retentionHours`. Without the `databases` plugin (or without the named database)
  the plugin reports `needs_configuration` and the server stays on memory.

## 6. RabbitMQ transport

Settings: `url` (secret; default `QCLI_RABBITMQ_URL`), `exchange` (default `qcli.events`), `prefetch` (default 10).

- **Topology** (all durable unless said): topic exchange `<exchange>`. Routing key of an event: its type with `:`
  replaced by `.`. Binding key of a pattern: `*` → `#`, `ns:*` → `ns.#`, else the type's routing key. A consumer
  checks every message against its pattern with the bus's own rule and acknowledges and drops what does not match
  (a binding can match more than the pattern).
- **Group** `g`: queue `<exchange>.g`, bound by its pattern; retry queues `<exchange>.g.retry.5s`, `.30s`, `.3m`,
  `.18m` with `x-message-ttl` and dead-lettering to the default exchange with the group queue as routing key; dead
  queue `<exchange>.g.dead`. A failed delivery is acknowledged and republished (with confirm) to the retry queue of
  its attempt, or to the dead queue, with headers `x-qcli-attempts`, `x-qcli-error`, `x-qcli-failed-at`.
- **Broadcast:** each copy has an exclusive auto-delete queue `<exchange>.instance.<instanceId>` bound with `#`,
  consumed with automatic acknowledgement; messages whose `app_id` is its own instance id are dropped.
- **Messages:** persistent, `message_id` = event id, `app_id` = instance id, `content_type`
  `application/cloudevents+json`, body CloudEvents 1.0 structured JSON: `specversion: "1.0"`, `id`, `type`,
  `source: "qcli/<source>"`, `time`, `datacontenttype: "application/json"`, `data`, and the extension attributes
  `qcliaudience` (object), `qclicorrelationid`, `qclicausationid`, `qclihops`. A message that is not such a document
  goes to the group's dead queue with the error `not a CloudEvents message`.
- **Publish** on a confirm channel; `publish` resolves on the broker's confirm and rejects on a nack or after 10
  seconds. The connection reconnects with backoff 1 s to 30 s and declares its topology again; while it is down
  `publish` rejects at once and the health entry `events` is failing.
- **Dead letters:** `total` is the dead queue's message count. A page is read with `basic.get` and every message is
  put back (nack with requeue); only the first 200 can be listed. Replay gets the messages, republishes the chosen
  ones to the group queue with attempts 0 and acknowledges them; discard acknowledges them. A dead letter's `id` is
  its event id.
- **Stats:** `pending` is the group queue's message count plus its retry queues', `inFlight` this copy's
  unacknowledged count, `dead` the dead queue's count, `instances` not given. Only the groups this copy
  subscribes are listed (the broker cannot list the others without its management API); the Console says so.

## 7. Outbox

For a change and its event that must not get out of step, the event is written in the same database transaction as
the change and relayed afterwards.

- Table `QcliEventOutbox` (`Id` event id, `Type`, `DataJson`, `AudienceJson`, `OptionsJson`, `CreatedAt`) in the
  database of the change; migration source `qcli-events-outbox`, added by the helper the first time it is used on a
  database.
- Node, Python (`databases` plugin): `databases.outbox(name).enqueue(session, type, data?, audience?, options?)`
  inserts the row in the caller's session (the caller owns the transaction). .NET (`databases-efcore`):
  `modelBuilder.AddCliEventOutbox()` and `dbContext.EnqueueCliEvent(type, data, audience, options)`, saved with the
  caller's `SaveChanges`; `services.AddCliEventOutbox<TContext>()` starts the relay.
- **Relay:** per database, one copy at a time (the migration runner's lock primitive, key `qcli-outbox:<database>`,
  held while relaying; SQLite needs none) reads up to 100 rows in `CreatedAt` order every second, publishes them with
  `bus.publishDurable` (the transport first, rejecting when it refuses; this copy's broadcast subscribers only after
  it accepted), and deletes them. A row may name any `source`: who can write the database is trusted. Rows stay when the transport refuses; the event id makes a repeat harmless on the
  database transport, and group handlers are idempotent by contract.

## 8. Existing subscribers

| Subscriber | Becomes |
|---|---|
| Events WebSocket (`*`) | broadcast |
| Flows event triggers | group `flows.triggers` (runs keep their dedup key) |
| Flows `wait_for_event` | group `flows.waits`, with waits in the store (below) |
| Jobs defined at runtime, `on_event` | group `jobs.events` |
| Identity, `user:deleted` | group `identity.links` |
| Reports, `reports.schedules.changed`; flows `server:plugins-changed`; .NET update checker | broadcast (the two `server:` types are local) |

**Event waits move into the flows store.** Table `FlowEventWaits` (`Id`, `RunId`, `StepId`, `TokenId`, `Type`,
`MatchJson`, `CreatedAt`; index on `Type`; migration in `qcli-flows`). A `wait_for_event` step inserts its row in the
checkpoint that parks it and the row is deleted when the step leaves (event, timeout, cancel, run end). `flows.waits` is a batch group (`maxBatch` 200): for each batch it reads the waits whose `Type` is among the
events' types in one query, evaluates `match`, checks the run's permissions against the type (section 3A.1), and
signals each matching run (the durable signal of the flows contract). No timer. Nothing is kept in memory and nothing is
rebuilt at start. A wait can be satisfied by an event published shortly before it began (queue latency); the docs
say so. This closes engine finding 12 of the review.

## 9. Events API, commands, permissions

Core permissions (group "Events"): `events:read` (the Events page, the catalog, history, transport),
`events:publish`, `events:admin` (dead letters, replay, discard, connections, custom types, internal events in
history).

| Route (`/api/v1/qcli/events`) | Permission | Answer |
|---|---|---|
| `GET /catalog?page&size&q&source` | `events:read` | `{ items: [{ type, description, group, source, audience, schema?, sample?, local?, publishable?, triggers?, custom? }], total }` sorted by type; a type whose audience the caller is not in is listed without `schema` and `sample` |
| `POST /publish` | `events:publish` | body `{ type, data? }`: a publishable or undeclared type (else 403 `reserved_event_type`); `data` must match a declared schema (400 `invalid_data` with the issues); source `manual`; audited `events.publish` |
| `GET /types`, `POST /types`, `PUT /types/{type}`, `DELETE /types/{type}` | `events:read` to list, `events:admin` to change | custom types (section 3A.2); 400 `invalid_type` with issues, 409 `type_taken` (declared by a plugin or existing); audited |
| `GET /transport` | `events:read` | `{ name, durable, instanceId, instances?, groups: CliEventGroupStats[] }`, groups sorted by name |
| `GET /history?page&size&type&q&correlationId` | `events:read` | `{ items: [{ id, type, timestamp, source, correlationId?, causationId?, hops, data }], total }`, newest first; `type` is a bus pattern, `q` matches type and source. Each event is shown by its audience and with its schema's fields only; `events:admin` sees every event with all of its data |
| `GET /connections?page&size` | `events:admin` | `{ items: [{ id, connectedAt, protocol: 1 \| 2, userId?, userName?, address, subscriptions, sent, dropped }], total }`; `address` honours `trustProxy`. `GET /api/v1/qcli/ws/clients` answers the same under the same permission (deprecated) |
| `GET /dead-letters?group&page&size` | `events:admin` | `{ items: CliEventDeadLetter[], total }`; `group` required (400 `group_required`), unknown group 404 `unknown_group` |
| `POST /dead-letters/replay` | `events:admin` | body `{ group, ids? }` → `{ replayed }` |
| `POST /dead-letters/discard` | `events:admin` | body `{ group, ids? }` → `{ discarded }` |

`size` is 1 to 100, default 20. Replay and discard are audited (`events.replay`, `events.discard`, details: group
and count). Commands of the core `events` processor: `events catalog`, `events publish <type> [--data <json>]`,
`events list [--type] [--q] [--correlation <id>] [--page] [--size]`, `events tail [pattern...]` (a stream command:
subscriptions with the caller's audience until stopped), `events transport`, `events connections`,
`events types [add|update|remove]`, `events dead-letters --group <g> [--page] [--size]`,
`events replay --group <g> [--id <id>...] [--all]`, `events discard --group <g> [--id <id>...] [--all] [--yes]`
(one of `--id` and `--all` is required). They are MCP tools through the commands provider, as every command. Text
of an event printed to a terminal has its control characters removed.

## 10. Console: Events page, redesigned

The page needs `events:read` (it needed nothing). The Console's socket context speaks protocol v2: pages and
extensions call `subscribe(patterns, handler)`, the context keeps one socket, merges subscriptions, re-subscribes
after a reconnect, and surfaces `lagged`. Nothing subscribes to `*` except the Live tab when the person asks for it.

Tabs (the tab, filters and pagers are in the URL):

- **Live.** The person chooses what to watch: patterns typed as chips, or types picked from the catalog grouped by
  plugin (nothing is watched until they choose; the last choice is remembered in the browser). The server filters.
  A row shows time, type, source and a one-line summary; opening it shows the envelope and the data, "Copy as
  JSON", and "Related" (the events with the same correlation id, from history, drawn as the chain by causation;
  when the correlation is a flow run or a job run, a link to it). Pause, clear, a counter of events dropped because
  the browser was slow.
- **History.** The server's recent events (the last 1,000 of this copy) with filters for type pattern, text and
  correlation id, paged; the same detail view.
- **Catalog.** Every type, grouped by plugin, searchable: description, who may see it in words ("Signed-in users",
  "People with jobs:read", "Only the user concerned", "Server only"), badges (local, publishable, does not trigger
  automation, custom), its schema as a field list, the sample, and **who reacts to it** (the delivery groups whose
  pattern matches, with their plugin). For a publishable type and `events:publish`: "Publish a test event", a form
  built from the schema (the kit's schema form), with the result shown in Live. With `events:admin`: "New event
  type", edit and delete for custom types, a form with the field list editor and an audience choice.
- **Delivery** (`events:read`): the transport (name, durable or not, this copy's id, copies when known) and the
  groups table (group, pattern, plugin, pending, in flight, dead letters, last delivery). A group with dead letters
  opens them (`events:admin`): paged, with type, time, attempts, error and data; Replay and Discard for the
  selection and for all of the group, each behind a confirmation. On a transport that is not durable a note says
  groups and dead letters are lost at restart.
- **Connections** (`events:admin`): who is connected: user, since when, address, protocol, subscriptions, sent,
  dropped; paged.

A server that does not know protocol v2 (an older server) gets the old page. Every text in the 11 languages; lists
paged; error boundaries as on every page. Console extensions receive events through the host's `subscribe`, with
the signed-in person's audience.

## 11. Cache: the API

```ts
interface ICliCache {
    get<T = unknown>(key: string): Promise<T | undefined>;                       // undefined: not there
    set(key: string, value: unknown, options?: CliCacheOptions): Promise<void>;
    delete(key: string): Promise<boolean>;
    getOrCreate<T>(key: string, factory: () => Promise<T>, options?: CliCacheOptions): Promise<T>;
    deleteByTag(tag: string): Promise<number>;
    deleteByPrefix(prefix: string): Promise<number>;
    /** A view whose keys, prefixes and tags are prefixed with `name:`. */
    namespace(name: string): ICliCache;
    /** Deletes tags when an event arrives (a broadcast subscription); returns the unsubscribe function. */
    invalidateOn(pattern: string, tags: (event: CliEvent) => string[]): () => void;
}
interface CliCacheOptions {
    ttl?: number;                    // seconds; default the server's defaultTtl (300); 0 or less: not stored
    slidingTtl?: number;             // seconds; each read moves the expiry, never beyond `ttl` from the write
    tags?: string[];
    staleWhileRevalidate?: number;   // seconds after expiry in which getOrCreate answers the old value and refreshes once
}
```

- Python: `get` returns the sentinel `CACHE_MISS` when not there (`None` is a value). .NET: `GetAsync<T>` returns
  `CliCacheResult<T> { bool Found; T? Value }`.
- **Values are JSON.** A value is serialized when written and parsed on every read, on every backend, so two readers
  never share an object and every backend behaves alike. A value that cannot be serialized makes `set` throw. `null`
  is a value: caching "not found" is `set(key, null, { ttl })`.
- **Keys** are text of 1 to 512 characters without control characters. The **namespace** of a key is its text up to
  the first `:` (a key without one is in the namespace `default`). **Tags** follow the key rule, at most 16 a key.
  A plugin receives `context.cache`, already the namespace of its id; the whole cache is the plugin service `cache`
  and `CliServerResult.cache` / the DI service `ICliCache`.
- **Size:** an entry over `maxEntryBytes` (default 1 MB of JSON) is not stored: `set` resolves, the counter
  `rejected` grows.
- **`getOrCreate`** runs `factory` once for concurrent callers of one key in a process (single flight); with a shared
  backend it also takes a lock in the backend for at most 10 seconds, and a caller that waited for a lock reads the
  key again before running its own factory. A factory that throws caches nothing and every waiting caller gets the
  error. With `staleWhileRevalidate`, a caller in that window gets the old value at once and one refresh runs in the
  background; a failed refresh keeps the old value until the window ends.
- **Counters** per namespace: `hits`, `misses`, `sets`, `evictions`, `rejected`, and the factory's count and total
  time. Per process, reset at start.

### 11.1 Stores

The cache class of the core does serialization, namespaces, single flight, stale-while-revalidate and counters over
a store:

```ts
interface ICliCacheStore {
    readonly name: string;                       // 'memory', 'redis', 'hybrid', 'distributed'
    readonly shared: boolean;                    // other server copies see the same entries
    readonly lists: boolean;                     // keys() and sizes are supported
    get(key: string): Promise<CliCacheStored | undefined>;
    set(key: string, entry: CliCacheStored): Promise<void>;
    delete(key: string): Promise<boolean>;
    deleteByTag(tag: string): Promise<number>;
    deleteByPrefix(prefix: string): Promise<number>;     // '' deletes everything
    keys(prefix: string, q: string, page: number, size: number): Promise<{ items: CliCacheKeyInfo[]; total: number }>;
    stats(): Promise<{ entries: number; bytes: number; namespaces: { name: string; entries: number; bytes: number }[] }>;
    lock?(key: string, ms: number): Promise<(() => Promise<void>) | undefined>;   // undefined: someone else holds it
    start?(host: { instanceId: string; bus: ICliEventBus }): Promise<void>;
    stop?(): Promise<void>;
}
interface CliCacheStored { value: string; writtenAt: number; expiresAt: number; staleUntil: number; slidingMs?: number; maxExpiresAt?: number; tags: string[] }
interface CliCacheKeyInfo { key: string; bytes: number; expiresAt: string; tags: string[] }
```

A plugin replaces the store with `builder.setCacheStore(store)` (Python `set_cache_store`, .NET
`services.AddCliCacheStore<T>()`); two doing so is a mount error. `QCLI_CACHE_BACKEND` (or the option
`cache: { backend }`): unset, a mounted store plugin wins, else memory; `memory` ignores store plugins; `redis` or
`hybrid` fails the start when `cache-redis` is not mounted and sets its mode.

- **Memory store (default):** least recently used first out, bounded by `maxEntries` (default 10,000;
  `QCLI_CACHE_MAX_ENTRIES`) and `maxBytes` (default 64 MB of values; `QCLI_CACHE_MAX_BYTES`); expired entries are
  removed on read and by a sweep every 30 seconds; a tag index. `QCLI_CACHE_DEFAULT_TTL` sets `defaultTtl`.
- **Redis store** (`cache-redis`, mode `redis`): key `<keyPrefix><key>` (default prefix `qcli:cache:`) holding the
  stored entry as JSON with `PX`; a tag is the set `<keyPrefix>~tag:<tag>` of keys, given the longest expiry of its
  members; `deleteByTag` removes the members and the set in one script; `deleteByPrefix` and `keys` use `SCAN`;
  `lock` is `SET NX PX` released by a compare-and-delete script. Settings: `url` (secret; default
  `QCLI_CACHE_REDIS_URL`), `keyPrefix`, `mode` (`redis` or `hybrid`, default `hybrid`). .NET uses a host-registered
  `IConnectionMultiplexer` when no `url` is set. `shared` true, `lists` true.
- **Two-level store** (mode `hybrid`): a memory store in front (at most 2,000 entries, an entry lives there at most
  30 seconds) and Redis behind. Reads try memory, then Redis (filling memory). Every write and delete goes to Redis,
  then drops the key from this copy's memory and publishes the broadcast event `cache:invalidated`
  `{ keys?: string[], tags?: string[], prefixes?: string[] }` (declared in the catalog, permission `cache:read`);
  every other copy drops those from its memory. With the memory event transport other copies learn nothing, and
  their memory is stale for at most the 30 seconds: the docs say to use a shared event transport with several
  copies.
- **.NET `IDistributedCache` store** (`services.AddCliCacheOverDistributedCache()`, name `distributed`): for hosts
  that already configured a distributed cache. Tags and prefixes are kept by versions: each tag and each
  `:`-terminated prefix of a key has a version entry; an entry records the versions it was written under and is a
  miss when one changed; `deleteByTag` and `deleteByPrefix` (only prefixes that end with `:`, or empty) bump the
  version and answer 0. `lists` false: `keys` answers empty and sizes are 0; the Console says the backend cannot
  list. .NET only.

## 12. HTTP caching

In the abstractions (`http/cache`), used by the core and plugins:

- `cliEtag(body: string | Buffer)`: `"` + base64url of the first 16 bytes of SHA-256 + `"`. `cliWeakEtag(version)`:
  `W/"<version>"`.
- `CliCacheControl`: `publicShort` = `public, max-age=60, stale-while-revalidate=300`; `revalidate` =
  `private, max-age=0, must-revalidate`; `noStore` = `private, no-store`; `immutable` =
  `public, max-age=31536000, immutable`.
- `cliNotModified(requestHeaders, { etag?, lastModified? })`: true when `If-None-Match` matches (weak comparison, a
  list, or `*`); `If-Modified-Since` is looked at only without `If-None-Match` (whole seconds).
- `cliSendCached(req, res, { etag?, lastModified?, cacheControl, vary? }, send)`: sets the headers, answers 304
  without a body when not modified (GET and HEAD only), else calls `send`.
- The existing hand-written ETag answers (flows `/steps` and `/schema`, the jobs definition schema, the content
  public API, Console module files) use these helpers and keep their header values.
- **Static files:** files of the Console under `/qcli/admin/assets/` (hashed names) and a Console module entry
  requested with its `?v=` hash are sent `immutable`; `index.html` and unversioned module files stay `no-cache`.

### 12.1 Response cache

`cliResponseCache({ ttl, tags?, vary?, cache })` is a middleware for public GET and HEAD routes (Python: a route
dependency/wrapper, .NET: an endpoint filter and `[CliResponseCache]`).

- **Never** for a request that carries `Authorization`, `Cookie`, `X-Api-Key` or a resolved principal, nor for a
  method other than GET and HEAD. Such a request passes through untouched and gets no `X-Cache` header.
- A response is stored only with status 200, no `Set-Cookie`, a `Cache-Control` without `private`, `no-store` or
  `no-cache`, and a body within `maxEntryBytes`.
- Key: `http:<METHOD of GET>:<path>?<query sorted by name then value>|<the values of the vary headers, lower case>`;
  `vary` defaults to `accept-language` and `accept-encoding` is never part of it (the body is stored uncompressed).
  HEAD is answered from GET's entry.
- A hit sends the stored status, content type, body, `ETag` (of the body), `Cache-Control`, `Vary`, `Age` and
  `X-Cache: HIT`, and answers 304 to a matching conditional request; a miss sends `X-Cache: MISS`.
- `tags` is a list or a function of the request; entries are tagged with them and with `http`.
- **First use:** the content plugin's public endpoints (tags `content:articles`, `content:article:<slug>`,
  invalidated on the plugin's change event `content:changed`, internal, with `invalidateOn`).
- **Public API routes** are different: their callers carry a host token, so the rule above would never cache them.
  The public-api plugin's route option `guard(permission, { cache: { ttl, tags?, shared? } })` caches **after** the
  guard authenticated and counted the request. By default the entry is the token's own (the token id is part of the
  key), so one caller never receives another's answer. `shared: true` uses one entry for every token of that route:
  the host states that the answer does not depend on who asks. A request with a `Cookie` is never cached.

## 13. First adopters

- **Users plugin:** the principal of a session or API token (user, groups, effective permissions) is cached under
  `users:principal:<session or token id>` for `principalCacheSeconds` (plugin setting, default 10, 0 turns it off),
  tagged `users:user:<id>` and `users:group:<id>` for each group, and invalidated on the plugin's own `user:*`,
  `group:*`, `session:*` and `token:*` events. The last-activity write of a session is throttled to once a minute,
  as API tokens already are. Signing out, kicking a session, deleting a token and changing a password delete the
  entry directly besides publishing.
- **Admin plugin:** Plugin store lists and details (`admin:marketplace:*`, 300 seconds, tag `admin:marketplace`);
  the Console's Refresh sends `refresh=1`, which deletes the tag first.
- **Data explorer:** a source's schema (`data-explorer:schema:<source>`, 600 seconds); "refresh schema" deletes it.
- **Weather:** its own cache class is replaced by the core cache (same 10 minutes, same single flight).

## 14. Cache API, commands, permissions, Console

Permissions (group "Cache"): `cache:read`, `cache:manage`.

| Route (`/api/v1/qcli/cache`) | Permission | Answer |
|---|---|---|
| `GET /stats` | `cache:read` | `{ backend, shared, lists, entries, bytes, maxEntries?, maxBytes?, defaultTtl, namespaces: [{ name, entries, bytes, hits, misses, sets, evictions, rejected, factoryCount, factoryMs }] }`, namespaces sorted by name |
| `GET /keys?namespace&q&page&size` | `cache:read` | `{ items: CliCacheKeyInfo[], total }` sorted by key; empty when the backend cannot list |
| `GET /entry?key` | `cache:manage` | `{ key, bytes, expiresAt, tags, value }` (`value`: the JSON text, cut at 4,096 characters with `truncated: true`); 404 `not_found` |
| `POST /clear` | `cache:manage` | body exactly one of `{ key }`, `{ tag }`, `{ namespace }`, `{ all: true }` → `{ deleted }`; else 400 `invalid_request`; audited `cache.clear` with what was cleared |

Commands (core processor `cache`): `cache stats [--namespace <n>]`, `cache keys [--namespace] [--q] [--page]
[--size]`, `cache get <key>`, `cache clear (--key <k> | --tag <t> | --namespace <n> | --all) [--yes]`; MCP tools
through the commands provider.

**Console page "Cache"** (`/cache`, group "system", permission `cache:read`): the backend and whether it is shared;
tiles for entries, size, hit rate; the namespaces table (entries, size, hits, misses, hit rate, evictions) with
"Clear" per namespace; the keys list (namespace filter, search, paged) where a row opens the entry (`cache:manage`)
and can delete it; "Clear by tag" and "Clear everything", each behind a confirmation. 11 languages.

Health: a store that cannot be reached reports the service `cache` failing; the cache then behaves as empty
(`get` misses, `set` does nothing, `getOrCreate` runs the factory) and never throws for a backend failure.

## 15. Configuration summary

| Option / variable | Default | Meaning |
|---|---|---|
| `instanceId`, `QCLI_INSTANCE_ID` | random | this copy's id |
| `events.transport`, `QCLI_EVENTS_TRANSPORT` | the mounted plugin, else `memory` | section 4.4 |
| `QCLI_RABBITMQ_URL` | none | default of `events-rabbitmq`'s `url` |
| `cache.backend`, `QCLI_CACHE_BACKEND` | the mounted plugin, else `memory` | section 11.1 |
| `cache.maxEntries`, `QCLI_CACHE_MAX_ENTRIES` | 10,000 | memory store |
| `cache.maxBytes`, `QCLI_CACHE_MAX_BYTES` | 67,108,864 | memory store |
| `cache.defaultTtl`, `QCLI_CACHE_DEFAULT_TTL` | 300 | seconds |
| `cache.maxEntryBytes` | 1,048,576 | per entry |
| `QCLI_CACHE_REDIS_URL` | none | default of `cache-redis`'s `url` |

Each server's README gets these in its environment variable table (Python's README gains the table).

## 16. Shared vectors

`2026-12-25-events-cache-vectors.json`, sections: `routingKeys` (type → key, pattern → binding key),
`retryDelays` (attempt → seconds), `cloudEvents` (envelope ↔ document, both directions, and refused documents),
`groupNames` (valid and not), `audiences` (declaration, publish audience, principal → delivered or not), `wireData` (schema and data → data on the wire), `socketFrames` (client frames → server frames and errors), `customTypes` (valid and not), `cacheKeys` (valid and not, namespace of a key), `etag` (body → ETag),
`notModified` (request headers and validators → boolean), `responseCacheKeys` (method, path, query, headers, vary →
key), `responseCacheable` (request and response → stored or not, with the reason). Each server runs all of them.

## 17. Tests each server must have

- Visibility (section 3A), on each server: an undeclared type reaches no socket; each audience kind reaches exactly
  its receivers; undeclared data fields are not on the wire; a plugin's view cannot publish another's type or name
  another source; chains inherit causation and stop at 16 hops; a non-triggering type starts no flow or job; a flow
  without the event's permission is not triggered; the raw paths follow the catalog; a socket stops receiving a type
  the moment its user loses the permission; cross-site upgrades are refused with and without sign-in; connection,
  frame and queue limits; protocol v2 frame by frame (shared vectors `socketFrames`); v1 still serves the flat
  message; a RabbitMQ message with a bad signature is not delivered; custom types (create, validate, publish, delete).
- Bus: broadcast and group semantics on the memory transport; held events before start; `local`; a second
  subscription of one group throws; retries with the fixed delays (fake clock); dead letter after `maxAttempts`;
  replay and discard; history filters and the catalog permission; `events:admin` on the routes.
- Database transport, on SQLite and on PostgreSQL (`QCLI_TEST_POSTGRES`): two transports with different instance ids
  on one database: a broadcast subscriber of each sees an event published by the other; a group of both delivers
  each event once in total; a handler that fails is retried and dead-lettered; a claim whose copy "dies" (lease
  expiry) is delivered again; publishing one id twice stores it once; retention; instance groups of dead copies
  removed.
- RabbitMQ transport (`QCLI_TEST_RABBITMQ`, skipped without it): the same two-copy tests, reconnect after the
  connection is closed, dead letters listed, replayed, discarded, a message that is not CloudEvents.
- Outbox: the event is published when the transaction commits and not when it rolls back; rows stay while the
  transport refuses; one relay at a time.
- Flows: a `wait_for_event` registered through one engine instance is resumed by an event consumed by another (two
  services on one store and one database transport); no wait is left after timeout, cancel or run end.
- Cache: ttl and sliding expiry (fake clock); eviction by entries and by bytes; single flight under 50 concurrent
  callers; factory errors; stale-while-revalidate; tag and prefix deletes; namespaces and counters; an entry over
  the size limit; a failing store behaves as empty.
- Redis store and two-level (`QCLI_TEST_REDIS`, skipped without it): the store contract tests; two caches on one
  Redis and one shared event transport stay consistent after a delete by key, tag and prefix; the lock.
- HTTP: the vectors; 304 answers; the response cache never stores or serves for a request with `Authorization`,
  `Cookie`, `X-Api-Key`; `Set-Cookie` and non-200 are not stored; invalidation by tag through an event.
- Users plugin: a principal change (permission removed from a group, session kicked, token deleted) takes effect at
  once on the copy that made it, and on another copy through the event.

CI: `build.yml` of each server gains RabbitMQ (`rabbitmq:4`) and Redis (`redis:7`) service containers and the two
variables, beside PostgreSQL.

## 18. Documentation and demo

- Docs site: "Events" gains pages "Transports" (memory, database, RabbitMQ; broadcast and groups; dead letters and
  replay; the outbox) and the commands; a new section "Cache" (the API in the three languages, backends, HTTP
  helpers and the response cache, invalidation by events, the Console page). AI guide: `docs/ai/08-events-cache.md`.
- Each demo: `QCLI_DEMO_EVENTS=database` mounts the database transport on the demo database;
  `QCLI_RABBITMQ_URL` / `QCLI_CACHE_REDIS_URL` mount the RabbitMQ transport and the Redis cache when set. A demo
  command `demo fail-event` publishes an event a demo group always fails, so dead letters and replay can be tried.
- Each server's CHANGELOG; each new plugin's README.

## 19. Build order

Each step is committed on `feature/flows` of its repository with its tests green before the next starts. Node does
a step first; Python and .NET port it when Node's step and its vectors are accepted.

1. Core events: declarations, audiences, ownership, chains and the review of every publish (section 3A.1 to
   3A.3); sockets: origin, live permissions, limits, protocol v2 with v1 kept (3A.4); instance id; transport
   contract; memory transport; the bus over it (sections 3, 4); history; API, commands, permissions (section 9);
   custom types; existing subscribers moved (section 8) including the flows event waits table.
2. `events-database` / `events-efcore` (section 5) and the outbox (section 7).
3. `events-rabbitmq` (section 6) with signed messages (3A.5).
4. Core cache: contracts, memory store, API, commands, permissions (sections 11, 14); HTTP helpers and the response
   cache (section 12); first adopters (section 13).
5. `cache-redis` with the two-level mode (section 11.1); .NET also the `IDistributedCache` store.
6. Console: the Events page tabs (section 10) and the Cache page (section 14), against the Node demo.
7. Docs, AI guide, demos, CI services (sections 17, 18).

## 20. Rules added by the review of the cache (2026-12-25)

An independent review of the first implementation (report `review2-cache.md`, 21 findings) is the reason for each
rule. Where a rule changes an earlier section, this section wins. Binds the three servers.

### 20.1 Who a caller is never comes from a shared store

- **`cache.local`** is a second cache every server has: always this process's memory, whatever store is mounted
  (limits: 5,000 entries, 16 MB; its own counters, namespace names shown with the suffix ` (local)` in stats). Its
  entries are never listed or read through the API, the command or MCP (stats only), and it is cleared by
  `POST /clear { all: true }` or by namespace.
- **The principal cache uses `cache.local`.** A Redis that several deployments share, or that someone can write to,
  must never be able to sign a caller in or decide a permission. Other copies learn of changes through the events.
- The cached principal is what request handlers have always received (`auth.user` with its public fields, the
  groups, the effective permissions, the session or token), so host code sees no difference between a cached and an
  uncached request. It never holds a password hash, a token hash or a token secret, and since `cache.local` cannot
  be read from outside, nothing of it is shown to anyone. Its tags are the user and the session or token (a group
  change drops every principal).
- `principalCacheSeconds` is 0 to 60 (default 10). The README says what it means with several copies: with the
  memory event transport another copy honours a kicked session, a deleted token or a removed permission for up to
  that long; with a shared transport, until the event arrives.
- **A value read before an invalidation is not stored after it.** Each cache keeps a counter per namespace that every
  delete, tag delete, prefix delete and clear raises; `getOrCreate` (and the two-level store's memory fill) notes it
  when the read starts and does not store the result if it changed. So a request that was resolving while a session
  was kicked cannot put the old principal back.
- **Deployment id.** Option `deploymentId` / `QCLI_DEPLOYMENT_ID` (letters, digits, `-`, `_`; at most 32). When set it
  is part of `cache-redis`'s default key prefix (`qcli:cache:<id>:`) and of `events-rabbitmq`'s default exchange
  (`qcli.events.<id>`). The READMEs say: every deployment that shares a Redis or a broker with another needs its own,
  and whoever can write to the Redis can change what the server answers from it.

### 20.2 The response cache

- **The key** is `http:GET:<host>:<path>?<query>|<vary values>[|<scope>]`: `host` is the request's host, lower case
  (after `trustProxy`); each query name and value and each vary value is percent-encoded before joining (so `&`, `=`,
  `|` and `?` inside a value cannot collide with the separators), parameters sorted by encoded name then value.
- **Bounded.** The option `query` lists the parameters a route knows: a request with another parameter passes through
  uncached. Without `query`, a path holds at most `maxVariants` entries (default 200 per path, counted per process);
  beyond that answers are not stored. On the memory store no namespace holds more than half of `maxEntries` or
  `maxBytes`: it evicts its own least recently used entries first.
- Entries are not all tagged `http`; a namespace is cleared by prefix.
- **A hit is the answer the handler gave:** all response headers are stored and sent again except `Set-Cookie`
  (never stored), `Date`, `Connection`, `Keep-Alive`, `Transfer-Encoding` and `Content-Length` (recomputed); the
  handler's own `ETag` is kept, one is computed only when it set none. A HEAD request never creates an entry.
- **Streaming.** The middleware buffers at most `maxEntryBytes`; a larger answer is passed through as it comes, with
  back-pressure, and is not stored.
- **Public API routes:** the cache runs after every guard of the route, never between two; a request without a token
  id is not cached.

### 20.3 The core cache

- More than 16 tags, or an invalid key or tag, makes `set` throw (nothing is cut silently).
- `getOrCreate`: a factory that has not settled after `factoryTimeout` (option, default 30 seconds) fails its callers
  with a timeout error and frees the key. Every caller of one flight gets its own copy of the value (the JSON rule
  holds for concurrent callers too).
- A failed stale-while-revalidate refresh is not tried again for 30 seconds (or the rest of the window, if shorter).
- `refresh=1` on the Plugin store lists and the data explorer schema is honoured at most once every 10 seconds per
  entry; in between the cached answer is served.
- The data explorer schema's key includes a hash of the source's options, so hiding a table changes the key.
- A Console module file is `immutable` only when `v` equals the file's current hash; otherwise `no-cache`.

### 20.4 The Redis store and the two-level mode

- **Tags are sorted sets** scored by their members' expiry. Each write removes the members whose score passed
  (`ZREMRANGEBYSCORE`); `deleteByTag` removes members in batches of 500 and never runs one script over a whole set.
- Keys that start with `~` are refused by every operation. Redis Cluster is not supported (the scripts touch keys
  beyond their arguments); the README says so.
- **Order of an invalidation in two-level mode:** this copy's memory first, then Redis, then the announcement. When
  the Redis delete fails, the keys, tags or prefixes are kept as pending: reads of them miss, the delete is retried
  with backoff until it succeeds, and the announcement goes out all the same.
- **What is announced.** `cache:invalidated` is published for deletes and for a write that replaced an existing entry
  (`SET ... GET` tells), never for a new key. A delete made by `invalidateOn` (every copy received the same event) is
  not announced. The event is `internal`, `triggers: false`, and not kept in the history ring:
  `CliEventDeclaration` gains `history?: boolean` (default true), false for `cache:invalidated`.

### 20.5 Tests each server adds

Two servers on one Redis with different deployment ids do not see each other's entries; a principal is never written
to the shared store; a request resolving during a kick does not restore the principal (a controlled race); the cached
principal's fields; a query value containing `&`, `=`, `|`; a `Host` that differs gives a different entry; the
variant bound and the `query` list; a flood of keys in one namespace does not evict another namespace's entries; a
hit carries the handler's headers; a large streamed answer; stacked guards on a public API route; the factory
timeout; tag set pruning and batched tag deletes (10,000 members); a failed Redis delete (reads miss, retried,
announced); no announcement for new keys; `cache:invalidated` absent from history and sockets.

## 21. Rules added by the review of the events implementation (2026-12-25)

An independent review of the first implementation (report `review2-events.md`, 16 findings) is the reason for each
rule. Where a rule changes an earlier section, this section wins. Binds the three servers.

### 21.1 Who receives

- **The recipient's identity is captured when they subscribe, never read from the ambient context at delivery.**
  A handler runs in the publisher's context (or the transport's): `events tail`, and anything else that filters for a
  person, keeps that person's principal from the moment the command or socket started and checks against it.
- **The declared audience is applied by the copy that delivers,** from its own catalog. Only the publisher's narrowing
  travels with an event between copies. So changing or deleting a type takes effect on every copy.
- **Custom types reach every copy:** a change publishes the broadcast event `events:types-changed` (internal,
  `triggers: false`, `history: false`) and each copy reloads; every copy also reloads once a minute.
- An empty `userId` or an empty `userIds` list narrows to nobody.
- `GET /events/types` hides `schema` and `sample` by audience as the catalog does. `events list --json` never prints
  an audience. History keeps no local event and no type with `history: false`.
- **A socket whose principal cannot be resolved any more is closed at once** (4401): user disabled or deleted, token
  revoked, session ended. The socket manager subscribes to the users plugin's events (a broadcast), so this happens
  on every copy when the event arrives, not at the next sweep. Revalidations of one socket run one at a time; the
  newest answer wins.

### 21.2 Hosts and origins

- "The server's own origin" is not whatever the `Host` header says (DNS rebinding makes any page same-origin).
  A request or upgrade is from the server's own origin when its `Origin` equals the origin of the configured public
  URL or one of `allowedOrigins`, or when the host is a loopback name (`localhost`, `*.localhost`) or an IP literal.
- **Allowed hosts.** Option `allowedHosts` / `QCLI_ALLOWED_HOSTS`. On a server **without sign-in**, every HTTP request
  and upgrade whose `Host` is a domain name must be in it (or be the public URL's host): otherwise 403
  `host_not_allowed`. Loopback names and IP literals are always allowed. A protected server is not affected (a
  rebinding page has no session). At start an unprotected server logs once how it may be reached.

### 21.3 Publishing

- **Limits, checked by the bus before a transport sees the event:** `type` at most 200 characters, `id` at most 64,
  `source` at most 100, `data` at most 256 KB as JSON. An event beyond them is refused (logged; the route and the
  command answer 400 `invalid_event`). A `timestamp` inside `data` is honoured only when it is an ISO 8601 time and
  the publisher is server code; for `events publish`, the HTTP route, a `publish_event` step and custom types the
  time is always the server's.
- **One bad event never costs the others their delivery:** when a batch of publishes fails, the transport writes its
  events one by one and refuses only those that fail.
- **A plugin's `publishDurable` and the relay stamp the plugin's source** exactly as `publish` does; only the host's
  own reference may name a source. The raw `broadcastMessage` of a plugin publishes as that plugin.

### 21.4 Groups

- **A group handler returns when its work is done.** The flows trigger handler returns after its runs are stored, the
  jobs `on_event` handler after the job was handed to the scheduler; a failure throws and the event is delivered
  again. Flow runs are idempotent by their dedup key. A job may start twice after a crash between its start and the
  acknowledgement; the docs say so.
- **Memory transport:** honours `parallel`; keeps at most 1,000 dead letters per group; when a group has no
  subscriber in this process its pending events wait (at most 10,000, oldest dropped) without timers.
- **Database transport:** a copy whose instance group was removed by another copy notices (its heartbeat updates no
  row) and registers again at once; while it is not registered the health entry `events` is failing.
- **RabbitMQ transport:** a channel that closes alone is opened again with its consumers; a message is decoded
  strictly as section 6 says; a broadcast message older than 5 minutes (its signed `time`) is dropped; `stop` waits
  up to 10 seconds.
- Flows: a failed read of a flow's permissions is not remembered; a `wait_for_event` row is deleted by whichever
  process ends or resumes the run (by run id, in the run's end work), and `type` of a wait is one event type, not a
  pattern (validation issue `invalid_field`).

### 21.5 Tests each server adds

`events tail` by a user who lacks a type's permission while an administrator's request and a job publish it; a type
narrowed on one copy is narrowed on the other; a socket closed when its user is disabled, on the copy that did it and
on another; a domain `Host` on an unprotected server (HTTP and upgrade) refused, loopback and IP allowed; an oversize
type and a bad timestamp refused without losing the other events of the batch; a trigger whose store fails is
delivered again and starts the run once; the memory transport's `parallel` and dead letter cap; an instance group
deleted under a live copy; a RabbitMQ channel closed and restored, an old broadcast dropped; a wait row gone after
its run ended on another process.

## 22. Rules added by the review of the .NET port (2026-12-25)

The review of the .NET port (report `review3-dotnet.md`, 31 findings, none high) found points that bind all three
servers. Where a rule changes an earlier section, this section wins.

- **A narrowing to nobody survives every hop.** An empty `userIds` list is written on the wire, in the database
  transport, in RabbitMQ messages and in outbox rows, and read back as "nobody", never as "no narrowing".
- **Batch groups run one batch at a time per copy.** `parallel` does not apply to them.
- **Broadcasts are not rationed.** A copy takes every pending broadcast at each poll (in pages), so a kick, a
  revocation or a cache drop is never delayed by a backlog limit.
- **The data limit is measured on the serialized JSON**, whatever in-memory form the data has.
- **A publish that was not stored fails.** A transport that is stopping refuses the publish (the outbox keeps its
  row); a writer that is cancelled fails its waiting publishers.
- **A handler that is stopping throws**, so the event is delivered again; it never returns as if done.
- **A response cache key or tag over the length limit is not an error:** the request is answered uncached.
- **An answer that contains the request's scheme, host or port is cached only when the server has a public URL to
  build it from.** The content feeds and sitemap are sent `no-store` without `publicBaseUrl`.
- **The table of known paths (`maxVariants`) is bounded** (10,000 paths, least recently used dropped) and never
  stops new paths from being cached.
- **Never stored with an answer, besides those of 20.2:** every `Access-Control-*` header (set per request).
- **A per-token answer is private:** `GET /cache/entry` and the keys list show that it exists and its size, never
  its value.
- **Cached public answers are dropped where the content changes** (in the store's write path), not where a change
  is audited: imports and comments count.
- **A plugin reaches only its own namespace of `cache.local` too.**
- **A caller that joins a flight gets no value from before an invalidation:** when the counter changed while the
  flight ran, late joiners start a new one.
- A `publish_event` step's time is the server's; a refused event fails the step with `invalid_event`.
- `PrincipalCacheSeconds` is a setting of the users plugin in the Console on all three servers.

## 23. Rules added by the review of the Python port (2026-12-25)

Report `review3-python.md` (30 findings, 2 high). Rules that bind all three servers:

- **The origin rule and the ticket rule of 3A.4 hold for every socket the server opens** (events, logs, shell and
  any a plugin adds through the server), not only the events socket.
- **The host guard checks the `Host` the connection carries.** With `trustProxy`, a forwarded host is honoured for
  building URLs, and for the guard BOTH the forwarded host and the `Host` must be allowed.
- **A transport's poll never depends on silence.** Broadcasts, retries and lease expiries are taken on a timer of
  their own, however busy the copy is with its own publishes.
- **A cache store that cannot be reached is not a held lock:** `getOrCreate` runs the factory at once and serves the
  caller uncached; store clients have connect and command timeouts (2 seconds by default).
- **A background loop never ends silently:** relay, poll and reload loops log a failure, back off and try again; a
  failed one-time setup is tried again, never remembered.
- **A message that cannot be parsed is always settled** (acknowledged to the dead queue or dropped and counted),
  never left unacknowledged.
- **What stamping is and is not.** A plugin runs in the server's process and is trusted code: the source stamp and
  cache namespaces protect against mistakes and say who published, they are not a boundary against a hostile
  plugin, and the docs say so. Still, the handles a plugin is given are its own: a relay, outbox and cache view
  bound to the identity the LOADER assigned (never one the plugin states), and the server's own namespaces
  (`users`, `http`) refused to every plugin.

## 24. The Console's System page (2026-12-25, asked by the owner)

The Cache page is not a page of its own: the Console has one **System** page (`/system`, menu item "System") with
tabs, the open tab in the URL (`/system/<tab>`). `/cache` redirects to `/system/cache`.

- **Server** (`/system/server`, the default): what this server is: name and version, the server kind (Node, .NET,
  Python), instance id and deployment id, operating system, runtime version, uptime, memory and CPU as the status
  answer gives them, the event transport in use and the cache store in use (kind, shared or not). Read only.
- **Health** (`/system/health`): the health entries the server reports (name, state, message, since), failing
  ones first; the Overview's health cards link here.
- **Cache** (`/system/cache`): everything section 14 gave the Cache page: the kind of cache (memory, Redis,
  two-level; shared or not), totals (entries, bytes, hits, misses, hit rate, evictions), the namespaces table with
  the local ones marked, the keys list with filter and paging, an entry's value (never a private one), delete an
  entry, clear by namespace, by tag and everything, each behind a confirmation. Same permissions as before
  (`cache:read` to see the tab, `cache:manage` to open entries and clear).

A tab is shown only to a user who may read it; the menu item is shown when at least one tab is. Each tab sits in
its own error boundary. All text in the 11 languages. No new server routes: the tabs use the status, capabilities,
health, events transport and cache routes that exist; a field a server does not send is left out, not shown empty.

### 24.1 Every cache the server holds can be seen, with the same actions

The default cache is this process's memory, and it is shown and managed exactly like Redis. The Cache tab has a
**store switch** listing what the server holds, from `GET /cache/stats` (new field `stores`):

- `main`: the mounted store (memory by default; Redis when the plugin is mounted). Always present, the default.
- `memory`: only in two-level mode: this copy's memory level in front of Redis.
- `local`: the process-local cache of 20.1.

Each has `{ id, kind: memory|redis|distributed, shared, lists, entries, bytes, maxEntries, maxBytes, hits, misses,
evictions }`. Every cache route (`/cache/stats`, `/cache/keys`, `/cache/entry`, `/cache/clear`) and the `cache`
command take `store` (`main` by default; an unknown one is 400 `unknown_store`), and do the same for each: stats per
namespace, keys with filter and paging, an entry's value, delete an entry, clear by namespace, tag, prefix or
everything. A store that cannot list keys (`lists: false`, the `IDistributedCache` store) says so and offers stats
and clear only.

This replaces the rule of 20.1 that the local cache is never listed: its keys, sizes and ages are listed and its
entries can be deleted and cleared, and what stays is that **a private entry's value is never shown** in any store:
every entry of the server's `users` namespace (principals), and per-token answers (22). The API answers
`{ private: true, size }` for them. The ` (local)` suffix on namespace names is gone: the store says where an entry
is. Clearing a memory or local store acts on this copy only, and the Console says so when the server has several
copies; clearing `main` in two-level mode clears Redis and tells every copy to drop its memory level.

## 25. Three decisions after the ports (2026-12-25)

- **A failed Redis delete is known to every copy.** The `cache:invalidated` announcement of a delete that Redis
  refused carries `pending: true`; a copy that receives it treats those keys, tags or prefixes as missing (it does
  not read them from Redis nor refill its memory from it) for 60 seconds or until an announcement without
  `pending` for the same target arrives, which the retrying copy sends when the delete succeeded.
- **The deployment id always exists.** Without the option it is `default`, so the Redis key prefix is always
  `qcli:cache:<id>:` and the RabbitMQ exchange `qcli.events.<id>` (this replaces the bare defaults of 20.1): one
  deployment's prefix is never the start of another's, and a clear never reaches a neighbour.
- **The reference server has every fix a port has.** What a port's review fixed and Node lacks is fixed on Node:
  a delay before a failed RabbitMQ republish is requeued, a retried resume of a flow wait after a store error,
  `events tail` revalidating its principal (every 60 seconds and on the users events) and ending when it no longer
  resolves, bounded broadcast and memory transport queues.

## 26. Who subscribes to what (2026-12-26)

The Catalog says who publishes a type. Who reacts to it was read from the transport's groups, and that says nothing:
the flows and jobs plugins each hold one group on `*` and decide inside which flow or job an event starts. A person
must be able to see, per event type, exactly what reacts, and the whole picture as a diagram.

### 26.1 Subscribers

A **subscriber** is one thing that reacts to events:

```
{ kind, pattern, source, id?, title?, link?, group?, count?, system? }
```

- `kind`: `flow` (a flow an event starts), `flow-wait` (runs of a flow waiting for an event), `job` (a job an event
  starts), `handler` (code in the core or a plugin), `socket` (events sockets of this copy).
- `pattern`: an event type or a pattern (`user:*`, `*`), as the subscriber gave it.
- `source`: the plugin that owns the subscriber (`flows`, `jobs`, `core`, a plugin id), set by the server like an
  event's source, never by the plugin.
- `id`, `title`: the flow or job. `link`: a Console path that opens it (`/flows/<id>`, `/jobs/<id>`), when it has a page.
- `group`: the consumer group of a `handler` that has one. `count`: for `flow-wait` the waiting runs, for `socket`
  the connections that hold this pattern.

Where they come from:

- **Plugins say what their catch-all groups do.** A plugin registers a provider with the plugin service
  `events.subscribers`: `register(group | undefined, () => subscribers)`, asked on every request, never cached longer
  than the request. A provider that names a `group` replaces that group's `handler` entry. A provider that throws or
  takes longer than 2 seconds is left out, the answer carries `incomplete: true`, and the fault is logged.
  - flows: one `flow` per enabled, published flow with an event trigger (its pattern is the trigger's event type);
    one `flow-wait` per flow and awaited type with at least one waiting run (`count`), at most 200 of them. They
    replace the groups `flows.triggers` and `flows.waits`.
  - jobs: one `job` per enabled job with an event trigger. They replace `jobs.events`.
- **The bus lists the rest**: every subscription made through the bus that no provider replaced, as `handler` with
  the subscriber's source and its group if any. **Nothing is left out**: events are a system feature that other
  system features are built on, and the map must show that. The server's own subscriptions are listed too, with
  `system: true` and a `title` that says what the reaction does, for example the cache (`cache:invalidated`: "Drops
  the entries another copy invalidated", source `cache` or `cache-redis`), the principal cache (`user:*`,
  `group:*`, `token:*`, `session:*`: "Forgets cached sign-ins"), sockets re-checking who they belong to, custom
  event types (`events:types-changed`: "Reloads custom event types"), the restart notice, reports schedules, the
  identity plugin on `user:deleted`. A subscription takes its title from the new option `title` of
  `subscribe(pattern, handler, { title })`; one made without it is listed with no title. Only the single fan-out
  of every event to the sockets is not a `handler` entry, because the `socket` entries below are that fan-out.
- **Sockets**: this copy's events sockets by pattern, `count` connections each, never who. Version-1 sockets, which
  receive everything they may see, are one entry with pattern `*`.

What the reference implementation settled (2026-12-26):

- `key`: a stable, URL-safe name of the subscriber, its parts percent-encoded and joined by `~`: a handler is its
  group, or without one `<source>~<pattern>`; `flow~<id>`, `flow-wait~<flowId>~<type>`, `job~<id>`,
  `socket~<pattern>`. Subscriptions that share a key are one entry, with `count` how many they are and the first
  title. An entry whose flow or job the caller may not read has no `key`.
- `source` is the name the bus stamps on events (`core`, `cache`, a plugin's package name), not a short alias; the
  Console shortens an official plugin's name for display.
- `system` is set by the subscriber and honoured only for the core and the official plugins; another plugin's
  claim is dropped, its title kept.
- A provider's entry names the permission that lets a caller see its `id`, `title` and `link` (`flows:read`,
  `jobs:read`); they are removed before filtering and ordering, so nobody can search or sort by what they cannot see.
- The short-lived subscriptions of `events tail` are not listed: each is a client, like a socket.

Flows and jobs come from the shared store, so every copy answers the same for them; handlers are the same code on
every copy; `socket` entries are this copy's only, and the Console says so when the server has several copies.

### 26.2 API and command

`GET /api/v1/qcli/events/subscribers?type=&kind=&q=&page=&size=` (`events:admin`): `{ items, total, incomplete? }`,
`size` up to 500, ordered by kind (`flow`, `flow-wait`, `job`, `handler`, `socket`), then pattern, then title.
`type` keeps the subscribers whose pattern matches that event type (the bus's matching rule); `kind` one kind; `q`
searches pattern, title, id, source and group. A subscriber whose flow or job the caller may not read (the plugins'
own read permission) is listed without `id`, `title` and `link`.

`events subscribers [--type <type>] [--kind <kind>]` prints the same as a table (same permission).

### 26.3 Console

- **Catalog**: "Who reacts" of a type lists the subscribers that match it (kind, title as a link, source), not the
  groups. On a server without the route (404) it falls back to the groups.
- **Map tab** (`/events?tab=map`, shown with `events:admin` on a server that has the route): a diagram in three
  columns, publishers (the catalog's sources) on the left, event types in the middle, subscribers on the right,
  with a line from a publisher to each of its types and from a type to each subscriber whose pattern matches it. A
  pattern subscriber (`user:*`, `*`) is drawn once and joined to every type it matches; a `*` subscriber is drawn
  joined to a single "every event" mark instead of to each type, so the diagram stays readable.
  - Pointing at or focusing a node highlights its lines and the nodes at their other end and dims the rest;
    selecting it keeps that. A type opens its Catalog entry, a flow or job opens its page.
  - Filters in the URL: search (`mq`), publisher (`msource`), subscriber kind (`mkind`), and "only types somebody
    reacts to" (`mlive`, on by default when more than 40 types exist). System subscribers (`system: true`) and
    internal event types (`cache:invalidated`, `events:types-changed`, ...) are part of the picture by default,
    marked with a "System" badge; `msystem=0` hides them.
  - Types nobody reacts to and subscribers whose pattern matches no declared type are shown as such (a muted node),
    because both are what a person looks for.
  - It is a picture of at most 500 subscribers and 500 types; beyond that it says so and asks for a filter. It is
    usable from the keyboard (nodes are buttons in reading order), has a text alternative (the same content as lists
    under "Show as list"), follows the theme tokens and works in both themes and at phone width (columns stack,
    lines are replaced by the lists).
  - Drawn as SVG by the Console itself: no graph library.

## 27. Seeing what uses events: numbers, an Overview and a page per type and per subscriber (2026-12-26)

The Events page answers "what exists". For debugging a person asks "what is happening": is this type being
published, how often, who received it, where is the backlog, what failed. The model is the RabbitMQ management
UI: rates and backlog charts on an overview, and one page per thing with its numbers, its bindings and a way to
look at and publish messages.

### 27.1 Numbers the server keeps

The bus counts, per copy, in memory, with no store:

- per event type: `published` (every publish that passed validation, on this copy) and `delivered` (handed to this
  copy's subscribers and sockets), `lastPublishedAt`;
- per subscriber key (a `handler`'s group or, without a group, its source and pattern; `flow`, `flow-wait` and `job`
  count under their plugin's group and also per flow or job id when the plugin reports it through the
  `events.subscribers` service: `count(id, 'started' | 'resumed' | 'failed')`): `delivered`, `failed`, `retried`,
  `deadLettered`, `lastDeliveredAt`, `lastFailedAt`, `lastError` (the message, 300 characters at most), and from
  the transport `pending`, `inFlight`, `dead`;
- sockets: `sent` and `dropped` in total.

At most 2,000 types and 2,000 subscriber keys are counted (least recently used leave). A sampler adds a point
every 10 seconds to a history: 10-second points for the last hour, 5-minute buckets for the last 24 hours (the
shape of the docker plugin's stats history). Kept in the history: the totals (published, delivered, failed,
pending, in flight, dead, sockets sent and dropped), and the same for the 50 busiest types and the 50 busiest
subscriber keys of each interval. Counting must cost nothing that can be measured on a publish (counters only; the
existing performance tests keep their bounds). `eventStats: false` (environment `QCLI_EVENT_STATS=0`) turns the
sampler and the per-type and per-subscriber counters off; the routes then answer `enabled: false`.

Numbers are this copy's. With several copies the answer says so (`instanceId`, `instances`), and `pending`,
`inFlight`, `dead` are the transport's, which a durable transport shares between copies.

### 27.2 API (`events:admin`)

- `GET /events/stats`: `{ enabled, instanceId, instances, since, totals: { published, delivered, failed, pending,
  inFlight, dead, socketsSent, socketsDropped, connections, rates: { published, delivered, failed } }, types: [...],
  subscribers: [...] }`. `rates` are per second over the last minute. `types` (`?types=<n>`, 10 by default, 100 at
  most, busiest first): `{ type, published, delivered, rate, lastPublishedAt }`. `subscribers` (`?subscribers=<n>`):
  `{ key, kind, source, group?, id?, title?, delivered, failed, pending, inFlight, dead, rate, lastDeliveredAt,
  lastFailedAt?, lastError? }`, the ones with failures, dead letters or backlog first, then busiest.
- `GET /events/stats/history?from=&to=&step=&type=&subscriber=`: `{ step, points: [{ t, published, delivered,
  failed, pending, inFlight, dead }] }` for the totals, or for one type or one subscriber key (404
  `no_history` when it was never among the busiest); `step` is 10 seconds within the last hour, else 300.
- `GET /events/types/<type>/stats` and `GET /events/subscribers/<key>/stats`: the numbers of one, with its
  history's last hour, also when it is not among the busiest (counters only, no points, then).
- `GET /events/subscribers` items carry `key`, so a subscriber can be opened.
- Recent events of one type are the history route that exists (`GET /events/history?type=`). **No transport
  records what each subscriber received** (the database transport deletes a delivery once it is handled), so a
  subscriber's page shows its counters, its dead letters and the recent events of the types its patterns match,
  and says that these are the events it was offered, not a delivery log. `GET /events/history?subscriber=<key>`
  answers `{ items: [], total: 0, recorded: false }`; a transport may record deliveries later (`deliveredTo`).
- Counting details: a type's `delivered` counts broadcast handlers and successful group deliveries, not socket
  frames (those are `totals.socketsSent` and `socketsDropped`); `published`, `delivered` and `failed` of a history
  point count what happened in the interval that ends at `t`, the rest are gauges; `retried` and `deadLettered` are
  on every subscriber row; a flow's or job's numbers are shown only to a caller who may read it; the single routes
  answer 404 `unknown_type` / `unknown_subscriber`.

`events stats [--type <type>] [--subscriber <key>]` prints the same.

### 27.3 Console

- **Overview tab**, the page's first tab: tiles (published per second, delivered per second, failing, backlog,
  dead letters, connections, copies, the transport), two charts over a chosen range (last 10 minutes, hour, 24
  hours): rates (published, delivered, failed) and backlog (pending, in flight, dead); the busiest types and the
  subscribers that need attention (dead letters, failures in the last hour, a backlog that grows) as two short
  tables whose rows open their pages; "Refresh every 5 s / 10 s / 30 s / off" kept per browser. Charts are the
  kit's `Chart`.
- **A page per event type** (`/events/types/<type>`, opened from the Catalog, the Map, Live, History and the
  Overview): who publishes it, who may see it, its fields and sample; its numbers and rate chart; **its bindings
  drawn** (publisher → this type → each subscriber that matches, the Map's drawing for one type); the latest
  events of the type with their data; Publish a test event.
- **A page per subscriber** (`/events/subscribers/<key>`): what it is (kind, title, source, group, the link to its
  flow or job), the patterns it listens to and the declared types they match, its numbers and charts (delivered,
  failed, backlog), the last error, its dead letters with replay and discard (what the Delivery tab offers, for
  this subscriber), and the recent events of the types it matches (offered to it, not a delivery log).
- The Delivery tab's rows and the Map's nodes open these pages. Every list on them is paged in the URL.
- On a server without the stats routes (404) or with `enabled: false` the Overview shows the tiles the transport
  route can fill and says that numbers are off; the pages per type and subscriber show everything but numbers.

## 28. Groups are the queues: delay, rate, pause, purge (2026-12-26, revised after review)

Decision: the server gets no separate queue feature. Jobs, flows and handlers in a consumer group already are three
ways to run work in the background, and a group on a durable transport is a queue: one copy takes each event,
failures are retried, dead letters can be replayed, the backlog survives a restart. What a queue has and a group
lacks is added to groups, and the Console shows a group as what it is. (Review:
`reports/review-queues-roles.md` of the session, 29 findings; this text is the design after it.)

```
 publish(type, data, { notBefore })            publish(type, data)
        │ later                                        │ now
        ▼                                              ▼
 ┌──────────────────┐  due: any copy claims   ┌─────────────┐  one copy per event,  ┌─────────────────────────┐
 │ scheduled events │  it and publishes it ─▶ │  transport  │  per group            │ group  mail.deliveries  │
 │ (a table)        │  as an ordinary event   │ memory / db │ ────────────────────▶ │ pending ▸ in flight ▸ ✔ │─▶ handler
 └──────────────────┘                         │ / RabbitMQ  │                       │    ▲        │ failed    │
                                              └─────────────┘                       │    └ retry ─┘ 5 s, 30 s, 3 min, 18 min
                                                                                    │             ▼ after maxAttempts
                                                                                    │        dead letters ─ replay / discard
                                                                                    └─────────────────────────┘
```

### 28.1 Delayed delivery

- `publish(type, data, audience, { notBefore })`: an ISO time at most 7 days ahead (earlier than now: published
  at once). The command and the flow step also take a delay and convert it (`events publish --delay <seconds>`,
  `publish_event` with `delaySeconds`); the HTTP route takes `notBefore` or `delaySeconds`, both is 400
  `invalid_event`. The outbox stores the absolute time.
- A delayed event is **not on the transport until it is due**. It is a row of the **scheduled events store**
  `{ id, type, data, audience, source, correlationId, causationId, hops, notBefore, requestedAt }`. When it is
  due, one copy claims the row (a conditional update, like a flow run's claim) and publishes it as an ordinary
  event: **the same id, `timestamp` = the time it is released, `requestedAt` = the time it was asked for**. So
  nothing downstream sees an old event: the 5-minute rule for broadcasts (21), retention, history and sockets all
  work on the release time, and the copy that asked gets it like every other copy. A row whose publish failed
  stays and is retried by the next sweep (every 5 seconds, on its own timer); the claim expires after 60 seconds.
  Delivery is never early and at most one sweep late.
- The store: in memory by default (a timer; lost on a restart; at most 10,000 rows) and usable only with the
  memory transport. A durable transport needs a durable store: the database transport brings one in its own
  database; with RabbitMQ the `databases` plugin's connection is used when one is configured, otherwise a delayed
  publish is refused with 409 `delay_needs_database` (and the Console says so). There is no broker-side delay
  scheme. A durable store holds at most 100,000 scheduled events (429 `too_many_scheduled`).
- `GET /events/scheduled?type=&page=&size=` lists them (the event's data is shown only to a caller inside its
  audience, like the history), `DELETE /events/scheduled/<id>` cancels one (204; 404 when it already went out). They
  work on every store. A scheduled event counts per type in 27's numbers as `scheduled`.
- Idempotence is unchanged: a flow trigger keys on the event id, so a released event starts a run once; a wait
  is satisfied by the waits that exist at release.

### 28.2 Rate, pause, purge

- **Rate limit**: `subscribe(pattern, handler, { group, ratePerSecond })` (0.1 to 1,000; unset: none), in code
  only: there is no runtime override in this version. A copy starts at most that many deliveries of the group per
  second: a token bucket that holds at most `max(1, ratePerSecond)` tokens. It is per copy, like `parallel`; the
  docs say that N copies give N times the rate. **A transport must not take what it cannot start**: the database
  transport claims only as many deliveries as the bucket and `parallel` allow right now, so a low rate never lets
  a lease run out and an attempt be counted for work that did not start.
- **Pause and resume.** A paused group starts no new deliveries; what is in flight finishes; deliveries already
  claimed but not started are released **without counting an attempt**. The state lives with the transport:
  memory: this copy, lost on a restart (the page says so); database: a column of the groups table, read by every
  copy with its poll (within 5 seconds); RabbitMQ: kept in the config store and announced with the internal
  broadcast `events:group-changed`, applied by cancelling or restarting the group's consumer, and re-read at start
  and every 60 seconds (so a copy that missed the announcement follows within a minute). When the config store
  is in memory, a pause on RabbitMQ does not survive a restart and the answer says so (`durable: false`).
  Pausing is not free of consequences and the API returns them for the Console to show: a group declares
  `pauseEffect` (a sentence: "No flow is started by an event while this is paused"; for `flows.waits`: "Waiting
  runs still reach their timeouts while this is paused, and the events they missed are not delivered again after
  the timeout").
- **Purge** drops a group's pending deliveries, never the in-flight ones, the dead letters or the events (other
  groups still get them): database: the group's delivery rows that are not claimed; RabbitMQ: the group's queue
  (`purge`), which includes its retry queues; memory: the group's in-memory queue. Answers `{ purged }`.
  "Replay all" and "Discard all" act on a group's dead letters in batches of 500 and answer `{ count, more }`; the
  Console repeats while `more`.
- **What cannot be paused or purged.** A copy's own broadcast group (`instance.*`) is not a queue: it is never
  listed and every action on it is 404. A group declares `purge: false` when dropping its events loses something
  that cannot be recomputed (`identity.links`, which removes a deleted user's linked accounts): purge is 409
  `not_purgeable`. A group is `system` when the server needs it (`flows.triggers`, `flows.waits`, `jobs.events`,
  `jobs.run-requests`, `identity.links`, the cache's and the outbox's): the three servers flag the same list, the
  shared vectors name it, and acting on one needs `confirm=<group name>` in the request (the Console makes the
  person type it).
- **Permission**: reading is `events:admin`; pause, resume, purge, replay all, discard all and cancelling a
  scheduled event need the new permission `events:operate` (group Events; not part of any built-in group except
  administrators), because they can stop every flow and job. Each is audited with who, group and count.
- **A group is known where it is not consumed**: `subscribe` with a group on a copy that does not run background
  work (29) registers the group and its declaration with the transport without consuming, so every copy can list
  and operate it.

### 28.3 API, command, Console

- `GET /events/groups?q=&page=&size=`: `{ group, pattern, source, title?, system?, purge, pauseEffect?, state:
  running | paused, durable, parallel, ratePerSecond?, maxAttempts, pending, inFlight, dead, consumers }`
  (`consumers`: the copies that consume it, from the heartbeat of 29).
- `POST /events/groups/<group>/pause|resume|purge`, `POST /events/groups/<group>/dead-letters/replay-all|discard-all`,
  `GET /events/scheduled`, `DELETE /events/scheduled/<id>`.
- `events groups`, `events group pause|resume|purge <group> [--confirm <group>]`, `events scheduled`, `events cancel <id>`.
- New internal event types are declared (`events:group-changed`: internal, `triggers: false`, `history: false`).
- Console: the Delivery tab becomes **Queues** (`/events?tab=queues`; `tab=delivery` still opens it): groups with
  state, depth, rates (27) and limits; a group's page is the subscriber page of 27.3 plus Pause / Resume (showing
  `pauseEffect`), Purge, Replay all, Discard all, each naming the group and the count; a system group needs its
  name typed. A **Scheduled** list (on the Overview and on a type's page) with Cancel. Actions are shown only with
  `events:operate`.

## 29. Copies and roles (2026-12-26, revised after review)

Heavy background work slows the copy that also answers requests. Instead of a queue product, a copy can be told
not to do background work. The review showed that this is two steps of very different size, so it is two parts.

```
            browsers, API clients                         administrators (optional)
                    │                                               │
        ┌───────────▼───────────┐   events transport    ┌───────────▼────────────┐
        │  role: web            │ ────────────────────▶ │  role: worker          │
        │  HTTP API, Console,   │                       │  the same server, plus │
        │  sockets, commands    │ ◀──── heartbeats ──── │  jobs, flows, group    │
        │  no background work   │   (who runs what,     │  handlers, outbox,     │
        └───────────┬───────────┘    health, numbers)   │  sweeps, samplers      │
                    └──────────── shared stores ────────┴────────────────────────┘
                     (database, durable event transport, config, cache)
```

### 29.1 Part one: every copy is visible (useful today, with or without roles)

- **Heartbeat.** Every copy publishes the internal broadcast `server:heartbeat` every 15 seconds (declared:
  internal, `triggers: false`, `history: false`): `{ instanceId, role, version, startedAt, host, plugins: [id@version],
  runs: { jobs, flows, outbox, groups: [names it consumes] }, health: [failing entries], status: { cpu, memory },
  events: { delivered, failed, retried, dead per group; published per type for the 50 busiest } }`. A copy keeps the
  last heartbeat of every copy for 2 minutes. On the memory transport there is one copy and no heartbeat is sent.
- `GET /api/v1/qcli/status/copies` (`admin:access`): the copies with their role, age of the last heartbeat and what
  each runs. The System page's Server tab lists them; the Health tab shows every copy's failing entries; the
  numbers of 27 are **summed over copies** (`GET /events/stats?copy=<instanceId>` for one) so a web copy shows
  what the workers delivered and failed; `consumers` of a group comes from it.
- **Problems it reports** (health entries and the Events Overview's "Needs attention"): no copy consumes a group
  that has a backlog; no copy runs jobs, flows or the outbox while the plugin is mounted; copies run different
  versions or different plugin sets. To avoid false alarms a problem is reported only after 60 seconds, and not
  during the first 60 seconds after this copy started.
- `GET /api/v1/qcli/status/live` (200 as soon as the process serves) and `/status/ready` (200 when the stores, the
  transport and the plugins are started; 503 with no body otherwise): unauthenticated, no details, on every role.
- A worker's warnings and errors reach the logs page: `log:entry` of level warn and above is forwarded as the
  internal broadcast `log:remote` (rate limited to 20 per second per copy, `history: false`), and the logs page
  shows the copy's name on each line.

### 29.2 Part two: roles

- `role: all | web | worker` (environment `QCLI_ROLE`; default `all`, today's behaviour). **The only rule in code
  is that `web` does no background work**: `host.runsBackgroundWork` is false, and then the server and every
  official plugin start no scheduler, engine, group consumer, relay, sweep or sampler. `worker` is the same server
  as `all`: it serves the whole API too, and whether people can reach it is the deployment's choice (no public
  route to it). `worker` exists as a name so a deployment and the copies list say what a copy is for.
- **What "background work" is, by name** (the list the three servers implement and test; a plugin guide page
  repeats it): the jobs scheduler and every job execution; the flows engine (triggers, runs, waits, timers,
  prune); consumer-group handlers; the outbox relay; the scheduled-events sweep (28.1); retention and cleanup
  sweeps (events history, audit, sessions, tokens, reports files, messaging); the reports generation worker;
  messaging sends; the docker stats sampler; the admin update check; health checks of outside services (each copy
  still reports its own process health). **Stays on every copy**: broadcast subscribers that keep this copy's own
  state right (cache invalidation, the sign-in cache, socket fan-out and revalidation, custom types reload, the
  restart notice), the events numbers of 27, the heartbeat, config reload.
- **A request that needs a worker** is answered without doing the work in the request: "run now" of a job
  publishes to the group `jobs.run-requests` and answers `{ queued: true, executionId }`; a flow's run is a row a
  worker claims (as today), and "run and wait" keeps polling the store; "generate now" of a report uses its
  existing hand-off; a person completing a flow task writes the store and a worker resumes the run. A job's test
  run and the flow debugger run on the copy that answers, bounded by their existing timeouts: they are a person
  trying something, not background work, and the docs say so.
- **Jobs must be splittable first** (they are not today): a shared job storage provider (the `databases` plugin;
  EF on .NET) for registrations, definitions and executions; every due occurrence is claimed by `(jobId, dueAt)`
  with a unique key before it runs, so several workers run it once; a copy that does not run background work
  registers jobs (they are listed) but starts no timer; plugins that fall back to their own timers when no
  scheduler exists (content, messaging, flows, the admin update check) do not do so on a `web` copy.
- **Refused at start** when `role` is not `all`, with a message that names the setting: the memory event
  transport; an in-memory config store; in-memory or file stores of mounted plugins that are not shared (each
  store reports `shared: true | false`; SQLite files and JSON files are `false` unless the operator marks the
  data directory as shared with `sharedDataDir: true`); a jobs store that is not shared. The memory cache is
  **not** refused (invalidation is a broadcast). Installing, updating or removing a server plugin from the Console
  and a restart from the Console are refused when `role` is not `all` (409 `not_in_split_deployment`): such a
  deployment changes plugins by deploying.
- Deployment notes that go into the docs: several `web` copies need sticky sessions for WebSockets or a shared
  ticket store (tickets are kept per process today); rate limits and `parallel` are per copy.

Order of work: 28 on the reference server, then 29.1, then the Console for both, then the ports; 29.2 is its own
project after that (the jobs storage and the occurrence claim are most of it).

## 30. Rules from the review of 26 to 28 (2026-12-26)

Two reviews of the reference implementation (`review4-api.md`, `review4-transports.md`; 22 findings, 2 high).
What they change:

**Delayed events**
- **A delayed event is small and rationed.** Its data is at most 16 KB (400 `invalid_event`). One signed-in
  person or token holds at most 500 scheduled events (429 `too_many_scheduled`); code that schedules (a plugin,
  a flow step) is limited by the store's cap only. The memory store also has a budget of 16 MB of data. Every cap
  is enforced by the insert itself (a conditional insert or a counted transaction), never by count-then-insert.
- **A scheduled event is seen like a stored one.** `GET /events/scheduled` and `events scheduled` leave out, like
  the history, every row whose audience the caller is not in, and `total` counts what is left. Cancelling needs
  `events:operate` and that the caller could see it.
- **The audience is the catalog's at release.** A released event's audience is rebuilt from the releasing copy's
  current declaration of the type (21.1); what was stored at scheduling is used only for a type that is not
  declared.
- **Release is prompt and once.** A sweep keeps claiming pages until one comes back short. A row is deleted
  immediately after the transport accepted the event, before any local handler runs; a claim covers at most 20
  rows; a row whose claim is close to expiring is left to the next sweep. The outbox treats "this id is already
  scheduled" as done. Due time is judged by the store's clock when the store is a database (its current time),
  so copies with different clocks agree.
- `notBefore` must be a real calendar time in the ISO form with an offset or `Z` (`2026-02-30…` is 400).
- New envelope field `requestedAt` (ISO; on RabbitMQ the header `qclirequestedat`): set only on released events.
- The bus has `publishChecked(...)`, which rejects where `publish` stays silent (a refused delay, a limit); the
  route, the command and the `publish_event` step use it.

**Groups**
- **A group's declaration travels with the group.** `system`, `purge` and `pauseEffect` are stored by the
  transport (database: columns of the groups table) and, where the transport cannot store them or has not yet,
  taken from the shared list of official groups. A group nobody on this copy declared and that is not in that
  list is treated as `system` (acting on it needs `confirm`), because the copy cannot know what it protects.
  Every way a plugin subscribes its group carries the declaration (the non-batch fallback of `flows.waits` too).
- **A paused group stays paused.** A transport reads a group's state before its first delivery after start or
  after the group is added, and a wake never delivers for a group whose state has not been read. On RabbitMQ the
  paused set is one stored entry per group (no lost update between copies), an announcement is applied from its
  own data (`{ group, state }`) whether or not a store exists, and the periodic re-read reconciles.
- "Replay all" and "Discard all" work on the dead letters that existed when the run began: the first call answers
  `{ count, more, before }` (`before`: the time the run began) and a repeated call sends `before` back (query, body
  or `--before`), so letters that a failing handler buries again during the run are not replayed forever.
- A group's declaration is stored as one value (the database transport: a JSON column). The caps of 28 and 30 are
  one conditional insert; on PostgreSQL two concurrent inserts can both pass, so a cap can be exceeded by the
  number of copies inserting at that instant, which is accepted (a cap is a safety bound, not an exact quota).
- The rate limiter uses a monotonic clock. A paused or rate-limited event never becomes a dead letter and never
  counts an attempt for waiting; the memory transport's bound on waiting events drops nothing of a paused group
  silently: when the bound is reached, publishes to that group fail and the group is reported.
- The answer to a missing confirmation is 409 `confirm_required`.
- On a server without sign-in, `events:operate` is one of the permissions an anonymous caller does not have.

**What answers and commands reveal**
- An event type may not contain control characters (400 `invalid_event`); every free-text cell the events
  commands print goes through the same cleaning as titles.
- A stats or history route asked about a flow or job the caller may not read answers exactly as for one that does
  not exist (404 `unknown_subscriber`).
- Every operate action is audited when it succeeds, when it is refused and when it fails, and so is a publish
  made with the command.
- A publisher cannot push real types out of the numbers: types that are not declared share the counters' space
  for at most 200 distinct names, the rest are counted together as `(other undeclared)`, and a declared type is
  never evicted in favour of an undeclared one.

## 31. What the first run with two real copies settled (2026-12-26)

- **Local events are not traffic.** An event published as `local` (`log:entry`: every captured log line) is not
  counted as published or delivered. Rows of `types` carry `internal: true` when the type is declared with an
  internal audience; `?internal=0|false` leaves those rows out (totals unchanged; a value other than `0`, `1`,
  `true`, `false` is 400); the history of the 50 busiest keeps declared types that are not internal first, then
  declared internal ones, then undeclared ones.
- **One version.** `GET /version`, `capabilities.version` and `serverVersion` of `GET /api/qcli/versions` report the
  server's package version (they were constants); a heartbeat's `version` is the host application's when it gives
  one, else the package version; `supportedVersions` and `preferredVersion` are API versions.
- **CPU** is a percentage of one core everywhere (it can exceed 100); the heartbeat and `/status/copies` carry
  `status.cores`, `GET /status` carries `cpuCores`, so a page can show a share of the machine.
- **Probes are public on every composition.** `/status/live` and `/status/ready` answer without credentials
  whatever plugins are mounted (a guard over the `/status` prefix must let them through); each server has a test
  with no plugins, users only, admin only, and both. `ready` means the stores, the transport and the plugins'
  start hooks have finished.
- Log lines are stored and forwarded formatted (no raw `%s`).
- Official groups have titles, and a group's source is its plugin, also when the plugin subscribes with the
  host's bus.
- A copy's name for people is its host, plus its instance id when two copies share a host.

## 32. Rules from the third round of reviews (2026-12-26)

Reviews of the Python port, the .NET port, the reference server's copies code and the Console's pages
(`review5-*.md`). What they change, for all three servers unless said:

**Queues**
- **The older dead-letter routes obey the new rules.** `POST /events/dead-letters/replay` and `/discard` (by ids)
  and `events dead-letters replay|discard` need `events:operate`, refuse an anonymous caller on a server without
  sign-in, need `confirm=<group>` when a letter belongs to a system group, handle at most 500 ids a call, and are
  audited like the group actions. Their `--all` form is the group's "replay all" / "discard all".
- **A pause on RabbitMQ lives in the broker.** The paused state of a group is a durable marker queue
  `qcli.events.<deployment>.paused.<group>` (it exists: paused; deleted: running). Every copy on any host reads the
  same state with a passive declare on a channel of its own, at start, when a group is added, on the
  `events:group-changed` announcement and every 60 seconds. No config store or settings file is involved, two
  pauses cannot overwrite each other, and the answer is `durable: true`. (This replaces the stored list of 28.2
  and 30.) `durable: false` remains for the memory transport only. A group name may not start with `paused.`, so a marker can
  never be another group's queue (the shared group-name vectors say so).
- `GET /events/scheduled` and `events scheduled` need **`events:admin`** (not `events:read`): an administrator
  sees every scheduled event, so no row is filtered by audience and the list is one paged query. (This replaces the
  audience filter of 30.)
- A provider entry that is malformed (no pattern, a pattern that is not text, an unknown kind) is left out and
  the answer is `incomplete: true`; it never fails the route.

**Copies**
- **The event transport is trusted like a copy.** Whoever can publish on a deployment's broker or database can
  already publish any event to every copy; a heartbeat or a forwarded log line is not authenticated beyond that,
  and the deployment docs say that the broker's and the database's credentials are the boundary. What the server
  still guarantees against a broken or hostile peer is that it cannot be exhausted or crashed: when the 200
  remembered copies are full the stalest is replaced; per-sender state (the forwarded-log rate buckets) is
  forgotten after 2 minutes without a line; every number from a peer is clamped to 2^53 - 1 and sums are clamped
  too; text from a peer loses control, bidirectional and zero-width characters before it is stored or shown;
  summed rows are built in one pass (a map), obey the 200 undeclared-types budget of 30, and a heartbeat that
  claims this copy's own instance id is dropped.
- CPU is sampled once per heartbeat interval and kept; building an answer never samples. `status.cpu` is the
  share of one core over the last interval.
- `HEAD` of `/status/live` and `/status/ready` answers like `GET` without a body.
- `server:heartbeat` and `log:remote` are declared by the core (not by a plugin), so no copy treats them as
  undeclared types that a caller could publish.

**Who is official**
- `system: true` is honoured for the core and for a fixed list of official plugin ids kept in each server (the
  same list in all three, part of the shared vectors), not for a name prefix, a scope or an assembly-name pattern.

**Console**
- A `link` from the server is used only when it is a path inside the Console: it starts with one `/`, not `//` or
  `/\`, has no scheme and no control characters; anything else is shown as text. Servers percent-encode ids in
  the links they build.
- Polling never overlaps itself: a tick is skipped while the previous request is in flight, and after an error the
  interval doubles up to one minute until an answer arrives.

## 33. Last alignments (2026-12-26)

- **A full group on the memory transport does not fail the publish.** When a paused or rate-limited group's
  bound of waiting events is reached, that group does not take the new event, the group is reported (a warning
  once a minute per group; no counter is kept), and the publish succeeds for every other group and broadcast
  subscriber. The publisher gets no error: an error would make an outbox retry and deliver the event twice to the
  other groups. (This replaces "publishes to that group fail" of 30.)
- **A released event has today's audience.** A scheduled event is released with the audience an immediate publish
  of its type would have at that moment, also when the type was changed or deleted after scheduling (a type that
  no longer exists is released as an undeclared type is published).
- A dead-letter call by ids with more than 500 ids is refused: 400 `too_many_ids`.
- Each server's list of official plugin ids names the plugins that server has; the ids of plugins that exist in
  more than one server are the same.
- Test suites run with a 30-second default per test (Node, Console) and with Server GC (.NET): a whole run uses
  every core, and defaults made for one test at a time fired on healthy tests.

## 34. Rules from the fourth round of reviews (2026-12-26)

- **RabbitMQ, one consumer per group.** For one group, reading its state from the broker and applying it (start
  or cancel the consumer), attaching the group, and `setGroupState` run one at a time. Starting a consumer for a
  group that has one does nothing. A state read that began before this copy's own `setGroupState` for that group
  is thrown away when it finishes (a counter per group, raised by `setGroupState`), so a copy's own pause or
  resume is never undone by an older read.
- **Reserved group names.** A group name may not start with the segment `paused` or `instance`, may not end
  with the segment `dead`, and may not contain the segment `retry` followed by another segment: on RabbitMQ those
  names are queues of another group or of a copy. The rule:
  `^(?!(?:paused|instance)\.)(?!.*\.dead$)(?!.*\.retry\.)[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)+$`
  (shared vectors `groupNames`: invalid `paused.flows`, `instance.abc`, `a.b.dead`, `a.b.retry.x`; valid
  `a.retry`, `a.dead.b`, `a.paused`).
- **Older dead-letter routes** (`POST /events/dead-letters/replay|discard`): the permission is checked before the
  body; `ids` absent means the whole group; `ids` present must be a non-empty list of strings of at most 500,
  anything else (also `[]` and `null`) is 400 `invalid_request`. A failure of the transport is audited
  (`failed ...`) and answered 500 `action_failed`, as for the group actions. The route policy of the users plugin
  lets a caller with `events:read` reach these routes and the group actions; the handler asks `events:operate`
  and audits the refusal.
  A `before` that is not a readable time is 400 `invalid_request` too, and a refused body is audited.
- **RabbitMQ, the pause marker is not remembered by the client.** A library that declares queues again after a
  reconnect (aio-pika's robust channel) must not hold the marker: it is declared and deleted on a short-lived
  channel, so a resumed group does not come back paused after a reconnect.
- **Official lists** name only plugins that server has (Python's has no `users-postgres`); the test compares the
  list with the plugin folders by equality. The shared vector files are byte-identical copies of Node's.
- **Console.** Replay all and Discard all on the Delivery tab and on a subscriber's page repeat with `before`
  while the answer says `more`, as the group actions on the Queues tab do, and show the total.

## 35. One caching mechanism for every feature (2026-12-26)

An audit of the Node server found 32 places that keep a value to avoid computing or fetching it again. Six use
the cache service; three are wrong when several copies run. This section is the rule and the changes.

### 35.1 The rule for a plugin author

Anything kept only to avoid recomputing or refetching a value that can be written as JSON goes through
`context.cache` (or `context.cache.local` when the value is about this machine): `getOrCreate` with a TTL and
tags, invalidated with `invalidateOn(<the change event>)`, never by a local delete alone.

Exceptions, which stay in the process: live handles and clients, secrets, synchronous hot paths (compiled flow
graphs, expression caches), state that is not derived from anything (trigger indexes, lockouts, rate limits),
durable fallbacks (a last good file), and everything inside the events machinery (transports, the bus, the
subscribers list, event numbers): **the events code never uses the cache**, because the cache's invalidation
travels over events. An exception that is a cache registers itself (35.4) so an administrator sees it.

### 35.2 Settings reach every copy

- The core's stored configuration provider and the admin plugin's Console-plugin settings subscribe to
  `config:changed` (a system subscription, title "Reloads changed settings", source `core` and `admin`): on an
  event from another copy they read the named section again from the store and run its `apply` as a local save
  does. An event this copy published itself is ignored. A section that fails to load or apply keeps its old
  value, logs a warning, and is reported as the health entry `config:reload` until a later reload works.
- `config:changed` carries the section name and never the values.

### 35.3 A delete on a store that is not shared is announced

When the main store is not shared between copies (the memory store) and the event transport is not the memory
one, an explicit delete, tag invalidation or clear of a namespace is published as `cache:invalidated`
(`{ namespace, keys? | tags? | all: true }`, at most 100 keys an event, more become `all` for the namespace) and
every other copy applies it to its own store. The type is declared by the core: internal, no history, no
triggers, not visible to flows. A copy ignores its own. With the Redis store nothing changes (the store is
shared; its local tier already announces). `invalidateOn` is unchanged.

### 35.4 Local caches register

`cache.registerLocal({ name, title, stats: () => ({ entries, bytes?, hits?, misses? }), clear?: () => void })`
(name `<plugin>.<what>`, one per name; unregistered when the plugin stops). `GET /cache/stats` lists them under
`stores` with `kind: "registered"` and their plugin; the Console's Cache tab shows them in their own group
"Kept in this process" with entries, hit rate when known, and Clear when `clear` exists (permission
`cache:manage`, audited, this copy only — said so in the dialog). Values and keys are never exposed. With several
copies the numbers are this copy's; `?copy=` is not offered for them. Registered at least: flows compiled
graphs, flows expression caches, the database transport's group rows (stats only, registered by the transport's
plugin, not by events code calling the cache: the registration is a function the plugin passes), docker folder
checks.

### 35.5 Moved onto the service

- Admin update check: namespace `admin`, key `updates`, TTL twice the check interval, `getOrCreate`; one copy
  checks and the others read; the file stays as the cold start.
- Admin attention list and the docker compose-version check: `cache.local.getOrCreate` (about this machine).
- `GET /flows/stats` (flows spec 25.1): `getOrCreate` per range, TTL 10 s, tag `flows:stats`, invalidated by
  nothing (the TTL is the bound); the answer's `to` and buckets are those of the cached computation.

### 35.6 Flows and the cache

- **A step may cache its result.** `action.http` with method GET and `action.command` take
  `cache: { key: <expression>, ttlSeconds: 1..86400 }`. The key is evaluated per run; the entry lives in the
  namespace `flows.steps`, under `<flowId>:<nodeId>:<sha256 of the key>`, tagged `flow:<flowId>`. A hit skips the
  call and the step's output is the stored one with `cached: true`; the trace says "from cache". Only a
  successful result is stored, never one over 256 KB, never in a debug run when the step is being re-run by hand.
  Publishing a new version of the flow, disabling or deleting it invalidates `flow:<flowId>`.
- **`cache.invalidate` step**: `{ namespace, tags?: [...], keys?: [...] }`, one of the two required, at most 50
  each. It needs the flow permission `flows:cache` on whoever publishes the flow, and may name only `flows.steps`
  or a namespace listed in the plugin option `flows.cacheNamespaces` (default none); anything else fails
  validation. No `cache.get` / `cache.set` steps and no triggers on cache events.
- Webhook tokens, definitions and the trigger index are not cached (35.1).

### 35.7 Polls become events

Flow custom actions and messaging providers are reloaded by `flows:actions-changed` and
`messaging:providers-changed` (internal, system subscriptions with titles) on every copy at once; the existing
30 and 60 second polls stay as the safety net.

### 35.8 Vectors

`2026-12-26-cache-one-mechanism-vectors.json`: `cache:invalidated` payloads (what is published for a delete, a
tag invalidation, 101 keys, a clear) and what a receiving copy removes; the step cache key (`flowId`, `nodeId`,
key → entry key) and what is and is not stored; `cache.invalidate` validation cases.

### 35.9 Settled by the Node implementation

- `config:changed` and `cache:invalidated` carry `origin`, the publishing copy's instance id.
- `cache:invalidated` is `{ origin, namespace?, keys?, tags?, prefixes?, all?, pending? }` with full names; a
  clear of a namespace is `{ namespace, all: true }`, a clear of everything `{ all: true }`; more than 100 keys of
  one namespace become `all` for it; keys of the `default` namespace are split into events of 100 instead. The
  core declares the type; the Redis plugin no longer does. Whether a copy announces is decided when the cache
  starts.
- Update check: `check()` drops the entry and recomputes; a scheduled tick skips when any copy checked less than
  0.9 intervals ago. With a store that is not shared every copy checks for itself.
- A registered local cache is cleared with `POST /cache/clear { registered: <name> }` and
  `cache clear --registered <name> --yes`. Its store `id` in `GET /cache/stats` is its name (a string).
  Registered names: `flows.compiled-graphs`, `flows.expressions`, `events-database.groups`, `docker.folder-checks`.
- Step cache: `key` is a template like every other step text; the entry key hashes the rendered key as UTF-8. A
  debug run reads a hit and never stores. The step is `cache.invalidate` in the catalog and `invalidate_cache` in
  YAML; the plugin option is `cacheNamespaces`; the flow must grant `flows:cache`.

## 36. Rules from the review of section 35 (2026-12-26)

- **A reload never puts an older value over a newer one.** For one section, reloads and local saves run one at a
  time, and a snapshot read from the store is applied only when its version is newer than the one this copy
  holds. (The store already versions a section; where it does not, the saved-at time plus the saving copy's id
  orders them.)
- **Settings catch up.** A reload that fails is tried again with a backoff (5 s, doubling, at most 5 min) until it
  works; and every 5 minutes each copy compares the versions of its sections with the store and reloads the ones
  that are behind (one cheap query for all sections), so a lost `config:changed` is repaired. Health entry
  `config:reload` while a section is behind.
- **Step results are private in the cache.** A namespace can be declared private
  (`cache.namespace(name, { private: true })`): `GET /cache/entry`, `cache get`, MCP and the Console show its
  entries' key, size, expiry and tags, never the value (`private: true` in the answer; the Console says "This
  value is not shown"). `flows.steps` is private. The value is stored as the step produced it (a masked value
  would break the steps that use it); with a Redis store it is at rest there like any cached answer — said so in
  the README next to the option.
- **The step cache key covers the request.** Entry key
  `<flowId>:<version>:<nodeId>:<sha256 hex of (rendered key, NUL, request digest)>`: `version` is the flow version
  the run executes (0 for a draft), the request digest is the SHA-256 hex of the canonical JSON of what the step
  is about to do — for `action.http` `{ method, url, headers (names lower-cased, sorted), body }` after templates
  and secrets are resolved, for `action.command` `{ command, args, input }`. So a rotated secret, another URL or
  an edited draft never reads another request's result. A step output that is absent or null is not stored. The
  vectors `stepCache` carry the new derivation.
- **One copy checks for updates.** The check takes the cache's lock for `admin:updates` (TTL 60 s) before it
  fetches, and does not delete the entry first: a copy that does not get the lock, or finds an entry younger
  than 0.9 intervals, reads it. A failed check is not stored.
- **A lost announcement is visible.** When `cache:invalidated` cannot be published, the cache logs a warning (once
  a minute) and counts it (`announceFailures` in `GET /cache/stats`, shown on the Cache page when not zero).
- **Clearing a registered cache says where.** `POST /cache/clear { registered }` answers `{ cleared: true, copy:
  <copy name> }`; the Console shows "Cleared on <copy>".
- **Console.** `SchemaForm` draws an object as a group only when its schema declares `properties` and does not
  allow other keys (`additionalProperties` absent or `false`); with `additionalProperties: true` it stays the
  key/value editor. An empty object is blank, not an error. "From cache" needs both `cached: true` in the output
  and `cache` in the step's options. The GET check compares the method exactly as the server does.
- **Tests** wait for a condition, or for a marker event published after the action when they assert that nothing
  happened; no fixed sleeps as proof.
- Not done, known: copies that share one `QCLI_INSTANCE_ID` ignore each other's announcements (a deployment
  error; nothing detects it). During an upgrade, a copy on an older build of this branch does not understand the
  new `cache:invalidated` form (the feature was never released, so no released copy is affected).

## 37. The health list is never empty (2026-12-26)

The System page's Health tab was empty on a healthy Node or Python server: `events` and `cache` entered the list
only after their first failure. A list that is empty says nothing; the owner cannot tell "all is well" from "not
checked".

- What the server depends on is registered when it starts, with a name, a description that says what it is, and
  the state it has: `events` ("Events", description: the transport in use, e.g. "memory", "database
  (PostgreSQL)", "RabbitMQ"), `cache` ("Cache", the store in use), `config` ("Settings store", when settings are
  stored) and `config:reload` only while a section is behind (36). A plugin that depends on something outside
  the process registers it the same way when it starts (databases, messaging providers, the jobs and flows
  stores, Docker): registered at start, `ok` after its first successful use or check, `unknown` until then.
- `events` and `cache` are `ok` as soon as they started (the start is the first check); they never stay
  `unknown`. An entry is `unknown` only for something that has not been used or checked yet.
- The three servers register the same ids with the same names for what they share.
- The Overview's "Needs attention" and the attention list are unchanged: they list failing entries only.
- Console: the Health tab shows a one-line summary above the list ("All N services are healthy" / "M of N
  failing"); the empty state remains for an older server that reports nothing.

## 38. Rules from the review of sections 36 and 37 (2026-12-26)

- **A reload applies whatever version differs.** Reloads and saves of one section already run one at a time, and a
  reload reads the store when its turn comes, so the snapshot it holds is the store's current one: it is applied
  when its version is different from the one this copy holds (not only when greater), and the 5-minute
  comparison treats any difference as behind. So a store that lost a section and counts again from 1 (a Redis
  without persistence, an expired key, a restored file) does not leave the other copies on the old value, and a
  save on such a copy does not fail with a conflict for ever. (This replaces "only when its version is newer"
  of 36.)
- **`ok` means it answered.** `cache` on a store that connects lazily (Redis, the hybrid store) is `ok` after a
  ping at start and `failing` when the ping fails; it is not reported `ok` before the store answered. The same
  for any entry: `ok` at start only for what was really started or contacted.
- **An entry does not outlive what it describes.** After `unregister`, late reports for that id are ignored until
  it is registered again. A removed Docker host is unregistered at once; weather and admin unregister their
  entries when they stop. A Docker request that timed out or was aborted does not count as "cannot reach
  Docker": only a failed connection does.
- **The update check** has one budget: the factory may take as long as its fetches can (their timeouts summed),
  and the lock outlives that budget, so a slow Plugin store does not free the lock while the check still runs.
- **Console, module styles.** The kit sets `data-qcli-ext` itself, from the id its build put in the CSS, on the
  element it is mounted into and on its overlay root, so the attribute and the selector cannot disagree whatever
  id the host registered. The fallback half of the selector (`.qcli-extension:not([data-qcli-ext])`, for an older
  host) does not match the overlay root of a module built with an older kit, so a new module's rules never apply
  inside an old module's dialogs and menus.
- **Console, Health summary** counts the failing entries of the other copies too when they are listed below
  ("M of N failing" over all copies; "All services are healthy" only when no copy reports a failure).
- Known, not done: the step cache key is a plain SHA-256 over text that can include secret values, and a private
  namespace still shows its keys, so someone with `cache:read` could test guesses of a weak secret offline. A
  keyed hash needs a secret every copy shares; the server has no such secret that is always set.

## 39. The step cache key is keyed (2026-12-26)

Replaces the "known, not done" item of 38. No deployment secret is needed.

- The flows plugin keeps one random key (32 bytes, base64) as the entry `key` of the private namespace
  `flows.steps-key` in the cache's main store, created on first use with `getOrCreate` under the cache's lock and
  with no expiry. Copies on a shared store therefore use one key; a copy on a store that is not shared has its
  own key and its own entries. The namespace is private (36): no route, command or page shows the value.
- The entry key is `<flowId>:<version>:<nodeId>:<hex of HMAC-SHA-256(key, rendered key + NUL + request digest)>`;
  the request digest inside stays the plain SHA-256 of the canonical JSON (it never leaves the process).
- If the key entry is lost (a cleared store, an evicted entry), a new one is made: earlier step results are
  simply never hit again and expire by their TTL. "Clear everything" on the Cache page says so for this namespace
  as for any other; nothing else depends on the key.
- The key is read once per process and kept in memory; a `cache:invalidated` for `flows.steps-key` drops the
  kept copy so every copy picks up the new key.
- Vectors `stepCache`: the cases carry a fixed test key and the expected entry keys under it.

## 40. Redis under failure, and one call per cached step (2026-12-26)

From the runs against a real Redis with three copies under load. The same on the three servers.

- **Command timeout.** The Redis cache store and the Redis settings store give every command 2 seconds (option
  `commandTimeoutMs`) and one connection attempt per call.
- **Fail fast.** After a command timed out or the connection was refused, the store answers "unavailable" at once
  for 1 second instead of waiting again, then tries again. A `getOrCreate` on an unavailable store runs the
  factory and returns its value without storing it; it never waits one timeout per step (read, lock, write).
- **A client timeout is a failed store**, never the caller's cancellation: the request is answered, not failed.
- **Health.** `cache` and `config` turn `ok` only when Redis answered a ping; a hit from the memory layer of the
  hybrid store or a refused delete does not count. While failing, the store pings every 5 seconds until Redis
  answers, so an idle server recovers too.
- **Settings while the store cannot be reached**: routes answer 503 `store_unavailable`, not 500.
- **The pool** waits for a free connection (bounded by the command timeout) instead of failing past its size.
- **One call per cached step.** A flow step with `cache` takes the cache's lock for its entry key before calling:
  concurrent first runs of one key make one call and the others read the stored result (through `getOrCreate`
  with the store's lock; a failed call is not stored and the next waiter calls). The wait is bounded by the
  step's own timeout; when the lock cannot be taken (store unavailable) the step calls without it.
- Known limits, documented for operators: an evicted tag set leaves its entries until they expire; the Lua
  scripts need a standalone Redis (no Cluster); the Cache tab's listing and stats scan the keyspace; the hybrid
  store announces every replacement and delete, so its write throughput is bounded by the event transport.
