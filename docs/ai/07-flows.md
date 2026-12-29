## Flows in one page

A flow is an automation the server runs: one trigger (manual, event, schedule, webhook) and steps that run commands, call HTTP APIs, publish events, notify, wait, branch, loop and ask people; runs are durable (retries, waits and history survive a restart). Docs: https://console.qodalis.com/docs/flows.

- **Plugin:** `@qodalis/cli-server-plugin-flows` (Node; reference implementation, API `/api/v1/qcli/flows`). Python and .NET are being ported from it and are not finished. Console page "Flows" (`/x/flows`, group Operations; tabs Flows, Runs, Tasks, Actions, Sources) and terminal command `flows`. Add the jobs plugin before it to run schedule triggers (a job `flows:<flowId>`) and the daily prune job `flows:prune-runs`.
- **A flow** has a draft (edited, saved with `expectedRevision`) and published versions (a run uses the version published when it started). Automatic triggers act only for a flow that is enabled and published; a manual run is always possible for a published flow.
- **Origins:** `ui` (Console, API, terminal, MCP) or `code` (from `*.flow.yaml` files or code: read-only, 409 `code_flow` on edit; Duplicate makes an editable copy).
- **Identity:** a run executes as `flow:<name>` with exactly the flow's `permissions` list. Publishing needs every permission the flow lists (403 `permission_escalation` otherwise).

```ts
import { createCliServer } from '@qodalis/cli-server-node';
import { CliFlowsBuilder } from '@qodalis/cli-server-plugin-flows';

const { app, builder, mountPlugin } = createCliServer({ /* ... */ });
mountPlugin(
    new CliFlowsBuilder()
        .useMemory() // or .useDatabase(databasesPlugin, 'main')
        .setExecutor(() => builder.pluginServices.get('commands.executor'))
        .setNotifications(() => builder.notifications)
        .build(),
);
```

Or as a plugin entry: `builder.addPlugin(flowsEntry, { database: 'main' })` (the same package installed from the Plugin store).

Settings (`database` `''` = memory, lost on restart; tables `QcliFlow*`, migration source `qcli-flows`): `definitionFiles`, `definitionDirectory`, `definitionMode` (`code` or `seed`), `httpAllowedHosts` (empty = any public host), `maxRunSeconds` (86400, counts only active time, not waits), `maxRunDays` (30, max 365; waits and tasks included), `runRetentionDays` (30), `workerIntervalMs` (2000), `maxParallelRuns` (10).

The smallest flow, whole:

```yaml
# The smallest flow. Run it by hand (Console: Flows > hello > Run, terminal: flows run hello --input '{"name":"Ana"}')
# and it greets you with a notification.
name: hello
title: Say hello
description: Run it by hand with a name and it greets you with a notification.
trigger:
  type: manual
  input_schema:
    type: object
    properties:
      name:
        type: string
        title: Your name
        default: world
steps:
  - id: greeting
    type: set
    values:
      text: "Hello, {{ coalesce(trigger.input.name, 'world') }}!"
  - id: tell
    type: notify
    title: Flows demo
    message: "{{ vars.text }}"
  - id: done
    type: end
    output:
      greeting: "{{ vars.text }}"
```

Run it: Console Flows > hello > Run, terminal `flows run hello --input '{"name":"Ana"}'`, or `POST /flows/hello/run` with `{"input":{"name":"Ana"}}` (202 `{ runId }`). A flow must be published first (400 `not_published`).

## Write a flow in YAML

YAML is how flows are written by hand, kept in files and moved between servers; the server owns the format (reader, writer and JSON Schema), so every server writes the same bytes. JSON is YAML, so it reads too.

- **Keys of a document**, in this order when written: `name` (`^[a-z][a-z0-9-]{0,59}$`), `title`, `description`, `enabled`, `permissions`, `variables`, `limits` (`max_concurrent_runs`, `overlap`, `max_queued`), `trigger`, `steps`, `layout`.
- **Types:** built-ins have short names (`set`, `if`, `switch`, `wait`, `command`, `http`, `publish_event`, `notify`, `end`, `fail`, `task`, `log`, `check`, `loop`, `wait_for_event`, `run_flow`; triggers `manual`, `event`, `schedule`, `webhook`); full names (`control.if`) read too. A plugin step keeps its full name (`messaging.send`, `jobs.trigger`, `custom.<name>`).
- **Settings** of a built-in step are written on the step in snake_case (`expect_status`); a plugin step's settings go under `with`.
- **Wiring:** without `next` a step goes to the following step in the list (the last one ends the flow); `next: <id>` or `next: end` says otherwise. `if` has `then` and `else`; `switch` has `cases` (`case: step`) and `default`; `loop` has `each` and `done`; `on_error` is a step id, `continue` or `fail`. The trigger goes to the first step unless it says `next`. `end` is not a usable step id.
- **Per step:** `id`, `name`, `lane` (a role label, no effect on a run), `retry` (`times`, `delay`, `strategy` fixed|linear|exponential), `timeout`, `on_error`.
- Plain scalars follow the YAML 1.2 core rules (`yes`, `no`, `on` and `1_000` are strings). Anchors, aliases, tags and merge keys are refused (`yaml_unsupported`), as are duplicate keys and texts over 256 KB. Errors are `{ line, column, code, message }`.
- Check before saving: `POST /flows/yaml/check` with `{ "yaml": "..." }` answers `{ flows, errors }` and never writes; `GET /flows/schema` is the JSON Schema built from the step types available now (with an `ETag`); terminal `flows check --definition '<yaml>'`; MCP `flows_schema`, `flows_check_yaml`.

A schedule trigger with a time zone, an HTTP step with retries and an error branch, a switch on the answer:

```yaml
# Runs on a schedule, calls a public API, and branches on the answer.
# The HTTP step retries twice; if it still fails, the flow says so instead of failing.
name: weather-check
title: Morning weather check
description: A schedule trigger, an HTTP call with retries and an error branch, and a switch on the answer.
permissions: [http:request]
variables:
  city: Chisinau
  latitude: 47.01
  longitude: 28.86
trigger:
  type: schedule
  cron: "0 7 * * *"
  time_zone: Europe/Chisinau
steps:
  - id: forecast
    type: http
    url: "https://api.open-meteo.com/v1/forecast?latitude={{ vars.latitude }}&longitude={{ vars.longitude }}&current=temperature_2m"
    retry:
      times: 2
      delay: 30s
      strategy: exponential
    timeout: 20s
    on_error: unavailable
  - id: how_cold
    type: switch
    value: "steps.forecast.output.body.current.temperature_2m < 0 ? 'freezing' : (steps.forecast.output.body.current.temperature_2m > 30 ? 'hot' : 'fine')"
    cases:
      freezing: say_freezing
      hot: say_hot
    default: end
  - id: say_freezing
    type: notify
    severity: warning
    title: "Freezing in {{ vars.city }}"
    message: "{{ steps.forecast.output.body.current.temperature_2m }} °C this morning."
    next: end
  - id: say_hot
    type: notify
    severity: warning
    title: "Hot in {{ vars.city }}"
    message: "{{ steps.forecast.output.body.current.temperature_2m }} °C this morning."
    next: end
  - id: unavailable
    type: notify
    title: Weather check
    message: "The forecast could not be read: {{ steps.forecast.error.message }}"
```

An event trigger with a filter (an expression over `event`, `data`, `id`, `timestamp`, `source`):

```yaml
# Reacts to an event: every time a job fails, a notification with a link to the job.
# The filter leaves out the demo's own sample job, which fails on purpose now and then.
name: failed-job-alert
title: Tell me when a job fails
description: An event trigger with a filter, a condition and a notification that links to the job.
trigger:
  type: event
  event: job:failed
  filter: data.jobId != 'sample-flaky'
steps:
  - id: has_reason
    type: if
    condition: exists(trigger.data.error) && len(string(trigger.data.error)) > 0
    then: with_reason
    else: without_reason
  - id: with_reason
    type: notify
    severity: error
    title: "Job {{ trigger.data.jobId }} failed"
    message: "{{ trigger.data.error }}"
    link: "/x/jobs/{{ trigger.data.jobId }}"
    required_permission: jobs:read
    next: end
  - id: without_reason
    type: notify
    severity: error
    title: "Job {{ trigger.data.jobId }} failed"
    message: The job gave no reason. Open it to see its log.
    link: "/x/jobs/{{ trigger.data.jobId }}"
    required_permission: jobs:read
```

Trigger types:

| Trigger | Settings | Starts a run when |
|---|---|---|
| `manual` | `params` (see Parameters) or `input_schema` | someone runs the flow (Console, terminal, API, MCP, a job of kind `flow`) |
| `event` | `event` (a type or `ns:*`), `filter` | a matching event is published and the filter is truthy; never on the `flow:run-*` events of the same flow; refused at 8 hops |
| `schedule` | `cron` (5 fields; `*`, lists, ranges, steps; no names or seconds), `time_zone` (IANA, default UTC), `input` | the time comes; needs the jobs plugin |
| `webhook` | `secret` (optional) | `POST /api/qcli/flows/hooks/<token>` (public; the 64-hex token is the credential; body up to 256 KB, read as JSON whatever the content type, is `trigger.data` (empty: `{}`; not JSON: 400 `invalid_json`); with a secret the header `X-Signature: sha256=<hmac of the raw bytes>`, checked first); answers 202 `{ runId }`, 401, 404, 429 over 60 a minute |

Import and export: `POST /flows/import` with `{ yaml, overwrite? }` (all or none; new flows are drafts, disabled, unless the text says `enabled: true`, which publishes and enables them and needs `flows:publish` and every permission listed), `POST /flows/yaml` with `{ ids }` gives `{ yaml }`; terminal `flows export <name>`, `flows import --definition '<yaml|json>' [--overwrite]`, `flows show <name> --yaml`.

Flows from files: names `*.flow.yaml`, `*.flow.yml`, `*.flow.json` (several flows per file separated by `---`); paths relative to the server data directory.

```ts
new CliFlowsBuilder()
    .addFlow(yamlTextOrObject)                              // source "code"
    .addFlowFiles(['flows/*.flow.yaml'], { baseDir, mode })  // paths or globs (*, **)
    .addFlowDirectory('flows', { recursive: true })
    .addPackageFlows('@acme/flows-pack')                    // the package's flows/ folder (or a directory)
    .addDefinitionSource({ id: 'mine', title: 'Mine', mode: 'code', load: async () => [{ text, detail: 'where' }], watch: (onChange) => unsubscribe });
```

- Mode `code` (default): the flow is created, published and enabled; a changed document publishes a new version with the note `from <file>`; a flow the source no longer has is disabled and marked `missing` (versions and runs stay). A document with an `enabled` key decides the state (the Console cannot toggle it, 409 `code_flow`).
- Mode `seed`: a flow whose name does not exist is imported once as an editable draft; later edits of the file are ignored, a deleted seed is not re-created.
- A source loads whole or not at all. At startup a fault stops the server unless the source has `failOnError: false` (settings sources never stop it). On a reload the previous flows stay, and the fault is the attention item `flows.source`, the notification `flows:source:<id>` and the event `flow:source-error`. `GET /flows/sources`, `POST /flows/sources/{id}/reload` (`flows:admin`; 422 `source_error`, 409 `not_reloadable`), terminal `flows sources [reload <id>]`.

## Steps

Built-in step types (YAML short name in parentheses; ports are where the run goes next):

| Type | Ports | Settings | Output |
|---|---|---|---|
| `control.set` (`set`) | out | `values` (object; strings are templates) | the values; merged into `vars` |
| `control.if` (`if`) | true, false | `condition` (expression) | `{ result }` |
| `control.switch` (`switch`) | `case:<key>`, default | `value` (expression), `cases` | `{ matched }` |
| `control.wait` (`wait`) | out | `duration` or `until` (one of them; at most 30 days) | `{ resumedAt }` |
| `action.command` (`command`) | out, error | `command` (template), `cache`; needs `commands:execute` | `{ exitCode, outputs, text }`; non-zero exit is `command_failed` |
| `action.http` (`http`) | out, error | `method`, `url`, `headers`, `body`, `expect_status`, `cache` (GET only); needs `http:request` | `{ status, headers, body, truncated? }` |
| `action.publishEvent` (`publish_event`) | out | `event`, `data`; needs `events:publish` | `{ id }` |
| `action.notify` (`notify`) | out | `severity` (info, warning, error), `title`, `message`, `link`, `required_permission` | `{ key }` |
| `action.log` (`log`) | out | `level` (info default, debug, warning, error), `message`, `data` | |
| `control.assert` (`check`) | out | `condition`, `message`; false fails with `check_failed` | |
| `control.loop` (`loop`) | each, done | `items` (expression giving a list, at most 1,000), `as` (default `item`) | each pass has `vars.<as>` and `vars.<as>_index`; `done` gives `{ count }` |
| `control.subflow` (`run_flow`) | out, error | `flow`, `input`, `wait` (default true); needs `flows:run` | the child's output; at most 7 levels (`too_deep`) |
| `control.waitForEvent` (`wait_for_event`) | out, timeout | `event`, `match`, `filter`, `timeout` (at most 30 days) | `{ event }` |
| `cache.invalidate` (`invalidate_cache`) | out, error | `namespace` (written out), `tags` and/or `keys` (at most 50 each); needs `flows:cache` | `{ namespace, deleted }`; see Flows and the cache |
| `human.task` (`task`) | one port per outcome, timeout | see People and tasks | |
| `control.end` (`end`), `control.fail` (`fail`) | none | `output`; `message` | |

Plugin steps (full names, settings under `with`; the flow must list the permission in `permissions`): `messaging.send` (`channel`, `to`, `subject`, `body`, `template`, `data` → `{ messageId }`; `messaging:send`), `jobs.trigger` (`job`, `params`, `wait` default false → `{ runId }`, or `{ runId: null, queued: true }` when queued; `jobs:manage`), `databases.query` (`databases:query`, plus `databases:migrate` for `write: true`), `filesystem.read` (`files:read`), `filesystem.write` (`files:write`), `docker.container` (`docker:manage`), `users.notify` (`users:read`), `reports.generate` (`reports:run`). `GET /flows/steps` is the live catalog (with `available`, ports, schemas).

**Expressions** (one language on all servers; evaluating never fails, only parsing does). Context roots: `trigger` (`input`, `data`, `by`; for events `event`, `data`, `id`, `timestamp`, `source`; for schedules `scheduledAt`), `steps.<id>.output`, `steps.<id>.error` (`{ code, message }`), `vars`, `run` (`id`, `correlationId`, `hops`, `startedAt`; on an error branch `run.error` is `{ step, code, message }`), `flow`, `secrets` (while a step's settings render). Operators `! - * / % + - < <= > >= == != && || ?:`; a missing key is null; functions `len contains startsWith endsWith lower upper trim number string bool coalesce exists now json parseJson`. A text with `{{ expr }}` is a template: one placeholder alone keeps its type, otherwise the value is joined as text. Every string of a step's settings is a template except a field marked expression (`if.condition`, `switch.value`, `loop.items`, `check.condition`). Limits: 2000 characters, nesting 32.

**Errors:** `command_failed`, `permission_denied`, `http_blocked`, `http_status`, `http_error`, `step_timeout`, `step_unavailable`, `config_error`, `step_error`, `check_failed`, `subflow_failed`, `task_cancelled`. `on_error` (or the `error` port) catches them; the failed step's output stays in `steps.<id>.output`.

A schedule, a loop over a list, a flow started for each item and a final check:

```yaml
# Goes through a short list with a loop, logs each name, starts the hello flow for each one and checks at the end.
# The schedule is 02:00 at night; run it by hand to see it work (flows run nightly-report).
name: nightly-report
title: Greet the team every night
description: A schedule trigger, a loop over a list, a log line, a flow started for each item and a final check.
permissions: [flows:run]
variables:
  names: [Ana, Mihai, Elena]
  greeted: 0
trigger:
  type: schedule
  cron: "0 2 * * *"
  time_zone: Europe/Chisinau
steps:
  - id: each_name
    type: loop
    items: vars.names
    as: person
    each: say
    done: verify
  - id: say
    type: log
    message: "Greeting {{ vars.person }} ({{ vars.person_index }})"
  - id: greet
    type: run_flow
    flow: hello
    input:
      name: "{{ vars.person }}"
  - id: count
    type: set
    values:
      greeted: "{{ vars.greeted + 1 }}"
    next: each_name
  - id: verify
    type: check
    condition: vars.greeted == len(vars.names)
    message: Not everyone was greeted
  - id: done
    type: end
    output:
      greeted: "{{ vars.greeted }}"
```

Webhook, check, loop, switch, a job and a message from one flow (excerpt):

```yaml
# order-fulfilment.flow.yaml (steps has_lines,each_line,add_line,over_limit,pack,tell_customer,alert)
  - id: has_lines
    name: The order has lines
    lane: System
    type: check
    condition: len(trigger.data.lines) > 0
    message: The order has no lines
    on_error: alert
  - id: each_line
    name: For each line
    lane: System
    type: loop
    items: trigger.data.lines
    as: line
    each: add_line
    done: over_limit
  - id: add_line
    lane: System
    type: set
    values:
      total: "{{ vars.total + vars.line.qty * vars.line.price }}"
    next: each_line
  - id: over_limit
    name: Over the limit?
    lane: System
    type: switch
    value: vars.total > 1000
    cases:
      "true": review
    default: pack
  - id: pack
    name: Pack the order
    lane: Warehouse
    type: jobs.trigger
    with:
      job: pack-order
      params:
        order: "{{ trigger.data.id }}"
      wait: true
    on_error: alert
  - id: tell_customer
    name: Tell the customer
    lane: System
    type: messaging.send
    with:
      channel: email
      to: "{{ trigger.data.email }}"
      subject: "Order {{ trigger.data.id }} is on its way"
      body: "Hello {{ trigger.data.customer }}, your order of {{ vars.total }} is packed."
    on_error: alert
    next: shipped
  - id: alert
    name: Something failed
    lane: System
    type: notify
    severity: error
    title: "Order {{ coalesce(trigger.data.id, '?') }} could not be fulfilled"
    message: "The step {{ run.error.step }} failed ({{ run.error.code }}): {{ run.error.message }}"
    next: failed
```

## People and tasks

The step `human.task` (YAML `type: task`) asks people and waits. Settings: `title`, `description`, `actors` (`users`, `groups`, `permission`; templates allowed), `form` (parameters), `outcomes` (default `approve` and `reject`; each name is a port), `due` (the run leaves by port `timeout`; at most 30 days) and `remind`. A task does not use up `maxRunSeconds`; only `maxRunDays` bounds how long a run waits.

- Outcome wiring in YAML: `approve: pay`, `reject: end`, `timeout: escalate` as step keys, or `outcomes: [{ name, title, style, next }]` (`next` a step id or `end`). Any outcome name is allowed except `timeout` and `error`.
- The task's notification (key `flows:task:<id>`, link `/x/flows/tasks/<id>`) is seen only by the named users and the members of the named groups.
- API (permission `flows:tasks`): `GET /flows/tasks` (yours; `status`, `flow`, `run`, paging; `scope=all` needs `flows:admin`), `GET /flows/tasks/count`, `GET /flows/tasks/{id}`, `POST /flows/tasks/{id}/claim|release|complete` (`{ outcome, values?, comment? }`), and for `flows:admin` `reassign` (`{ actors }`) and `cancel`. Terminal `flows tasks [--all]`, `show`, `claim`, `release`, `complete <id> --outcome <name> [--values <json>] [--comment <text>]`.
- The completed task's output is `steps.<id>.output` with `outcome`, `values`, `comment`, `completedBy` (`name`).
- `runners` (users, groups, permission) limits who may start a flow by hand; empty means anyone with `flows:run`. Triggers are not checked. A job of kind `flow`, a custom action of kind `flow` and a `run_flow` step are checked when saved, not when run (403 `permission_escalation` with `details.flow`).

A task with a form, a due time and a branch for every outcome:

```yaml
# refund-approval.flow.yaml (steps decide,approved)
  - id: decide
    name: Decide on the refund
    lane: Finance
    type: task
    title: "Refund {{ trigger.input.amount }} for order {{ trigger.input.order }}?"
    description: "{{ trigger.input.customer }} asks for a refund. Approve it to pay it back, or reject it with a note."
    actors:
      groups: [admin]
    form:
      - name: note
        title: Note
        type: text
    due: 2d
    remind: 1d
    approve: approved
    reject: rejected
    timeout: expired
  - id: approved
    lane: System
    type: notify
    title: "Refund approved: order {{ trigger.input.order }}"
    message: "{{ trigger.input.amount }} goes back to {{ trigger.input.customer }}. {{ steps.decide.output.values.note }}"
    next: paid
```

A group that has two days to answer, then an escalation:

```yaml
# order-fulfilment.flow.yaml (steps review,escalate)
  - id: review
    name: Finance reviews the order
    lane: Finance
    type: task
    title: "Order {{ trigger.data.id }} is {{ vars.total }}: approve it?"
    description: "{{ trigger.data.customer }} ordered {{ len(trigger.data.lines) }} line(s)."
    actors:
      groups: [finance]
    form:
      - name: note
        title: Note
        type: text
    outcomes:
      - name: approve
        next: pack
      - name: reject
        next: rejected
    due: 2d
    timeout: escalate
  - id: escalate
    name: Finance did not answer
    lane: Finance
    type: task
    title: "Finance did not answer for order {{ trigger.data.id }} ({{ vars.total }})"
    actors:
      groups: [admin]
    due: 1d
    approve: pack
    reject: rejected
    timeout: abandoned
```

## Custom actions

A custom action is a step type a person defines without code, in the Console, terminal, API or code. A stored definition becomes the step `custom.<name>`: its `inputs` are the step's settings, `run` is one of the runtime job kinds (`command`, `http`, `flow`), `output` shapes the result.

```yaml
name: create_ticket            # ^[a-z][a-z0-9_]{0,39}$, unique; the type is custom.create_ticket
title: Create a ticket
description: Opens a ticket in the help desk.
icon: "🎫"
group: Help desk               # palette group, default "Custom"
inputs:
  - name: subject              # ^[a-z][a-zA-Z0-9_]{0,39}$
    title: Subject
    type: string               # string | text | number | boolean | select | json
    required: true
  - name: priority
    type: select
    options: [low, normal, high]
    default: normal
run:
  type: http                   # command | http | flow
  method: POST
  url: https://desk.example.com/api/tickets
  headers: { Authorization: "Bearer {{ secrets.desk }}" }
  body: { subject: "{{ input.subject }}", priority: "{{ input.priority }}" }
output: result.body.id         # optional; default: the whole result
```

- Templates in `run` see `{ input, secrets, run, flow }`. `output` is an expression over `{ input, result }`, or an object or list of templates. `result` is `{ exitCode, outputs, text }` (command), `{ status, headers, body }` (http) or `{ runId, status, output }` (flow).
- An action has no identity: it runs as the flow that uses it, so the flow's `permissions` must hold `http:request` (http) or `flows:run` (flow); a command is checked when it runs. `POST /actions/{id}/test` runs it as the caller.
- Not versioned with the flow. Deleting one a flow uses is 409 `in_use` (`?force=true` deletes it; the flows then fail with `unknown_type` or `step_unavailable`).
- In a flow: `type: custom.create_ticket` with settings under `with`. In a runtime job the kind is `custom.<name>`.
- API `/api/v1/qcli/flows/actions`: `GET /` (`q`, paged), `GET /{idOrName}`, `POST /` (201), `PUT /{id}` (`expectedRevision`, 409 `conflict`), `DELETE /{id}`, `POST /{id}/test` (`{ input }`), `POST /validate`. Terminal `flows actions list|show|create|update|delete|test`. MCP `flows_actions_list`, `flows_action_get`, `flows_action_save`, `flows_action_delete`, `flows_action_test`.
- In code: `new CliFlowsBuilder().addAction({ name: 'greet', inputs: [...], run: { type: 'command', commands: ['echo Hello, {{ input.name }}'] } })`; origin `code` is read-only (409 `code_action`).

## Parameters

The manual trigger takes `params`, the shared parameter list, instead of a raw `input_schema` (both at once is an issue). Each parameter: `name`, `title`, `description`, `type` (`string`, `text`, `number`, `boolean`, `select`, `json`), `required`, `default`, `options` (for `select`). A run's input is checked against it with the defaults applied (400 `invalid_input` with `field`; a name the list does not have is refused) and arrives as `trigger.input`. The same list is used by task forms, custom action `inputs` and job `params`. A schedule trigger takes `input`, an object passed to every run.

```yaml
# refund-approval.flow.yaml
trigger:
  type: manual
  params:
    - name: amount
      title: Amount
      type: number
      required: true
    - name: order
      title: Order
      type: string
      required: true
    - name: customer
      title: Customer
      type: string
      default: a customer
```

## Jobs defined at runtime

The jobs plugin keeps **jobs defined at runtime**: created in the Console (Jobs page: New job, a Code view, Test run, Versions), through the API, the terminal, MCP, or as `*.job.yaml` files. Each is registered in the scheduler as `def:<name>`; `origin` is `code` (the host's code), `ui` or `file` (read-only). Docs: https://console.qodalis.com/docs/jobs/runtime.

- **Keys**, in order: `name`, `title`, `description`, `enabled`, one of `schedule` (cron, with `time_zone`) or `interval` (at least `10s`) or `on_event` (a type or `ns:*`, with `filter`; a `filter` needs the flows plugin, else 400 `flows_required`), `permissions`, `params`, `run`, `retry` (`times` default 0, `delay`, `strategy`), `timeout` (default `5m`, at most `24h`), `overlap` (`skip`, `queue`, `cancel`), `notify_on_failure`, `group`, `tags`. None of the three: manual only. A job cannot be renamed.
- **Kinds** (`run.type`): `command` (`commands`, `continue_on_error`), `http` (`method`, `url`, `headers`, `body`, `expect_status`; `httpAllowedHosts` and no private addresses), `flow` (`flow`, `input`, `wait` default true; needs the flows plugin and `flows:run`), and with the flows plugin any action step with ports `out` or `out` and `error` (`action.notify`, `action.publishEvent`, plugin, host and `custom.<name>` steps), settings under `with`. Never a trigger or control step; `action.command` and `action.http` are the kinds `command` and `http`. The job's `permissions` must cover what the kind needs.
- **Templates:** every text of `run` is a template over `{ params, job: { id, name }, run: { id }, event?, secrets? }`. `params` is the shared parameter list; trigger with `POST /jobs/{id}/trigger` `{ "params": {...} }`, terminal `jobs trigger <id> --params <json>`, MCP `jobs_trigger`. A scheduled or event run uses the defaults, so a required parameter without a default on such a job is an issue at save.
- **Identity:** a run is `job:<name>` with exactly the listed `permissions`. Saving needs `jobs:edit`; an editor cannot grant a permission they lack (403 `permission_escalation`). Testing (`POST /{id}/test`, not in the history, no retries) and triggering need `jobs:manage`.
- **Versions:** every save is a version (`definitionVersion` on each run); an update carries `expectedRevision` (409 `conflict` with the current `revision`); restore saves an old version as a new one.
- **Files:** settings `definitionFiles`, `definitionDirectory` (relative to the data directory) or `addJobFiles`, `addJobDirectory`, `addPackageJobs`. A broken file keeps the last good job and raises the attention item `jobs.source` and the notification `jobs:source:<id>`. The jobs plugin has no `definitionMode`: file jobs are always read-only. Storage: `<dataDir>/jobs/definitions.json`, or with the `database` setting the tables `QcliJobDefinitions` and `QcliJobDefinitionVersions`.
- **API** `/api/v1/qcli/jobs/definitions`: `GET /schema`, `POST /yaml/check`, `POST /yaml` (`jobs:read`), `POST /import` (`jobs:edit`, 201 `{ definitions }`, `overwrite`), `GET, POST /`, `GET, PUT, DELETE /{id}`, `POST /{id}/test`, `GET /{id}/versions[/{n}]`, `POST /{id}/versions/{n}/restore`. Editing a code or file job is 409 `code_job`. Terminal `jobs definitions list|show [--yaml]|create --definition|update|delete --yes|test|versions|restore <name> <n>|check|import [--overwrite]|export`. MCP `jobs_definitions_list`, `_get`, `_schema`, `_check_yaml`, `_save`, `_delete`, `_test`.

A command job with a cron, a time zone, retries and a failure notification:

```yaml
# A command job: one or more commands on a schedule, with the permissions they need.
name: prune-flow-runs
title: Prune old flow runs
description: Keeps a month of flow runs.
schedule: "0 3 * * *"
time_zone: Europe/Bucharest
permissions: [commands:execute, flows:admin]
run:
  type: command
  commands: ["flows runs prune --older 30d --yes"]
retry:
  times: 2
  delay: 1m
  strategy: exponential
timeout: 10m
notify_on_failure: true
group: maintenance
tags: [flows]
```

An HTTP job:

```yaml
# An HTTP job: calls a URL every 15 minutes and fails (and notifies) when the answer is not 2xx.
name: ping-site
title: Ping the documentation site
interval: 15m
permissions: [http:request]
run:
  type: http
  url: https://cli.qodalis.com/
  expect_status: ["2xx"]
timeout: 30s
notify_on_failure: true
group: monitoring
```

A job that starts a flow:

```yaml
# A job that starts a flow: the simplest way to put a flow that is run by hand on a schedule.
name: daily-hello
title: Say hello every morning
schedule: "0 9 * * *"
permissions: [flows:run]
run:
  type: flow
  flow: hello
  input:
    name: the daily job
group: demo
```

A job with a parameter, and a job with a required parameter that a flow starts (`jobs.trigger` with `params`):

```yaml
# A job with a parameter: trigger it with a name (jobs trigger greet --params '{"name":"Ana"}'); a scheduled run uses the default.
name: greet
title: Say hello to someone
permissions: [commands:execute]
params:
  - name: name
    title: Name
    description: Who to greet
    type: string
    default: world
run:
  type: command
  commands: ["echo Hello, {{ params.name }}"]
group: demo
```

```yaml
# The warehouse's job: order-fulfilment starts it for each approved order (jobs trigger pack-order --params '{"order":"A-17"}').
name: pack-order
title: Pack an order
permissions: [commands:execute]
params:
  - name: order
    title: Order
    description: The order to pack
    type: string
    required: true
run:
  type: command
  commands: ["echo Packing order {{ params.order }}"]
group: demo
```

## Add your own step

Where a step comes from: built in (`trigger.*`, `control.*`, `action.*`), a plugin's own (`<pluginId>.<name>`), the host's (`addStep` on the builder), and custom actions (`custom.<name>`, no code). The contract is in `@qodalis/cli-server-abstractions` (`FlowStepType`, `FlowStepContext`, `FlowStepResult`, `FlowStepError`), so a plugin does not depend on the flows package.

```ts
import { FlowStepError, type FlowStepType } from '@qodalis/cli-server-abstractions';

export const shout: FlowStepType = {
    type: 'acme.shout',                        // <pluginId>.<name>, name: ^[a-z][a-zA-Z0-9_]{0,39}$
    title: 'Shout',
    group: 'acme',                             // the heading in the Console's step list
    ports: ['out'],                            // the output ports (a function of the config for a branching step)
    configSchema: {                            // JSON Schema subset: string, number, integer, boolean, array of strings, object
        type: 'object',
        properties: { text: { type: 'string', title: 'Text', description: 'What to shout' } },
        required: ['text'],
    },
    outputSchema: { type: 'object', properties: { shouted: { type: 'string' } } },
    requiredPermissions: ['acme:shout'],       // the flow must list them in its `permissions`
    async execute(ctx) {                       // ctx.config is rendered and checked; ctx.caller is the flow (userId flow:<name>)
        if (!ctx.config.text) throw new FlowStepError('config_error', 'text is empty');
        return { port: 'out', output: { shouted: String(ctx.config.text).toUpperCase() } };
    },
};
```

- **A host** adds it in code: `new CliFlowsBuilder().addStep(shout)` (any prefix except `trigger.`, `control.` and `action.`).
- **A plugin** shares them as the plugin service `flows.steps:<pluginId>` (a list, or a function returning one): `mountPlugin({ ..., flowSteps: { plugin: 'acme', steps: [shout] } })`, or `context.services.set('flows.steps:acme', [shout])` in a plugin entry. A type must start with the plugin's id. A step whose plugin is gone stays in the catalog with `available: false`; publishing a flow that uses it answers `unknown_type`, a run in flight fails with `step_unavailable`.
- **Steps are retried and resumed:** pass `ctx.idempotencyKey` (`<runId>:<nodeId>:<visit>`, the same for every try) to the service you call so a retry does not do the work twice. `ctx.signal` aborts a cancelled or timed out step; `ctx.timeoutMs` is the node's timeout.
- **Errors:** throw `new FlowStepError(code, message, output?)`; `config_error`, `permission_denied` and `step_unavailable` are never retried; any other exception is `step_error`. `inline: true` marks a pure step (no side effect).
- In a flow the settings go under `with`:

```yaml
# Uses a step the demo host adds in code (demo.roll_dice) and branches on what it answers.
# See "Your own steps" in the documentation for the step itself.
name: roll-dice
title: Roll the dice
description: A step from the host's own code, and a branch on its output.
trigger:
  type: manual
steps:
  - id: roll
    type: demo.roll_dice
    with:
      sides: 6
  - id: lucky
    type: if
    condition: steps.roll.output.value >= 4
    then: won
    else: lost
  - id: won
    type: notify
    title: Dice
    message: "You rolled {{ steps.roll.output.value }}: you win."
    next: end
  - id: lost
    type: notify
    title: Dice
    message: "You rolled {{ steps.roll.output.value }}: try again."
```

## Extension points for plugins

A plugin can do more than add plain steps: park a step on events, add a trigger type, check settings, guard run data and publishing, and read the identity of the flow in commands and tools, all through the abstractions with no dependency on the flows package and in either mounting order.

- **Wait on events**: set `parksOnEvents: true` on the step type, call `ctx.events.wait([{ event, match?, filter? }], { until, data })` in `execute` (one exact event type per spec, rows in the flows store, surviving a restart) and return `{ wait: { signal: true, until } }`; `resolveWait(event, { runId, nodeId, visit, flow, permissions, data })` returns `{ port, output }` to resume (any port) or nothing to keep waiting. A resolved wait deletes all rows of the visit; a throwing `resolveWait` keeps its row and the delivery is redone; past `until` the step leaves by port `timeout`. YAML writes extra ports as `on_<port>`. `failEventWaits(flowId, stepType, error, filter?)` on the shared service `flows` ends all of a flow's parked waits.
- **Trigger type**: a step type with `group: 'trigger'` and `eventTrigger: { events(config), maxHops?, matches?(event, config, flow), accept(event, config, flow) }`; the name may be `trigger.<name>`. Order: `matches` (sync, cheap prefilter), the event-permission check, depth (`maxHops`, default 8), admission (overlap, queue, rate), then `accept`, which answers `{ input }`, nothing (no run) or `{ refused: { code, message } }`. A throwing `accept` starts nothing for that flow, never fails the batch and is kept as `lastTriggerError`; a store failure still fails the delivery. Plugin triggers are listed in `GET /events/subscribers`; YAML writes the settings flat under `trigger:`.
- **`checkConfig(config)`** on a step type returns `[{ field, message }]` for the values as written; they become `invalid_field` on the node (skip templated values).
- **Guards**: share `flows.guards:<pluginId>` (an object or a function) with `canSeeRunData(caller, flow)` (false hides run data everywhere and the answers say `dataHidden: true`; `flows:admin` does not bypass), `restrictsRunData(flow)`, `canPublish(caller, flow, definition?)` (a `{ message }` refuses with 403 `forbidden`; asked on publish, enable, a draft run, a debug run, a run with mocks or overrides, a numbered version other than the published one and a replay with changes) and `validate(flow, definition)` (warnings). The system caller is never guarded. Python: `FlowGuards` with `can_see_run_data`, `restricts_run_data`, `can_publish`, `validate`; .NET: `IFlowGuards` in DI.
- **Flow identity**: the engine gives every step's caller `flow: { id, name, runId, hops, correlationId }` (`userId: 'flow:<name>'`), so a command or MCP tool run by a step can act as the flow. Only the engine can make it: `markFlowCaller` and `isFlowCaller` in the abstractions (Python `mark_flow_caller`, `is_flow_caller`; .NET `CliPrincipal.Flow`); an object from a request or a copy is an ordinary account. `ctx.idempotencyKey` is `<runId>:<nodeId>:<visit>`.
- **My work**: with a shared service `tasks`, flows registers the provider `flows` (kind `approval`, `invalidateOn` the flow task events) and answers `flowNames(ids)` and `ready()`.

## API

Prefix `/api/v1/qcli/flows`. Lists take `page` (from 1) and `size` (1 to 100, default 20) and answer `{ items, total }`. Errors are `{ "error": "<code>", "message": "...", "field"?: "..." }`, with `issues` for an invalid definition.

| Method and path | Permission | Notes |
|---|---|---|
| `GET /` | `flows:read` | `q`, `enabled`, `origin` |
| `POST /` | `flows:edit` | `{ name, title?, description?, definition? }`; 409 `name_taken` |
| `GET /{id}` | `flows:read` | by id or name; the draft `definition`, `draftRevision`, `issues`, `canRun` |
| `PUT /{id}` | `flows:edit` | `{ title?, description?, definition?, expectedRevision }`; 409 `conflict`, `code_flow` |
| `DELETE /{id}` | `flows:edit` | 409 `has_active_runs` unless `?force=true` |
| `POST /{id}/duplicate` | `flows:edit` | `{ name, title? }` |
| `POST /{id}/validate` | `flows:read` | `{ valid, issues }` |
| `POST /{id}/publish` | `flows:publish` | `{ note? }` → `{ version }`; 400 `invalid_definition`, `nothing_to_publish`; 403 `permission_escalation` |
| `POST /{id}/enable`, `/disable` | `flows:publish` | 400 `not_published` |
| `GET /{id}/versions[/{n}]`, `POST /{id}/versions/{n}/restore` | read, `flows:edit` | restore copies a version into the draft |
| `POST /{id}/run` | `flows:run` | `{ input?, version?: number \| 'draft' }` → 202 `{ runId }`; 400 `not_published`, `invalid_input`; 409 `flow_busy`; `'draft'` also needs `flows:edit` |
| `GET /stats` | `flows:read` | `range` `1h`, `24h` (default), `7d`; 400 `invalid_field` otherwise; see The Flows overview |
| `GET /runs`, `GET /runs/{id}`, `GET /runs/{id}/steps` | `flows:read` | `flow` (id or name; a value that matches no flow is read as an id), `status`, `from`, `to` |
| `POST /runs/{id}/cancel`, `/retry` | `flows:run` | 400 `not_cancellable`, `not_retryable` |
| `GET /steps`, `GET /schema` | `flows:read` | step catalog, JSON Schema (both with an `ETag`) |
| `POST /yaml/check`, `POST /yaml`, `POST /import` | read, read, `flows:edit` | see Write a flow in YAML |
| `GET /sources`, `POST /sources/{id}/reload` | `flows:admin` | |
| `/tasks`, `/actions` | `flows:tasks`, see People and tasks, Custom actions | |
| `GET /{id}/webhook`, `POST /{id}/webhook/rotate` | `flows:edit` | `{ token, path, url, signed }` |

A first flow with curl:

```bash
BASE=http://localhost:8047/api/v1/qcli/flows
curl -s -X POST $BASE -H 'content-type: application/json' -d '{
  "name": "hello", "title": "Say hello",
  "definition": { "schema": 1,
    "nodes": [
      { "id": "trigger", "type": "trigger.manual", "config": {} },
      { "id": "greeting", "type": "control.set", "config": { "values": { "text": "Hello, {{ coalesce(trigger.input.name, '"'"'world'"'"') }}!" } } },
      { "id": "done", "type": "control.end", "config": { "output": { "greeting": "{{ vars.text }}" } } } ],
    "edges": [
      { "id": "e1", "from": "trigger", "to": "greeting", "port": "out" },
      { "id": "e2", "from": "greeting", "to": "done", "port": "out" } ] } }'
curl -s -X POST $BASE/hello/publish -H 'content-type: application/json' -d '{}'
curl -s -X POST $BASE/hello/run -H 'content-type: application/json' -d '{"input":{"name":"Ana"}}'   # { "runId": "..." }
curl -s $BASE/runs/<runId>                             # status, output, state
```

Terminal (`flows`, every command takes `--json`):

```text
flows list [--q text] [--enabled true|false] [--skip n] [--take n]
flows show <name> [--yaml] | flows validate <name> | flows steps
flows check --definition '<yaml>' | flows export <name> | flows import --definition '<yaml|json>' [--overwrite]
flows publish <name> [--note text] | flows enable <name> | flows disable <name>
flows duplicate <name> --as <new-name> | flows delete <name> --yes [--force]
flows run <name> [--input '<json>'] [--draft] [--wait]
flows runs [--flow name] [--status s] | flows runs show|cancel|retry <id> | flows runs prune --older 30d --yes
flows stats [--range 1h|24h|7d]
```

MCP (when enabled): `flows_list`, `flows_get`, `flows_steps`, `flows_validate`, `flows_save_draft` (a `definition` object or `yaml`), `flows_publish`, `flows_set_enabled`, `flows_run` (`wait: true` waits up to 60 seconds), `flows_runs`, `flows_stats` (`range`; null is 24h), `flows_run_get`, `flows_run_retry`, `flows_run_cancel`, `flows_schema`, `flows_check_yaml`, `flows_import`, `flows_export`, `flows_sources`, `flows_tasks`, `flows_task_get`, `flows_task_complete` and the action tools (`flows_actions_list`, `flows_action_get`, `flows_action_save`, `flows_action_delete`, `flows_action_test`). There is no flow delete tool.

## Permissions

| Permission | Allows |
|---|---|
| `flows:read` | see flows, versions, runs, the step catalog; reach the API |
| `flows:edit` | create, edit, duplicate, restore, delete, import |
| `flows:publish` | publish, enable, disable |
| `flows:run` | run, cancel, retry |
| `flows:tasks` | see and work on tasks for people |
| `flows:cache` | a flow may delete cache entries (`cache.invalidate`): the flow lists it and its publisher holds it |
| `flows:admin` | definition sources, pruning, every task (reassign, cancel) |
| `jobs:read`, `jobs:edit`, `jobs:manage` | jobs: see; create, edit, delete runtime jobs; start, stop, test |

The API gate needs `flows:read`; the service checks the finer permission per action, so a `flows:run`-only token can run but not edit. A flow runs as `flow:<name>` with exactly its `permissions` list; each step type has `requiredPermissions` (`commands:execute`, `http:request`, `events:publish`, `messaging:send`, `jobs:manage`, ...) that the list must hold, else `permission_denied`. `jobs:edit` is new: a group or token that had `jobs:manage` does not gain it by itself, so existing installations must grant it to whoever creates or edits runtime jobs. A server without sign-in treats every caller as trusted.

## The Flows overview

`GET /api/v1/qcli/flows/stats?range=1h|24h|7d` (`flows:read`; no or empty `range` is `24h`; another value or a repeated one is 400 `invalid_field` on `range`; the permission is checked first) answers "are the flows healthy"; the Console shows it at `/x/flows/overview` (button **Overview** on the list; range in the URL), `flows stats [--range] [--json]` prints it, the MCP tool `flows_stats` returns it. Computed from the stored runs when asked (same on every copy and after a restart, no sampler), kept 10 seconds per range in the server's cache (`flows:stats:<range>`, tag `flows:stats`), so `to` and the buckets are those of the kept answer.

- **Window:** `to` is now rounded up to the next bucket boundary in UTC (the boundary after it when now is on one), `from` is `to` minus the range; `bucketSeconds` is 60 for `1h` (60 buckets) and 3600 for `24h` (24) and `7d` (168).
- **Fields:** `flows { total, enabled }`; `now { running, waiting, queued, waitingSince }` (at this moment, not limited by the range; `waitingSince` the oldest wait, `null` when none); `runs { total, completed, failed, timedOut, cancelled, active }` (runs **created** in `[from, to)` by their status now; `active` = queued, running, waiting; debug runs count); `durationMs { avg, p95, max, sample }`; dense `buckets [{ at, started, completed, failed }]` oldest first (a run is in the bucket of its `createdAt`; `failed` = failed and timed out); `topFlows` (at most 10, most runs, then name, then id: `runs`, `failed`, `avgMs`, `lastRunAt`); `failing` (at most 10 flows with a failed or timed-out run: `failed`, `lastFailedAt`, `lastError`).
- **Duration** is `completedAt - startedAt` over the finished runs created in the range that have both, the 5,000 most recently completed at most (`sample`); a run that waited counts its wait. `avg` rounds half up, `p95` is element `ceil(0.95 n) - 1` of the ascending list, a negative duration is 0; all three are `null` for an empty sample.
- A flow appears once per list, under the name stored on its latest run in the range (a deleted flow keeps it). `stats` is a reserved flow name (with `runs`, `tasks`, `actions`): it cannot be created or renamed to; `GET /flows/runs?flow=` with a value that matches no flow is read as a flow id, not a 404.
- **Console:** tiles Enabled flows, Running now, Waiting now (oldest since), Runs, Failed (share of finished runs), Duration (average, p95), Open tasks (`flows:tasks`); chart of started, completed and failed; tables Most active flows, Failing flows, Waiting longest (five runs). It reloads 30 s after the last answer, on `flow:*` events at most once per 10 s, never overlapping, backing off after errors, paused in a hidden tab; "Updated" is the time the answer was received.

## Flows and the cache

- **Step cache.** `action.http` (method GET, written or left out; another method is `invalid_field` on `cache`) and `action.command` take `cache: { key, ttlSeconds }` (YAML `cache:` with `key:` and `ttl_seconds:`; `ttlSeconds` 1 to 86,400; `key` a template evaluated per run). A hit skips the call: the output is the stored one plus `cached: true`, the debug trace says "from cache" and the Console marks the step "From cache" (needs `cached: true` and the `cache` option). Only a successful result is stored; never a failure, an absent or null output, a result over 256 KB, or anything from a debug run (a debug run reads a hit, stores nothing). Nothing is cached without the server's cache service.
- **Entry key:** namespace `flows.steps`, `<flowId>:<version>:<nodeId>:<hex HMAC-SHA-256(key, rendered key + NUL + request digest)>`, tag `flow:<flowId>`; `version` is the version the run executes (0 for a draft); the request digest is the SHA-256 of the canonical JSON of what the step is about to do after templates and secrets are resolved (`action.http`: method, URL, header names lower-cased and sorted, header values, body; `action.command`: command, args, input), so another URL, a rotated secret, an edited draft or another version never reads another request's result. The HMAC key is one random 32-byte value in the private namespace `flows.steps-key` (no expiry; copies on a shared store share it; no route shows it); when lost a new one is made and old results are never hit again and expire by TTL.
- **Dropped** when the TTL ends, a new version is published, the flow is disabled or deleted (tag `flow:<flowId>`, on every copy), a `cache.invalidate` step names it, or someone clears it on the Cache tab.
- **Private:** `flows.steps` is a private namespace: the Cache tab, `GET /cache/entry`, `cache get` and MCP show key, size, expiry and tags, never the value. The value is stored as the step produced it (a masked value would break the steps that use it); with a Redis store it is at rest there like any cached answer, so keep that Redis private.
- **`cache.invalidate`** (`invalidate_cache`): `namespace` (written out, never a template) `flows.steps` or one of the plugin setting `cacheNamespaces` (a list, empty by default); `tags` and/or `keys`, at most 50 each, as the namespace's plugin wrote them, without the namespace; answers `{ namespace, deleted }`. The flow must list `flows:cache` and whoever publishes it must hold it. A namespace that is not allowed is `invalid_field` on `namespace` when saved and `namespace_not_allowed` if a setting change makes it so later. There are no steps that read or write the cache, and no trigger on cache events.

```yaml
steps:
  - id: rates
    type: http
    url: "https://api.example.com/rates?base={{ trigger.input.currency }}"
    cache:
      key: "rates:{{ trigger.input.currency }}"
      ttl_seconds: 600
  - id: drop_prices        # needs flows:cache in the flow's permissions, and "shop" in cacheNamespaces
    type: invalidate_cache
    namespace: shop
    tags: [prices]
```

## Trace and debug a flow run

A run says what it waits for, and a debug run records a trace of every step, pauses before steps and can skip a step with a mock.

- **Why a run waits:** `GET /flows/runs/{id}` and each item of `GET /flows/runs` carry `waitingFor` while the run is `queued` or `waiting`: `{ kind, nodeId?, since, until?, ref?, detail? }`, `kind` one of `task`, `event`, `timer`, `retry`, `subflow`, `debugger`, `queue` (the flow has `max_concurrent_runs` active runs), `worker` (queued for over 10 seconds for no other reason). `GET /runs` filters with `waitingFor=<kinds>`, `waitingOver=<duration>`, `debug=true|false` and sorts the longest wait first with `sort=waiting`.
- **Debug run:** `POST /flows/{id}/run` with `debug: true` (needs `flows:edit` and `flows:run`) records a `trace` on each step row: `evaluations` (each template or expression with its value, at most 50), `vars`, `decision` (`if`, `switch`, loop turn, task outcome), `mocked` and `events` (started, retry scheduled, parked, resumed, timed out, aborted, mocked). Secrets are masked; a trace is cut at 64 KB. An ordinary run records none.
- **Pause and step:** the start also takes `pause` (`first` or `each`), `breakpoints` (step ids) and `fromRun` (the input and trigger data of another run, also for ordinary runs). A paused run is `waiting` with `waitingFor.kind = "debugger"` and nothing of the step has run. `POST /flows/runs/{id}/debug` with `{ action: "step" | "continue" | "stop", breakpoints?, mocks? }` answers it (409 `not_paused`, 409 `not_debug`). The pause survives restarts and works across copies; after one hour the run is cancelled with `debug_timeout`.
- **Mocks:** `mocks: { "<step>": { "port": "out", "output": {} } }` skips a step and ends it by that port with that output. An unknown step or port is 400 `invalid_request`; a trigger, `end` and `fail` cannot be mocked.

```bash
flows run debug-me --debug --pause first --input '{"amount": 1500}'
flows run debug <run id> step
flows run trace <run id> [--step <id>]
flows run debug <run id> continue
flows run debug-me --debug --break big --mock 'quote=out:{"fee":0}'
flows run debug-me --from-run <run id>
flows runs --waiting-for event --waiting-over 1h
```

MCP: `flows_run_explain` says why a run failed or where it is stuck; `flows_run_get` returns the run with its first 100 steps. The Console builder has a **Debug** button (Step, Continue, Stop, Restart, breakpoints, a panel with the run's variables and each step's input, output and trace). The example `debug-me` is in the Node demo.

## Rules that keep a flow inside its author's permissions

A flow, an action or a job can never do more than the person who saved it, and values never turn into code.

- **Drafts and runners:** running a draft needs every permission the draft declares (403 `permission_escalation`), as publishing does. Runners are those of the latest published version; a retry checks them (403 `not_runner`). A flow named by a template cannot be checked when saved, so at run time it starts only a flow that names no runners.
- **Custom actions** have their own `permissions` list (default none). Inside the action a permission is held only when the flow or job and the action both hold it; creating or updating an action needs every permission it lists.
- **Secrets:** `secrets.NAME` is read only as a bare reference alone inside `{{ }}` (`secret_expression` otherwise) and only by steps that send a value out (`http`, `command`, `messaging.send`, `databases.query`, a custom action's `run`, the HTTP and command kinds of runtime jobs; `secret_not_allowed` elsewhere). A webhook's `secret` is exactly `{{ secrets.NAME }}` (`secret_literal`).
- **Commands:** the line is split into words before values go in; a word that is one value and renders to text starting with `-` fails with `config_error` ("a value cannot be a flag").
- **SQL:** the `sql` of `databases.query` is never a template (`sql_template`); use `@name` and `parameters`.
- **Events:** a flow or job starts only from an event whose declaration allows triggers (`triggers: false` and single-user types never) and whose audience permission the flow holds (`event_not_triggerable`, `event_permission`). `wait_for_event` names one exact type. `events publish` and `publish_event` cannot publish another plugin's type unless it is `publishable` (`reserved_event_type`).
- **Sources:** one bad definition file never stops the plugin: the other files load, the faulty file keeps its last good flows, and the fault is reported (source `error` and `faults`, an attention item, notification `flows:source:<id>`, event `flow:source-error`).
