# Messaging plugin (email, push, chat through provider plugins) — first release

Date: 2026-12-14. Servers at 1.0.0-beta.42 (no version bump in feature branches). Issues: cli-server-node#108,
cli-server-dotnet#132, cli-server-python#112. RateBell (EmailNotifier on Resend/SMTP, PushNotifier on FCM,
TelegramNotifier) is the first app to move onto it, in a RateBell issue after the release.

## Scope of this release (MVP)

In: `ICliMessaging.send` with queued, retried delivery and provider failover; idempotency keys; `sendAt`; a delivery
log with statuses and the provider's id/error; provider webhooks (Resend) updating statuses; a suppression list fed
by hard bounces and complaints; templates per type and language with a safe variable syntax, plugin defaults and
admin overrides, preview and test send; per-recipient outbound rate limit; providers `console`, `capture` (fake
inbox), `webhook` (built in), and separate provider packages `smtp`, `resend`, `fcm`, `telegram`; commands, MCP
tools, permissions, audit, Console page.

Out (later): SES/Twilio/Web Push/Slack/Discord/others, user contact points and preferences in the users plugin
(this release takes addresses from the caller, or a host `recipient resolver`), notification rules and digests,
the flow step, attachments, durable transports other than the database (RabbitMQ).

## Model

```
Message {
  id, channel: 'email'|'sms'|'push'|'chat', to: [string],         // addresses, device tokens, chat ids
  userId?,                                                          // resolved through the host resolver when `to` is empty
  subject?, text?, html?, template?: string, data?: object, language?: string,
  category: 'transactional'|'marketing' (default transactional), tags: [string],
  priority: 'normal'|'high', sendAt?: UTC, idempotencyKey?: string,
  provider?: string                                                 // force one provider
}
```

`send` validates, renders the template (when given), checks suppression and the rate limit, stores the message as
`queued` and returns `{ id, status }` (`suppressed` / `rate_limited` are final statuses returned at once; nothing is
sent). Same `idempotencyKey` within 24 h returns the first message's id and status without sending again.

Statuses: `queued` → `sending` → `sent` → `delivered` | `bounced` | `complained` | `failed`; also `suppressed`,
`rate_limited`, `cancelled` (a queued message cancelled from the Console). Each change appends an event
`{ status, at, detail }` to the message's timeline.

## Delivery

- A worker in the server process polls queued messages due (`sendAt <= now`), oldest first, a batch of 50, one in
  flight per message (row claim by `UPDATE … WHERE Status='queued'` / lock). Tick every 2 s, plus a wake-up on send.
- Providers per channel in order (primary, then failover). Temporary error (network, 429, 5xx, provider says
  retryable) → retry the same provider with backoff 30 s, 2 m, 10 m, 30 m, 2 h (5 attempts), then the next provider
  from the start; permanent error (4xx invalid recipient, provider says permanent) → `failed` at once, and
  for email invalid-address errors the address is suppressed (`reason: invalid`).
- Dead letters = `failed` messages; the Console lists them and can retry (`POST …/messages/{id}/retry`).
- Rate limit: max `perRecipientPerHour` messages per channel+address (default 20, transactional `high` priority
  exempt), counted from the log.
- Retention: delivered/sent older than `retentionDays` (90) are deleted by a daily cleanup job; failed kept as well
  until the same age.

## Providers

Contract `ICliMessageProvider`: `id` (instance name, e.g. `resend`), `type` (`resend`), `channels`, `send(message,
rendered) -> { providerMessageId, status: 'sent'|'delivered' } | throws ProviderError{ permanent: bool, code,
message }`, optional `parseWebhook(request) -> [{ providerMessageId, status, detail, address? }]` with signature
verification, `test()` (credentials check), capability flags. Settings per provider (masked secrets in every API
response: `"••••"` + last 4).

- `console`: logs the message, status `delivered`.
- `capture`: stores it in a capture inbox (a Console tab, `GET …/capture`), status `delivered`. For dev and tests.
- `webhook` (chat): POSTs JSON `{ id, channel, to, subject, text, html, data }` to a URL with header
  `X-Qcli-Signature: sha256=<hex HMAC of the body with the secret>`.
- `smtp` package: host, port, secure/starttls, user, password, from. Platform mail client (nodemailer, MailKit,
  smtplib/aiosmtplib).
- `resend` package: apiKey, from, webhook signing secret (Svix headers `svix-id`, `svix-timestamp`,
  `svix-signature`, v1 HMAC-SHA256 of `id.timestamp.body` with the base64 secret after `whsec_`); events
  `email.delivered`→delivered, `email.bounced`→bounced (hard → suppress), `email.complained`→complained (suppress),
  `email.delivery_delayed`→event only, `email.failed`→failed.
- `fcm` package: service account JSON (path or content), HTTP v1 API (`projects/{id}/messages:send`), OAuth token
  from the service account (cached until expiry); `UNREGISTERED`/`INVALID_ARGUMENT` on token → failed permanent and
  the token suppressed (`reason: invalid`); `data` passed as FCM data (string values).
- `telegram` package: bot token; `sendMessage` with `parse_mode` from `data.parseMode` (default none); 403 "bot was
  blocked" → failed permanent + suppressed; 429 `retry_after` honoured.

Webhook endpoint: `POST /api/qcli/messaging/webhooks/{providerId}` (anonymous, signature-checked; 401 on a bad
signature; unknown provider message ids → 200 and ignored).

## Templates

`Template { key (e.g. 'content.comment.pending'), language, channel, subject?, text, html?, version, updatedAt,
updatedBy, isDefault }`. Plugins register defaults in code; an admin override (stored) wins; `version` increments on
save; reset to default deletes the override. Lookup: (key, channel, language) → (key, channel, language base
`pt-BR`→`pt`) → (key, channel, `en`).

Syntax (same in the three servers, a tiny renderer, no code): `{{ name }}` and `{{ a.b }}` (HTML-escaped in `html`,
raw in `text`/`subject`), `{{{ name }}}` raw in html, `{{#if name}}…{{else}}…{{/if}}`, `{{#each items}}…{{ this.x }}
…{{/each}}`, filter `{{ amount | number:2 }}` / `| date:'yyyy-MM-dd'` / `| upper` / `| lower`. Unknown variables
render empty; a syntax error fails the save (400 with the position). Test vectors file
`2026-12-14-messaging-template-vectors.json` next to this spec: every server's tests run all of them (copy the file
into the repo's test fixtures).

## Suppression

`Suppression { channel, address (lowercased for email), reason: 'bounce'|'complaint'|'invalid'|'manual'|'unsubscribe',
createdAt, detail }`, unique (channel, address). `marketing` messages also skip addresses that unsubscribed; email
marketing messages carry `List-Unsubscribe` + `List-Unsubscribe-Post` with a signed link
`GET/POST /api/qcli/messaging/unsubscribe?t=<token>` (HMAC of channel+address with a server secret option).

## Host integration

- `ICliMessaging` available to every plugin and the host (DI / builder accessor).
- Optional `recipientResolver(userId, channel) -> [address]` set by the host (RateBell resolves its users' emails,
  push tokens, Telegram chat ids).
- Events on the server event bus: `messaging.message.status` `{ id, channel, status }` (permission
  `messaging:read`), used by the Console for live updates.

## Storage

Tables `QcliMessages` (Id, Channel, To JSON, UserId, Subject, Text, Html, Template, Data JSON, Language, Category,
Tags JSON, Priority, SendAt, IdempotencyKey (unique where not null), ProviderForced, Provider, ProviderMessageId,
Status, Attempts, NextAttemptAt, Error, CreatedAt, UpdatedAt, CreatedBy), `QcliMessageEvents` (MessageId, Status,
At, Detail), `QcliMessageTemplates`, `QcliMessageSuppressions`, `QcliMessageProviders` (Id, Type, Channels,
Settings JSON (secrets encrypted with the server data key where the server has one, else stored as given and
documented), Priority, Enabled), `QcliMessageCapture`. Migration source `qcli-messaging`; .NET EfCore package with
`ApplyQcliMessaging()`. In-memory store when no database is configured.

Providers can be added in code (builder) or in the Console (stored); code-registered ones show as read-only.

## API (`/api/v1/qcli/messaging`, CLI auth)

```
POST /send                      Message -> { id, status }                       messaging:send
GET  /messages?status=&channel=&to=&template=&tag=&from=&to=&page=&size=  -> { items, total }   messaging:read
GET  /messages/{id}             -> message + events (+ rendered content)        messaging:read
POST /messages/{id}/retry  POST /messages/{id}/cancel                           messaging:manage
GET  /stats?since=              -> { byStatus, byProvider: [{ provider, sent, delivered, failed, bounced }] }
GET  /templates   GET /templates/{key}/{channel}/{language}   PUT (override)   DELETE (reset)   messaging:manage
POST /templates/preview  { key|source, channel, language, data } -> { subject, text, html }
POST /templates/test     { key, channel, language, data, to } -> { id }
GET  /providers  POST /providers  PUT/DELETE /providers/{id}  POST /providers/{id}/test           messaging:admin
GET  /suppressions?channel=&q=   POST /suppressions   DELETE /suppressions/{channel}/{address}    messaging:admin
GET  /capture  (messaging:read)   DELETE /capture  (messaging:manage)
```

Wire shapes (binding for the three servers and the Console):

- Message list filters: `status`, `channel`, `to` (recipient substring), `template`, `tag`, `since`, `until` (ISO),
  `page`, `size`. Lists: messages and suppressions `{ items, total }`; templates, providers, capture `{ items }`.
- Message: `{ id, channel, to, userId, subject, text, html, template, data, language, category, tags, priority,
  sendAt, idempotencyKey, provider, providerMessageId, status, attempts, nextAttemptAt, error, createdAt, updatedAt,
  createdBy }`; detail adds `events: [{ status, at, detail }]` and `rendered: { subject, text, html }`. Bodies
  absent (null) = masked for the caller.
- Provider: `{ id, type, channels, settings, priority, enabled, readOnly }`; failover order = ascending `priority`.
  `PUT` keeps any stored secret the body omits or sends empty (so a reorder is `PUT { priority }`). Settings keys:
  smtp `host, port, security ('none'|'starttls'|'tls'), user, password, from`; resend `apiKey, from,
  webhookSecret`; fcm `serviceAccount` (JSON text); telegram `botToken`; webhook `url, secret`. Secrets masked as
  `"••••" + last 4`.
- Template: `{ key, language, channel, subject, text, html, version, updatedAt, updatedBy, isDefault }`. Syntax
  error: `400 { error, position, line, column }` (position 0-based offset; line/column 1-based).
- Preview body: `{ key? , source?: { subject, text, html }, channel, language, data }` (`source` wins: unsaved text).
  Test send: `{ key, channel, language, data, to }` uses the stored template.
- Suppression: `{ channel, address, reason, createdAt, detail }`. Capture item: `{ id, channel, to, subject, text,
  html, data, createdAt }`.

## Decisions made during the build (2026-12-14, Node reference; binding for .NET and Python)

1. Retries: first try + 5 retries per provider (30 s, 2 m, 10 m, 30 m, 2 h), then the next provider at once, then
   `failed`. A provider's Retry-After replaces the delay. Message columns `ProviderIndex`, `ProviderAttempts`.
2. Several recipients: suppressed/rate-limited ones are dropped from `to` (noted in the first event); none left →
   final `suppressed` / `rate_limited`.
3. Suppression `unsubscribe` blocks marketing only; other reasons block everything.
4. (Superseded by 32/43) Idempotency index is UNIQUE where not null. A key older than 24 h is released (its old
   message's key set to null) before the new message takes it; a concurrent duplicate hits the unique violation and
   returns the first message.
5. Table `QcliMessageRecipients (MessageId, Address, Channel, CreatedAt)` for the rate limit and the `to` filter.
6. Event ids are ULIDs (all ids uppercase ULIDs).
7. Option `secret`: AES-256-GCM (`enc1:` prefix) for stored provider secrets and the HMAC key of unsubscribe links;
   without it secrets are stored as given and a random per-process key signs links. Option `publicUrl` is required
   for List-Unsubscribe headers.
8. Server event name: **`messaging:status`** `{ id, channel, status }` (colon style like the other server events).
9. Anonymous routes (webhooks, unsubscribe) under `/api/qcli/messaging` with optional-auth semantics.
10. Template syntax errors: unknown filter/block, stray `else` or close tag, bad expression → error at the tag's
    position. Objects render as JSON; only own properties are read; `date`/`number` render non-matching input as
    given. An override's version = default version (1) + 1, then +1 per save. `PUT` template requires `text`.
11. Cancel only from `queued`, retry only from `failed` (else 409). Webhook transitions: delivered ← sent;
    bounced/complained ← sent|delivered; failed ← sent|sending. Late events never move a message backwards.
12. Provider auth errors (SMTP auth, Resend 401/403, Telegram 401) are temporary (failover possible).
13. Provider errors and send results carry `invalidAddresses[]`: with several tokens/chat ids, live ones are sent
    and dead ones suppressed as `invalid`.
14. Permissions: `GET /templates*` needs manage; `POST /templates/test` needs manage (not send); `GET /capture`
    read, `DELETE /capture` manage. Cleanup job `messaging-cleanup` daily (`retentionDays`, default 90).
15. Setting `devProvider` (`console`|`capture`): a code provider of last resort. `addTemplate`/`registerTemplate`
    for plugin default templates.
16. SMTP has an extra optional setting `rejectUnauthorized` (default true); `security` defaults to `starttls`. With
    it false the provider logs a warning, the provider JSON adds `certificateVerified: false`, and `messaging
    providers list` shows "(certificate not verified)".
18. Claiming: a worker claims a message only when it is still `queued` AND due (`SendAt`/`NextAttemptAt` ≤ now),
    checks the affected row count, and delivers the row it claimed (re-read), never a list snapshot. Rows stuck in
    `sending` longer than 10 minutes are requeued by every process every minute (not only at startup).
19. Push and chat messages with several recipients are split at send time into one message per recipient; `send`
    returns `{ id, status, ids }` (`id` = the first, `ids` = all). Email keeps one message for all recipients.
20. Provider settings from the API never name files: FCM `serviceAccount` is JSON text via the API (a path only
    from code). Provider errors returned by the API are generic (`invalid settings: <field>`), never file contents.
21. Changing an endpoint setting (`host`, `port`, `security`, `baseUrl`, `url`) of a stored provider requires its
    secrets to be sent again (400 `secrets required` otherwise); the stored ones are dropped.
22. Every provider HTTP call has a 30 s timeout (AbortSignal / HttpClient timeout); a timeout is temporary.
23. `error` and event `detail` are null for callers without `messaging:manage`.
24. Secret mask: `"••••" + last 4` only for secrets of 12+ characters, else `"••••"`.
25. Unsubscribe: `GET` shows a confirmation page with a POST button; `POST` (and RFC 8058 one-click POST)
    unsubscribes. Malformed tokens → 400, never 500.
26. SMTP: only 5xx rejects are suppressed as invalid; 4xx rejects are temporary for that address.
27. Resend bounce/complaint on a multi-recipient email: suppress and mark only when the event names the address
    and the message has that single recipient; otherwise record the event only.
28. Provider test result: `{ ok, error? }`. Capture is pruned by the cleanup job (retentionDays). The message
    stores the current provider by id (not index), so reordering doesn't move in-flight messages. Raw bodies are kept
    only for webhook routes. Template syntax errors also name the `field` (subject, text, html).
28a. (Node fix round) The message holds its current provider as `ProviderId` (no `ProviderIndex`); a provider that
    disappears restarts the message at the start of the chain. Split push/chat messages use idempotency keys
    `<key>#2`, `#3`…, so keys are ≤ 190 characters and an idempotent repeat returns every id. SMTP suppresses an
    address only on 550/551/553; other 5xx are permanent without suppression; 4xx temporary. Provider constructors
    fail with a settings error naming the field (`400 invalid settings: <field>`); stored providers never read
    files. Option `providerTimeoutMs` (default 30000).
28b. Renderer limits (all servers): nesting depth 20, 10,000 loop iterations per render, 1 MB output; exceeding
    one is a render error. `number:N` rounds the value's shortest decimal representation half away from zero
    (decimal semantics: 1.005 → "1.01", not binary-float 1.00).
28c. The webhook provider refuses private/loopback/link-local targets (same guard as the content importer:
    DNS checked, redirects not followed) unless option `allowPrivateWebhookHosts` is set. A refused target is a
    temporary error (a configuration fault, like provider auth errors, so failover can deliver).
30. Sending lease: a claim sets `ClaimToken` (ULID) and `LeaseUntil` (now + 5 min). Each send has an overall
    deadline (`sendDeadline`, default 2 min, every protocol step included) below the lease; a send past it is
    aborted (the SMTP connection closed, the HTTP request cancelled) and counts as a temporary error. Split push/chat
    messages are inserted in one transaction, so an idempotent repeat always returns every id. Only rows with `LeaseUntil < now` are requeued. Every write after a claim (sent, retry, failed)
    is conditional on `Status='sending' AND ClaimToken=<token>`; a lost lease discards the result with a warning.
31. A stored secret that cannot be decrypted (changed/removed `secret` option) counts as missing: `GET /providers`
    never fails; the provider is listed with `error: "secret cannot be decrypted; enter it again"` and is not used
    until the secret is re-entered. Submitted values starting with `enc1:` are refused (400).
32. Idempotency: keys are case-sensitive, must not contain `#` (400), and a concurrent duplicate returns the first
    message (unique violation caught, then re-read), never 500.
33. SMTP refusals: only recipient-level (RCPT) 550/551/553 suppress that recipient. A refused MAIL FROM is a
    configuration error (temporary, failover). A DATA-stage 5xx fails the message without suppression. All recipients
    refused with at least one 4xx → temporary. Some accepted and some 4xx-refused → `sent`, with an event naming the
    addresses not accepted.
34. Delivery runs up to `concurrency` sends in parallel per process (default 4); the stuck-requeue check runs
    outside the delivery loop.
35. Shutdown stops claiming and lets in-flight sends finish (up to 30 s); it does not cancel them.
36. Webhook status transitions, retry and cancel are conditional updates (`WHERE Status IN (<allowed>)`).
37. FCM suppresses a token only on UNREGISTERED or an INVALID_ARGUMENT about the token; other 404/403 (wrong
    project, sender mismatch) are configuration errors (temporary).
38. `rejectUnauthorized` counts as an endpoint setting for decision 21.
39. Svix replays: processed `svix-id`s are remembered for 10 minutes and ignored (200).
40. Test sends are audited with the real caller (`createdBy` = caller); `DELETE /capture` is audited. SMTP
    Message-Id uses the From address's domain. A signed webhook body with wrong field types → 400. The console dev
    provider logs masked addresses only. A provider removed during failover restarts the chain (decision 28a).
41. Shapes, strictly: providers, templates and capture carry only the fields in "Wire shapes" (plus
    `certificateVerified`, `error`); cancel and retry return the message; test send returns `{ id, ids? }`
    (`ids` when split). A default template's `updatedAt` is null. A bad unsubscribe token on `GET` answers an HTML
    400 page. `providerMessageId` is stored exactly as the provider returns it. Job `messaging-cleanup` is named
    "Messaging: clean up the log".
42. CR/LF in a subject is replaced by a space at send. Retry-After (and Telegram `retry_after`) is capped at the
    largest backoff (2 h). Suppression is checked again at delivery (for `sendAt` and retried messages). A failed
    message has `nextAttemptAt` null. SMTP without STARTTLS offered while `security=starttls` is a configuration
    error (temporary). List-Unsubscribe is sent as a plain `<url>` header, never RFC 2047-encoded. Anonymous
    webhook bodies are limited to 1 MB while streaming (Content-Length checked first). Guarded outbound connections
    connect to the checked address (no second DNS lookup).
44. Delivery keeps claiming whenever a slot is free (it does not wait for a whole batch), so one slow send never
    delays other messages beyond the free slots. Cancel and retry return the message detail (with `events` and
    `rendered`, as `GET /messages/{id}`). Tags of an article are returned sorted (content).
45. A message is claimed only when a slot is free to send it right away (never a batch claimed ahead of sending).
    Stored providers are reloaded from the store every 60 s (and at once in the process that changed them), so
    several processes on one database see the same providers. The drain on shutdown (35) runs on every normal process
    stop (SIGTERM/SIGINT, host shutdown), not only on a restart.
46. Pagination on every list (owner's request, 2026-12-15): every list endpoint (messages, templates, providers,
    suppressions, capture) takes `page` (≥ 1, default 1) and `size` (1..100, default 20; else 400) and returns
    `{ items, total }`. The Console shows a pager on every list and keeps page and size in the URL. Commands page with
    `--skip`/`--take` like the CLI's other paged lists. MCP list tools take `page`/`size`.
47. A send forced to a provider (`provider: <id>`) that this process does not know reloads the stored providers once
    before deciding; still unknown after the reload → permanent failure as before. (A provider created on another
    process is usable at once instead of after the 60 s reload.)
29. Provider id `[A-Za-z0-9._-]{1,64}`; template key `[\w.:-]{1,200}`; language ≤ 35 chars.

Personal data (`to`, rendered bodies) is masked (`j***@example.com`, bodies omitted) for callers without
`messaging:manage`. Everything that changes state is audited (`messaging.send` with id only, `messaging.template.*`,
`messaging.provider.*`, `messaging.suppression.*`, `messaging.retry`, `messaging.cancel`).

## Commands and MCP

`messaging send --channel email --to x@y [--template k --data '{...}' | --subject --text]`, `messaging log
[--status failed] [--json]`, `messaging show <id>`, `messaging retry <id>`, `messaging providers list|test <id>`,
`messaging templates list|preview <key> --channel --language --data`, `messaging suppress list|add|rm`.
MCP: `messaging_send` (not read-only), `messaging_log`, `messaging_message`, `messaging_providers`.

## Console module (`modules/messaging`)

Group `system`, permission `messaging:read`, 11 languages: Log (filters, detail with timeline and rendered
content, retry/cancel), Templates (list, editor with the shared editor, live preview with sample JSON data, test
send, reset), Providers (per channel, add/edit/test, order = failover), Suppressions, Capture inbox, Stats tiles.

## Verification

Each server: renderer vectors (escaping, if/each, filters, errors); send → queued → sent → delivered via a fake
provider; retries with backoff (fake clock), failover to the second provider, permanent failure; idempotency;
sendAt; suppression on bounce/complaint and skip; rate limit; masking; Resend webhook signature (recorded payloads,
good/bad signature); FCM and Telegram error mapping (recorded responses, no network); SMTP against a local fake
SMTP server in-process; permissions on every route; template override/reset/fallback language.
