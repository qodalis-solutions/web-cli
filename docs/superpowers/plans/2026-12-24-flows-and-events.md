# Flows and Events Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Flows (a durable BPM-style flow engine with versioned definitions, triggers, steps and runs) on all three servers, managed from the Qodalis Console (visual builder, versions, runs), the terminal and MCP.

**Architecture:** A new server plugin `flows` on Node, Python and .NET with identical behaviour: definitions are versioned JSON graphs, runs are durable rows advanced by a claim-and-lease worker (the messaging queue pattern), steps come from a registry that plugins can extend. The core gains an event envelope and an event catalog so flows can be triggered by events. The Console gets a module `flows` with a canvas builder. The durable event transport (database, RabbitMQ) is a later release that changes nothing in the flows contract.

**Tech Stack:** Node (Express, TypeScript, vitest), Python (FastAPI, pytest), .NET 10 (ASP.NET Core, EF Core, xUnit), Console (React 18, Vite, Tailwind, `@xyflow/react` for the canvas).

**Issues:** flows and events: cli-server-node#103, cli-server-python#108, cli-server-dotnet#128 (same text). Jobs defined at runtime: cli-server-node#118, cli-server-python#122, cli-server-dotnet#142 (same text), included here because they share the actions, the run identity, the YAML format and the file sources with flows ("one engine, not two", as #118 says). Roadmap qodalis-console#82.

**Spec:** `web-cli/docs/superpowers/specs/2026-12-24-flows-and-events-design.md` (written in Task 0 from the "Cross-server contract" below, which is binding; no code task starts before it and its vector files exist).

## State on 2026-12-24

- No flows, workflow, outbox or event-transport code exists in any server or in the Console; no branch, no PR, no spec. Only the three issues.
- What exists and is reused:
  - Event bus: in-process, sequential handlers, patterns `*`, `ns:*`, exact. Node `packages/abstractions/src/events/cli-event.ts` + `src/services/cli-event-bus.ts`; Python `packages/abstractions/.../events.py` + `src/qodalis_cli/services/cli_event_bus.py`; .NET `src/Qodalis.Cli.Abstractions/Events/` + `src/Qodalis.Cli/Services/CliEventBus.cs`.
  - Durable queue pattern: messaging store (`claim(id, now, {token, leaseUntil})`, `requeueStuck`, 2 s poller, drain on shutdown).
  - Schedules: reports registers one job per stored schedule on the shared `jobs.scheduler` (Node `plugins/reports/service.ts` `syncJob`; Python `service.py` `_sync_job`; .NET `ReportsService.Schedules.cs`).
  - Storage: databases plugin migrations (`codeSource` / `code_source` / `AddEfCoreStore`), table prefix `Qcli`.
  - SSRF-guarded HTTP: messaging `safe-http.ts` (`guardedFetch`), Python `http.py`, .NET `MessagingBuiltinProviders.cs`.
  - Console: Reports module is the model (builder, versions, runs, one message file per language, fake-server tests).
- Gaps this plan closes first (prerequisites):
  - The command executor is not reachable from a plugin entry on Node (`CliServerResult.executor` only) and on Python only inside `on_mount`.
  - The executor does not check command permissions; the HTTP gate does. Flows must check them itself.
  - .NET has no ambient caller outside a request (`CliPrincipal` lives on `HttpContext`).
  - Events have no id, source or correlation, and plugins do not declare the events they publish.
  - The Console has no graph library, no schema-driven form, no JSON editor.

## Releases

| Release | Content | Versions (next shared ones at the time of writing) |
|---|---|---|
| **R1 (this plan, in full)** | Event envelope + catalog; flows plugin on three servers (definitions, versions, engine, triggers manual / command / event / schedule, steps set, if, switch, wait, command, http, publish event, notify, end, fail; **actions contributed by any plugin through a public step contract**, with messaging "send message" and jobs "trigger job" as the first two; **flows as YAML (written by hand, shown as code in the builder, import and export) and flows defined in files, in code or shipped by a plugin**; retries, timeouts, error branch; runs with cancel and retry); commands; MCP tools; Console module (list, builder, versions, test run, runs, run detail); docs | servers 1.0.0-beta.55, Console 1.0.0-beta.46 |
| **R1 also: jobs defined at runtime** (#118, C18) | Jobs of kind command, HTTP and flow created from the Console, the terminal, the API or `*.job.yaml` files; schedule, interval or event trigger; versions, test run, code view; the same actions and run identity as flows | same versions |
| R2 (own plan after R1 ships) | Parallel split/join, loop, wait for event with correlation and timeout, subflow, webhook trigger, approval step (built-in inbox; tasks plugin #102 later), more plugin steps (reports run, content publish, docker restart), templates, `url` and `configuration` definition sources, version diff, compensation; **script jobs and the flow "Run script" step on one sandbox** (JavaScript in QuickJS / Jint, the `ctx` API, limits, `@qodalis/cli-job-script-types`), one-off jobs at a time, job input parameters, process jobs (opt-in) | |
| R3 (own plan) | `ICliEventTransport`: memory (default) and database transports, consumer groups, dead letters, replay, outbox helper, CloudEvents wire, Events page, `events tail|dead-letters|replay`, `events:admin` | |
| R4 (own plan) | RabbitMQ transport packages | |

R1's storage and definition format already carry what R2 needs (several tokens per run, typed ports), so R2 adds step types and no migration of existing flows.

## Global Constraints

- Identical behaviour on all three servers: same routes, JSON field names (camelCase on the wire), error codes, permission names, event types, command names and output. Node is the reference; Python and .NET follow the Node code plus the shared vectors.
- One feature branch per repo, named `feature/flows`, from `develop`. PRs into `develop`, merged with rebase. No merge commits.
- All server packages share one version and are bumped together; the Console packages likewise. Internal dependency ranges stay as they are.
- Every list is paged: `page` (from 1), `size` (1 to 100, default 20), answer `{ items, total }`; the Console keeps the pager in the URL.
- Every Save button is disabled while the form is invalid (kit `useForm` + `SubmitButton`).
- The product is "Qodalis Console"; never "dashboard" in new text. Console strings in 11 languages (en es fr de pt it ja ko zh ru ro).
- Table names through the `Qcli` helper (`qcliTableName` / `qcli_table_name` / `QcliTableNames.Resolve`); migration source `qcli-flows`.
- Secrets are never stored in a flow definition or shown in a run: values come from the config store by reference and are masked in step inputs and outputs.
- Implementation by Sonnet subagents (Haiku for mechanical work) from this plan and the spec; review by the main session or an Opus subagent. No dev server left running; after tests run `pkill -f "karma|ChromeHeadless"` where relevant and check for leftover `node`/`dotnet`/`pytest` processes.
- Test commands: Node `npm test` (vitest), Python `pytest`, .NET `dotnet test tests/Qodalis.Cli.Tests/Qodalis.Cli.Tests.csproj`, Console `npm test` at the repo root.

## Review Focus

1. **A step that ran but whose result was not saved** (process killed between the two): on restart the step runs again. Expected: at-least-once, the same `idempotencyKey` (`<runId>:<nodeId>:<visit>`) is passed again and the HTTP step sends it as `Idempotency-Key`. Test in Task 6: `resumes a run whose lease expired and passes the same idempotency key`.
2. **A flow that triggers itself through its own event** (publish step emits the event its trigger listens to). Expected: the run is refused when the event's `hops` is 8 or more, with the run-less audit entry `flows.trigger.refused`. Test in Task 7: `refuses an event trigger after 8 hops`.
3. **A command step for a command the flow may not run.** Expected: the step fails with `permission_denied` naming the missing permission, the command does not run; publishing a flow whose granted permissions the publisher does not hold answers 403 `permission_escalation`. Tests in Tasks 8 and 5.
4. **Two server instances on one database.** Expected: one run is advanced by one instance at a time (claim with lease), a schedule that fires on both creates one run (`dedupKey` unique). Tests in Task 4 (SQL store, two stores on one database) and Task 7.
5. **A definition edited while runs are in flight, or two people saving the same draft.** Expected: a run keeps the version it started with; the second save answers 409 `conflict` and loses nothing. Tests in Tasks 5 and 6.

6. **A flow file saved half-written or with a mistake while its flow is enabled.** Expected: the last good version keeps running, the problem is shown with file, line and column, and fixing the file clears it without a restart. Test in Task 10d: `an invalid file keeps the last good version and raises one notification that resolves when the file is fixed`.

7. **A busy server.** Flows must cost nothing when no flow matches and must never slow an event's publisher (spec section 9a: in-memory trigger index, queued starts written in batches, pure steps without a round trip, compiled versions, lists that read no document, bounded queue and parallelism). The counted tests of section 9a are in Tasks 4 (statements of the SQL store), 6 (transactions per run, compiled once, one query per idle tick) and 7 (no store call for an unmatched event, batches, dropped starts); each server port repeats them, and Task 25 runs the timed smoke test on each server and records events per second and runs per second.

Also covered by named tests: an expression that divides by zero or reads a missing path (Task 3, vectors), an HTTP step to a private address (Task 8), a wait that is due while the server is down (Task 6), a run output larger than the limit (Task 6, truncated at 256 KB with `truncated: true`).

## Cross-server contract

**C1. Packages.**

| | Server plugin | Store | Console page |
|---|---|---|---|
| Node | `@qodalis/cli-server-plugin-flows` (`plugins/flows`) | memory + SQL in the same package (databases plugin) | `@qodalis/console-module-flows` copied by `copy-console` |
| Python | `qodalis-cli-server-plugin-flows` (`plugins/flows`, module `qodalis_cli_flows`) | memory + SQL in the same package | same module |
| .NET | `Qodalis.Cli.Plugin.Flows` (`plugins/flows`) | in-memory in the package, `Qodalis.Cli.Plugin.Flows.EfCore` (`plugins/flows-efcore`) | same module |

Plugin id `flows`, order 60, `optional: jobs, databases, messaging`, `provides: ['flows']`. Settings: `database` (connection name; empty = memory store, the Console shows the attention item "Flows are kept in memory and are lost on restart"), `httpAllowedHosts` (list; empty = any public host), `maxRunSeconds` (default 86400), `runRetentionDays` (default 30), `workerIntervalMs` (default 2000).

**C2. Event envelope (core, additive).** `CliEvent` gains `id` (UUID), `source` (plugin id, `core` by default), `correlationId?`, `causationId?`, `hops` (default 0). Publish takes them as options: Node `publish(type, data?, audience?, options?: CliEventPublishOptions)`, Python `publish(type, data=None, audience=None, *, options=None)`, .NET `PublishAsync(type, data, audience, CliEventPublishOptions? options, ct)` as an overload. The flat WebSocket message does not change in R1 (envelope fields are not added to it, because `data` fields such as `id` would collide).

**C3. Event catalog (core).** A plugin declares the events it publishes: `{ type, description, group, permission?, schema?, sample? }` (Node `MountablePlugin.events`, Python result attribute `events`, .NET `CliBuilder.AddEventsOnce(source, e => e.Add(...))`). Core declares its own. `GET /api/v1/qcli/events/catalog` (paged, `q`), permission `events:read`. Existing plugins get declarations for the types in their README event tables; `reports.schedules.changed` stays undeclared (internal).

**C4. Flow definition (schema 1).**

```json
{
  "schema": 1,
  "nodes": [
    { "id": "n1", "type": "trigger.event", "name": "Order created", "config": { "event": "store:order.created", "filter": "data.total > 100" }, "position": { "x": 0, "y": 0 } },
    { "id": "n2", "type": "action.command", "name": "Notify", "config": { "command": "echo {{ trigger.data.id }}" },
      "policy": { "retries": 2, "retryDelay": "30s", "retryStrategy": "exponential", "timeout": "1m", "onError": "fail" } }
  ],
  "edges": [ { "id": "e1", "from": "n1", "to": "n2", "port": "out" } ],
  "variables": { "region": "eu" },
  "permissions": ["commands:execute"],
  "limits": { "maxConcurrentRuns": 1, "overlap": "queue" }
}
```

- Node ids match `^[a-z][a-z0-9_]{0,39}$`, unique. Exactly one trigger node per flow in R1.
- Ports per type (C6). `policy.onError`: `fail` (default), `continue`, or `branch` (follows the `error` port).
- `limits.overlap`: `queue` | `skip`. Limits: 200 nodes, 400 edges, 256 KB serialized.
- Validation codes (each issue `{ nodeId?, edgeId?, field?, code, message, severity: 'error'|'warning' }`): `no_trigger`, `many_triggers`, `unknown_type`, `unknown_node`, `unknown_port`, `duplicate_id`, `missing_field`, `invalid_field`, `invalid_expression`, `unreachable` (warning), `dead_end_port` (warning), `cycle_without_wait`, `too_large`, `unknown_permission`.

**C5. Expressions.** One small language on all servers, hand-written, pinned by vectors; no JSONata, no code execution.

- Values: null, boolean, number (IEEE double, formatted as JavaScript does), string, array, object.
- Paths: `trigger.data.total`, `steps.fetch.output.items[0].id`, `vars.region`, `run.id`, `flow.name`. A missing path is null, never an error.
- Operators by precedence: `!` unary `-`; `* / %`; `+ -` (`+` concatenates when either side is a string); `< <= > >=`; `== !=`; `&&`; `||`; `? :`. Parentheses. Division by zero gives null.
- Functions: `len`, `contains`, `startsWith`, `endsWith`, `lower`, `upper`, `trim`, `number`, `string`, `bool`, `coalesce`, `exists`, `now` (ISO UTC), `json` (stringify), `parseJson`.
- Templates: a string config field with `format: template` is rendered by replacing each `{{ expr }}`; a field with `format: expression` is one expression. A value made only of one `{{ expr }}` keeps the expression's type.
- Limits: 2000 characters, nesting depth 32; errors are `expression_syntax` (with position) and `expression_limit`.

**C6. Step types in R1** (registry entries: `type`, `title`, `group`, `icon`, `ports`, `configSchema`, `outputSchema`, `requiredPermissions?`, `available`):

| Type | Ports | Config | Output |
|---|---|---|---|
| `trigger.manual` | out | `inputSchema?` | `{ input }` |
| `trigger.command` | out | same as manual; started by `flows run` | `{ input }` |
| `trigger.event` | out | `event` (type or `ns:*`), `filter?` (expression over `data`, `type`) | `{ type, data, id, timestamp }` |
| `trigger.schedule` | out | `cron` (5 fields), `timeZone?` | `{ scheduledAt }`; `available: false` without the jobs plugin |
| `control.set` | out | `values` (map name → template) | the values; also written to `vars` |
| `control.if` | true, false | `condition` | `{ result }` |
| `control.switch` | `case:<key>`…, default | `value`, `cases` (list of keys) | `{ matched }` |
| `control.wait` | out | `duration` ("5m") or `until` (template → ISO time) | `{ resumedAt }` |
| `action.command` | out, error | `command` (template) | `{ exitCode, outputs, text }`; non-zero exit is an error |
| `action.http` | out, error | `method`, `url`, `headers?`, `body?`, `timeout?`, `expectStatus?` (default 2xx) | `{ status, headers, body }` (JSON parsed when the answer is JSON; 256 KB cap) |
| `action.publishEvent` | out | `type`, `data?` | `{ id }`; needs `events:publish` in the flow's permissions |
| `action.notify` | out | `severity`, `title`, `message`, `link?`, `requiredPermission?` | `{ key }` (system notification, key `flows:<flowId>:<nodeId>`) |
| `control.end` | none | `output?` | run completes |
| `control.fail` | none | `message` | run fails |

`configSchema` is a JSON Schema subset: `type` object with `properties` of `string | number | integer | boolean | array (of string) | object`, `enum`, `required`, `default`, `title`, `description`, and `format`: `template | expression | multiline | cron | duration | command | event-type | json`. The Console builds the settings form from it.

**C6b. Flows are dynamic: nothing about a flow is fixed in code.**

- **Any action.** The step list is not closed. The builder's palette, each step's settings form, its ports and its output variables all come from `GET /flows/steps` at runtime, so a new action appears in the Console without a Console change.
- **Three ways to get an action**, from least to most work: (1) `action.command` runs any registered command of any plugin, with templates in its arguments; (2) `action.http` calls any API; (3) a plugin contributes typed steps.
- **Plugin steps.** The step contract (`FlowStepType`, `FlowStepContext`, `FlowStepResult` of Task 3) lives in each server's abstractions package, so a plugin does not depend on the flows package. A plugin shares its steps as the plugin service `flows.steps:<pluginId>` (a list, or a function returning one), the pattern `reports.definitions:<id>` already uses; flows collects every such service when it mounts and again when `server:plugins-changed` fires. .NET: `services.AddFlowStep<T>()`. Type names are `<pluginId>.<name>` (`messaging.send`, `jobs.trigger`); the built-in prefixes `trigger.`, `control.` and `action.` are reserved. A step whose plugin is gone shows as "unavailable" in the builder and fails publishing with `unknown_type`; runs in flight fail that step with `step_unavailable`.
- **Plugin triggers** use the same contract with `group: 'trigger'`; in R1 a plugin trigger is an event the plugin declares in the catalog (C3), picked in `trigger.event`.
- **Conditions everywhere.** `control.if` and `control.switch` branch on any expression over the trigger, earlier step outputs and variables; `trigger.event` filters with an expression; every step has an `error` path through `policy.onError: branch`; every text setting is a template, so values are computed at run time.
- **Data flows between steps.** Each step's output is `steps.<nodeId>.output`; `control.set` writes `vars`; the builder offers these names while editing an expression.
- **First plugin steps in R1:** `messaging.send` (config `channel`, `to`, `template` or `subject` + `body`, `data`; output `{ messageId }`; needs `messaging:send` in the flow's permissions) and `jobs.trigger` (config `job`; output `{ runId }`; needs `jobs:manage`).

**C7. Run model.** Run status: `queued | running | waiting | completed | failed | cancelled | timed_out`. Step status: `running | completed | failed | skipped | waiting`. A run stores `flowId`, `flowVersion` (number, or 0 for a draft test run), `status`, `trigger` (type + payload), `input`, `state` (`{ tokens: [{ id, nodeId, visit }], vars, steps: { <nodeId>: { output } } }`), `correlationId`, `hops`, `error?`, `dedupKey?` (unique), `startedAt`, `completedAt?`, `wakeAt?`, `claimToken?`, `leaseUntil?`. Step history rows: `runId`, `seq`, `nodeId`, `type`, `status`, `attempt`, `input`, `output`, `error?`, `startedAt`, `completedAt?`.

The worker every `workerIntervalMs`: claims runs that are `queued`, or `waiting` with `wakeAt <= now`, or `running` with an expired lease (lease 60 s, renewed while a step runs); advances the token until the run waits or ends; one step per transaction: write the step row `running`, execute, write result and the new state. Cancel sets `cancelRequested`; the worker stops before the next step. Drain on shutdown releases claims.

**C8. Tables** (source `qcli-flows`, migration `1`): `QcliFlows` (Id, Name unique, Title, Description, Enabled, DraftJson, DraftRevision, PublishedVersion, CreatedAt, CreatedBy, UpdatedAt, UpdatedBy), `QcliFlowVersions` (FlowId, Version, DefinitionJson, Note, PublishedAt, PublishedBy; key FlowId+Version), `QcliFlowRuns` (C7 fields; indexes on Status+WakeAt, FlowId+StartedAt, DedupKey unique), `QcliFlowRunSteps` (key RunId+Seq). Dates as ISO text, JSON as text, per-dialect types as in messaging. .NET: `FlowsDbContext` in `flows-efcore` (sqlite, postgres, mssql).

**C9. API**, prefix `/api/v1/qcli/flows`:

| Method and path | Permission | Notes |
|---|---|---|
| `GET /` | `flows:read` | `page,size,q,enabled`; items carry name, title, enabled, publishedVersion, hasDraftChanges, lastRun |
| `POST /` | `flows:edit` | `{ name, title, description?, definition? }`; name `^[a-z][a-z0-9-]{0,59}$`; 409 `name_taken` |
| `GET /{id}` | `flows:read` | flow + draft definition + `draftRevision` |
| `PUT /{id}` | `flows:edit` | `{ title?, description?, definition?, expectedRevision }`; 409 `conflict` |
| `DELETE /{id}` | `flows:edit` | 409 `has_active_runs` unless `?force=true` (cancels them) |
| `POST /{id}/validate` | `flows:read` | body `{ definition? }` (draft when absent) → `{ valid, issues }` |
| `POST /{id}/publish` | `flows:publish` | `{ note? }`; 400 `invalid_definition` with issues; 403 `permission_escalation` when the publisher lacks one of `definition.permissions` |
| `POST /{id}/enable`, `/disable` | `flows:publish` | 400 `not_published` |
| `GET /{id}/versions`, `GET /{id}/versions/{n}` | `flows:read` | paged |
| `POST /{id}/versions/{n}/restore` | `flows:edit` | copies that version into the draft |
| `POST /{id}/run` | `flows:run` | `{ input?, version?: number | 'draft' }`; `'draft'` also needs `flows:edit`; answers `{ runId }` |
| `GET /runs` | `flows:read` | `page,size,flow,status,from,to` |
| `GET /runs/{id}` | `flows:read` | run + definition it ran; `GET /runs/{id}/steps` paged |
| `POST /runs/{id}/cancel`, `/retry` | `flows:run` | retry restarts from the failed step with the saved state; 400 `not_retryable` |
| `GET /steps` | `flows:read` | the step catalog (C6) |
| `GET /schema` | `flows:read` | JSON Schema of the YAML (C16), from the current step registry |
| `POST /yaml/check` | `flows:read` | `{ yaml }` → `{ flows: [{ name, title, definition, issues }], errors: [{ line, column, code, field?, message }] }`; never writes |
| `POST /yaml` | `flows:read` | `{ definition, name?, title? }` or `{ ids: [...] }` → `{ yaml }` (code preview, export) |
| `POST /import` | `flows:edit` | `{ yaml, overwrite? }`; all flows or none; an existing name answers 409 `name_taken` unless `overwrite` (then it replaces the draft); a `code` flow is never overwritten |
| `GET /sources` | `flows:admin` | definition sources (C17) with their state, last load and errors; `POST /sources/{id}/reload` |

Every flow in a list or detail carries `origin` (`ui` or `code`), and for `code` flows `originSource`, `originDetail` and `missing`.

Errors are `{ error, message, field? }`. Permissions catalog (group "Flows"): `flows:read`, `flows:edit`, `flows:publish`, `flows:run`, `flows:admin` (settings); core group "Events": `events:read`, `events:publish`.

**C10. Run identity.** A run executes as the caller `{ userId: 'flow:<name>', userName: 'flow:<name>', permissions: definition.permissions }`. Before a command step runs, the flow checks the command chain's required permissions (plus `commands:execute`) against those permissions with the server's own matcher. The HTTP step needs `http:request`.

**C11. Events published** (audience `flows:read`, source `flows`, declared in the catalog): `flow:created|updated|deleted|published|enabled|disabled`, `flow:run-started|run-waiting|run-completed|run-failed|run-cancelled`. Events a flow publishes carry `correlationId` = the run's, `causationId` = the trigger event's id, `hops` = the run's hops + 1. Audit entries for create, edit, publish, enable, disable, delete, manual run, cancel, retry.

**C12. Commands** (processor `flows`, each with `--json`; the issue's `flows run show` is `flows runs show`, because `flows run <name>` takes a name):
`flows list [--q] [--page] [--size]`, `flows show <name>`, `flows validate <name>`, `flows publish <name> [--note]`, `flows enable|disable <name>`, `flows run <name> [--input <json>] [--draft] [--wait]`, `flows runs [--flow] [--status] [--page] [--size]`, `flows runs show <id>`, `flows runs retry|cancel <id>`, `flows export <name> [--json]` (YAML by default), `flows import --definition <yaml or json> [--overwrite]`, `flows check --definition <yaml>` (the problems with line and column), `flows sources`, `flows sources reload <id>`, `flows delete <name> --yes`. Core processor `events`: `events catalog [--q]`, `events publish <type> [--data <json>]` (`events:publish`).

**C13. MCP tools** (provider in the plugin, same permissions): `flows_list`, `flows_get`, `flows_steps`, `flows_validate`, `flows_save_draft`, `flows_publish`, `flows_run`, `flows_runs`, `flows_run_get`, `flows_run_retry`, `flows_run_cancel`.

**C14. Console module.** `modules/flows`, id `flows`, group `operations`, order 20, permission `flows:read`, `serverPlugin.api: '/api/v1/qcli/flows/steps'`. Routes under `/x/flows`: `/` list; `/new` and `/<id>/edit` builder; `/<id>` detail with `?tab=overview|versions|runs`; `?run=<id>` run detail; `/import` (paste or pick a YAML file, checked live, then import). The builder has two views of the same draft, **Visual** and **Code** (`?view=code`), like Home Assistant's "Edit in YAML" and RateBell's bot editor: Code shows the YAML from `POST /yaml`, editable, with the server's problems underlined at their line and column (`POST /yaml/check`, debounced 400 ms) and completion from `GET /schema`; going back to Visual applies the text and is refused while it has errors. Versions and run details show the same code read-only. A flow from a file opens read-only in both views with its origin ("From files: flows/big-orders.flow.yaml") and a Duplicate button.

**C16. Flows as YAML** (the model is RateBell's bots, `ratebell/server/src/RateBell.Core/Bots/BotYaml.cs` and `web/src/pages/bot-editor/yaml.tsx`: flows are stored as JSON, **YAML is how they are written by hand, shown as code and travel**, and the server owns the format).

```yaml
name: big-orders
title: Tell sales about big orders
enabled: true
permissions: [messaging:send]
variables:
  region: eu
trigger:
  type: event
  event: store:order.created
  filter: data.total > 100
steps:
  - id: is_vip
    type: if
    condition: trigger.data.total > 1000
    then: tell_sales
    else: done
  - id: tell_sales
    type: messaging.send
    with:
      channel: email
      to: sales@example.com
      subject: "Big order {{ trigger.data.id }}"
    retry: { times: 2, delay: 30s, strategy: exponential }
    timeout: 1m
    on_error: done
  - id: done
    type: end
```

- Built-in types have short names in YAML (`manual`, `command`, `event`, `schedule` under `trigger.type`; `set`, `if`, `switch`, `wait`, `command`, `http`, `publish_event`, `notify`, `end`, `fail` for steps); plugin steps keep their full name (`messaging.send`).
- Wiring: a step goes to the **next step in the list** unless it says `next: <id>` (or `next: end`); `if` uses `then` / `else`; `switch` uses `cases: { paid: a, refunded: b }` and `default`; `on_error: <id>` is the error branch, `on_error: continue` goes on. A step's settings are under `with` (for the built-in types they may be written directly on the step, as `condition` above).
- Canvas positions are an optional `layout: { is_vip: [120, 40] }` block at the end; a file without it is laid out automatically by the builder.
- One flow per document; a file may hold several documents separated by `---`. No anchors, aliases, tags or merge keys (`yaml_unsupported`); 256 KB per file.
- Reading reports every problem with **line and column** (`{ line, column, code, field?, message }`, both from 1): YAML syntax (`yaml_syntax`), unknown key (`unknown_key`), wrong type (`invalid_type`), plus every C4 validation code placed on the step or key that caused it.
- Writing is deterministic and the same on the three servers (own small writer, not the library's: fixed key order as above, two-space indent, strings quoted only when YAML needs it, flow style for short lists and maps of scalars), so `read(write(definition)) == definition` and the three servers give the same text. JSON is also accepted wherever YAML is.
- `GET /flows/schema` answers a JSON Schema of the YAML built **from the step registry at that moment** (so it knows plugin steps and their settings); the Console's editor uses it for completion.
- Libraries for reading: Node `yaml`, Python `ruamel.yaml` or `PyYAML` (whichever gives marks for every node; decide in Task 0), .NET `YamlDotNet` (as RateBell).

**C17. Flows from files and from code (definition sources)**, after report definition sources (`2026-12-20-report-definition-sources-design.md`), same names and rules unless said here.

```ts
interface IFlowDefinitionSource {
  id: string;                    // ^[a-z0-9][a-z0-9._-]{0,63}$
  title?: string;                // origin badge in the Console ("From files")
  mode?: 'code' | 'seed';        // default 'code'
  load(ctx: { signal?: AbortSignal; logger }): Promise<FlowSourceItem[]>;   // { text?: string; definition?: object; detail: string /* file path */ }
  watch?(onChange: () => void): () => void;
}
```

- Built-in sources in R1: `code` (Node `addFlow(definitionOrYaml)`, Python `add_flow`, .NET `AddFlow`), `files` (`addFlowFiles(patterns[], { baseDir? })`, setting `definitionFiles`), `directory` (`addFlowDirectory(dir, { recursive? })`, setting `definitionDirectory`, every `*.flow.yaml`, `*.flow.yml`, `*.flow.json`), `embedded` (a package's or assembly's `flows/` folder, so **a plugin can ship flows**). Another plugin adds a source as the service `flows.definitionSources:<id>`. `url` and `configuration` sources come in R2.
- Mode `code`: the source owns the flow. It is `origin: 'code'`, `originSource`, `originDetail` (the file); read-only in the Console and API (edit, publish, delete answer 409 `code_flow`); "Duplicate" makes an editable copy; **enable and disable stay possible** from the Console unless the file sets `enabled` (then 409 `code_flow`). Mode `seed`: imported once as a normal editable flow when its name does not exist.
- Files are watched (500 ms debounce). Each changed content is recorded as a new published version (the version note is `from <file>`), so runs keep the version they started with and the Versions tab shows the file's history since the server started tracking it. Unchanged content (same hash) makes no version.
- A file that is invalid: the last good version keeps running, the flow shows the attention item "flows/big-orders.flow.yaml: line 12: unknown step type", a notification with key `flows:source:<sourceId>:<detail>` is raised and resolved when the file is fixed, and `flow:source-error` is published. A file removed: the flow is disabled and marked "missing", its runs stay.
- Two sources defining one name: the first loaded wins, the other is a source error (`duplicate_flow`).

**C18. Jobs defined at runtime** (#118; in the jobs plugin, on the same scheduler, history, retries, events and Console page as code jobs).

```yaml
name: prune-flow-runs
title: Prune old flow runs
schedule: "0 3 * * *"          # or interval: 5m, or on_event: store:order.created (with filter: when flows is installed), or none (manual only)
time_zone: Europe/Bucharest
enabled: true
permissions: [commands:execute, flows:admin]
run:
  type: command                # command | http | flow, or any flow step type when the flows plugin is installed (messaging.send, ...)
  commands: ["flows runs prune --older 30d"]
  continue_on_error: false
retry: { times: 2, delay: 1m, strategy: exponential }
timeout: 10m
overlap: skip
notify_on_failure: true
```

- **One implementation of each action.** The command and HTTP actions live in each server's abstractions (`runCommandAction`, `runHttpAction`, on `commands.executor` and the guarded HTTP of Task 2); the flows steps `action.command` / `action.http` and the job kinds `command` / `http` both call them. Kind `flow` starts a flow by name with `input` and, by default, waits for it (`wait: false` only starts it). With the flows plugin installed `run.type` may be any step type of the registry, run once through the service `flows` (`runStep(type, config, caller)`).
- **Run identity** as C10: the job runs as `job:<name>` with `permissions`; creating or editing a job whose permissions the editor does not hold answers 403 `permission_escalation`. This replaces the issue's `jobs:identity`.
- **Storage:** `ICliJobDefinitionStore` (definitions and versions): a JSON file `<dataDir>/jobs/definitions.json` by default, SQL with the plugin's `database` setting (tables `QcliJobDefinitions`, `QcliJobDefinitionVersions`, source `qcli-jobs`; .NET in `jobs-efcore`). Each save is a version; a run records `definitionVersion` in its properties. Known gap kept out of this plan: run history on Node and Python stays in memory (only .NET has `jobs-efcore`).
- **API** under `/api/v1/qcli/jobs/definitions` (permission `jobs:manage`, reads `jobs:read`): `GET /` (paged), `POST /`, `GET /{id}`, `PUT /{id}` (`expectedRevision`, 409 `conflict`), `DELETE /{id}`, `POST /{id}/test` (`{ input? }`, runs now and answers the run), `GET /{id}/versions`, `POST /{id}/versions/{n}/restore`, `GET /schema`, `POST /yaml/check`, `POST /yaml`, `POST /import`. A job in the existing list carries `origin` (`code`, `ui` or `file`) and `kind`; a code job stays as today (only schedule and options editable).
- **Files:** `addJobFiles(patterns)` / `addJobDirectory(dir)` and the settings `definitionFiles`, `definitionDirectory` (`*.job.yaml`, `*.job.yml`, `*.job.json`), with the C17 rules (modes, watching, last good version, source errors); the source machinery is shared code in the abstractions, not copied.
- **YAML** is read and written with the same reader, writer and error shape as C16 (moved to the abstractions as a small `definition-yaml` module that flows and jobs both use; each supplies its key order and schema).
- **Commands** (parity, in the server `jobs` processor): `jobs add --name x [--cron ...|--interval ...|--on-event ...] (--command "..." | --http-url ... | --flow name)`, `jobs edit|rm|enable|disable <name>`, `jobs show <name> [--yaml]`, `jobs test <name> [--input json]`, `jobs versions <name>`, `jobs import --definition <yaml>`, `jobs export <name>`. MCP: `jobs_create`, `jobs_update`, `jobs_delete`, `jobs_test`, `jobs_definition_get`.
- **Events:** `job:created`, `job:deleted` added to the existing `job:*` set and to the catalog.
- **Console (jobs module):** "New job" and "Edit" for runtime jobs (kind, schedule or trigger, the action's settings through the same schema form as flows, permissions, options), a Code view of the job's YAML, "Test run", a Versions tab, an origin badge; Save disabled while invalid.
- **Shared kit pieces:** `SchemaForm` and `CodeEditor` live in `@qodalis/console-kit` (Tasks 12 and 14b put them there), because the flows and the jobs module both use them.

**C19. Examples in every demo, and documentation.** The three demos ship the same files (copied, as the vectors are) and enable the flows and jobs file sources on them:

| File | Shows |
|---|---|
| `demo/flows/hello.flow.yaml` | manual trigger with an input, `set`, a template, `notify` |
| `demo/flows/failed-job-alert.flow.yaml` | event trigger `job:failed` with a filter, `if`, `notify` with a link to the job |
| `demo/flows/weather-check.flow.yaml` | schedule trigger, `http` (Open-Meteo, as the weather plugin), `switch` on the answer, retry and `on_error` |
| `demo/flows/welcome-user.flow.yaml` | event `user:created`, `wait`, `command`, `publish_event` (`demo:welcome.sent`) |
| `demo/flows/roll-dice.flow.yaml` + the demo's own step `demo.roll_dice` in code | a custom step from the host and branching on its output |
| a flow added in code (`addFlow`) in the demo's entry | flows from code |
| `demo/jobs/prune-flow-runs.job.yaml`, `demo/jobs/ping-site.job.yaml`, `demo/jobs/daily-hello.job.yaml` | a command job, an HTTP job, a job that starts a flow |

Each demo README gets a "Flows and runtime jobs" section (what each example does, how to run it from the Console and the terminal). Each server has the test `every demo flow and job file is valid` (through the YAML checker). The docs site and the AI guide use these same files as their examples, so docs and demos cannot drift.

**C15. Shared vectors** (next to the spec, copied into each server's fixtures as for reports): `2026-12-24-flows-expression-vectors.json` (`cases: [{ name, expression | template, context, result | error }]`), `2026-12-24-flows-validation-vectors.json` (`cases: [{ name, definition, issues: [{ code, nodeId? }] }]`), `2026-12-24-flows-engine-vectors.json` (`cases: [{ name, definition, input, stepResults: { <nodeId>: [{ output } | { error }] }, expect: { status, steps: [{ nodeId, status, attempt }], vars } }]`, run with a fake clock and scripted step executors), `2026-12-24-flows-yaml-vectors.json` (`read: [{ name, yaml, definition | errors: [{ line, column, code }] }]`, `write: [{ name, definition, yaml }]`, at least 40 read and 20 write cases: every step type, default and explicit `next`, several documents, each error code with its position, strings that need quoting, `layout`).

## Task order

| Track | Tasks | Depends on | Runs in parallel with |
|---|---|---|---|
| Spec | 0 | | |
| Node | 1 → 2 → 3 → 4 → 5 → 6 → 7 → 8 → 9 → 10 → 10b → 10c → 10d → 10e → 10f | 0 | Console |
| Console | 11 → 12 → 13 → 14 → 14b → 14c → 15 | 0 (contract); 14b needs Node 10c for the real check; 15 needs Node 10d | Node |
| Python | 16 → 17 → 18 → 19 → 19b → 19c | Node 10f | .NET |
| .NET | 20 → 21 → 22 → 23 → 23b → 23c | Node 10f | Python |
| Docs and release | 24 → 25 | all | |

---

## web-cli (spec)

### Task 0: Design spec and vectors (main session)

**Files:**
- Create: `docs/superpowers/specs/2026-12-24-flows-and-events-design.md`
- Create: `docs/superpowers/specs/2026-12-24-flows-expression-vectors.json`, `…-flows-validation-vectors.json`, `…-flows-engine-vectors.json`, `…-flows-yaml-vectors.json`

- [x] Write the spec in the reports spec's shape (header with issues and decisions, Intent, Packaging, model, engine, API and permissions, Terminal and MCP, Console module, Build order, Verification), expanding C1 to C15 and stating R2 to R4 as out of scope.
- [x] Write the vectors: at least 80 expression cases (every operator, each function, number formatting, missing paths, both error codes), 20 validation cases (one per code), 15 engine cases (linear, if both ways, switch default, wait, retry then success, retries exhausted with `fail` / `continue` / `branch`, timeout, fail node, cancel between steps, `set` visible to a later step).
- [x] Write the example files of C19 into `docs/superpowers/specs/flows-examples/` (five flows, three jobs); they are also YAML read vectors, so every server proves it reads them the same.
- [x] Decide the Python YAML library (one that gives line and column for every node) and record it in the spec.
- [x] Check every vector by hand against C4 to C7; the Node engine in Tasks 3 to 6 must pass them unchanged, and a vector that proves wrong is fixed in the spec folder first.

---

## cli-server-node (branch `feature/flows`)

### Task 1: Event envelope and catalog (core)

**Files:**
- Modify: `packages/abstractions/src/events/cli-event.ts`, `src/services/cli-event-bus.ts`, `src/create-cli-server.ts` (`MountablePlugin.events`, mount), `src/permissions/cli-permission-catalog.ts` (`events:read`, `events:publish`)
- Create: `src/events/cli-event-catalog.ts`, `src/controllers/cli-events-controller.ts`, `src/processors/cli-events-command-processor.ts`
- Test: `src/__tests__/event-envelope.test.ts`, `src/__tests__/event-catalog.test.ts`

**Interfaces (Produces):**
```ts
export interface CliEventPublishOptions { id?: string; source?: string; correlationId?: string; causationId?: string; hops?: number; }
export interface CliEvent { /* existing */ id: string; source: string; correlationId?: string; causationId?: string; hops: number; }
export interface CliEventDeclaration { type: string; description: string; group: string; permission?: string; schema?: Record<string, unknown>; sample?: Record<string, unknown>; }
export class CliEventCatalog { add(source: string, entries: CliEventDeclaration[]): void; all(): Array<CliEventDeclaration & { source: string }>; find(type: string): (CliEventDeclaration & { source: string }) | undefined; }
```
The catalog is shared as the plugin service `events.catalog`.

- [ ] Tests: `publish gives every event a uuid id, source "core" and hops 0`; `options set id, source, correlationId, causationId and hops`; `the websocket message has no envelope fields` (a `job:started`-like event with `data.id` keeps its `id`); `GET /events/catalog pages and filters by q`; `catalog needs events:read on a protected server`; `events publish needs events:publish`; `a duplicate declaration of one type from two sources throws at mount`.
- [ ] Run, see them fail; implement; run `npm test`; commit `Events: envelope (id, source, correlation, hops) and the event catalog`.
- [ ] Declare the existing events (core, jobs, users, messaging, reports, docker, databases, audit) from the README tables in each plugin's result (`events`), test `every type in the README event tables is declared`; commit.

### Task 2: Command executor and guarded HTTP for plugins (core)

**Files:**
- Modify: `src/create-cli-server.ts` (share `commands.executor` and `commands.permissions` in `pluginServices` before plugins mount)
- Create: `packages/abstractions/src/http/guarded-fetch.ts` (moved from `plugins/messaging/safe-http.ts`, which re-exports it), `packages/abstractions/src/commands/command-access.ts`
- Test: `src/__tests__/plugin-command-access.test.ts`

**Interfaces (Produces):**
```ts
// service 'commands.executor'
export interface CliPluginCommandExecutor { execute(rawCommand: string, caller: CliCaller, signal?: AbortSignal): Promise<CliStructuredResponse>; requiredPermissions(rawCommand: string): string[]; }
export function missingPermissions(required: string[], granted: string[]): string[]; // server matcher, trailing * and aliases
```
`execute` parses the raw command as the MCP provider does (`buildCliCommand`), refuses with exit code 1 and `permission_denied` text when `missingPermissions(requiredPermissions(raw), caller.permissions)` is not empty, and runs inside `runAsCliCaller(caller, …)`.

- [ ] Tests: `runs a command as the given caller` (a test processor returns `getCliCaller().userId`); `refuses a command whose permission the caller lacks and does not run it`; `unknown command answers exit code 1`; `messaging still blocks a private address through the moved guardedFetch` (existing tests stay green).
- [ ] Add the shared actions `packages/abstractions/src/actions/{command-action.ts,http-action.ts}`: `runCommandAction(deps, { commands: string[]; continueOnError?: boolean }, caller, signal): Promise<{ exitCode: number; outputs: unknown[]; text: string }>` and `runHttpAction(deps, { method, url, headers?, body?, timeout?, expectStatus?, allowedHosts?, idempotencyKey? }, signal): Promise<{ status: number; headers: Record<string, string>; body: unknown }>`; tests `http action refuses a private address and a host outside allowedHosts`, `command action stops at the first failing command unless continueOnError`. Flows (Task 8) and runtime jobs (Task 10e) both call these.
- [ ] Implement, run, commit `Plugins: run commands as a caller, guarded HTTP and shared actions in the abstractions`.

### Task 3: Flows package, model, expressions, validation

**Files:**
- Create: `plugins/flows/{package.json,tsconfig.json,index.ts,plugin.ts,package-info.ts}`, `plugins/flows/model.ts`, `plugins/flows/expression.ts`, `plugins/flows/steps/registry.ts`, `plugins/flows/validate.ts`, `plugins/flows/test/fixtures/` (the three vector files)
- Modify: root `tsconfig.json` paths, `vitest.config.ts` alias, `typecheck/mountable-plugins.ts`
- Test: `src/__tests__/flows-expression.test.ts`, `src/__tests__/flows-validate.test.ts`

**Interfaces (Produces):**
```ts
export function evaluate(expression: string, context: FlowContext): unknown;             // throws FlowExpressionError { code, position }
export function renderTemplate(template: string, context: FlowContext): unknown;
export function checkExpression(expression: string): FlowExpressionError | undefined;
export interface FlowContext { trigger: unknown; steps: Record<string, { output: unknown }>; vars: Record<string, unknown>; run: { id: string; correlationId: string }; flow: { id: string; name: string; version: number }; }
export interface FlowStepType { type: string; title: string; group: 'trigger' | 'control' | 'action' | string; icon?: string; ports: string[] | ((config: Record<string, unknown>) => string[]); configSchema: Record<string, unknown>; outputSchema?: Record<string, unknown>; requiredPermissions?: string[]; available?: () => boolean; execute?(ctx: FlowStepContext): Promise<FlowStepResult>; }
export interface FlowStepContext { config: Record<string, unknown>; context: FlowContext; idempotencyKey: string; signal: AbortSignal; caller: CliCaller; logger: CliPluginLogger; now(): Date; }
export type FlowStepResult = { port: string; output?: unknown; vars?: Record<string, unknown> } | { wait: { until: string } } | { end: 'completed' | 'failed'; output?: unknown; error?: string };
export class FlowStepRegistry { register(step: FlowStepType): void; get(type: string): FlowStepType | undefined; catalog(): FlowStepCatalogEntry[]; }
export function validateDefinition(definition: FlowDefinition, registry: FlowStepRegistry, permissions: { has(name: string): boolean }): FlowIssue[];
```
`config` reaches `execute` already rendered (fields with `format: template | expression` evaluated).

- [ ] Tests: every case of the expression vectors (`it.each`), every case of the validation vectors; `number formatting matches JavaScript` is part of the vectors.
- [ ] Implement a recursive-descent parser (no `eval`, no `Function`); run; commit `Flows: definition model, expressions and validation`.

### Task 4: Stores

**Files:**
- Create: `plugins/flows/store.ts`, `plugins/flows/memory-store.ts`, `plugins/flows/sql-store.ts` (with `flowsMigrations()`, source `qcli-flows`)
- Test: `src/__tests__/flows-store.test.ts` (one suite run against the memory store and SQLite; `FLOWS_TEST_PG` runs it on PostgreSQL)

**Interfaces (Produces):**
```ts
export interface FlowsStore {
    readonly kind: 'memory' | 'sql'; ready(): Promise<void>;
    listFlows(q: FlowListQuery): Promise<{ items: FlowRecord[]; total: number }>;
    getFlow(idOrName: string): Promise<FlowRecord | undefined>; insertFlow(flow: FlowRecord): Promise<void>;
    updateFlow(flow: FlowRecord, expectedRevision: number): Promise<boolean>; deleteFlow(id: string): Promise<void>;
    insertVersion(v: FlowVersionRecord): Promise<void>; getVersion(flowId: string, version: number): Promise<FlowVersionRecord | undefined>;
    listVersions(flowId: string, paging: Paging): Promise<{ items: FlowVersionRecord[]; total: number }>;
    insertRun(run: FlowRunRecord): Promise<boolean>;                         // false when dedupKey exists
    claimRuns(now: string, limit: number, claim: { token: string; leaseUntil: string }): Promise<FlowRunRecord[]>;
    saveRun(run: FlowRunRecord, claimToken: string): Promise<boolean>;      // false when the claim was lost
    renewLease(runId: string, claimToken: string, leaseUntil: string): Promise<boolean>;
    getRun(id: string): Promise<FlowRunRecord | undefined>; listRuns(q: FlowRunQuery): Promise<{ items: FlowRunRecord[]; total: number }>;
    countActiveRuns(flowId: string): Promise<number>; requestCancel(runId: string): Promise<boolean>;
    appendStep(step: FlowRunStepRecord): Promise<void>; updateStep(step: FlowRunStepRecord): Promise<void>;
    listSteps(runId: string, paging: Paging): Promise<{ items: FlowRunStepRecord[]; total: number }>;
    pruneRuns(before: string): Promise<number>;
}
```

- [ ] Tests: `updateFlow with a stale revision returns false and changes nothing`; `insertRun with an existing dedupKey returns false`; `two stores on one database: a run is claimed by exactly one` (Review Focus 4); `claimRuns takes queued, due waiting and lease-expired running runs, not future waits`; `saveRun with a lost claim returns false`; `listRuns filters by flow, status and dates and pages`; `pruneRuns removes finished runs and their steps only`.
- [ ] Implement, run, commit `Flows: memory and SQL stores`.

### Task 5: Service (definitions, versions, publishing)

**Files:**
- Create: `plugins/flows/service.ts`, `plugins/flows/errors.ts`
- Test: `src/__tests__/flows-service.test.ts`

**Interfaces (Produces):** `FlowsService` with `list, get, create, saveDraft, remove, validate, publish, setEnabled, versions, version, restore, startRun, runs, run, steps, cancel, retry, stepCatalog`; every method takes a `FlowsCaller { userId, userName, can(permission): boolean }`; errors are `FlowsError { status, code, field? }`. Shared as the plugin service `flows` together with `registerStep(step: FlowStepType)`.

- [ ] Tests: `create refuses a taken name with name_taken`; `saveDraft with a stale expectedRevision answers conflict and keeps the newer draft` (Review Focus 5); `publish refuses an invalid definition with its issues`; `publish answers permission_escalation when the publisher lacks a granted permission` (Review Focus 3); `publish increments the version and keeps older versions readable`; `restore copies a version into the draft`; `enable needs a published version`; `delete answers has_active_runs, and with force cancels them`; `every change publishes its flow:* event and writes an audit entry`.
- [ ] Implement, run, commit `Flows: definitions, versions and publishing`.

### Task 6: Engine and worker

**Files:**
- Create: `plugins/flows/engine.ts`, `plugins/flows/worker.ts`
- Test: `src/__tests__/flows-engine.test.ts`

**Interfaces (Produces):**
```ts
export class FlowEngine { constructor(deps: { store: FlowsStore; registry: FlowStepRegistry; clock: () => Date; eventBus: ICliEventBus; logger: CliPluginLogger; maxRunSeconds: number }); advance(run: FlowRunRecord, claimToken: string, signal: AbortSignal): Promise<void>; }
export class FlowWorker { start(): void; tick(): Promise<number>; drain(): Promise<void>; }
```

- [ ] Tests: every case of the engine vectors with scripted executors and a fake clock; `a run keeps the version it started with after a newer publish`; `resumes a run whose lease expired and passes the same idempotency key` (Review Focus 1); `a wait due while the worker was stopped resumes on the next tick`; `cancel stops before the next step`; `a run past maxRunSeconds ends timed_out`; `step input and output over 256 KB are truncated with truncated: true`; `values of secret config references are masked in step rows`; `run events are published with the run's correlationId`.
- [ ] Implement (retry delay `fixed | linear | exponential` with the jobs plugin's `parseDuration`), run, commit `Flows: durable engine and worker`.

### Task 7: Triggers

**Files:**
- Create: `plugins/flows/triggers.ts`
- Test: `src/__tests__/flows-triggers.test.ts`

**Interfaces (Consumes):** `ICliEventBus.subscribe('*')`, the shared `jobs.scheduler` (`register`, `unregister`, `updateOptionsAsync`) as reports does. **Produces:** `FlowTriggers { sync(): Promise<void>; dispose(): void }`, re-synced on `flow:published|enabled|disabled|deleted` and every 5 minutes.

- [ ] Tests: `an enabled flow with an event trigger starts a run for a matching event and not for another type`; `the filter expression is applied to the event`; `a disabled or unpublished flow does not start`; `refuses an event trigger after 8 hops` (Review Focus 2); `flows never trigger on flow:run-* events of the same flow`; `a schedule trigger registers the job flows:<flowId> and unregisters it on disable`; `two schedule firings for the same occurrence create one run` (dedupKey `schedule:<flowId>:<scheduledAt>`, Review Focus 4); `overlap skip drops a start while a run is active, queue keeps it`; `without the jobs plugin the schedule trigger is unavailable and publish answers invalid_definition`.
- [ ] Implement, run, commit `Flows: event, schedule, manual and command triggers`.

### Task 8: Built-in steps

**Files:**
- Create: `plugins/flows/steps/{control.ts,command.ts,http.ts,publish-event.ts,notify.ts}`
- Test: `src/__tests__/flows-steps.test.ts`

- [ ] Tests, one group per type of C6, including: `if follows true and false`; `switch follows the matching case and default`; `wait with a duration and with until`; `command step returns exitCode, outputs and text`; `command step fails with permission_denied when the flow lacks the command's permission and the command does not run` (Review Focus 3); `http step refuses a private address and a host outside httpAllowedHosts`; `http step sends Idempotency-Key`; `http step parses a JSON answer and fails on a status outside expectStatus`; `publishEvent sets causationId and hops + 1`; `notify creates the notification with key flows:<flowId>:<nodeId>`.
- [ ] Implement with `commands.executor` and `guardedFetch` from Task 2; run; commit `Flows: built-in steps`.

### Task 9: HTTP API, plugin wiring, Console page

**Files:**
- Create: `plugins/flows/controller.ts`, `plugins/flows/builder.ts`, `plugins/flows/console-page.ts` (`FLOWS_CONSOLE_MODULE`: id `flows`, group `operations`, order 20, permission `flows:read`, titles in 10 languages besides English), `scripts` entry in `copy-console.js`
- Modify: `plugins/flows/plugin.ts` (settings of C1, `context.settings`, `databases` and `jobs.scheduler` services, `restart.onShutdown` → `worker.drain`), `demo/` (package.json, `src/index.ts`, tsconfig), `.github/workflows/build.yml`, `.github/workflows/publish.yml` (build, console-page and publish lists)
- Test: `src/__tests__/flows-api.test.ts`

- [ ] Tests (supertest): every row of C9 once for the success path and once for its permission (403 without it); `lists answer { items, total } and refuse size 0 with 400 and field`; `run with version draft needs flows:edit too`; `retry answers not_retryable for a completed run`; `GET /steps lists the C6 types with schemas and ports`; `the memory store raises the attention item, a database setting removes it`.
- [ ] Implement, run `npm test` and `npm run build`, commit `Flows: API, plugin entry and Console page`.

### Task 10: Commands and MCP tools

**Files:**
- Create: `plugins/flows/commands.ts` (`CliFlowsCommandProcessor`), `plugins/flows/mcp-tools.ts`
- Modify: `README.md` (plugins, settings, Console pages, events and commands tables), `CHANGELOG.md`
- Test: `src/__tests__/flows-commands.test.ts`, `src/__tests__/flows-mcp.test.ts`

- [ ] Tests: each command of C12 once with `--json` (the JSON equals the API answer) and once for its output v2 blocks; `flows run --wait returns the final status and exit code 1 for a failed run`; `flows delete without --yes refuses`; each MCP tool of C13 lists its `requiredPermissions` and calls the service.
- [ ] Implement, run all tests, commit `Flows: commands and MCP tools`.

### Task 10b: Plugin steps (the public step contract, messaging and jobs steps)

**Files:**
- Create: `packages/abstractions/src/flows/flow-step.ts` (the contract of Task 3 moved here and re-exported by `plugins/flows`), `plugins/messaging/flow-steps.ts`, `plugins/jobs/flow-steps.ts`, `plugins/flows/steps/plugin-steps.ts`
- Modify: `plugins/messaging/plugin.ts`, `plugins/jobs/plugin.ts` (set `flows.steps:messaging`, `flows.steps:jobs`), `plugins/flows/README.md` ("Add your own step")
- Test: `src/__tests__/flows-plugin-steps.test.ts`

- [ ] Tests: `a step shared as flows.steps:<pluginId> appears in GET /flows/steps with its schema and ports`; `a type without the plugin's prefix, or with a reserved prefix, is refused at mount with a clear error`; `a flow using a plugin step runs it and exposes its output to the next step`; `a step added after server:plugins-changed appears without a restart`; `a flow whose plugin step is gone cannot be published (unknown_type) and a run in flight fails the step with step_unavailable`; `messaging.send queues a message and fails with permission_denied without messaging:send`; `jobs.trigger starts the job and returns its runId`.
- [ ] Implement, run all tests, commit `Flows: steps from plugins, messaging.send and jobs.trigger`.

### Task 10c: Flows as YAML (C16)

**Files:**
- Create: `plugins/flows/yaml/{read.ts,write.ts,schema.ts,names.ts}`, fixture `plugins/flows/test/fixtures/2026-12-24-flows-yaml-vectors.json`
- Modify: `plugins/flows/package.json` (`yaml`, exact version), `plugins/flows/controller.ts` (`GET /schema`, `POST /yaml/check`, `POST /yaml`, `POST /import`), `plugins/flows/service.ts`, `plugins/flows/commands.ts` (`export`, `import`, `check`), `plugins/flows/mcp-tools.ts` (`flows_check_yaml`, `flows_import`, `flows_export`)
- Test: `src/__tests__/flows-yaml.test.ts`, `src/__tests__/flows-yaml-api.test.ts`

**Interfaces (Produces):**
```ts
export interface FlowYamlError { line: number; column: number; code: string; field?: string; message: string; }
export interface FlowYamlDocument { name: string; title: string; enabled?: boolean; definition: FlowDefinition; line: number; }
export function readFlowYaml(text: string, registry: FlowStepRegistry): { flows: FlowYamlDocument[]; errors: FlowYamlError[] };
export function writeFlowYaml(flows: Array<{ name: string; title: string; enabled?: boolean; definition: FlowDefinition }>): string;
export function flowYamlSchema(registry: FlowStepRegistry): Record<string, unknown>;
```

- [ ] Tests: every `read` and `write` case of the YAML vectors; `read(write(d)) equals d for every definition of the engine vectors`; `a step without next goes to the following step and the last one ends the flow`; `an anchor or a tag is refused with yaml_unsupported at its position`; `validation issues carry the line of their step`; `the schema lists a plugin step's settings after the plugin registers it`; `POST /yaml/check never writes`; `POST /import imports all flows or none and names the taken flow`; `import with overwrite replaces the draft and never a code flow`.
- [ ] Implement (read with the `yaml` package's document API for positions; write with the plugin's own writer), run, commit `Flows: YAML format, check, import and export`.

### Task 10d: Flows from files and code (C17)

**Files:**
- Create: `packages/abstractions/src/flows/flow-definition-source.ts`, `plugins/flows/sources/{sources.ts,files.ts,embedded.ts,sync.ts}`
- Modify: `plugins/flows/builder.ts` (`addFlow`, `addFlowFiles`, `addFlowDirectory`, `addPackageFlows`, `addDefinitionSource`), `plugins/flows/plugin.ts` (settings `definitionFiles`, `definitionDirectory`; services `flows.definitionSources:<id>`), `plugins/flows/store.ts` and both stores (columns `Origin`, `OriginSource`, `OriginDetail`, `ContentHash`, `Missing` in migration `1`), `plugins/flows/controller.ts` (`GET /sources`, reload), `plugins/flows/commands.ts` (`flows sources`), `demo/flows/hello.flow.yaml`
- Test: `src/__tests__/flows-sources.test.ts`

- [ ] Tests (a temp folder, fake timers for the debounce): `a *.flow.yaml in the directory becomes an enabled code flow with its origin`; `changing the file publishes a new version and a run in flight keeps the old one`; `saving the same content makes no version`; `an invalid file keeps the last good version and raises one notification that resolves when the file is fixed` (Review Focus 6); `removing the file disables the flow and marks it missing, its runs stay`; `editing, publishing or deleting a code flow answers 409 code_flow, Duplicate makes an editable copy`; `a seed source imports a flow once and leaves later edits alone`; `two sources with one flow name: the second is a duplicate_flow source error`; `a source shared by another plugin as flows.definitionSources:<id> is loaded`; `a package's flows folder is loaded by addPackageFlows`.
- [ ] Implement after the reports plugin's definition sources (same diffing and watching), run all tests, commit `Flows: definition sources (code, files, directory, packages)`.

### Task 10e: Jobs defined at runtime (C18)

**Files:**
- Create: `packages/abstractions/src/definitions/{definition-yaml.ts,definition-sources.ts}` (the YAML reader/writer core and the source sync of Tasks 10c and 10d moved here; `plugins/flows` imports them), `plugins/jobs/definitions/{model.ts,store.ts,json-store.ts,sql-store.ts,service.ts,runtime-job.ts,yaml.ts,controller.ts,commands.ts,mcp-tools.ts,files.ts}`
- Modify: `plugins/jobs/plugin.ts` (settings `database`, `definitionFiles`, `definitionDirectory`, `httpAllowedHosts`), `plugins/jobs/cli-jobs-builder.ts` (`addJobFiles`, `addJobDirectory`, routes), `plugins/jobs/cli-jobs-controller.ts` (`origin`, `kind` on a job), `README.md`
- Test: `src/__tests__/jobs-definitions.test.ts`, `src/__tests__/jobs-definitions-api.test.ts`, `src/__tests__/jobs-definitions-yaml.test.ts`

**Interfaces (Produces):** `ICliJobDefinitionStore { list(q), get(idOrName), insert(d), update(d, expectedRevision): Promise<boolean>, remove(id), insertVersion(v), listVersions(id, paging), getVersion(id, n) }`; `RuntimeJob implements ICliJob` (built from a definition, registered on the scheduler under the id `def:<name>`); `JobDefinitionsService { list, get, create, update, remove, test, versions, restore, importYaml, toYaml }`.

- [ ] Tests: `a command job runs its commands in order as job:<name> and logs each output into the run`; `continue_on_error false stops at the first failure and fails the run`; `an http job fails on a status outside expectStatus and refuses a private address`; `a flow job starts the flow and waits for its result; without the flows plugin creating it answers 400 flows_required`; `with flows installed a job may run messaging.send through runStep`; `creating a job with a permission the editor lacks answers permission_escalation`; `a job with on_event runs for a matching event only`; `editing the schedule re-registers the job without losing its history`; `each save is a version and a run records definitionVersion`; `a stale expectedRevision answers conflict`; `definitions survive a restart with the JSON store and with SQLite`; `a *.job.yaml file becomes a read-only job, a broken file keeps the last good one`; `code jobs are unchanged and cannot be deleted`; every API row and command of C18 once for success and once for its permission.
- [ ] Implement, run all tests, commit `Jobs: jobs defined at runtime (command, HTTP, flow), YAML and files`.

### Task 10f: Demo examples (C19)

**Files:**
- Create: `demo/flows/{hello,failed-job-alert,weather-check,welcome-user,roll-dice}.flow.yaml`, `demo/jobs/{prune-flow-runs,ping-site,daily-hello}.job.yaml`, `demo/src/demo-flows.ts` (the step `demo.roll_dice` and one `addFlow` flow)
- Modify: `demo/src/index.ts` (flows and jobs plugins with `addFlowDirectory('demo/flows')`, `addJobDirectory('demo/jobs')`), `demo/Dockerfile` (copy both folders), `demo/README.md` or the root README's demo section ("Flows and runtime jobs")
- Test: `src/__tests__/demo-flows.test.ts`

- [ ] Tests: `every demo flow and job file is valid`; `hello runs to completed and raises its notification`; `roll-dice follows the branch of the dice`; `failed-job-alert starts when a job fails`.
- [ ] Write the files (the canonical copies live in `web-cli/docs/superpowers/specs/flows-examples/`, copied into the three demos and used by the docs), run, start the demo once, run each example from the Console and the terminal, kill the demo. Commit `Demo: example flows and runtime jobs`. Open the PR into `develop` only when asked.

---

## qodalis-console (branch `feature/flows`)

### Task 11: Module skeleton, API client, list

**Files:**
- Create: `modules/flows/{package.json,vite.config.ts,tailwind.config.js,README.md}`, `modules/flows/src/{index.tsx,serverPlugin.ts,api.ts,types.ts,i18n.ts,messages.ts,messages.en.ts … messages.ro.ts,FlowsPage.tsx,ListPage.tsx,flowsView.ts,ui.tsx}`, `modules/flows/src/test/fixtures.ts` (fake server for C9)
- Modify: `modules/serverPlugins.test.tsx` (module list), `docs/extensions.md` (module table), `.github/workflows` lists if modules are listed there
- Test: `modules/flows/src/flows.test.tsx`, `modules/flows/src/messages.test.ts`, `modules/flows/src/api.test.ts`

- [ ] Tests: `the list shows flows paged from the server and keeps page and size in the URL`; `search and the enabled filter go to the server`; `without flows:read the page shows NoAccessState`; `New, Enable and Delete are hidden without their permissions`; `a 404 from /flows/steps shows the "needs the server plugin" page`; `every message key exists in all 11 languages with the same placeholders`.
- [ ] Implement after the Reports module's `ReportsPage.tsx` / `ListPage.tsx`; run `npm test`; commit `Flows module: list`.

### Task 12: Schema form

**Files:**
- Create: `kit/src/form/schema/{SchemaForm.tsx,fields.tsx,schema.ts}`, exported from `kit/src/index.ts` (the jobs module uses it too, C18); `kit/README.md` section "Forms from a schema"
- Test: `kit/src/form/schema/schemaForm.test.tsx`

**Interfaces (Produces):** `<SchemaForm schema value onChange errors disabled />` and `validateAgainstSchema(schema, value): Record<string, string>` for the C6 subset (text, number, checkbox, select, string list, multiline, JSON textarea checked with the kit rule `json()`, and the formats `template`, `expression`, `cron`, `duration`, `command`, `event-type` (select fed by `/events/catalog`)).

- [ ] Tests: one per field kind; `required fields report their names`; `an expression field shows the variables available at this node` (trigger output and outputs of earlier nodes, from `availableVariables(definition, nodeId)`); `unknown schema keywords render a JSON textarea instead of failing`.
- [ ] Implement, run, commit `Flows module: settings form from a step's schema`.

### Task 13: Builder canvas

**Files:**
- Create: `modules/flows/src/builder/{BuilderPage.tsx,Canvas.tsx,Palette.tsx,NodeCard.tsx,SettingsPanel.tsx,definition.ts,history.ts,issues.ts}`
- Modify: `modules/flows/package.json` (`@xyflow/react`, exact version)
- Test: `modules/flows/src/builder/definition.test.ts`, `modules/flows/src/builder/builder.test.tsx` (the canvas mocked as a list of nodes, as Reports mocks `SqlEditor`)

**Interfaces (Produces):** pure functions in `definition.ts`: `addNode, removeNode, connect, disconnect, moveNode, updateConfig, portsOf, availableVariables`; `history.ts`: `createHistory<T>(initial)` with `push, undo, redo, canUndo, canRedo`.

- [ ] Tests: `connect refuses a second edge from one port and an edge into a trigger`; `removing a node removes its edges`; `undo and redo restore the definition`; `Save is disabled while a node's settings are invalid and names the node`; `saving sends expectedRevision and a 409 offers "Reload" without discarding the local draft`; `Validate lists the server's issues and selecting one selects its node`; `Publish asks for a note and shows permission_escalation as a readable message`; `leaving with unsaved changes asks for confirmation`.
- [ ] Tests for the dynamic palette: `the palette is built from GET /flows/steps, grouped by group, and shows a plugin's step without any code for it in the module`; `a node whose type the server no longer lists is drawn as unavailable and blocks Publish, not Save`.
- [ ] Implement; build the module and record the size of `dist/extension.js` in the module README (the module is one file; if it passes 600 KB minified, report it before going on).
- [ ] Run, commit `Flows module: visual builder`.

### Task 14: Detail, versions, runs, run detail

**Files:**
- Create: `modules/flows/src/{DetailPage.tsx,VersionsTab.tsx,RunsTab.tsx,RunDetail.tsx,RunDialog.tsx}`
- Test: `modules/flows/src/detail.test.tsx`

- [ ] Tests: `the tab and the run are kept in the URL`; `versions are paged and Restore copies one into the draft after a confirmation`; `Run opens a dialog with a JSON input (Run disabled while it is not valid JSON) and "Run the draft" only with flows:edit`; `runs are paged and filtered by status on the server`; `the run detail highlights the nodes that ran and shows each step's input, output, attempts and error`; `the page refreshes on flow:run-* events`; `Cancel and Retry are shown only for the statuses that allow them and only with flows:run`.
- [ ] Implement (run detail reuses `Canvas` read-only), run, commit `Flows module: versions and runs`.

### Task 14b: Code view, import and export

**Files:**
- Create (kit): `kit/src/components/code/{CodeEditor.tsx,LazyCodeEditor.tsx,yamlCompletion.ts}`, export `CodeEditor` from `kit/src/index.ts`; modify `kit/package.json` (`@codemirror/lang-yaml`, `@codemirror/lint`, `@codemirror/autocomplete`, exact versions), `kit/README.md`
- Create (module): `modules/flows/src/builder/{CodeView.tsx,useYamlCheck.ts,autoLayout.ts}`, `modules/flows/src/ImportPage.tsx`
- Test: `kit/src/components/code/codeEditor.test.tsx`, `modules/flows/src/builder/codeView.test.tsx`, `modules/flows/src/builder/autoLayout.test.ts`, `modules/flows/src/import.test.tsx`

**Interfaces (Produces):** kit `<CodeEditor language="yaml" | "json" value onChange readOnly? errors={[{ line, column, message }]} schema? label placeholder? />` (CodeMirror 6, loaded lazily, colours from the kit's tokens for light and dark; the port of RateBell's `web/src/components/CodeEditor.tsx` and `lib/bot-schema.ts` made generic); module `autoLayout(definition): Record<string, { x: number; y: number }>` (layered, top to bottom, used when a definition has no positions).

- [ ] Tests: `the Code view shows the server's YAML for the draft`; `typing checks the text after 400 ms and underlines each problem at its line and column`; `going back to Visual applies the text, and is refused with the list of problems while it has errors`; `a definition without layout is laid out without overlapping nodes and keeps positions of nodes that have them`; `Save in the Code view sends the parsed definition with expectedRevision`; `a flow from a file is read-only in both views, shows its origin and offers Duplicate`; `versions and run details show the code read-only`; `Export downloads <name>.flow.yaml`; `the import page checks a pasted or picked file live and imports all flows or none`; `completion offers the step types and a chosen step's settings from GET /schema`.
- [ ] Implement, run, commit `Kit: CodeEditor (YAML, JSON)` and `Flows module: code view, import and export`.

### Task 14c: Runtime jobs in the jobs module (C18)

**Files:**
- Create: `modules/jobs/src/definitions/{api.ts,JobEditorPage.tsx,JobCodeView.tsx,TestRunDialog.tsx,VersionsTab.tsx,jobForm.ts}`
- Modify: `modules/jobs/src/JobsPage.tsx` ("New job", origin and kind badges), the job detail (Edit, Test run, Versions, Code), `modules/jobs/src/messages.ts` (all 11 languages), `modules/jobs/README.md`
- Test: `modules/jobs/src/definitions/definitions.test.tsx`

- [ ] Tests: `New job is shown only with jobs:manage`; `the form shows the chosen kind's settings from the server's schema and Save is disabled while it is invalid`; `the flow kind lists the server's flows and is hidden without the flows plugin`; `permission_escalation is shown as a readable message`; `the Code view shows the job's YAML, underlines the server's problems and applies back to the form`; `Test run shows the run's log and result`; `versions are paged and Restore asks first`; `a job from a file or from code has no Edit and shows its origin`; `a 409 keeps what the person typed and offers Reload`.
- [ ] Implement with the kit's `SchemaForm` and `CodeEditor`, run, commit `Jobs module: create and edit jobs, code view, test run, versions`.

### Task 15: Overview and against the real server

**Files:**
- Modify: `modules/flows/src/index.tsx` (overview card "Flows": enabled flows, runs today, failed runs; attention items for failed runs in the last 24 h; palette entries per flow)
- Test: `modules/flows/src/overview.test.tsx`

- [ ] Tests for the card, the attention items and the palette entries.
- [ ] Build the module, run the Node demo server from `feature/flows` with the module, and walk through: create a flow, add steps, validate, publish, run, see the run, cancel a waiting run, retry a failed one, in light and dark, at phone width. Kill the server afterwards. Commit `Flows module: overview`.

---

## cli-server-python (branch `feature/flows`)

Each task ports the named Node tasks; file names follow the reports plugin's layout in `plugins/reports/qodalis_cli_reports/`. Tests are `tests/test_flows_*.py` and `tests/test_event_*.py`, with the vectors under `tests/fixtures/flows/`.

### Task 16: Events and plugin command access (Node Tasks 1 and 2)

**Files:** modify `packages/abstractions/.../events.py`, `src/qodalis_cli/services/cli_event_bus.py`, `src/qodalis_cli/create_cli_server.py`, `src/qodalis_cli/permissions/catalog.py`; create `src/qodalis_cli/events/catalog.py`, `src/qodalis_cli/controllers/events_controller.py`, `src/qodalis_cli/processors/events_processor.py`, `packages/abstractions/.../guarded_http.py` (from `plugins/messaging/qodalis_cli_messaging/http.py`), `packages/abstractions/.../command_access.py`.

- [ ] The Node tests of Tasks 1 and 2 as pytest tests with the same names in snake_case; `commands.executor` is in `context.services` at `create_plugin` time, and wraps `executing_as`.
- [ ] Implement, `pytest`, commit with the Node messages.

### Task 17: Model, expressions, validation, stores (Node Tasks 3 and 4)

**Files:** create `plugins/flows/pyproject.toml`, `plugins/flows/qodalis_cli_flows/{__init__,plugin,model,expression,validate,store,memory_store,sql_store,migrations}.py`, `steps/registry.py`.

- [ ] All expression and validation vectors pass; number formatting through the reports helper `jsutil` (move it to the abstractions if importing it from reports would add a dependency).
- [ ] The store suite against memory and SQLite; `pytest`; commit.

### Task 18: Service, engine, triggers, steps (Node Tasks 5 to 8)

**Files:** create `service.py`, `errors.py`, `engine.py`, `worker.py`, `triggers.py`, `steps/{control,command,http,publish_event,notify}.py`.

- [ ] All engine vectors pass with a fake clock (the engine takes `clock: Callable[[], datetime]`; the worker is one asyncio task started in `on_mount` and stopped by `drain`).
- [ ] The Node tests of Tasks 5 to 8 with the same names; `pytest`; commit per Node task.

### Task 19: API, commands, MCP, wiring, plugin steps (Node Tasks 9, 10 and 10b)

**Files:** create `controller.py`, `builder.py`, `console_page.py`, `commands.py`, `mcp_tools.py`; modify `scripts/copy_console.py`, `.github/workflows/build.yml`, `.github/workflows/publish.yml`, `demo/Dockerfile`, `demo/`, `README.md`, `CHANGELOG.md`.

- [ ] The Node API, command and MCP tests; a response-shape test compares each C9 answer's keys with a JSON captured from the Node tests (`tests/fixtures/flows/api-shapes.json`, written by the Node suite in Task 9 and copied).
- [ ] `pytest`, commit.

### Task 19b: YAML and definition sources (Node Tasks 10c and 10d)

**Files:** create `plugins/flows/qodalis_cli_flows/yaml_format.py`, `yaml_schema.py`, `sources/{__init__,files,embedded,sync}.py`, `packages/abstractions/.../flows/definition_source.py`; modify `pyproject.toml` (the YAML library chosen in Task 0), `builder.py` (`add_flow`, `add_flow_files`, `add_flow_directory`, `add_package_flows`, `add_definition_source`), `controller.py`, `commands.py`, `mcp_tools.py`.

- [ ] All YAML vectors pass (the written text is byte-equal to the vectors); the Node tests of Tasks 10c and 10d with the same names; `pytest`; commit per Node task.

### Task 19c: Runtime jobs and demo examples (Node Tasks 10e and 10f)

**Files:** create `packages/abstractions/.../definitions/{definition_yaml,definition_sources}.py`, `packages/abstractions/.../actions/{command_action,http_action}.py`, `plugins/jobs/qodalis_cli_jobs/definitions/` (same file names as Node, snake_case), `demo/flows/*.flow.yaml`, `demo/jobs/*.job.yaml`, `demo/demo_flows.py`; modify the jobs plugin entry and builder, `demo/Dockerfile`, the README.

- [ ] The Node tests of Tasks 10e and 10f with the same names; the demo files are byte-equal copies of `web-cli/docs/superpowers/specs/flows-examples/`; `pytest`; commit per Node task.

---

## cli-server-dotnet (branch `feature/flows`)

Layout follows `plugins/reports` and `plugins/reports-efcore`. Tests in `tests/Qodalis.Cli.Tests/Flows*Tests.cs`, vectors under `tests/Qodalis.Cli.Tests/flows-fixtures/` (copied to the output in the csproj).

### Task 20: Events, ambient caller, plugin command access (Node Tasks 1 and 2)

**Files:** modify `src/Qodalis.Cli.Abstractions/Events/{CliEvent,ICliEventBus}.cs`, `src/Qodalis.Cli/Services/CliEventBus.cs`, `src/Qodalis.Cli/Security/CliPermissionCatalog.cs`, `src/Qodalis.Cli/Extensions/CliBuilder*.cs` (`AddEventsOnce`); create `src/Qodalis.Cli/Events/CliEventCatalog.cs`, `src/Qodalis.Cli/Controllers/CliEventsController.cs`, `src/Qodalis.Cli/Processors/CliEventsCommandProcessor.cs`, `src/Qodalis.Cli.Abstractions/Security/CliCallerScope.cs`, `src/Qodalis.Cli/Services/CliPluginCommandExecutor.cs`, `src/Qodalis.Cli.Abstractions/Http/CliGuardedHttp.cs` (from the messaging plugin).

**Interfaces (Produces):**
```csharp
public sealed record CliEventPublishOptions(string? Id = null, string? Source = null, string? CorrelationId = null, string? CausationId = null, int Hops = 0);
public static class CliCallerScope { public static CliPrincipal? Current { get; } public static IDisposable Begin(CliPrincipal principal); }   // AsyncLocal
public interface ICliPluginCommandExecutor { Task<CliServerResponse> ExecuteAsync(string rawCommand, CliPrincipal caller, CancellationToken ct = default); IReadOnlyList<string> RequiredPermissions(string rawCommand); }
```
`GetCliPrincipal()` and every place that reads the principal for a command fall back to `CliCallerScope.Current` when there is no `HttpContext`.

- [ ] The Node tests of Tasks 1 and 2, plus `a command run outside a request sees the scope's principal` and `a request's principal wins over an outer scope`.
- [ ] `dotnet test`, commit.

### Task 21: Model, expressions, validation, stores (Node Tasks 3 and 4)

**Files:** create `plugins/flows/Qodalis.Cli.Plugin.Flows.csproj`, `FlowsPlugin.cs`, `FlowModels.cs`, `FlowExpression.cs`, `FlowValidator.cs`, `FlowStepRegistry.cs`, `IFlowsStore.cs`, `InMemoryFlowsStore.cs`; `plugins/flows-efcore/{Qodalis.Cli.Plugin.Flows.EfCore.csproj,FlowsDbContext.cs,EfCoreFlowsStore.cs,FlowsEfCoreExtensions.cs}`; modify `src/Qodalis.Cli.sln`, `tests/Qodalis.Cli.Tests/Qodalis.Cli.Tests.csproj`.

- [ ] All expression and validation vectors as `[Theory][MemberData]`; values are `JsonNode`, numbers `double` formatted with `ReportsJs` (moved to the abstractions if needed).
- [ ] The store suite against the in-memory store and EF Core on SQLite; `the claim is one atomic UPDATE` test with two contexts on one database; `dotnet test`; commit.

### Task 22: Service, engine, triggers, steps (Node Tasks 5 to 8)

**Files:** create `FlowsService*.cs`, `FlowsErrors.cs`, `FlowEngine.cs`, `FlowsBackground.cs` (`IHostedService`, `TimeProvider`), `FlowTriggers.cs`, `Steps/*.cs`.

- [ ] All engine vectors with `FakeTimeProvider`; the Node tests of Tasks 5 to 8; `dotnet test`; commit per Node task.

### Task 23: API, commands, MCP, wiring, plugin steps (Node Tasks 9, 10 and 10b; `services.AddFlowStep<T>()`)

**Files:** create `FlowsController.cs`, `FlowsCommands.cs`, `FlowsMcp.cs`, `FlowsConsoleModule.cs`; modify `build/Qcli.ConsoleModules.targets` usage in the csproj, `.github/workflows/publish.yml` (npm list), the demo, `README.md`, `CHANGELOG.md`.

- [ ] The Node API, command and MCP tests and the `api-shapes.json` comparison; `dotnet test`; commit.

### Task 23b: YAML and definition sources (Node Tasks 10c and 10d)

**Files:** create `plugins/flows/FlowYaml.cs`, `FlowYamlWriter.cs`, `FlowYamlSchema.cs`, `Sources/{IFlowDefinitionSource,FlowFilesSource,FlowEmbeddedSource,FlowSourceSync}.cs` (the interface in `src/Qodalis.Cli.Abstractions/Flows/`); modify the csproj (`YamlDotNet`), `FlowsPlugin.cs` (`AddFlow`, `AddFlowFiles`, `AddFlowDirectory`, `AddEmbeddedFlows(Assembly, prefix?)` for resources ending `.flow.yaml`, `AddDefinitionSource<T>()`), `FlowsController.cs`, `FlowsCommands.cs`, `FlowsMcp.cs`, the EF model (origin columns).

- [ ] All YAML vectors pass (byte-equal text); the Node tests of Tasks 10c and 10d; file watching through `IChangeToken` / `PhysicalFileProvider` with the 500 ms debounce on `TimeProvider`; `dotnet test`; commit per Node task.

### Task 23c: Runtime jobs and demo examples (Node Tasks 10e and 10f)

**Files:** create `src/Qodalis.Cli.Abstractions/Definitions/{DefinitionYaml,DefinitionSources}.cs`, `src/Qodalis.Cli.Abstractions/Actions/{CommandAction,HttpAction}.cs`, `plugins/jobs/Definitions/*.cs` (model, `ICliJobDefinitionStore`, JSON store, service, `RuntimeJob`, YAML, controller, commands, MCP), `plugins/jobs-efcore` (entities `JobDefinitionEntity`, `JobDefinitionVersionEntity`, an upgrade migration of `qcli-jobs`), `demo/flows/*.flow.yaml`, `demo/jobs/*.job.yaml`, `demo/DemoFlows.cs`; modify `CliBuilderJobExtensions.cs` (`AddJobFiles`, `AddJobDirectory`), the demo's `Program.cs` and Dockerfile, the README.

- [ ] The Node tests of Tasks 10e and 10f; `the qcli-jobs upgrade adds the definition tables to an existing jobs database`; `dotnet test`; commit per Node task.

---

## Docs and release

### Task 24: Documentation

**Files (web-cli):** `apps/docs/src/app/pages/docs/pages/flows/` (overview, quick-start, definitions, yaml, files-and-code, triggers, steps, your-own-steps, expressions, runs, console, terminal-and-mcp, permissions, api, examples), a new page `server-jobs/runtime-jobs` (kinds, YAML, files, test runs, permissions) next to the existing jobs docs, `pages/docs/docs.module.ts`, `apps/docs/src/app/data/navigation.ts`, `apps/docs/src/assets/i18n/*.json` (sidebar labels, 11 files), `docs/ai/07-flows.md`, `docs/ai/llms.md`, the Console pages table in `docs/ai/03-server-plugins.md`. **mcp-cli:** `npm run sync-docs`. **Workspace:** `CLAUDE.md` (plugin, routes, permissions).

- [ ] Every example on the `examples` and `quick-start` pages is one of the C19 files, read from `docs/superpowers/specs/flows-examples/` at docs build time (a small step in `tools/` or the page's loader), not pasted; the test `the docs examples are the demo files` compares them.
- [ ] Each server README: "Flows" and "Jobs defined at runtime" sections (install, settings, a first flow in YAML, a first job, your own step, flows from files), and the plugin READMEs (`plugins/flows/README.md`, the jobs one). Console: `modules/flows/README.md`, `modules/jobs/README.md`, `docs/extensions.md`.
- [ ] Write the pages from the spec; build the docs app (`npx nx build docs`) and check it exits; commit in each repo.

### Task 25: Verification and release

- [ ] In each repo: full test suite green, build green, no leftover processes.
- [ ] Performance smoke test on each server (spec section 9a): 10,000 unmatched events with 200 enabled event flows, 1,000 runs of a five-step flow on SQLite; the three results go into the PR descriptions. A server more than three times slower than the others is looked into before release.
- [ ] Parity check: run the three demo servers (`./docker-run-all.sh`), then check by hand through the Console against each port (create, publish, run a flow with a wait and a command step, restart the container during the wait, see the run finish), then `./docker-stop-all.sh`.
- [ ] Release only when asked: Console first (bump to the next beta, fast-forward `main`), then the pin in each server's `plugins/admin/package.json` and the servers' shared version bump, fast-forward each `main`; then mcp-cli if its bundled guide changed. Comment on the six issues (flows and runtime jobs, three servers each) with what shipped and what R2 to R4 keep open; update qodalis-console#82.
- [ ] Clean up merged branches and worktrees in every repo.

## Self-review

- Every part of the issue is placed: Part 1 (events) → envelope and catalog in R1, transports in R3 and R4; Part 2 (engine) → R1 except parallel, loop, wait for event, subflow, webhook trigger, human task, compensation and plugin steps from other plugins (R2); Part 3 (builder, commands, MCP) → R1 except templates, import/export in the Console, version diff and `events tail|dead-letters|replay` (R2, R3). Security section → C9, C10, C11 and Review Focus 3.
- Names used across tasks: `commands.executor`, `events.catalog`, `flows` services; `FlowsStore`, `FlowStepType`, `FlowStepRegistry`, `FlowEngine`, `FlowWorker`, `FlowTriggers`, `FlowsService`; they are the same in Tasks 2 to 10 and in the Python and .NET ports (snake_case / PascalCase).
- Open points the spec must settle in Task 0 (decisions, not gaps): the exact JSON of `configSchema` per step type, the 10 translated page titles, the cron subset accepted by both `cron-parser`, `croniter` and `Cronos` (5 fields, no `L`/`W`/`#`).
