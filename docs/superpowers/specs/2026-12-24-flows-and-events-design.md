# Flows, events and jobs defined at runtime: design and build contract

Date: 2026-12-24. Servers at 1.0.0-beta.54, Console 1.0.0-beta.45 (no version bump in the feature branches; the
release bumps all packages together). Issues: flows and events cli-server-node#103 (reference), cli-server-python#108,
cli-server-dotnet#128; jobs defined at runtime cli-server-node#118, cli-server-python#122, cli-server-dotnet#142;
roadmap qodalis-console#82. Plan: `docs/superpowers/plans/2026-12-24-flows-and-events.md`.

Status: build contract. Node is the reference; Python and .NET follow the Node code and the shared vectors
(section 21). One feature branch per repo, `feature/flows`.

Decisions (2026-12-24, the user): flows on **all three servers**; flows are **dynamic** (any kind of action,
conditions, nothing fixed in code); flows can be **defined in files** and the Console shows a **code view** next to
the visual builder, in the manner of RateBell's bots (YAML, the server owns the format); every **demo ships
examples** and the feature is **documented**; **jobs defined at runtime** (#118) are part of this work because they
share its pieces. Taken as recommended: flows is a plugin, not core; an own small expression language instead of
JSONata; `@xyflow/react` for the canvas; a run uses the permissions listed in its definition; the durable event
transport comes after flows.

## 1. Intent

Let an administrator automate a server without writing code or redeploying: "when this happens, or at this time, do
these things, depending on that". A flow is a small graph: one trigger, then steps that run commands, call HTTP
APIs, publish events, notify, wait, and branch on conditions. Flows are written in the Console's visual builder, as
YAML in the Console's code view, as YAML files next to the app, or in code. A job defined at runtime is the simple
case: one action on a schedule.

- **Installable like every plugin.** Flows is the server plugin `flows` with its Console page. A server without it
  has no Flows page, no `flows` commands and no `/flows` routes. Only three small things go into the core of each
  server, because other plugins need them too: the event envelope, the event catalog, and a way for a plugin to
  run a command as a given caller (section 3).
- **Dynamic.** The list of step types is a registry any plugin adds to. The Console builds its palette, its
  settings forms and its completion from what the server answers at that moment (sections 7 and 13).
- **Durable.** A run survives a restart: its state and step history are rows; waits and retries are due times in
  those rows (section 9).

### Releases

| Release | Content |
|---|---|
| **R1 (this contract)** | Core: event envelope, event catalog, command access for plugins, shared actions. Flows plugin: definitions, versions, YAML, definition sources (code, files, directory, packages), engine, triggers manual / event / schedule, built-in steps, plugin steps (`messaging.send`, `jobs.trigger`), runs, commands, MCP tools. Jobs plugin: jobs defined at runtime of kind command, HTTP and flow. Console: flows module, runtime jobs in the jobs module, `SchemaForm` and `CodeEditor` in the kit. Demo examples and documentation. |
| R2 (own contract) | Parallel split and join, loop over a list, wait for an event with correlation and timeout, subflow, webhook trigger, approval step, more plugin steps, templates, `url` and `configuration` definition sources, version diff, compensation, script jobs and the "Run script" step on one sandbox, one-off jobs, job input parameters, process jobs. |
| R3 (own contract) | `ICliEventTransport` (memory, database), consumer groups, dead letters, replay, outbox helper, CloudEvents on the wire, the Events page, `events tail`, `events:admin`. |
| R4 (own contract) | RabbitMQ transport packages. |

Everything below is R1. R1's run state already holds a list of tokens and typed ports, so R2 adds step types
without migrating flows.

## 2. Packaging

| | Server plugin | Store | Console page |
|---|---|---|---|
| Node | `@qodalis/cli-server-plugin-flows` (`plugins/flows`) | memory and SQL in the package (databases plugin) | `@qodalis/console-module-flows`, copied by `copy-console` |
| Python | `qodalis-cli-server-plugin-flows` (`plugins/flows`, module `qodalis_cli_flows`) | memory and SQL in the package | same module |
| .NET | `Qodalis.Cli.Plugin.Flows` (`plugins/flows`) | in-memory in the package; `Qodalis.Cli.Plugin.Flows.EfCore` (`plugins/flows-efcore`: sqlite, postgres, mssql) | same module |

Plugin id `flows`, order 60 (after messaging 55), `optional: jobs, databases, messaging`, `provides: ['flows']`.

Settings (shown in the Console, `sync:plugin-config` writes them into the manifest):

| Setting | Type | Default | Meaning |
|---|---|---|---|
| `database` | connection name | empty | Empty: the memory store, and the attention item "Flows are kept in memory and are lost on restart". |
| `definitionFiles` | list of patterns | empty | Section 12. |
| `definitionDirectory` | path | empty | Section 12. |
| `definitionMode` | `code` \| `seed` | `code` | For the two settings above. |
| `httpAllowedHosts` | list of host names | empty | Empty: any public host. Entries may start with `*.`. |
| `maxRunSeconds` | integer | 86400 | A run older than this ends `timed_out`. 1 to 31536000. |
| `runRetentionDays` | integer | 30 | Finished runs older than this are pruned once a day. 1 to 3650. |
| `workerIntervalMs` | integer | 2000 | Section 9. 200 to 60000. |
| `maxParallelRuns` | integer | 10 | Runs one instance advances at a time (section 9a). 1 to 100. |

Jobs defined at runtime live in the existing jobs plugin (section 17), which gains the settings `database`,
`definitionFiles`, `definitionDirectory` and `httpAllowedHosts` with the same meaning; it has no `definitionMode`:
a job from a file is always read-only.

## 3. Core prerequisites (each server)

### 3.1 Event envelope (additive)

`CliEvent` gains `id` (UUID v4), `source` (a plugin id; `core` when not given), `correlationId?`, `causationId?`
and `hops` (integer, default 0). Publishing takes them as options:

- Node: `publish(type, data?, audience?, options?: CliEventPublishOptions)` with
  `CliEventPublishOptions { id?, source?, correlationId?, causationId?, hops? }`.
- Python: `publish(type, data=None, audience=None, *, options: CliEventPublishOptions | None = None)`.
- .NET: the overload `PublishAsync(type, data, audience, CliEventPublishOptions? options, ct)`.

The flat WebSocket message (`{ ...data, type, timestamp }`) does **not** change: envelope fields are not added to
it, because `data` fields such as `id` would collide. Subscribers in the process see the full envelope. The bus reference a plugin receives
stamps the plugin's id as `source` when the publisher gives none, so plugins need no change to be identified.

### 3.2 Event catalog

A plugin declares the events it publishes: `CliEventDeclaration { type, description, group, permission?, schema?,
sample? }` (`schema`: JSON Schema of `data`; `sample`: an example `data`). Node `MountablePlugin.events`, Python the
result attribute `events`, .NET `CliBuilder.AddEventsOnce(source, e => e.Add(...))`. The core declares its own.
Declaring one type from two sources is a mount error naming both. The catalog is the plugin service
`events.catalog` (`add`, `all`, `find`).

- `GET /api/v1/qcli/events/catalog` (permission `events:read`; `page`, `size`, `q` matching type and description)
  answers `{ items: [{ type, description, group, source, permission?, schema?, sample? }], total }`, sorted by type.
- Core command processor `events`: `events catalog [--q] [--page] [--size]`, `events publish <type> [--data <json>]`
  (permission `events:publish`; the event's source is `manual`, so a hand-published event can be told from a real
  one; audience everyone unless the catalog entry has a
  `permission`, then that permission).
- New core permissions, group "Events": `events:read`, `events:publish`.
- Every existing plugin declares the events of its README table. `reports.schedules.changed` and `session-kicked`
  stay undeclared (internal).

### 3.3 Commands for plugins

The plugin service `commands.executor`, present before any plugin mounts:

```ts
interface CliPluginCommandExecutor {
    execute(rawCommand: string, caller: CliCaller, signal?: AbortSignal): Promise<CliStructuredResponse>;
    requiredPermissions(rawCommand: string): string[];   // commands:execute + the chain's requiredPermissions
    text(response: CliStructuredResponse): string;       // the plain text the MCP command tools return
}
function missingPermissions(required: string[], granted: string[]): string[];   // the server's matcher: trailing *, aliases
```

`execute` parses the raw command as the MCP commands provider does, answers exit code 1 with the text
`permission_denied: <missing permissions, comma separated>` without running anything when the caller lacks a
permission, and otherwise runs the command with the caller as the ambient caller (Node `runAsCliCaller`, Python
`executing_as`, .NET the new `CliCallerScope`, an `AsyncLocal` that `GetCliPrincipal()` falls back to when there is
no `HttpContext`; a request's principal wins over an outer scope). An unknown command answers exit code 1.

A raw command line is parsed by the command's own parameters: the leading words that name sub-commands are the
chain; a flag declared as boolean never takes the next word (`--flag=false` sets it explicitly); a flag of another
declared type takes the next word (a negative number included); an undeclared flag takes the next word unless that
is a flag, else it is true; `--` ends the flags; quoted words stay one word; everything else is positional.

### 3.4 Shared actions and guarded HTTP

The SSRF-guarded HTTP client moves from the messaging plugin into each server's abstractions (messaging re-exports
it). Two actions live in the abstractions and are used by the flow steps and by runtime jobs:

- **Command action** `{ commands: string[], continueOnError?: boolean }` → `{ exitCode, outputs, text }`. Runs the
  commands in order through `commands.executor` as the caller; stops at the first non-zero exit code unless
  `continueOnError`; `exitCode` is the first non-zero one (0 when all passed), `outputs` and `text` are those of all
  commands that ran (the outputs as one flat list), texts joined with a newline.
- **HTTP action** `{ method?, url, headers?, body?, expectStatus?, allowedHosts?, idempotencyKey?, timeoutMs }` →
  `{ status, headers, body, truncated? }`.
  - `method` default `GET`. `body`: a string is sent as is; any other value is sent as JSON with
    `Content-Type: application/json` unless the headers set one. A missing or null body sends none.
  - Only `http:` and `https:`; every resolved address is checked (no loopback, private, link-local addresses);
    redirects are not followed; `allowedHosts` (when not empty) must match the host. A refusal is the error
    `http_blocked`. `allowedHosts` compares host names only (no port), ignoring case; `*.example.com` matches
    any sub-domain and not `example.com` itself.
  - `idempotencyKey` is sent as the header `Idempotency-Key`.
  - `expectStatus`: a list of codes or classes, default `["2xx"]`. The schema declares its items as strings
    (`"200"`, `"2xx"`); a number is accepted and treated as its text. Another status is the error
    `http_status` (message `HTTP <status>`); the answer is still in the error's `output`.
  - Answer `headers` have lower-case names. `body`: parsed JSON when the content type is JSON and it parses, else
    text. At most 256 KB are read; beyond that `truncated: true` and `body` is the text read so far.
  - A network failure or timeout is the error `http_error`.

## 4. Flow definition

A flow is a record (`id` UUID, `name`, `title`, `description`, `enabled`, origin fields) with a draft definition and
published versions. The definition (schema 1):

```json
{
  "schema": 1,
  "nodes": [
    { "id": "trigger", "type": "trigger.event", "name": "Order created",
      "config": { "event": "store:order.created", "filter": "data.total > 100" }, "position": { "x": 0, "y": 0 } },
    { "id": "tell", "type": "action.command", "config": { "command": "echo {{ trigger.data.id }}" },
      "policy": { "retries": 2, "retryDelay": "30s", "retryStrategy": "exponential", "timeout": "1m", "onError": "fail" } }
  ],
  "edges": [ { "id": "e1", "from": "trigger", "to": "tell", "port": "out" } ],
  "variables": { "region": "eu" },
  "permissions": ["commands:execute"],
  "limits": { "maxConcurrentRuns": 10, "overlap": "queue" }
}
```

- `name` of a flow: `^[a-z][a-z0-9-]{0,59}$`, unique, and not one of the route words `steps`, `runs`, `schema`,
  `yaml`, `import`, `sources`, `actions`, `tasks`, `hooks`, `validate` (one list, used by the service and by the
  YAML reader alike). Node `id`: `^[a-z][a-z0-9_]{0,39}$`, unique in the flow.
- **Exactly one trigger node**, and its id is `trigger`. No other node may have that id.
- `name` on a node is its display name (optional, at most 80 characters). `position` is optional.
- An edge leaves `from` through `port` and enters `to`. At most one edge per (`from`, `port`). No edge enters the
  trigger. A port without an edge ends the token there (and the run, section 9).
- Ports of a node: those of its type (section 7). Every node that is not a trigger, `control.end` or `control.fail`
  also has the port `error`.
- `policy` (not on triggers): `retries` 0 to 10 (default 0); `retryDelay` a duration (default `30s`);
  `retryStrategy` `fixed` | `linear` | `exponential` (default `fixed`); `timeout` a duration (default `5m`, for
  `action.http` `30s`; `1s` to `1h`); `retryDelay` is `1s` to `1h`; `onError` `fail` | `continue` | `branch` (default: `branch` when an edge
  leaves the `error` port, else `fail`).
- Durations: `<number><unit>` with units `ms`, `s`, `m`, `h`, `d` (`90s`, `5m`, `1.5h`).
- `variables`: a JSON object, the initial `vars`. `permissions`: permission names from the catalog (section 10).
- `limits.maxConcurrentRuns` 1 to 100 (default 10); `limits.overlap` `queue` (default) | `skip`;
  `limits.maxQueued` 1 to 100,000 (default 1000; section 9a).
- Size limits: 200 nodes, 400 edges, 256 KB as JSON.

**Canonical form.** The server stores definitions in canonical form and canonicalizes on every save: the trigger
node first, the other nodes in the order given; edges ordered by the position of their `from` node, then by the
order of that node's ports (`out`, `true`, `false`, the `case:` ports in the order of `cases`, `default`, `error`),
with ids `e1`, `e2`, … in that order; defaults are not written (`policy` members equal to their default, an empty
`policy`, `variables` `{}`, `limits` equal to the defaults, `permissions` `[]` stay out; a node's `name` and
`position` are left out when absent, while `config` and `edges` are always there, `{}` and `[]` when empty; a config's own values are kept as written,
defaults included). Definitions are compared
structurally: the order of an object's keys is not part of the contract.

### Validation

`validateDefinition` answers issues `{ nodeId?, edgeId?, field?, code, message, severity }`. Issues are compared as
a set (their order is not part of the contract). A definition is valid when it has no issue of severity `error`.

- `field` is the config key at fault (a dotted path below the top level: `values.text`, `headers.Accept`), or
  `policy.retries`, `policy.retryDelay`, `policy.retryStrategy`, `policy.timeout`, `policy.onError` for the
  policy. Issues about the flow itself have no `nodeId` and the field `permissions`, `variables`,
  `limits.maxConcurrentRuns`, `limits.overlap` or `limits.maxQueued`.
- "Trigger" in the rules means a node whose type's group is `trigger`. No edge enters such a node. Reachability
  starts at the first trigger in node order; other triggers are reported as `many_triggers` and never as
  `unreachable`.
- When two nodes share an id, the second is reported (`duplicate_id`) and every other check uses the first.
- A node gets at most one `missing_permission` issue, whose message names every permission it lacks.
- `control.wait` with neither `duration` nor `until` is `missing_field` on `duration`; with both, `invalid_field` on
  `until`. An unclosed `{{` is `invalid_expression`.
- Cycles: a node with an edge to itself is a cycle; edges from `error` ports count; an edge to or from an unknown
  node is ignored.
- A definition over a size limit gets `too_large` and nothing else (the other checks do not run).
- Also `invalid_field`: a `policy` on a trigger (field `policy`); a literal `control.wait` duration over 30 days; a
  node `name` that is not text or is over 80 characters (field `name`); `permissions`, `variables` or `limits` of the
  wrong type. Each unknown permission is its own `unknown_permission` issue.
- A config string that holds a `{{ }}` is not checked for its format (cron, duration, time zone) here; it is
  checked after rendering, when the step runs. The `inputSchema` of a manual trigger is not validated as a schema.
- A cycle is reported once per group of nodes that reach each other without passing a wait.

| Code | Severity | When |
|---|---|---|
| `no_trigger` | error | no node whose type's group is `trigger` |
| `many_triggers` | error | more than one (reported on each extra one) |
| `invalid_id` | error | a node id not matching the pattern, or a trigger whose id is not `trigger`, or another node named `trigger` |
| `duplicate_id` | error | a node or edge id used twice (on the second) |
| `unknown_type` | error | a node type the registry does not have, or one that is not `available` |
| `unknown_node` | error | an edge whose `from` or `to` is not a node (`edgeId`) |
| `unknown_port` | error | an edge leaving a port its node does not have, a second edge from one port, or an edge into the trigger (`edgeId`) |
| `missing_field` | error | a required config field absent, null or an empty string (`field`) |
| `invalid_field` | error | a config or policy value of the wrong type, outside its enum or range, a bad duration, cron or time zone (`field`) |
| `invalid_expression` | error | a `format: expression` field or a `{{ }}` in any string that does not parse (`field`; the message carries the position) |
| `no_error_branch` | error | `policy.onError: branch` without an edge from the `error` port |
| `cycle_without_wait` | error | a cycle of edges that passes through no `control.wait` node (on the first node of the cycle in node order) |
| `unknown_permission` | error | a `permissions` entry the permission catalog does not have |
| `missing_permission` | error | a node whose type has `requiredPermissions` not covered by `permissions` (`field: permissions`); for `action.command` with a command that has no `{{ }}`, also the command's own permissions |
| `too_large` | error | over a size limit |
| `unreachable` | warning | a node no path from the trigger reaches |

## 5. Expressions

One language on the three servers, hand-written (recursive descent; no `eval`, no library), pinned by
`2026-12-24-flows-expression-vectors.json`. Evaluating never fails: only parsing does.

**Values:** null, boolean, number (IEEE 754 double), string, array, object.

**Key order.** Wherever this contract speaks of the stored order of an object's keys (compact JSON, `len`, the YAML
writer's free maps), it is ECMAScript's: keys that are canonical array indexes (`"0"`, `"7"`, `"200"`; not `"07"`,
not `"-1"`) first, in ascending numeric order, then the other keys in the order they were added. Python and .NET
sort that way when they write; nothing else depends on key order.

**Grammar** (precedence from lowest to highest):

```
expr     := or ( '?' expr ':' expr )?
or       := and ( '||' and )*
and      := equal ( '&&' equal )*
equal    := compare ( ( '==' | '!=' ) compare )*
compare  := add ( ( '<' | '<=' | '>' | '>=' ) add )*
add      := mul ( ( '+' | '-' ) mul )*
mul      := unary ( ( '*' | '/' | '%' ) unary )*
unary    := ( '!' | '-' ) unary | postfix
postfix  := primary ( '.' NAME | '[' expr ']' )*
primary  := NUMBER | STRING | 'true' | 'false' | 'null' | NAME '(' ( expr ( ',' expr )* )? ')' | NAME
          | '(' expr ')' | '[' ( expr ( ',' expr )* )? ']'
NAME     := [A-Za-z_][A-Za-z0-9_]*
NUMBER   := digits ( '.' digits )? ( [eE] [+-]? digits )?
STRING   := '…' or "…" with the escapes \\ \' \" \n \r \t \uXXXX
```

Whitespace (space, tab, carriage return, newline) between tokens is ignored. Tokens are read greedily (`3x` is the
number `3` then the name `x`, a syntax error at `x`; `1.` is an error after the dot). A number literal that is not
finite (`1e999`), an unknown escape (`\q`) or a short `\u` in a string are `expression_syntax` at the start of
that token.

**Semantics:**

- A `NAME` that is not a function call reads that key of the context; a missing key is null. `.name` and `[key]`
  read a member: of an object by string key (a key that is not a string is null), of an array by integer index (a
  number with a fraction, a negative or out-of-range index, or a key that is not a number, is null: `arr.length` is
  null), of a string nothing (null); a member of null or of any other value is null. Only the data's own keys
  exist: `__proto__`, `constructor`, `toString` and the like are missing keys unless the data has them.
- **Truthiness:** false, null, 0, NaN and the empty string are false; everything else is true (empty arrays and
  objects are true).
- `!x` is the negated truthiness. Unary `-x` is the negated number, null when `x` is not a number.
- `a || b`: `a` when it is truthy, else `b`. `a && b`: `a` when it is falsy, else `b`. Both short-circuit and
  answer the operand itself, as in JavaScript. `c ? a : b` picks by the truthiness of `c`.
- `==`, `!=`: no conversion. Values of different types are different; numbers compare by value; arrays and objects
  compare deeply (objects regardless of key order).
- `<`, `<=`, `>`, `>=`: two numbers compare by value; two strings compare by UTF-16 code units; any other pair
  answers false.
- `-`, `*`, `/`, `%` on two numbers; anything else is null. `/` and `%` by zero are null. `%` is the remainder with
  the sign of the dividend (JavaScript's). A result that is NaN or infinite is null.
- `+`: two numbers add; when either side is a string, both are turned into strings (below) and joined; anything
  else is null.
- **To string:** null → the empty string; booleans → `true` / `false`; numbers as JavaScript's `String(number)`
  (`1`, `0.1`, `1e+21`, `-0` → `0`); arrays and objects → compact JSON: no spaces, keys in their stored order,
  numbers as above, and in strings only `"`, `\` and the characters below U+0020 escaped (`\b`, `\f`, `\n`, `\r`,
  `\t`, the others as `\u00xx` in lower-case hexadecimal); every other character, non-ASCII and `<`, `>`, `&`, `'`,
  `/` included, is written as it is (lone surrogates are outside the contract).

**Functions** (a wrong number of arguments or an unknown function is a parse error):

| Function | Answer |
|---|---|
| `len(x)` | string: its number of Unicode code points; array: items; object: keys; else null |
| `contains(a, b)` | string `a`: the string `b` is a substring (the empty string always is); array: some item `== b`; object: has the string key `b`; anything else, a `b` that is not a string for a string or an object included, is false |
| `startsWith(s, p)`, `endsWith(s, p)` | two strings: the test; else false |
| `lower(s)`, `upper(s)` | a string: the invariant case mapping; else null. Characters whose mapping changes the length are outside the contract |
| `trim(s)` | a string without leading and trailing U+0009 to U+000D and U+0020; else null |
| `number(x)` | a number: itself; a string that, trimmed, matches `-?digits(.digits)?([eE][+-]?digits)?`: its value (null when it is not finite); true → 1, false → 0; else null |
| `string(x)` | the "to string" conversion |
| `bool(x)` | the truthiness |
| `coalesce(a, b, …)` | the first argument that is not null; else null (one argument or more) |
| `exists(x)` | `x` is not null |
| `now()` | the engine clock as `YYYY-MM-DDTHH:mm:ss.sssZ` |
| `json(x)` | compact JSON of `x` (null → `null`) |
| `parseJson(s)` | the parsed value of a JSON string (RFC 8259, white space around it allowed); null when it is not a string, does not parse, or holds a number that is not finite (`1e999`) |

**Errors:** `expression_syntax` and `expression_limit`, each with `position`: the 1-based index of the first
character of the offending token (length + 1 at the end of the input). An unknown function or a wrong number of
arguments points at the function's name; an unterminated string at its opening quote. Positions and the length
limit count UTF-16 code units.

**Limits** (`expression_limit`, position 1): an expression over 2000 characters; nesting deeper than 32, where the
depth grows by one for every open `(` or `[` (grouping, call, array literal, index), every prefix operator in a
chain (`!!x` is two) and every ternary inside a branch of another (the outermost ternary is not counted, so a
chain of 33 is depth 32). 32 levels are accepted, 33 are not. The length is checked first; the depth limit is
raised where it is reached, before any syntax error further on. A ternary inside a parenthesised group inside a
branch counts twice (the group and the ternary). Parsers
must not recurse for the left-associative operators, so `1+1+…` up to the length limit is fine.

**Templates.** A string with `{{ expr }}` placeholders. Each is replaced by its value turned into a string. A string
that is exactly one placeholder (nothing before or after) answers the value itself, keeping its type. `\{{` writes a
literal `{{`. The end of a placeholder is the first `}}` outside a string literal. An unclosed placeholder is
`expression_syntax` at its `{{`. A `}}` outside a placeholder is plain text. The limits apply to each placeholder's
expression; an error inside a placeholder has its position counted in the whole template, and an
`expression_limit` there points at the placeholder's `{{`.

**Context of a run:**

| Root | Content |
|---|---|
| `trigger` | `{ kind: 'manual', input, data: input, by: { userId, userName } }`, `{ kind: 'event', event, data, id, timestamp, source }` or `{ kind: 'schedule', scheduledAt }` |
| `steps` | `steps.<nodeId>.output` of every node that ran, and `steps.<nodeId>.error` (`{ code, message }`) when it failed; a failure that carries an output (the answer of an HTTP call with an unexpected status, the output of a command that exited non-zero) leaves it in `steps.<nodeId>.output` too, so an error branch can read it |
| `vars` | the flow's variables and what `control.set` wrote |
| `run` | `{ id, correlationId, hops, startedAt }` |
| `flow` | `{ id, name, version }` |
| `secrets` | section 10; only while a step's config is rendered |

The filter of an event trigger is evaluated on `{ event, data, id, timestamp, source }`.

**Rendering a step's config.** Before a step runs, every string anywhere in its `config` is rendered as a template,
except a field whose schema says `format: expression`, which is evaluated as one expression. Keys are not rendered.
After rendering, the config is checked against the step's schema again; a failure is the step error `config_error`.
In that check a `format: expression` field may hold any value (null and false are answers, not a missing field),
and a text field whose whole value is one placeholder takes the text of a number or boolean it rendered to.

## 6. Triggers

| Type | Config | Starts a run when |
|---|---|---|
| `trigger.manual` | `inputSchema?` (the schema subset of section 7; the input is checked against it, 400 `invalid_input` with `field`) | someone runs the flow (Console, `flows run`, API, MCP, a job of kind flow) |
| `trigger.event` | `event` (an exact type or `ns:*`), `filter?` (an expression) | a matching event is published and the filter is truthy |
| `trigger.schedule` | `cron` (5 fields: minute hour day-of-month month day-of-week; `*`, lists, ranges, steps; no `L`, `W`, `#`, `?`, names or seconds), `timeZone?` (IANA, default UTC) | the time comes; `available: false` without the jobs plugin |

- Automatic triggers act only for a flow that is **enabled** and has a published version. **A manual run is always
  possible** for a flow with a published version (and for the draft, section 11), whatever its trigger type and
  whether it is enabled; that is how an event or schedule flow is tested.
- **Event triggers.** The plugin subscribes to `*` once. For each event it starts a run of every enabled flow whose
  trigger matches. It never triggers on `flow:run-*` events of the same flow, and refuses an event whose `hops` is
  8 or more (audit entry `flows.trigger.refused`, no run). The run gets the event's `correlationId` (or a new one),
  `hops` of the event, and `dedupKey` `event:<flowId>:<eventId>`.
- **Schedule triggers.** One job `flows:<flowId>` on the shared `jobs.scheduler` (group `flows`, overlap skip), as
  reports does for its schedules; re-synced on `flow:published|enabled|disabled|deleted` and every 5 minutes. The
  run's `dedupKey` is `schedule:<flowId>:<scheduledAt to the minute>`, so two instances firing create one run.
- **Limits.** With `overlap: skip`, a start while `maxConcurrentRuns` runs are active is dropped (a manual run
  answers 409 `flow_busy`). With `queue`, the run is created `queued` and waits for a slot. The count is exact in
  one process and best effort across instances.

## 7. Steps

A step type is a registry entry:

```ts
interface FlowStepType {
    type: string; title: string; group: 'trigger' | 'control' | 'action' | string; icon?: string; description?: string;
    ports: string[] | ((config) => string[]);
    configSchema: object; outputSchema?: object; requiredPermissions?: string[];
    available?: () => boolean;
    inline?: boolean;            // pure: no side effect, may run again (section 9a)
    execute?(ctx: FlowStepContext): Promise<FlowStepResult>;
}
interface FlowStepContext { config; context; idempotencyKey: string; signal; caller: CliCaller; logger; now(): Date;
    flow: { id, name, version }; runId: string; nodeId: string; }
type FlowStepResult = { port: string; output?: unknown; vars?: object }
                    | { wait: { until: string } }
                    | { end: 'completed' | 'failed'; output?: unknown; error?: { code: string; message: string } };
```

A step fails by throwing `FlowStepError { code, message, output? }`; any other exception is `step_error`. Before a
step's config is rendered the engine checks the type's `requiredPermissions` against the flow's permissions
(`permission_denied`). A step context also carries `timeoutMs`, the node's policy timeout. A type whose dependency
is missing (no notifications service, no jobs plugin) is listed with `available: false` and `unavailableReason`.

**`configSchema`** is a JSON Schema subset: `type: object` with `properties` whose types are `string`, `number`,
`integer`, `boolean`, `array` (items `string`; a number in such a list is accepted and stays as written), `object`
(free JSON); `enum`, `required`, `default`, `title`,
`description`, `minimum`, `maximum`; and `format` on strings: `template` (the default for strings), `expression`,
`multiline`, `cron`, `duration`, `command`, `event-type`, `time-zone`, `permission`, `json`. The Console builds the
settings form from it; the YAML schema (section 8) and validation use it too.

**Built-in types:**

| Type | Ports | Config (required in bold) | Output |
|---|---|---|---|
| `control.set` | out | **`values`** (object: name → value, strings are templates) | the rendered values; they are merged into `vars` |
| `control.if` | true, false | **`condition`** (expression) | `{ result }` (boolean, by truthiness) |
| `control.switch` | `case:<key>` for each of `cases`, default | **`value`** (expression), **`cases`** (list of strings) | `{ matched }`: the case equal to the value's string form, else `default` |
| `control.wait` | out | `duration` or `until` (template giving an ISO time); exactly one | `{ resumedAt }` |
| `action.command` | out | **`command`** (`format: command`, a template) | `{ exitCode, outputs, text }`; a non-zero exit is the error `command_failed`; requires `commands:execute` |
| `action.http` | out | `method`, **`url`**, `headers` (object), `body`, `expectStatus` (list) | `{ status, headers, body, truncated? }`; requires `http:request` |
| `action.publishEvent` | out | **`event`** (`format: event-type`), `data` (object) | `{ id }`; requires `events:publish` |
| `action.notify` | out | `severity` (`info` default, `warning`, `error`), **`title`**, **`message`**, `link`, `requiredPermission` | `{ key }`; a system notification with the key `flows:<flowId>:<nodeId>`, kind `flows.notify` |
| `control.end` | none | `output` | the run completes with this output |
| `control.fail` | none | **`message`** | the run fails with `{ code: 'failed', message }` |

- `action.command` checks `commands.executor.requiredPermissions(command)` against the flow's permissions before
  running; a missing one is the error `permission_denied` and the command does not run.
- `action.http` uses the HTTP action with the plugin's `httpAllowedHosts`, the step's `idempotencyKey` and the
  policy's timeout.
- `action.publishEvent` publishes with source `flows`, `correlationId` the run's, `causationId` the trigger
  event's id (when there is one) and `hops` the run's hops + 1. The audience is the catalog entry's `permission`
  when the type is declared, else everyone.
- `control.wait` with a time in the past resumes at once. A wait is at most 30 days. `resumedAt` is the engine
  clock at the moment the run resumes (`YYYY-MM-DDTHH:mm:ss.sssZ`), not the time asked for.

**Step error codes:** `command_failed`, `permission_denied`, `http_blocked`, `http_status`, `http_error`,
`step_timeout`, `step_unavailable`, `config_error`, `step_error`.

### Plugin steps

The step contract is in each server's abstractions, so a plugin does not depend on the flows package. A plugin
shares its steps as the plugin service `flows.steps:<pluginId>` (a list, or a function returning one); .NET
`services.AddFlowStep<T>()`. Flows collects them when it mounts and again on `server:plugins-changed`.

- The host adds its own steps in code: Node `addStep(step)`, Python `add_step`, .NET `AddFlowStep<T>()`, with any
  prefix that is not reserved and is not an installed plugin's id (the demos use `demo.`).
- Type names are `<pluginId>.<name>` with `<name>` matching `^[a-z][a-zA-Z0-9_]{0,39}$`. The prefixes `trigger.`,
  `control.` and `action.` are reserved. A wrong name is a mount error naming the plugin.
- A step whose plugin is gone is listed with `available: false`; publishing a flow that uses it answers
  `unknown_type`; a run in flight fails that step with `step_unavailable`.
- `messaging.send` (messaging plugin): config `channel`, `to`, `subject`, `body`, `template`, `data`; output
  `{ messageId }`; requires `messaging:send`. `jobs.trigger` (jobs plugin): config `job` (id or name); output
  `{ runId }`; requires `jobs:manage`.

`GET /flows/steps` answers the catalog: `[{ type, title, group, icon?, description?, ports, configSchema,
outputSchema?, requiredPermissions, available, plugin }]` (`ports` of the default config; `control.switch` answers
`["default"]` and the Console adds the case ports itself).

## 7a. Custom actions (defined in the Console)

Where a step comes from, in one place:

1. **Built in** (`trigger.*`, `control.*`, `action.*`).
2. **A plugin's own** (`<pluginId>.<name>`): any plugin ships steps through the abstractions, with no dependency
   on the flows package (the step contract of this section's parent, shared as `flows.steps:<pluginId>`; .NET: an
   `IFlowStepProvider` in DI). `messaging.send` and `jobs.trigger` are made this way.
3. **The host's** (`addStep` on the builder), for an application's own code.
4. **A custom action** (`custom.<name>`), made by a person in the Console, the terminal or the API, without code.

**A custom action** is a stored definition that becomes a step type:

```yaml
name: create_ticket            # ^[a-z][a-z0-9_]{0,39}$, unique; the type is custom.create_ticket
title: Create a ticket
description: Opens a ticket in the help desk.
icon: "🎫"
group: Help desk               # palette group; default "Custom"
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
  type: http                   # command | http | flow: the kinds and fields of a runtime job (section 17)
  method: POST
  url: https://desk.example.com/api/tickets
  headers: { Authorization: "Bearer {{ secrets.desk }}" }
  body: { subject: "{{ input.subject }}", priority: "{{ input.priority }}" }
output: { id: "{{ result.body.id }}" }   # optional; default: the whole result
```

- **Inputs** become the step's settings (its `configSchema`): `string` and `text` (multiline) accept templates,
  `number`, `boolean`, `select` (with `options`), `json` (an object or list). At most 30 inputs.
- **`run`** is one of the three kinds of a runtime job and runs through the same shared actions. Every text in it is
  a template evaluated with `{ input, secrets, run, flow }`: `input` holds the step's rendered settings. A
  `flow` kind starts the named flow with `input` and, with `wait` (default true), ends with its result.
- **`output`** is an expression (`result.body.id`) or an object or list of templates, evaluated with `{ input, result }`; `result` is the action's output (`{ exitCode,
  outputs, text }`, `{ status, headers, body }`, or the flow run's `{ runId, status, output }`).
- **Identity and permissions.** A custom action has no identity of its own: it runs as the flow that uses it. Its
  step type requires `http:request` for the `http` kind and `flows:run` for the `flow` kind (a command is checked
  against the flow's permissions when it runs, as `action.command` is). Failures keep their codes (`http_status`,
  `command_failed`, …) and their output, so the error branch works as for the built-in actions.
- **Ports:** `out`; a failure follows the step's `on_error` like any action. A custom action is never `inline`.
- **Not versioned with the flow** in R1: a run uses the action as it is when the step runs. Deleting an action that
  a flow uses answers 409 `in_use` with the flows' names; with `force=true` it is deleted and the type becomes
  unavailable (`unknown_type` at publish, `step_unavailable` in a run).
- **Storage:** `QcliFlowActions` (Id, Name unique, Title, Group, DefinitionJson, Revision, CreatedAt, CreatedBy,
  UpdatedAt, UpdatedBy) in the flows store; the memory store keeps them in memory. The registry holds them as
  step types; a change moves the registry signature (so `/steps` and `/schema` change their ETag). Another
  instance of the server picks a change up within 30 seconds.
- **API** under `/api/v1/qcli/flows/actions`: `GET /` (`flows:read`; paged, `q`), `GET /{idOrName}`, `POST /`
  (`flows:edit`; `{ definition }` → 201), `PUT /{id}` (`{ definition, expectedRevision }`, 409 `conflict` with
  `revision`), `DELETE /{id}` (`?force=true`), `POST /{id}/test` (`flows:run` and the action's permissions;
  `{ input }` → `{ status: 'completed' | 'failed', output?, error?, durationMs }`, run once as the caller, not
  stored), `POST /validate` (`{ definition }` → `{ issues }`). A name cannot change. `actions` is a reserved flow
  name. Errors as section 11 plus `in_use`.
- **Terminal:** `flows actions list | show <name> | create --definition <yaml|json> | update <name> --definition |
  delete <name> --yes [--force] | test <name> --input <json>`, each with `--json`. **MCP:** `flows_actions_list`,
  `flows_action_get`, `flows_action_save`, `flows_action_delete`, `flows_action_test`.
- **Events:** `flow:action-created`, `flow:action-updated`, `flow:action-deleted` (`flows:read`). **Audit:**
  `flows.action.create | update | delete | test`.
- **In a flow's YAML** a custom action is written like a plugin step: `type: custom.create_ticket` with its
  settings under `with`.
- **In a runtime job** a custom action can be the job's kind, as any step type whose only success port is `out`.
- **Console:** an Actions page in the flows module (list; editor with General, Inputs, What it does, Result, and a
  Test panel that builds its form from the inputs), a "Custom" group in the palette with "New action".
- The builder option `addAction(definition)` adds one in code (read-only in the Console, origin `code`).
- Decisions from the Node reference: errors `code_action` (409, an action added in code is read-only),
  `name_taken` (409, also against a code action's name), `in_use` (409, `details.flows`; drafts and every
  published version are searched), `conflict` (409, `revision`). A command kind that exits non-zero fails with
  `command_failed` and its output; a flow kind that fails gives `step_error` with `{ runId, status, output }`, and
  with `wait: false` answers `{ runId, status: 'started' }`. `test` answers 403 `permission_denied` before running
  when the caller lacks the kind's permission; a problem with the input is `status: 'failed'` with `config_error`.
  A stored action that no longer validates is skipped with a warning. `flows_action_save` creates or replaces.
- R2: versions of an action, actions made of several steps (a subflow as an action), actions from files.

## 7b. Parameters (flows, custom actions, jobs)

Everything a person can start takes parameters, described the same way and filled in with the same form.

- **One model, in the abstractions** (`definitions/parameters`): a list of
  `{ name, title?, description?, type: string | text | number | boolean | select | json, required?, default?,
  options? }` (name `^[a-z][a-zA-Z0-9_]{0,39}$`, at most 30, `options` for `select`, a default of the declared
  type). Shared code turns the list into a JSON Schema (for the Console's form and for `inputSchema` consumers),
  checks values against it (`invalid_input` with `field`), and applies defaults.
- **The expression language is in the abstractions too** (`expressions`), not in the flows plugin, so jobs and any
  other plugin evaluate templates without the flows plugin installed. The flows plugin uses it from there. The
  language, its functions and its vectors do not change.
- **A custom action:** its `inputs` are this list (section 7a).
- **A flow:** the manual trigger takes `params` (this list) as an alternative to a raw `input` JSON Schema; the
  values arrive as `trigger.input`. A schedule trigger takes `input` (an object, fixed values for its runs). An
  event trigger's data is `trigger.data` as before.
- **A runtime job:** `params` (this list) on the definition. Every text of `run` (and of `with`) is a template
  evaluated with `{ params, job: { id, name }, run: { id }, event?, secrets? }` (`event` for an `on_event` job;
  `secrets` only with the flows plugin, else an issue). A scheduled or event run uses the defaults, so a required
  parameter without a default on a job that has a schedule, an interval or `on_event` is an issue at save.
  `POST /jobs/{id}/trigger` and `POST /jobs/definitions/{id}/test` take `{ params }` (400 `invalid_input`);
  `jobs trigger <id> --params <json>`; the run's properties record the values. A kind `flow` passes
  `input` (templated) to the flow; a kind that is an action passes its `with`.
- **The step `jobs.trigger`** takes `params` (an object, templated) for the job it starts. `action.command` and
  custom actions are unchanged (their inputs are their settings).
- **A code job** (one written in the host's code) may declare `params` the same way through the jobs
  abstractions and receives them in its execution context; a job that declares none takes none, as today.
- Decisions from the Node reference: the flow detail answers `inputSchema` (built from the manual trigger's
  `params` or its own schema); a manual run refuses input names that are not parameters (`invalid_input` with
  `field`); a schedule run gets `trigger.input = { ...input, scheduledAt }`; YAML key order: manual `params`,
  `input_schema`; schedule `cron`, `time_zone`, `input`; a job writes `params` after `permissions`. A job's
  `filter` uses the shared language and needs no flows plugin; only `secrets` does (`flows_required`), and secret
  values are masked in the run log and in errors. `action.publishEvent` run by a job publishes with source `jobs`,
  the job run's id as correlation id and one hop; `action.notify` run by a job uses the key
  `flows:job:<name>:action.notify`. Job kinds: every available step type that is not a trigger or a control, not
  `action.command` or `action.http`, with ports within `out` and `error`; each `kinds` entry carries `group` and
  `requiredPermissions`. Terminal: `jobs trigger <id|name> --params <json>`; `jobs definitions test` and the MCP
  trigger and test tools take `params`.
- **Console:** one kit component edits a parameter list (used by the action editor, the job editor and the manual
  trigger's settings); starting a job, a flow or an action test that has parameters opens the same generated
  form.

## 7c. People in a flow: tasks, actors and roles

A flow can stop and wait for a person. This is what makes it a process and not only an automation.

**Actors.** An actor is who may act: `users` (ids or names), `groups` (the roles of the users plugin) and
`permission` (anyone who holds it), in any combination; each text is a template, so an actor can come from the
run (`{{ trigger.input.manager }}`). The shared type is `FlowActors { users?: string[]; groups?: string[];
permission?: string }` in the abstractions, with one function that answers whether a caller matches. Without the
users plugin only `permission` can match.

**The step `human.task`** (group "People", title "Ask a person", ports: one per outcome, `timeout` when `due` is
set, and `error`):

```yaml
- id: approve
  type: task
  title: "Approve the refund of {{ trigger.input.amount }}"
  description: "Order {{ trigger.input.order }}, asked by {{ trigger.input.customer }}."
  actors: { groups: [finance] }
  form:                        # a parameter list (section 7b): what the person fills in
    - { name: note, type: text }
  outcomes:                    # default: approve, reject
    - { name: approve, title: Approve }
    - { name: reject, title: Reject, style: danger }
  due: 2d                      # optional; when it passes the task expires and the run leaves by `timeout`
  remind: 1d                   # optional; a reminder notification to the actors
  approve: refund              # wiring: one key per outcome, and `timeout`
  reject: tell_customer
  timeout: escalate
```

- When the step runs, a **task** is created and the run waits (status `waiting`). The output, when a person
  completes it: `{ outcome, values, comment, completedBy: { id, name }, completedAt }`; the run continues by the
  port of the outcome. The task is created once per visit (the idempotency key), so a resumed run does not ask
  twice.
- **Who may act:** a person who matches the actors may claim, release and complete the task; a claimed task is
  completed only by its claimer; `flows:admin` may reassign (replace the actors) and cancel. Completing checks the
  form values (section 7b) and that the outcome exists. Two people completing at once: one wins, the other gets
  409 `conflict`.
- **Engine:** a step may return `{ wait: { until?, signal } }`; `FlowsService.signal(runId, nodeId, visit, result)`
  stores the result and makes the run due at once; the engine then resumes that node with the result. Cancelling
  the run cancels its open tasks; a run that fails or ends elsewhere cancels them too.
- **Storage:** `QcliFlowTasks` (Id, RunId, FlowId, FlowName, NodeId, Visit, Title, Description, FormJson,
  OutcomesJson, ActorsJson, Status `open | completed | cancelled | expired`, ClaimedBy, ClaimedAt, CompletedBy,
  CompletedAt, Outcome, ValuesJson, Comment, DueAt, RemindAt, CreatedAt; indexes (Status, DueAt), (RunId)) and
  `QcliFlowTaskActors` (TaskId, Kind `user | group | permission`, Value; index (Kind, Value)), so "my tasks" is
  one indexed query and never reads every task.
- **API** under `/api/v1/qcli/flows/tasks` (permission `flows:tasks`, in the catalog group Flows: "Work on the
  tasks of flows"): `GET /` (mine: open tasks whose actors match me, plus those I claimed; `status`, `flow`,
  paged; `scope=all` needs `flows:admin`), `GET /count` (`{ open, claimedByMe }`, for the badge), `GET /{id}`,
  `POST /{id}/claim`, `POST /{id}/release`, `POST /{id}/complete` (`{ outcome, values?, comment? }`),
  `POST /{id}/reassign` (`{ actors }`), `POST /{id}/cancel`. `tasks` is a reserved flow name.
- **Telling people:** a notification per task for its actors (key `flows:task:<id>`, link to the task, resolved
  when the task closes) through the notifications service's audience as far as it can address users, groups or a
  permission; the events `flow:task-created`, `flow:task-claimed`, `flow:task-completed`, `flow:task-expired`,
  `flow:task-cancelled` (audience `flows:tasks`), so a flow can react to them or send a message with
  `messaging.send`. Audit: `flows.task.claim | release | complete | reassign | cancel`.
- **Terminal:** `flows tasks [--all] | show <id> | claim <id> | release <id> | complete <id> --outcome <name>
  [--values <json>] [--comment <text>]`. **MCP:** `flows_tasks`, `flows_task_get`, `flows_task_complete`.

**Who may start a flow.** A flow may carry `runners` (actors). Empty: anyone with `flows:run`, as before. Set: a
person needs `flows:run` and must match, or hold `flows:admin`; triggers are not people and are not checked.
The list and the Run button follow it.

**Lanes.** A node may carry `lane` (a short text: the role that does it), kept with the layout and with no
effect on a run. The builder draws the steps of a lane on one band and a task's actors on its card.

**Console:** a "My tasks" page in the flows module (open and claimed tasks, the task with its description, form,
outcome buttons, claim and release; all tasks for admins), a badge with the open count in the menu, a tile on
the overview, the waiting task with its actors and a link on the run detail, and in the builder the step's
settings (actor pickers for users and groups from the users plugin, the form with the parameter list editor, the
outcomes editor, due and remind).

Decisions from the Node reference and its review:

- **How long a run may live.** `maxRunSeconds` (default one day) bounds the time since the run started or last
  resumed, so a wait or a task does not use it up; a new setting `maxRunDays` (default 30, at most 365) bounds
  the whole life of a run, waits included. A `due` or a wait longer than `maxRunDays` is an issue at publish.
- **Runners and identities that are not people.** `runners` restricts people. A flow started by a job of kind
  `flow`, by `control.subflow` or by a custom action of kind `flow` is not checked at run time; instead, saving
  that job, flow or action checks that the person saving it may run the target flow (`permission_escalation`
  naming the flow otherwise). Triggers are not checked.
- **Cancelling a task** fails the step with `task_cancelled`, so `on_error` decides; a run that ends, fails or is
  cancelled cancels its open tasks.
- **Groups** of a caller come from the users plugin; without it only `permission` matches.
- **Notifications** reach the task's actors: by permission as the notifications service does today, and by user
  and by group through an audience of users and groups added to the notifications service for this (a
  notification for a user or a group is seen only by them). Where a server cannot address users or groups yet,
  the notification goes to `flows:tasks` holders.
- "My tasks" costs two statements and the badge one, with no table scan.
- **Task errors:** `forbidden` 403, `not_found` 404, `not_actor` 403 (the caller does not match the actors),
  `task_closed` 409 (`details.status`: the task is no longer open; this is what a second person completing it
  gets), `conflict` 409 (`details.claimedBy`: claimed by someone else), `invalid_input` 400 (`field`),
  `not_runner` 403 (starting a flow whose runners the caller does not match), `permission_escalation` 403.
- A task notification links to `/x/flows/tasks/<id>`.
- `run.error` is the last failure that was routed to an error branch or continued past.
- `match` compares by equality, a number being equal to its text.

R2: a task that every actor must complete or a quorum, delegation and absence, a form with files, reminders by
message as a setting, service level reports, BPMN import and export.

## 7d. More blocks

Added to R1 on top of the first set (section 7). Each follows the step contract; the YAML short name is in
brackets.

**Built in**

| Type | Title | What it does |
|---|---|---|
| `trigger.webhook` [`webhook`] | Webhook | Starts the flow when `POST /api/v1/qcli/flows/hooks/<token>` is called. The token (32 random bytes, shown once more on request to `flows:edit`) is the only credential; `secret` (optional) asks for an `X-Signature: sha256=<hmac of the body>` header. The body (JSON, at most 256 KB) is `trigger.data`, the headers `trigger.headers` (lower case, without `authorization` and `cookie`). Answers 202 `{ runId }`; 404 for an unknown or disabled flow; limited to 60 calls a minute per token (429). |
| `control.loop` [`loop`] | For each | Ports `each`, `done`, `error`. `items` (an expression giving a list, at most 1,000 items), `as` (a variable name, default `item`). Leaves by `each` once per item with `vars.<as>` and `vars.<as>_index` set; the body leads back to the loop node, which is the one cycle validation allows without a wait; after the last item it leaves by `done` with output `{ count }`. One item at a time. |
| `control.waitForEvent` [`wait_for_event`] | Wait for an event | Ports `out`, `timeout`, `error`. `event` (a type or `ns:*`), `filter` (an expression over `event`), `timeout` (a duration, at most 30 days). The run waits; the first matching event resumes it with output `{ event }` (through the signal of section 7c). Waiting runs are indexed by event type in memory, rebuilt at start; no store read per event. |
| `control.subflow` [`run_flow`] | Run a flow | Ports `out`, `error`. `flow` (a name; format `flow` so the Console offers a list), `input` (an object), `wait` (default true: ends with the other run's output, fails with `subflow_failed` and its error when it fails; cancelled with it). Needs `flows:run` in the flow's permissions; counts against `hops`. |
| `action.log` [`log`] | Write to the log | `level` (`info` default, `debug`, `warning`, `error`), `message` (a template), `data` (an object). Writes to the server log (source `flows`) and the run's step row. Inline. |
| `control.assert` [`check`] | Check | `condition` (an expression), `message`. Continues by `out` when true; fails the step with `check_failed` otherwise, so `on_error` or the `error` port decide. Inline. |
| `human.task` [`task`] | Ask a person | Section 7c. |

Several branches at once (`parallel` with a join) stay in R2: the engine moves one token per run.

**From plugins** (each in its plugin, through the abstractions; listed when the plugin is installed)

| Type | Title | Settings → output | Needs |
|---|---|---|---|
| `jobs.trigger` | Trigger a job | `job`, `params`, `wait` → `{ runId, status }` | `jobs:manage` |
| `messaging.send` | Send a message | section 7 → `{ messageId }` | `messaging:send` |
| `reports.generate` | Generate a report | `report` (format `report`), `parameters` (an object), `format` (`pdf`, `xlsx`, `csv` as the server offers), `wait` (default true) → `{ runId, status, fileId?, url? }` | the reports plugin's permission to run a report |
| `databases.query` | Query a database | `connection` (format `database-connection`), `sql`, `parameters` (an object, bound, never spliced into the text), `maxRows` (default 100, at most 1,000) → `{ rows, rowCount, truncated }`; read-only statements only unless `write: true`, which needs the plugin's write permission | the databases plugin's query permission |
| `filesystem.read` | Read a file | `path`, `encoding` (`utf8` default, `base64`), at most 1 MB → `{ content, size }` | the filesystem plugin's read permission; the plugin's own path rules apply |
| `filesystem.write` | Write a file | `path`, `content`, `encoding`, `overwrite` (default false) → `{ size }` | its write permission |
| `docker.container` | Start, stop or restart a container | `container` (format `docker-container`), `action` (`start`, `stop`, `restart`) → `{ state }` | the docker plugin's permission for that action |
| `users.notify` | Notify a user or a group | `actors` (section 7c), `title`, `message`, `link` → `{ count }` | `users:read` |

Each plugin step uses the permission names its plugin already has (the implementer reads them from the plugin
and reports them), calls the plugin's own service as the flow's identity, and passes the idempotency key where
the service takes one. The formats `flow`, `report`, `database-connection` and `docker-container` are choices
the Console loads from the plugin's list route, as `job` is.

Decisions from the Node reference and its review (they win over the tables above):

- The webhook address is `POST /api/qcli/flows/hooks/<token>` (no version in the path: it is the one public route
  of the plugin, outside the protected `/api/v1/qcli` prefix). `GET /flows/{id}/webhook` answers `{ url, token }`
  and `POST /flows/{id}/webhook/rotate` a new one (`flows:edit`).
- A run may take 10,000 steps (setting `maxRunSteps`, default 10,000, at most 100,000), so a loop of 1,000 items
  with a body of several steps fits; a loop still takes at most 1,000 items.
- `databases.query` needs a new permission of the databases plugin, `databases:query` ("Run read-only queries on a
  connection"); `write: true` needs `databases:migrate`. One statement per call. A read runs inside a read-only
  transaction where the database has one (PostgreSQL, MySQL, SQLite `query_only`); the check of the statement's
  first keyword is an extra guard, and the only one on SQL Server, which the documentation says.
- Notifications can be addressed to users (`audienceUsers`, a core addition): only those accounts list, count and
  receive them. `users.notify` and a task's notification use it; a group is resolved to its members when the
  notification is made.
- `reports.generate` makes the formats the server can make in process; a format only a worker makes is refused
  with `format_unavailable` unless the reports plugin can queue the run and tell when it ends, in which case the
  step waits for it.

Changes made after writing the larger examples (what was awkward to express):

- **Which step failed.** On an error branch the context has `run.error`: `{ step, code, message }` of the failure
  that led there (the last one), so one shared handler can say what went wrong without knowing which step sent
  it.
- **A task's outcomes carry their own wiring**: `outcomes: [{ name: retry, title: Retry, next: rerun }]`. The
  writer always writes `next` there; the reader also accepts the outcome name as a key of the step when it does
  not collide with a step key. So an outcome may have any name.
- **`wait_for_event` takes `match`**, a map from a path in the event to a value (a template, rendered when the
  wait starts): `match: { data.jobId: "{{ trigger.data.jobId }}" }`. It is compared by equality with no
  expression at event time; `filter` stays for anything else and may be used with it.
- **`switch` cases** may be written with the YAML keys `true`, `false` or a number; the reader takes them as
  their text.
- (Already above: a run's time limit does not count waiting; a run may take 10,000 steps.)

## 8. Flows as YAML

Flows are stored as JSON; **YAML is how they are written by hand, shown as code and travel**. The server owns the
format (reader, writer, schema), as RateBell does for its bots.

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
      subject: Big order {{ trigger.data.id }}
    retry:
      times: 2
      delay: 30s
      strategy: exponential
    timeout: 1m
    on_error: done
  - id: done
    type: end
```

**Document keys** (in this order when written): `name`, `title`, `description`, `enabled`, `permissions`,
`variables`, `limits` (`max_concurrent_runs`, `overlap`, `max_queued`), `trigger`, `steps`, `layout`. `name` is required
everywhere except in the Console's code view of one flow, where a missing `name` and `title` keep the flow's.
`title` defaults to the name. `enabled` is read by file sources and import (default true for files; import keeps a
new flow disabled until it is published and enabled, unless `enabled: true`).

**`trigger`:** `type` (`manual`, `event`, `schedule`), `name?`, then the trigger's config keys in snake_case
(`event`, `filter`, `cron`, `time_zone`, `input_schema`), then `next?`. The trigger goes to **the first step in the
list** unless it says `next: <id>` or `next: end`; the writer writes `next` only then (as for a step).

**A step** (keys in this order when written): `id`, `name?`, `type`, the settings, the wiring, `retry`
(`times`, `delay`, `strategy`), `timeout`, `on_error`.

- **Type.** Built-in types have short names: `set`, `if`, `switch`, `wait`, `command`, `http`, `publish_event`,
  `notify`, `end`, `fail`. The full names (`control.if`) are read too; the writer writes the short ones. Plugin
  steps keep their full name.
- **Settings.** For a built-in type they are written on the step itself, in snake_case, in the order of the type's
  schema (`condition`; `value`; `duration`, `until`; `command`; `method`, `url`, `headers`, `body`,
  `expect_status`; `event`, `data`; `severity`, `title`, `message`, `link`, `required_permission`; `values`;
  `output`; `message`). A top-level key `a_b` is the config key `aB`; nothing below the top level is renamed. For a
  plugin step they are under `with`, as the plugin names them, written in the order of its schema, then other keys
  by UTF-16 code units (a config key the type's schema does not have is `invalid_field` in validation unless the
  schema says `additionalProperties: true`). `with` is read on built-in steps too.
- **Wiring.** `next: <id>` or `next: end` for the `out` port; without `next` the step goes to **the following step
  in the list** (the last one ends the flow). `if`: `then` and `else` (each an id or `end`; a missing one is
  `end`). `switch`: `cases` is a map `key: id` (it gives both the config's `cases`, in order, and their wiring)
  and `default`. Every wiring target is a step id or `end` (no edge). `on_error`: an id (the `error` port, `onError: branch`), `continue` or `fail`. `end` and `fail`
  steps have no wiring. `end` is therefore not a usable step id, and `continue` and `fail` cannot be the target of
  `on_error`.
- The writer writes `next` only when the `out` edge does not go to the following step: `next: <id>`, or
  `next: end` when there is no `out` edge and the step is not the last. For `if` it always writes `then` and
  `else`.
- **`layout`:** a map node id → `[x, y]` (`trigger: [0, 0]` on one line, `is_vip: [0, 120]` on the next), in node
  order; written only for nodes that have a position, and left out when none has.
- **What the writer leaves out:** `description` when empty; `enabled` when the flow given to the writer has none;
  `permissions`, `variables` and `limits` when the canonical definition has none; a plugin step's `with` when its
  config is empty; `retry` when the policy has none of its three members (otherwise only the members present, in
  the order `times`, `delay`, `strategy`). **What it always writes:** `name`, `title` (even when equal to the
  name), `trigger`, `steps` (`steps: []` when there is none), `then` and `else` of an `if`, every key of a
  `switch`'s `cases` and its `default` (`end` where there is no edge).

**Reading.** YAML 1.2, core schema. So that the three servers agree, an implementation takes the node tree from
its YAML library and resolves plain (unquoted) scalars itself: null is `null`, `Null`, `NULL`, `~` or empty;
booleans are `true`, `True`, `TRUE`, `false`, `False`, `FALSE`; integers `[-+]?[0-9]+` (decimal: `010` is 10),
`0o[0-7]+`, `0x[0-9a-fA-F]+`; floats `[-+]?(\.[0-9]+|[0-9]+(\.[0-9]*)?)([eE][-+]?[0-9]+)?`; `.inf` and `.nan` in
their YAML spellings are `invalid_type`; everything else (`yes`, `no`, `on`, `off`, `1_000`, `12:30:45`,
`2026-12-24`) is a string. Quoted and block scalars are always strings. One flow per document; several
documents separated by `---`. JSON is read too (it is YAML): the same shape, or the stored form `{ name, title,
definition }`, whose definition is checked and canonicalized like any other. Refused: anchors, aliases, tags and merge keys (`yaml_unsupported`), duplicate keys
(`yaml_duplicate_key`), a text over 256 KB (`too_large`). A leading BOM is ignored.

The result is `{ flows: [{ name, title, description?, enabled?, definition, line, issues }], errors }` where an
error is `{ line, column, code, field?, message }` (both from 1, pointing at the key or value at fault):
`yaml_syntax`, `yaml_unsupported`, `yaml_duplicate_key`, `unknown_key`, `invalid_type` (a scalar where a map is
needed and the like), `missing_field` (`name`, `trigger`, `trigger.type`, a step's `id` or `type`), `unknown_node`
(a `next`, `then`, `else`, `cases`, `default`, `on_error` or `layout` naming no step) and every validation issue of
section 4 of severity error, placed on the step's `id` line, or on the key named by its `field` when the step has
it. A document with errors has no entry in `flows`. Warnings stay in the flow's `issues`.

Where an error points (line and column of the first character of):

- **the key:** `unknown_key`, `yaml_duplicate_key` (the second key), a merge key, and every issue that has a `field`
  whose key is written. The YAML key of a field: a config key's snake_case key (or its key under `with`);
  `policy.retries` → `times`, `policy.retryDelay` → `delay`, `policy.retryStrategy` → `strategy` (under `retry`);
  `policy.timeout` → `timeout`; `policy.onError` → `on_error`; `limits.*` → its key under `limits`; `permissions`
  and `variables` → those keys. `unknown_permission` points at the `permissions` key; `unknown_type` at the step's
  `type` key.
- **the value:** `invalid_type`, `invalid_id` (the `id` value; `end` and `trigger` as a step id are `invalid_id`),
  `duplicate_id` (the second `id` value), and `unknown_node` (the name in `next`, `then`, `else`, a `cases` value,
  `default`, `on_error`; for `layout` the key naming no node).
- **the token:** an anchor, an alias or a tag (`yaml_unsupported`), each reported on its own.
- **the step's `id` key** (where the step's map starts): an issue of a step without a `field`, or whose field's key
  is not written (a missing setting).
- **the start of a map that lacks a required key:** `missing_field` for `name` and `trigger` (the document's first
  key), `trigger.type` (the first key under `trigger`), a step's `id` or `type` (the step's first key).
- **line 1, column 1:** `too_large`, and flow-level issues whose key is not written.
- `yaml_syntax`: the position the YAML library gives; implementations differ here, so only the code is part of the
  contract.
- Lines count from the start of the whole text, whichever document the fault is in; comments and blank lines
  count. A field under `with` points at its key under `with`.

Further rules from the Node reference: a validation issue on the trigger whose key is not written points at the
first key under `trigger`; an issue on a nested field (`headers.Accept`, `values.text`) points at its top-level
key; a `switch` without `default` has no default edge; `name`, `title` and `description` must be text and `enabled`
a boolean (`invalid_type`); a flow name that breaks the pattern or is a route word is `invalid_field` on the `name`
value; a camelCase spelling of a built-in setting (`expectStatus`) is `unknown_key`; several syntax faults in one
document give one `yaml_syntax`, the first; an empty text or an empty document gives no flow and no error. An
export always writes `enabled`.

One fault gives one error. A document whose structure is wrong (any `yaml_*` error, `unknown_key`, `invalid_type`,
a structural `missing_field`, `unknown_node`, `invalid_id`) is not validated further; section 4's validation runs
only on a document that reads cleanly. A setting on a step whose type does not have it is `unknown_key`, for a
built-in type and, outside `with`, for a plugin type.

**Writing** is the server's own writer (not a library's), so the three servers produce the same bytes:

1. Two spaces per level. A block sequence under a key is indented by two (`steps:` then `  - id:`). No blank
   lines, no comments. The text ends with one newline. Documents are separated by a line `---`.
2. Maps are written in block style, in the key orders given above; a free map (`variables`, `headers`, `data`,
   `values`, `with` values, …) in its stored order. An empty map is `{}`.
3. A list whose items are all scalars is written in flow style on one line (`[a, b]`); an empty list is `[]`; a
   list with a map or a list in it is written in block style (`- ` items), a nested scalar list inside it in flow
   style. `layout` entries are therefore `[x, y]`.
4. null is `null`, booleans `true` / `false`, numbers as JavaScript's `String(number)`.
5. A string is written plain when that reads back as the same string, else in double quotes with the escapes
   `\\`, `\"`, `\n`, `\r`, `\t` and `\uXXXX` for other control characters. It needs quotes when it: is empty;
   starts or ends with a space; starts with one of ``- ? : , [ ] { } # & * ! | > ' " % @ ` `` ; contains `: ` or
   ` #`; ends with `:`; contains a control character (below U+0020, U+007F to U+009F, U+2028, U+2029, U+FEFF);
   equals, in any letter case, `null`, `~`, `true`, `false`, `yes`, `no`, `on`, `off`; or would be read as a
   number by the reading rule (also with `0X`, `0O`, and `.inf` / `.nan` in any case and sign). Inside a flow list
   it also needs quotes when it contains `,`, `[`, `]`, `{` or `}`. `\uXXXX` uses lower-case hexadecimal. Map
   keys are written by the same rule.
6. A string with a newline is written as a literal block (`|-`, or `|` when it ends with exactly one newline)
   indented two spaces below its key, when no line starts with a space or ends with white space and it has no
   control character other than the newlines; otherwise in double quotes. A literal block is used only for the
   value of a map key: not for a list item, and not for a string that starts with a newline or ends with two or
   more.

For every definition in canonical form, `read(write(flow))` gives the same definition, and for every text the
writer produced, `write(read(text))` gives the same text.

**Libraries** (for the node tree with positions only; resolving scalars and writing are the server's own code):
Node `yaml` (its Document API with a line counter); Python `PyYAML` (`compose` for the tree, the event stream for
anchors, aliases and explicit tags); .NET `YamlDotNet` (`YamlStream` representation model), as RateBell uses.

**Schema.** `GET /flows/schema` answers a JSON Schema (draft 2020-12) of one document, built from the step registry
at that moment: `steps.items` is a `oneOf` with one entry per available step type (`type` as a `const`, the
settings as properties with their titles and descriptions, `with` for plugin steps). The Console uses it for
completion; it is regenerated when plugins change.

## 9. Runs and the engine

**Run:** `id` (UUID), `flowId`, `flowName`, `flowVersion` (0 for a run of the draft), `status`, `trigger`, `input`,
`state`, `output?`, `error?` (`{ code, message, nodeId? }`), `correlationId`, `hops`, `dedupKey?` (unique),
`cancelRequested`, `startedBy?` (`{ userId, userName }`), `createdAt`, `startedAt?`, `completedAt?`, `wakeAt?`,
`claimToken?`, `leaseUntil?`.

**Run status:** `queued` → `running` ⇄ `waiting` → `completed` | `failed` | `cancelled` | `timed_out`.

**State:** `{ tokens: [{ id, nodeId, visit, attempt, wait? }], vars, steps: { <nodeId>: { output?, error? } }, visits:
{ <nodeId>: n }, stepCount }`. R1 has one token. `visit` is the visit the token makes (a node is entered when
`visits[nodeId]` reaches it); `wait: true` marks a token whose step answered a wait, so resuming completes that
row instead of running the step again.

**Step row** (one per visit of a node; retries update it): `runId`, `seq`, `nodeId`, `type`, `status`
(`running` | `waiting` | `completed` | `failed` | `skipped`), `visit`, `attempt`, `port?`, `input` (the rendered
config), `output?`, `error?`, `startedAt`, `completedAt?`. `input` and `output` over 256 KB as JSON are replaced by
`{ truncated: true, preview: <the first 4 KB of the JSON text> }` in the row (the full output still feeds the
state, up to 1 MB; beyond that the step fails with `step_error`).

**The worker**, every `workerIntervalMs`:

1. Claims up to 10 runs that are `queued` (and have a concurrency slot), `waiting` with `wakeAt <= now`, or
   `running` with `leaseUntil < now` (a crashed instance), by one atomic update per run setting `claimToken` and
   `leaseUntil = now + 60 s`. The lease is renewed every 20 s while a step runs.
2. For each claimed run, advances its token until the run waits or ends:
   - Entering a node: `visit = visits[nodeId] + 1`, `stepCount + 1`; over 1000 steps the run fails with
     `step_limit`. The config is rendered and checked against the type's schema with the rules of validation
     (`missing_field`, `invalid_field`: a required field that rendered to null or an empty string is missing). A
     config that fails is not run and not retried: the row is written `failed` with the error `config_error`, and
     `onError` decides as for any failure. Otherwise the step row is written `running` and the state is saved.
     The trigger node has no step row (its payload is on the run); the first row is the node after it.
   - The step runs with `idempotencyKey = <runId>:<nodeId>:<visit>` (the same on every retry and after a crash)
     and the policy's timeout (over it: `step_timeout`). (Which of these writes are grouped into one transaction
     is section 9a; the rows and their order are the same either way.)
   - Success: the row is `completed` with `port` and `output`; `steps[nodeId].output` and `vars` are updated; the
     token moves along the edge of that port, or ends when there is none.
   - A wait: the row is `waiting`, the run `waiting` with `wakeAt`; when resumed, the row completes with
     `{ resumedAt }` and the token leaves through `out`.
   - Failure (`step_timeout` included; `config_error`, `permission_denied` and `step_unavailable` are never
     retried): when `attempt <= retries`, the row and the run are `waiting` with `wakeAt = now + delay`
     (`fixed`: d; `linear`: d × attempt; `exponential`: d × 2^(attempt − 1); at most 1 h) and `attempt + 1`.
     Otherwise the row is `failed`, `steps[nodeId].error` is set, and `onError` decides: `fail` ends the run
     `failed` with the step's error and `nodeId`; `continue` moves the token through `out`; `branch` through
     `error`.
   - Each of these is saved with the claim token as a condition; a lost claim stops this instance's work on the
     run without writing.
3. A token with nowhere to go, or a `control.end`, completes the run (`output` of `control.end`, else null).
   `control.fail` fails it. Their rows: `control.end` is `completed` without a `port`; `control.fail` is `failed`
   with the error `{ code: 'failed', message }` and no `port`, and the run's error is the same with its `nodeId`.
   Both rows have `attempt` 1.
4. A queued or waiting run whose cancel was requested is claimed at once (whatever its `wakeAt`) and ended
   `cancelled`. Before each step: `cancelRequested` ends the run `cancelled` (the row that would have run is not written); a run
   older than `maxRunSeconds` since `startedAt` ends `timed_out` (error `run_timeout`).

At-least-once: a step that ran but whose result was not saved runs again after the lease expires, with the same
idempotency key. Shutdown drains: running steps get the abort signal, claims are released.

**Run identity** (section 10). **Version pinning:** a run executes the definition of its `flowVersion` (a draft run
keeps a copy of the draft in the run row); publishing never changes a run in flight.

**Retry of a failed run** (`POST /runs/{id}/retry`, statuses `failed` and `timed_out`): the same run goes back to
`queued`, its token on the failed node with `attempt` 1 and a new visit; earlier step rows stay. `cancelled` and
`completed` runs answer 400 `not_retryable`.

**Pruning:** once a day (a job `flows:prune-runs` when the jobs plugin is there, else a timer) finished runs older
than `runRetentionDays` and their steps are deleted. `flows runs prune --older <duration>` does it on demand.

A retried run keeps its `createdAt`; its `startedAt` and `completedAt` are cleared when it is queued again and
set by the new execution, which announces `flow:run-started` again. `POST /runs/{id}/retry` answers 200
`{ runId }`. The flag for a draft that differs from the published version is `hasDraftChanges` (detail, list
items and the answer of a save); it compares definitions only.

## 9a. Performance (binding on the three servers)

Flows sits on the event bus of every server it is installed on, so its cost when nothing matches must be close to
nothing, and a busy flow must not slow publishers, the database or the Console.

**Events (the hot path).**

- No database call per event. Enabled event triggers are held in memory as an index: exact type → triggers, and
  namespace (`ns:*`) → triggers, each with its filter parsed once. An event that matches no trigger costs two
  dictionary lookups.
- The bus runs handlers in the publisher's call. The flows handler therefore never waits for the store: a match
  is put on an in-memory queue (at most 10,000 pending starts) and a background writer inserts the runs in batches
  of up to 100. A full queue drops the start and counts it (below). Publishers are never delayed by flows.
- The index is rebuilt at once on a local change and checked every 15 s against a change stamp (one query: the
  count and the latest `UpdatedAt` of `QcliFlows`), so another instance's publish is picked up without events
  crossing processes.
- A flow is protected from an event storm by `limits.maxQueued` (1 to 100,000, default 1000): a start while that
  many runs of the flow are queued is dropped. Dropped starts (queue full, `maxQueued`, `overlap: skip`) are
  counted per flow and shown as one attention item ("big-orders dropped 1,240 starts in the last hour"), never one
  log line or audit entry each.

**Runs.**

- **Pure steps cost no round trip.** `control.set`, `control.if`, `control.switch`, `control.end` and
  `control.fail` have no side effect (`inline: true` on the step type; a plugin step may declare it too). The
  engine runs them in memory and writes their rows together with the next checkpoint. A checkpoint is one
  transaction and happens before a step with side effects starts (its `running` row, the rows of the pure steps
  before it, the state), when it finishes, when the run waits and when it ends. A run of trigger → if → set →
  command → end is three transactions. Re-running pure steps after a crash is harmless.
- **No waiting for the poll.** When this instance creates a run, finishes a step or reaches a wait that is due
  within the interval, it wakes its worker directly; the poll every `workerIntervalMs` exists for timers and for
  runs other instances left. The poll is one indexed query (`Status`, `WakeAt`) and takes its claims in one
  statement where the dialect allows it.
- **Bounded parallelism.** An instance advances at most `maxParallelRuns` runs at a time (setting, default 10, 1 to
  100) and claims only as many as it has free slots. A waiting run holds no slot, no thread and no timer: it is a
  row with a due time. The count of active runs per flow comes from one grouped query per tick, not one per run.
- **Compiled once.** A published version never changes, so its parsed graph (adjacency by port, parsed
  expressions and templates, resolved step types) is cached by flow and version (the 200 most recently used).
  Expression texts are parsed once (cache of 1000).
- **Bounded size.** A step's output feeds the state up to 1 MB; the whole state is at most 4 MB (beyond it the run
  fails with `state_too_large`); rows keep at most 256 KB per input and output. The memory store keeps the 1,000
  newest finished runs.

**Reads.**

- Lists never load documents: `GET /flows` reads no `DraftJson` (the last run and `hasDraftChanges` are columns
  kept up to date on write), `GET /runs` reads no state, trigger, input or output. Step rows are paged.
- `GET /steps` and `GET /schema` are computed once per registry change and sent with an `ETag`; the Console keeps
  them for the session and drops them on `server:plugins-changed`.
- Pruning deletes in batches of 500 runs, so it never holds a long lock.

**Sources.** File changes are debounced (500 ms) and a file whose hash did not change is not parsed again. The
5-minute schedule re-sync compares stamps and touches only the jobs that changed.

**Console.** Lists are paged by the server. The run detail refreshes at most once a second however many events
arrive. The YAML check is debounced (400 ms) and a newer request cancels the older one. A module is one file, so
the canvas library and the code editor are downloaded with it when the Flows page is first opened (the Console
loads a module on its first visit, never at start); the canvas is mounted only when the builder opens. The builder stays usable at the limit of 200 nodes.

**Tests that hold this** (deterministic, counted on a store that records its calls, not timed): `an event that
matches no flow makes no store call`; `1,000 matching events make at most 10 insert batches and never delay
publish`; `a run of trigger, if, set, command, end makes three transactions`; `a claim tick with nothing due makes
one query`; `listing flows and runs reads no document column` (SQL store, by the statements it sends); `a compiled
version is parsed once for 100 runs`; `a full start queue drops and counts, and raises one attention item`. One
timed smoke test per server, outside the default run: 10,000 unmatched events with 200 enabled event flows, and
1,000 runs of a five-step flow on SQLite, printing events per second and runs per second into the PR description.

## 10. Permissions, run identity, secrets, audit, events

**Permissions** (catalog group "Flows"): `flows:read`, `flows:edit` (create, edit drafts, delete, import, restore),
`flows:publish` (publish, enable, disable), `flows:run` (run, cancel, retry), `flows:tasks` (work on the tasks of flows, section 7c), `flows:admin`
(definition sources, pruning, all tasks, reassigning). The audit and event lists of this section also hold the
task and action entries named in sections 7a and 7c. Route permissions: `/api/v1/qcli/flows` read `flows:read`, the finer ones are checked by the service.

**Run identity.** A run executes as the caller `{ userId: 'flow:<name>', userName: 'flow:<name>', permissions:
definition.permissions }`. Publishing checks that the publisher holds every permission in `definition.permissions`
(403 `permission_escalation`, the message names them); a file or code flow is trusted as the host's own
configuration and is not checked. Steps check their `requiredPermissions` and, for commands, the command's
permissions against that list at run time.

**Secrets.** The root `secrets` reads named secrets while a step's config is rendered: from the host option
`secrets` (a map or a function `name => value`), from environment variables `QCLI_FLOW_SECRET_<NAME>`, and from
the plugin service `flows.secrets` when another plugin provides one (the future secrets plugin). A missing secret
is null. Every secret value of 4 characters or more that was read during a run is replaced by `***` in step rows,
run errors, logs, the run's state (`steps`, `vars`) and its output. Secrets are never part of `steps`, `vars` or a definition.

**Audit** (`context.audit`): `flows.create`, `flows.update`, `flows.delete`, `flows.publish`, `flows.enable`,
`flows.disable`, `flows.import`, `flows.restore`, `flows.run` (manual runs only), `flows.run.cancel`,
`flows.run.retry`, `flows.runs.prune`, `flows.trigger.refused`, `flows.source.reload`.

**Events** (source `flows`, audience `flows:read`, declared in the catalog):

| Type | Data |
|---|---|
| `flow:created`, `flow:updated`, `flow:deleted`, `flow:published`, `flow:enabled`, `flow:disabled` | `{ flowId, name, version? }` |
| `flow:run-started`, `flow:run-waiting`, `flow:run-completed`, `flow:run-failed`, `flow:run-cancelled` | `{ flowId, name, runId, status, error? }` (`timed_out` is sent as `flow:run-failed`) |
| `flow:source-error` | `{ source, detail, message }` (audience `flows:admin`) |

## 11. API

Prefix `/api/v1/qcli/flows`. Lists take `page` (from 1) and `size` (1 to 100, default 20) and answer
`{ items, total }`; a bad value is 400 with `field`. Errors are `{ error, message, field? }`.

| Method and path | Permission | Notes |
|---|---|---|
| `GET /` | `flows:read` | `q` (name, title), `enabled`, `origin` (`ui`, `code` or a source id). Item: `id, name, title, description, enabled, publishedVersion, hasDraftChanges, trigger: { type, event?, cron?, timeZone? } (`type` is the step type, `trigger.event`; of the published version, else of the draft; kept as columns on write), origin, originSource?, originTitle?, originDetail?, missing?, lastRun?: { id, status, startedAt }, updatedAt` |
| `POST /` | `flows:edit` | `{ name, title?, description?, definition? }`; without a definition, a manual trigger alone. 409 `name_taken` |
| `GET /{id}` | `flows:read` | by id or name: the item, the draft `definition`, `draftRevision`, `issues` of the draft |
| `PUT /{id}` | `flows:edit` | `{ title?, description?, definition?, expectedRevision }`; 409 `conflict` (answers the current `draftRevision`); 409 `code_flow` |
| `DELETE /{id}` | `flows:edit` | 409 `has_active_runs` unless `?force=true` (cancels them); 409 `code_flow` |
| `POST /{id}/duplicate` | `flows:edit` | `{ name, title? }` → a new UI flow with the same draft |
| `POST /{id}/validate` | `flows:read` | `{ definition? }` (the draft when absent) → `{ valid, issues }` |
| `POST /{id}/publish` | `flows:publish` | `{ note? }` → `{ version }`; 400 `invalid_definition` with `issues`; 403 `permission_escalation`; 409 `code_flow`; publishing an unchanged draft answers 400 `nothing_to_publish` |
| `POST /{id}/enable`, `POST /{id}/disable` | `flows:publish` | enabling an unpublished flow is 400 `not_published` (disabling always works); 409 `code_flow` when a file sets `enabled` |
| `GET /{id}/versions` | `flows:read` | paged, newest first: `version, note, publishedAt, publishedBy` |
| `GET /{id}/versions/{n}` | `flows:read` | with `definition` |
| `POST /{id}/versions/{n}/restore` | `flows:edit` | copies that version into the draft (a new revision) |
| `POST /{id}/run` | `flows:run` | `{ input?, version?: number \| 'draft' }` (default: the published version; `'draft'` also needs `flows:edit`) → 202 `{ runId }`; 400 `not_published`, `invalid_input`; 409 `flow_busy` |
| `GET /runs` | `flows:read` | `flow` (id or name), `status`, `from`, `to` (ISO, on `createdAt`); newest first |
| `GET /runs/{id}` | `flows:read` | the run and the `definition` it runs |
| `GET /runs/{id}/steps` | `flows:read` | paged, by `seq` |
| `POST /runs/{id}/cancel` | `flows:run` | 400 `not_cancellable` for a finished run |
| `POST /runs/{id}/retry` | `flows:run` | 400 `not_retryable` |
| `GET /steps` | `flows:read` | section 7 |
| `GET /schema` | `flows:read` | section 8 |
| `POST /yaml/check` | `flows:read` | `{ yaml }` → the reader's result; never writes |
| `POST /yaml` | `flows:read` | `{ name?, title?, description?, enabled?, definition }` or `{ ids: [...] }` → `{ yaml }` |
| `POST /import` | `flows:edit` | `{ yaml, overwrite? }` → `{ flows: [{ id, name, created }] }`. A document with `enabled: true` is published and enabled, which also needs `flows:publish` and every permission the flow lists (403 `permission_escalation`, checked before anything is written). A name twice in the text is `name_taken`. A body over 256 KB is 413 `too_large`. All or none: any reader error is 400 `invalid_yaml` with `errors`; an existing name is 409 `name_taken` naming it, unless `overwrite` (its draft is replaced); a code flow is never overwritten (409 `code_flow`) |
| `GET /sources` | `flows:admin` | `[{ id, title, kind, mode, flows, lastLoadedAt, error? }]` |
| `POST /sources/{id}/reload` | `flows:admin` | reloads one source now |

A draft may be saved with validation issues (they come back as `issues`); only a definition that is not usable at
all (not schema 1, no node and edge lists, over a size limit) is 400 `invalid_field` on `definition`. Title at most
200 characters, description 2000, a publish note 500. Publishing checks, in this order: the permission, `code_flow`,
`invalid_definition`, `nothing_to_publish`, `permission_escalation`. While a version is published the list's
trigger is that version's; saving a draft does not change it. A new run starts with one token on the trigger node
(`visit` 1, `attempt` 1) and `vars` copied from the definition's variables; a retried run's token is on the failed
node with `attempt` 1 and that node's error removed from `steps`. Deleting with `force` requests a cancel for the
active runs and deletes the flow with its runs.

`draftRevision` starts at 1 and grows with every save. `hasDraftChanges` is true when the canonical draft differs
from the published definition (or nothing is published).

A flow's `title` and `description` are not versioned: a version holds the definition only, and changing them
alone leaves nothing to publish.

## 12. Definition sources (flows from files and from code)

After report definition sources (`2026-12-20-report-definition-sources-design.md`): its sections 4 (modes), 5
(errors) and 9 (binding decisions) hold for flows with "report" read as "flow" and "id" as "name", unless this
section says otherwise. The source machinery (interface, loading, diffing, watching, error handling) is shared
code in each server's abstractions, used by reports' successor work, flows and jobs; the reports plugin is not
changed in this work.

```ts
interface IFlowDefinitionSource {
    id: string; title?: string; mode?: 'code' | 'seed';
    load(ctx: { signal?; logger }): Promise<Array<{ text?: string; definition?: object; detail: string }>>;
    watch?(onChange: () => void): () => void;
}
```

| Source | In code | Settings |
|---|---|---|
| `code` | Node `addFlow(yamlOrObject)`, Python `add_flow`, .NET `AddFlow` | |
| `files` | `addFlowFiles(patterns[], { baseDir?, mode?, id? })` (paths or globs `*`, `**`) | `definitionFiles` |
| `directory` | `addFlowDirectory(dir, { recursive?, mode?, id? })` | `definitionDirectory` |
| `embedded` | Node `addPackageFlows(packageName \| dir)` (its `flows/` folder), Python `add_package_flows("pkg", "flows")`, .NET `AddEmbeddedFlows(Assembly, prefix?)` (resources ending `.flow.yaml`, `.flow.yml`, `.flow.json`) | |
| host-made | `addDefinitionSource(source)`; another plugin: the service `flows.definitionSources:<id>` | |

- File names: `*.flow.yaml`, `*.flow.yml`, `*.flow.json`; other files are ignored. A file may hold several flows.
  Settings paths are relative to the server's data directory, code paths to the content root (.NET) or the working
  directory (Node, Python).
- A `code` flow has `origin: 'code'`, `originSource` (the source id), `originTitle`, `originDetail` (the file,
  relative to the base directory). It cannot be edited, published, deleted or overwritten by import (409
  `code_flow`); Duplicate makes an editable copy. Enable and disable from the Console work unless the document has
  an `enabled` key, which then decides (409 `code_flow`).
- Each load publishes a new version for a flow whose content changed (the note is `from <detail>`); the content
  hash is the SHA-256 of the canonical definition's JSON with title, description and enabled. An unchanged flow
  gets no version. A flow no longer in its source is disabled and marked `missing`; its versions and runs stay; it
  comes back when the file does.
- Files are watched with a 500 ms debounce. On a reload error the previous set of that source stays (the last good
  version keeps running); the error is an attention item (kind `flows.source`), a notification with the key
  `flows:source:<sourceId>` resolved by the next good load, and the event `flow:source-error`. The message is
  `Flows: source <id>: <detail>: line <n>, column <m>: <message>`.
- At startup a source error fails the server start unless the source has `failOnError: false` (the default for
  sources made from settings, so a store install never fails to start over a file).

Decisions from the Node reference:

- **Startup.** With `failOnError` true a faulty source fails the plugin's start (the plugin entry waits for the
  sources; a host that mounts the plugin itself waits for the result's `ready`). Sources made from the settings
  never fail the start.
- **A source that is gone.** Flows of a code source that is no longer configured are disabled and marked missing
  at the next start. Changing a source from `code` to `seed` turns its flows into editable flows of the Console.
- **The `code` source.** Flows added with `addFlow` belong to a source with the id `code`, listed first and not
  reloadable; a source may not take the id `code` or `ui`.
- **Conflicts** are source errors told in words (`the name "x" is also defined by source one (one/a.flow.yaml)`,
  `… by code`, `… is also used by a flow of the Console`); a source error has no code of its own.
- **Without an `enabled` key** a new flow of a code source is enabled, an existing one keeps its state, and a flow
  that comes back after its file was missing is enabled.
- **Seeded names** are remembered in `<data dir>/flows/seeded.json` when the store is a database, and for the life
  of the process with the memory store.
- **Routes.** `GET /sources` rows are `{ id, title, kind, mode, flows, lastLoadedAt, error, reloadable }`;
  `POST /sources/{id}/reload` answers 404 for an unknown source, 409 `not_reloadable`, and 422 `source_error`
  with `source` when the load fails (the previous flows stay).
- The loading, diffing and watching code is shared in the abstractions (`definitions/definition-sources`) and has
  no knowledge of flows; runtime jobs use the same.

## 13. Console

### Kit additions (`@qodalis/console-kit`)

- `SchemaForm` (`kit/src/form/schema`): `<SchemaForm schema value onChange errors? disabled? variables? />` and
  `validateAgainstSchema(schema, value)` for the schema subset of section 7: text, number, checkbox, select,
  string list, key-value map, multiline text, JSON text (kit rule `json()`), and the formats `expression` and
  `template` (a text field with a "variables" menu fed by `variables`), `cron`, `duration`, `command`,
  `event-type` (a select fed by the event catalog), `time-zone`, `permission` (`PermissionSelectField`). An unknown
  keyword falls back to JSON text. It works with `useForm`, so Save stays disabled while a value is invalid.
- `CodeEditor` (`kit/src/components/code`): `<CodeEditor language="yaml" | "json" value onChange readOnly?
  errors={[{ line, column, message }]} schema? label placeholder? />`: CodeMirror 6, loaded lazily, colours from the
  kit's tokens, underlines and a gutter mark per error, completion of keys and enum values from a JSON Schema at the
  cursor's path. Ported from RateBell (`web/src/components/CodeEditor.tsx`, `web/src/lib/bot-schema.ts`) and made
  generic.

### Flows module (`modules/flows`)

Id `flows`, group `operations`, order 20, icon `workflow`, permission `flows:read`,
`serverPlugin.api: '/api/v1/qcli/flows/steps'`. Texts in the 11 languages, one message file per language; a test
keeps keys and placeholders equal. Per-page and per-section error boundaries. Routes under `/x/flows`:

- **List** (`/`): name, title, trigger (an icon and a short text such as "On store:order.created", "Every day
  09:00"), state (enabled, disabled, draft only, missing), origin badge, last run with its status. Search, the
  enabled filter, page and size in the URL. Actions by permission: New, Import, Run, Enable or Disable, Duplicate,
  Export, Delete (confirmed; names the active runs).
- **Builder** (`/new`, `/<id>/edit`), two views of the same draft, kept in `?view=`:
  - **Visual** (`@xyflow/react`): the palette built from `GET /steps` and grouped by `group` (unavailable types
    greyed with the reason); drag or click to add, drag between ports to connect; a node card shows icon, name,
    type and a one-line summary; a settings panel with the name, the `SchemaForm` of the type, the retry, timeout
    and error policy, and the node's id (editable until first saved). Expression and template fields offer the
    variables available at that node: the trigger's output and the outputs of the nodes that can run before it.
    Undo and redo, delete, tidy up (auto layout), fit to view. Issues from validation are listed and marked on
    their nodes.
  - **Code**: the flow as YAML (`POST /yaml`), edited in `CodeEditor`, checked by the server 400 ms after typing
    stops (`POST /yaml/check`), completion from `GET /schema`. Going back to Visual applies the text; it is refused
    while the text has errors (the list of problems is shown). A definition without positions is laid out
    automatically (layered, top to bottom); positions that exist are kept.
  - Save (disabled while a setting is invalid, naming the node, or while the code has errors) sends
    `expectedRevision`; a 409 keeps the local draft and offers Reload or Overwrite. Validate. Publish asks for a
    note and shows `permission_escalation` and `invalid_definition` readably. Run draft. Leaving with unsaved
    changes asks first.
  - A code flow opens read-only in both views with "From <source title>: <detail>" and Duplicate.
- **Detail** (`/<id>`, `?tab=overview|versions|runs`): overview (the published graph read-only, trigger, state,
  permissions, the latest runs); versions (paged; view a version's graph and code; Restore after a confirmation);
  runs (paged, filter by status in the URL).
- **Run dialog**: a form from the manual trigger's `inputSchema` when there is one, else a JSON text (Run is
  disabled while it is not valid JSON); "Run the draft" only with `flows:edit`.
- **Run detail** (`?run=<id>`): status, times, trigger, error; the graph with the nodes that ran coloured by status
  and the path taken; each step's rendered input, output, attempts and error; Cancel and Retry by status and
  permission; refreshed by `flow:run-*` events.
- **Import** (`/import`): paste YAML or pick a file; checked live; lists the flows it would create or overwrite;
  Import is disabled while there are errors. **Export** downloads `<name>.flow.yaml`.
- **Sources** (a panel for `flows:admin`): the sources with their state, error and Reload.
- **Overview** additions: a card "Flows" (enabled flows, runs today, failed runs today), attention items for runs
  failed in the last 24 hours and for source errors, palette entries per flow.

## 14. Terminal

Processor `flows` (every subcommand has `--json`, whose output is the API's answer; destructive ones need `--yes`):

```
flows list [--q] [--enabled] [--skip] [--take]      # lists page with --skip/--take, as the other plugins' commands
flows show <name> [--yaml]
flows check --definition <yaml>            # the problems, with line and column
flows validate <name>
flows import --definition <yaml|json> [--overwrite]
flows export <name> [--json]               # YAML by default
flows publish <name> [--note <text>]
flows enable <name> | flows disable <name>
flows duplicate <name> --as <new-name>
flows delete <name> --yes [--force]
flows run <name> [--input <json>] [--draft] [--wait]     # --wait: the final status; exit code 1 unless completed
flows runs [--flow <name>] [--status <s>] [--skip] [--take]
flows runs show <id> | flows runs cancel <id> | flows runs retry <id>
flows runs prune --older <duration> --yes
flows steps                                 # the step catalog
flows sources | flows sources reload <id>
```

(`flows runs show` replaces the issue's `flows run show`, because `flows run <name>` takes a name.)

## 15. MCP tools

Provider in the plugin, same permissions as the API: `flows_list`, `flows_get`, `flows_steps`, `flows_schema`,
`flows_check_yaml`, `flows_validate`, `flows_save_draft` (a definition or YAML), `flows_import`, `flows_export`,
`flows_publish`, `flows_set_enabled`, `flows_run`, `flows_runs`, `flows_run_get` (with its steps),
`flows_run_retry`, `flows_run_cancel`. An agent writes a flow as YAML, checks it with `flows_check_yaml`, and only
then saves it.

## 16. Storage

Migration source `qcli-flows`, migration `1`. Names through the `Qcli` helper. Dates as ISO text, JSON as text,
column types per dialect as the messaging store does.

- `QcliFlows`: Id (key), Name (unique), Title, Description, Enabled, DraftJson, DraftRevision, PublishedVersion,
  DraftChanged, TriggerType, TriggerEvent, TriggerCron, TriggerTimeZone, TriggerFilter, MaxConcurrentRuns,
  Overlap, MaxQueued (the published version's trigger and limits, kept on write so triggers and the worker read
  no document), Origin, OriginSource, OriginDetail, ContentHash, Missing, EnabledBySource, LastRunId, LastRunStatus, LastRunAt,
  CreatedAt, CreatedBy, UpdatedAt, UpdatedBy.
- `QcliFlowVersions`: FlowId + Version (key), DefinitionJson, Note, PublishedAt, PublishedBy.
- `QcliFlowRuns`: Id (key), FlowId, FlowName, FlowVersion, Status, TriggerJson, InputJson, StateJson, OutputJson,
  ErrorJson, DraftDefinitionJson, CorrelationId, Hops, DedupKey (unique, nullable), CancelRequested, StartedBy,
  CreatedAt, StartedAt, CompletedAt, WakeAt, ClaimToken, LeaseUntil. Indexes: (Status, WakeAt), (Status, CreatedAt), (Status, FlowId), (FlowId, CreatedAt), (CreatedAt), (CompletedAt).
- `QcliFlowRunSteps`: RunId + Seq (key), NodeId, Type, Status, Visit, Attempt, Port, InputJson, OutputJson,
  ErrorJson, StartedAt, CompletedAt.

The store interface is the Node reference's `plugins/flows/store.ts`. Binding points from it: `Origin` holds `ui` or
`code` and the list filter `origin=<source id>` matches `OriginSource`; `originTitle` is not stored (the service
reads it from the source registry); a claimed run is `running`; the last-run columns move when a run is created,
checkpointed or retried, not when it is claimed; a checkpoint's step inserts replace rows of the same `seq` (a run
resumed after a crash writes its pure steps again); `claimRuns` reads candidates oldest first (at most ten times the
limit, so a flow at its limit cannot starve the others), counts active runs with one grouped query for the flows
that have a queued candidate, and claims with one update that repeats the due condition. Both stores pass one test suite; the SQL store also with two store
instances on one database (one claim wins).

Binding points from the Node performance check (the measurement: 200 flows on one event, 2,000 events, 400,000
runs on a SQLite file: 834 runs a second, 9.6 statements a run, no drop, flat heap):

- **The worker does not wait for the poll while there is work.** A claim that came back full with free slots, or a
  slot freed after a full claim, makes it claim again at once.
- **Claim candidates** are read by one statement made of three indexed branches joined with UNION ALL, each cut at
  the cap: queued runs by `CreatedAt`, waiting runs whose `WakeAt` is due, running runs whose lease expired. No
  branch looks at `CancelRequested`.
- **Cancelling a waiting run** sets its `WakeAt` to the epoch with the flag, so the run is due at once.
- **The per-flow count of active runs** is grouped by status over (Status, FlowId), not filtered by a list of flow
  ids.
- **Step rows** of a checkpoint are written with multi-row inserts of at most 100 rows; a batch of trigger starts
  with multi-row inserts of 50 and one last-run update per flow and batch.
- **A runs list filtered by several statuses** is a UNION of one query per status over (Status, CreatedAt), so it
  never walks the whole table.
- `GET /steps` builds its catalog once per registry signature, not per request.
- Each server keeps a measurement script outside its test suite (Node: `npm run smoke:flows`) and reports the same
  two scenarios before a release.

## 17. Jobs defined at runtime (jobs plugin)

Jobs created from the Console, the terminal, the API or files, on the same scheduler, history, retries, events
and Console page as code jobs. A code job stays as today (only its schedule and options are editable).

**Definition** (stored as JSON; YAML as in section 8, same reader, writer rules and error shape):

```yaml
name: prune-flow-runs
title: Prune old flow runs
description: Keeps a month of flow runs.
enabled: true
schedule: "0 3 * * *"
time_zone: Europe/Bucharest
permissions: [commands:execute, flows:admin]
run:
  type: command
  commands: ["flows runs prune --older 30d --yes"]
  continue_on_error: false
retry:
  times: 2
  delay: 1m
  strategy: exponential
timeout: 10m
overlap: skip
notify_on_failure: true
group: maintenance
tags: [flows]
```

- Keys, in the order written: `name` (`^[a-z][a-z0-9-]{0,59}$`, unique among runtime jobs), `title`, `description`,
  `enabled` (default true), one of `schedule` (cron as section 6) with `time_zone`, `interval` (a duration, at
  least `10s`) or `on_event` (a type or `ns:*`) with `filter` (an expression, only when the flows plugin is
  installed; else 400 `flows_required`), or none (manual only); `permissions`; `run`; `retry`; `timeout` (default
  `5m`, at most `24h`); `overlap` (`skip` default, `queue`, `cancel`); `notify_on_failure` (default false: a system
  notification of severity error, key `jobs:failed:<name>`, resolved by the next successful run); `group`; `tags`.
- **`run.type`:**
  - `command`: `commands` (a list, at least one), `continue_on_error`. The command action of section 3.4.
  - `http`: `method`, `url`, `headers`, `body`, `expect_status`. The HTTP action, with the jobs plugin's
    `httpAllowedHosts`; requires `http:request` in `permissions`.
  - `flow`: `flow` (a name), `input`, `wait` (default true: the job run ends with the flow run's status, and is
    cancelled with it; false: it only starts it). Needs the flows plugin (400 `flows_required`) and `flows:run`.
  - With the flows plugin installed, any available step type of its registry that has ports `out` only
    (`messaging.send`, …), its settings under `with`, run once through the service `flows` (`runStep(type, config,
    caller)`).
- Parameters and templates: see "Parameters" below (this replaces the earlier rule that nothing in a job is a
  template).
- **Run identity:** the caller `{ userId: 'job:<name>', userName: 'job:<name>', permissions }`. Saving a job whose
  permissions the editor does not all hold is 403 `permission_escalation`; file jobs are not checked. This replaces
  the issue's `jobs:identity`. Everything stays under `jobs:manage` (reads `jobs:read`).
- A runtime job is registered on the scheduler with the id `def:<name>` and carries `origin` (`ui` or `file`),
  `kind` (`run.type`) and `definitionVersion`; code jobs answer `origin: 'code'`. The run log gets each command's
  text, or the HTTP status, or the flow run's id and status; a run's properties record `definitionVersion`.
- **Storage:** `ICliJobDefinitionStore` (definitions with `revision`, versions): a JSON file
  `<dataDir>/jobs/definitions.json` by default; SQL with the `database` setting (tables `QcliJobDefinitions`,
  `QcliJobDefinitionVersions`, source `qcli-jobs`; .NET in `jobs-efcore`, as an upgrade of the existing source).
  Every save is a version. Run history on Node and Python stays in memory, as today.
- **API** under `/api/v1/qcli/jobs/definitions`: `GET /` (paged, `q`), `POST /`, `GET /{id}` (id or name, with
  `revision`), `PUT /{id}` (`expectedRevision`, 409 `conflict`), `DELETE /{id}`, `POST /{id}/test` (`{}` → runs now,
  outside the schedule, and answers the finished run with its log; at most the job's timeout), `GET
  /{id}/versions`, `POST /{id}/versions/{n}/restore`, `GET /schema`, `POST /yaml/check`, `POST /yaml`, `POST
  /import`. Errors as section 11, plus `flows_required` and `code_job` (409 on a file job).
- **Answers** (camelCase; the Console's jobs module is built against these): a definition is answered as
  `{ id: 'def:<name>', name, origin: 'ui' | 'file', kind, revision, enabled, definition, originSource?, originDetail? }`;
  `POST /` takes `{ definition }`, `PUT /{id}` takes `{ definition, expectedRevision }` and a 409 `conflict` carries
  the current `revision`; versions are `{ items: [{ version, savedAt, savedBy }], total }` and `GET
  /{id}/versions/{n}` adds `definition`; `POST /yaml/check` answers `{ jobs: [{ name, definition, line, issues }],
  errors }` with the error shape of section 8; `POST /yaml` takes `{ definition }` or `{ ids }` and answers
  `{ yaml }`; `POST /{id}/test` answers `{ status, duration, error?, logs: [{ timestamp, level, message }] }`
  (`duration` in milliseconds); `GET /schema` answers the JSON Schema of one document and, beside it, `kinds:
  [{ type, title, configSchema, available }]`: the kinds a job may run on this server, with `configSchema`
  property names equal to the keys of `run` (of `run.with` for a flows step type). A job in the jobs list carries
  `origin` (`code` when it is not a runtime job), `kind` and `definitionVersion`.
- **Files:** `addJobFiles`, `addJobDirectory` and the settings; names `*.job.yaml`, `*.job.yml`, `*.job.json`; the
  rules of section 12 (a file job is read-only; a broken file keeps the last good one; a removed file unregisters
  the job and keeps its history).
- **Terminal** (the server `jobs` processor): `jobs add --name <n> [--title] (--cron <c> [--time-zone] | --interval
  <d> | --on-event <t>) (--command <cmd>... | --http-url <u> [--http-method] | --flow <name>) [--permission <p>...]`,
  `jobs edit <name> …` (the same options), `jobs rm <name> --yes`, `jobs enable|disable <name>`, `jobs show <name>
  [--yaml]`, `jobs test <name>`, `jobs versions <name>`, `jobs import --definition <yaml>`, `jobs export <name>`.
  MCP: `jobs_definition_list`, `jobs_definition_get`, `jobs_create`, `jobs_update`, `jobs_delete`, `jobs_test`.
- **Events:** `job:created`, `job:deleted` (audience `jobs:read`), added to the catalog. Audit: `jobs.create`,
  `jobs.update`, `jobs.delete`, `jobs.test`.
- **Console (jobs module):** "New job" and "Edit" (kind, when it runs, the kind's settings through `SchemaForm`
  from `GET /definitions/schema`, permissions, options), a Code view of the YAML with live checking, "Test run"
  showing the log and result, a Versions tab with Restore, origin and kind badges; the flow kind lists the server's
  flows and is hidden without the flows plugin. Save disabled while invalid; a 409 keeps what was typed.

Decisions from the Node reference (these win over the names in the bullets above):

- **Terminal:** `jobs definitions list | show <name> [--yaml] | create --definition <yaml|json> | update <name>
  --definition | delete <name> --yes | test <name> | versions <name> | restore <name> <n> | check --definition |
  import --definition [--overwrite] | export <name>`, each with `--json`. **MCP:** `jobs_definitions_list`, `_get`,
  `_schema`, `_check_yaml`, `_save`, `_delete`, `_test`. **Audit:** `jobs.definition.create | update | delete |
  restore | import | test`. **Events:** `job:created`, `job:updated`, `job:deleted`, `job:source-error`.
- `POST /yaml/check` and `POST /yaml` change nothing and need only `jobs:read`.
- A job cannot be renamed (`invalid_field` on `name`). `retry.times` defaults to 0. A disabled job is registered
  as stopped. Deleting a job keeps its history as far as the scheduler keeps it.
- `notify_on_failure` raises after the last attempt, not after each.
- A test run is not in the history and has no retries and no overlap rule. Its status is one of `completed`,
  `failed`, `timed_out`, `cancelled`.
- An `on_event` job ignores events that carry its own job id.
- A job of kind `flow` that waits follows the run with an implicit `flows:read`.
- `GET /schema` `kinds` lists `command`, `http`, `flow` and the flows step types whose only port is `out`;
  `configSchema` property names are the camelCase keys of `run`.
- Answers also carry: `definitionVersion` on a definition and on list rows; `description`, `group` when set; a
  file job has `revision` 1 with `originSource` and `originDetail`; a version row may carry `note`; `POST /import`
  answers 201 `{ definitions: [...] }`; `GET /{id}` takes the name or `def:<name>`; a single `expect_status` value
  is read as a list of one.
- **Permissions (this replaces "everything stays under `jobs:manage`").** A new permission `jobs:edit` ("Create,
  edit and delete jobs defined at runtime", group Jobs) guards every write of a definition: `POST /`, `PUT /{id}`,
  `DELETE /{id}`, `POST /{id}/versions/{n}/restore`, `POST /import`, the matching commands and MCP tools, and the
  buttons of the Console. `jobs:manage` keeps what it meant before this work: trigger, pause, resume, stop, cancel
  and change the schedule of any job, and it also covers `POST /{id}/test`. Reading definitions, the schema, the
  YAML check and export need `jobs:read`. Holding `jobs:edit` does not let a person grant a job what they do not
  hold (`permission_escalation` stays). A token or group that had `jobs:manage` before this release gains nothing
  new by itself.
- **A job can run any action.** With the flows plugin installed, the kinds of a job are `command`, `http`, `flow`
  and every available step type that is an action: the built-in `action.notify` and `action.publishEvent`
  (`action.command` and `action.http` are the kinds `command` and `http`), every plugin step, host step and custom
  action whose ports are `out` or `out` and `error`. Control steps and triggers are not kinds. The settings are
  written under `with`; templates in them see `{ job: { id, name }, run: { id }, secrets }`. The job's permissions
  must cover the type's required permissions (`permission_denied` at save, as issue `invalid_field` on
  `permissions`, and again at run). A failure of the action fails the job run with its code and message.
- The YAML reading and writing core is shared in the abstractions (`definitions/definition-yaml`); the YAML
  library is passed in by each plugin, so the abstractions keep no dependency.

## 18. Examples

The canonical files are in `docs/superpowers/specs/flows-examples/`; the three demos hold byte-equal copies and
enable the directory sources on them; the docs site reads them at build time. They are also read vectors.

| File | Shows |
|---|---|
| `hello.flow.yaml` | a manual trigger with an input schema, `set`, a template, `notify`, `end` with an output |
| `failed-job-alert.flow.yaml` | the event trigger `job:failed` with a filter, `if`, `notify` with a link |
| `weather-check.flow.yaml` | a schedule trigger, `http` (Open-Meteo), `switch`, retry, `on_error` |
| `welcome-user.flow.yaml` | the event `user:created`, `wait`, `command`, `publish_event` |
| `roll-dice.flow.yaml` | the demo's own step `demo.roll_dice` (output `{ value }`, 1 to 6) and branching on it |
| a flow added in code in each demo's entry (`hello-from-code`) | flows from code |
| `prune-flow-runs.job.yaml`, `ping-site.job.yaml`, `daily-hello.job.yaml` | a command job, an HTTP job, a job that starts a flow |

**Larger examples** (added with sections 7a to 7d; same rules: canonical files in `flows-examples/`, copied into
the three demos, each with a test that runs it end to end, and each explained step by step in the docs). They
exist to show a real process, so each uses lanes, parameters, people and error handling together:

- `order-fulfilment.flow.yaml`: a webhook starts it with an order; a check refuses an empty order; a loop goes
  over the lines and totals them; a switch on the total sends orders over a limit to a task for the group
  `finance` (approve, reject, with a note and a 2-day due that escalates to `admin`); approved orders trigger a
  job and send a message; every failure lands on one notify step. Lanes: System, Finance, Warehouse. About 15
  steps.
- `incident-response.flow.yaml`: starts on `job:failed`; waits up to ten minutes for a `job:completed` of the same
  job (the job recovered by itself: log and end); otherwise asks the group `admin` what to do (retry the job,
  ignore, escalate); retry triggers the job and waits for it, with two retries and an error branch; escalate
  runs the flow `refund-approval`-style subflow `notify-on-call` and publishes `incident:escalated`. Lanes:
  Monitoring, Operations.
- `employee-onboarding.flow.yaml`: started by hand with parameters (name, email, team, start date, manager); a
  task for the manager named in the input (an actor from the run) to confirm the equipment; a loop over a
  checklist variable that creates one task per item for the group `it`, one after the other; a custom action
  `create_account` (shipped by the demo with `addAction`); a wait until the start date; a welcome notification.
  Lanes: HR, Manager, IT.
- `notify-on-call.flow.yaml`: the small flow the incident example runs as a subflow.

## 19. Documentation

- Docs site (web-cli `apps/docs`): a "Flows" section (overview, quick start, definitions, YAML, files and code,
  triggers, steps, your own steps, expressions, runs, Console, terminal and MCP, permissions, API, examples) and a
  "Jobs defined at runtime" page in the jobs section; sidebar labels in the 11 languages.
- AI guide: `docs/ai/07-flows.md` (stable headings, linked from `llms.md`), the Console pages table in
  `03-server-plugins.md`; mcp-cli's bundled copy refreshed.
- Each server's README (plugins, settings, Console pages, events, commands tables; "Flows" and "Jobs defined at
  runtime" sections), the plugin READMEs, each demo's README, the Console's `docs/extensions.md`, the module
  READMEs, the kit README (SchemaForm, CodeEditor), the workspace `CLAUDE.md`.

## 20. Build order

1. This contract, the vectors and the examples.
2. Node (reference): core prerequisites, flows plugin, YAML, sources, runtime jobs, demo. In parallel, the Console
   against this contract (kit pieces, flows module, jobs module).
3. Python and .NET in parallel, from the Node code and the vectors.
4. Documentation.
5. Release: Console, then the servers (the pin in each `plugins/admin/package.json`, the shared version), mcp-cli.

Every decision the Node implementation has to take beyond this text is added here under "Decisions from the Node
reference" before Python and .NET start.

**Second set of shared vectors** (for sections 7a to 7d, written from the Node reference and reviewed; they
bind the ports as the first set does): `2026-12-24-flows-engine-vectors-2.json` (at the level of the service: a
fake clock moved by `advance`, signals, tasks, loops, event waits, subflows, run limits, `run.error`, custom
actions incl. an HTTP stub), `2026-12-24-flows-validation-vectors-2.json`, `2026-12-24-flows-yaml-vectors-2.json`,
`2026-12-24-parameters-vectors.json`, `2026-12-24-jobs-definition-vectors.json`. Each file's `description`
says how its cases are run and which behaviours are intended although they may look like faults.

Cancelling a run whose step is executing: the worker looks for the cancel request every 2 seconds while a step
that is not inline runs, aborts that step's signal, discards whatever it returns, and ends the step row and the
run `cancelled`. A step that ignores its signal is left to finish; nothing it returns is used. Each server tests
this itself (the vectors use a fake clock).

A reload of a source reads the whole source again; the content hash only decides whether a flow is published
again. A task's title, description and comment are cut at 200, 2,000 and 4,000 characters when the task is made,
since they are rendered texts. An outcome's `style` is one of `default`, `primary`, `success`, `warning`,
`danger`.

A webhook's body: the signature is the HMAC of the raw request bytes, whatever the content type. The body is read
as JSON whatever the content type; an empty body is an empty `trigger.data`; a body that is not JSON answers 400
`invalid_json` and starts nothing.

**A signal that arrives before its step is parked is kept.** `signalRun(run, node, visit, result)` runs in one
store transaction that locks the run row and answers `delivered` (the run waits, parked on a signal at that node
and visit: the result goes into the token and the run is due at once), `recorded` (the run is unfinished and its
token is on that node and visit but not parked yet: the result is kept with the run, at most one per node and
visit) or `not_waiting` (anything else). The checkpoint that parks a step on a signal locks the same row and, if a
kept signal exists for that node and visit, takes it in that write and makes the run due at once, so one of the
two orders always sees the other. Kept signals go with the run when it ends. SQL: column `PendingJson` on
`QcliFlowRuns`. No producer retries or waits for the park.

**A task past its due time.** Reads never write. An open task whose due time has passed reads as `expired` (the
open filter is `Status = 'open' AND (DueAt IS NULL OR DueAt > now)` in the same statement, and a past-due task
asked for with `status=expired`, with no status filter, or by id is returned with status `expired`), while the
stored task stays open until the worker's sweep or one of claim, release, complete, reassign or cancel expires it;
such an action answers 409 `task_closed` with status `expired`, and the run leaves by `timeout` exactly once.

A step that waits when its run ends is closed with it: `cancelled` when the run was cancelled, `timed_out`
when a run limit ended it.

## 21. Verification

Shared vectors next to this file, copied into each server's fixtures:

- `2026-12-24-flows-expression-vectors.json`: `{ description, version, cases: [{ name, expression | template,
  context, result | error: { code, position? } }] }`.
- `2026-12-24-flows-validation-vectors.json`: `{ …, steps: [extra step types the cases use], permissions: [known
  names], cases: [{ name, definition, issues: [{ code, nodeId?, edgeId?, field? }] }] }`, compared as a set.
- `2026-12-24-flows-engine-vectors.json`: `{ …, cases: [{ name, definition, trigger, clock, script, expect }] }`.
  `script` maps a node id to the list of results its executor gives on successive calls (`{ output }`, `{ error:
  { code, message } }`, `{ hang: true }` for a timeout); nodes not in the script run their real implementation
  (control steps always do). The harness advances a fake clock to each `wakeAt`. `expect` is `{ status, error?,
  output?, vars?, steps: [{ nodeId, status, attempt, port? }] }`.
- `2026-12-24-flows-yaml-vectors.json`: `{ …, read: [{ name, yaml, flows?: [{ name, title, definition }], errors?:
  [{ line, column, code }] }], write: [{ name, flow: { name, title, …, definition }, yaml }] }`. Every `write` case
  is also read back.
- The files of `flows-examples/` must read without errors on every server.

Each server also tests what the plan's tasks name; the five review focus items of the plan have a named test each.

## 22. Rules added by the code review of 2026-12-25

These rules close defects an independent review found. They bind the three servers and, where named, the Console.
Where a rule changes an earlier section, this section wins.

### 22.1 Permissions and identity

- **Running a draft** (`POST /{id}/run` with `version: "draft"`, `flows run --draft`, the builder's Run draft, the MCP
  tool) checks the caller against the draft's `permissions` exactly as publishing does: 403 `permission_escalation`
  naming the missing ones. A code or file flow has no draft.
- **Runners are those of the latest published version**, whatever version is run, and **retry** checks them as a
  manual start does (403 `not_runner`). `POST /actions/{id}/test` of an action of kind `flow` checks the tester
  against the target's runners and permissions as a manual start would.
- **A templated flow name** (`run_flow` step, action of kind `flow`, job of kind `flow` whose `flow` contains `{{`)
  cannot be checked when saved. At run time such a step only starts a flow whose runners are empty; otherwise it
  fails with `permission_denied` ("<name> limits who may start it; name it without a template").
- **Custom actions have their own permission list.** A custom action gains `permissions` (list of strings, default
  empty; YAML key `permissions`). Creating, updating, restoring or importing an action checks that the person holds
  every one of them (403 `permission_escalation`). Inside the action a permission is held only when **both** the flow
  or job that uses it and the action's own list hold it; so an action with an empty list can run nothing that needs a
  permission, and editing an action can never do more than its editor may. The Console's action editor has the same
  permissions field as the flow settings. `GET /actions` and the step catalog entry return the list.
- **`events publish` and the `publish_event` step cannot forge another plugin's events.** `CliEventDeclaration` gains
  `publishable?: boolean` (default false). A type the catalog declares without it is refused: the command answers an
  error, the HTTP path 403 `reserved_event_type`, a literal type in a `publish_event` step is the validation issue
  `reserved_event_type`, and a templated one fails the step with `config_error`. A type the catalog does not know is
  allowed as before. No existing declaration is publishable; the demo's own example events are.
- The route gate reads `jobs:edit` for `PUT` and `DELETE` of a job whatever its name (a job named `test` is not the
  `/test` route).

### 22.2 Secrets

- **Only a bare reference.** An expression that reads `secrets` is exactly `secrets.<name>` or `secrets["<name>"]`,
  alone inside its `{{ }}`: no function, operator, filter or index around it. Anything else is the validation issue
  `secret_expression`, and the evaluator refuses it at run time as well.
- **Only where a step type allows it.** `FlowStepType` gains `secrets?: boolean`. The root `secrets` exists only while
  the settings of such a step are rendered: `action.http`, `action.command`, `messaging.send`, `databases.query`
  (parameters), the `run` of a custom action, and the HTTP and command kinds of runtime jobs. In every other step
  (`control.*`, `set`, `log`, `check`, `notify`, tasks, `publish_event`, `wait_for_event`, loops, flow `output`)
  a reference is the validation issue `secret_not_allowed` and the root is absent at run time.
- **A webhook's `secret` is a reference**: exactly `{{ secrets.<name> }}`. A literal is the validation issue
  `secret_literal`. The server secret that protects tokens missing answers 503 `not_configured` with no detail.

### 22.3 Text that becomes a command or SQL

- **Command lines** (`action.command`, a custom action of kind `command`, a job of kind `command`): the line is split
  into words before templates are rendered, and each word is rendered on its own, so a value never adds a word.
  A word that consists of one expression only and renders to text starting with `-` that is not a number fails the
  step with `config_error` ("a value cannot be a flag"); write the flag in the line itself.
- **`databases.query`**: `sql` is not a template (`{{` in it is the validation issue `sql_template`; values go in
  `parameters`). The read-only check knows each dialect's quoting: PostgreSQL dollar-quoted strings (`$$`, `$tag$`)
  and `E''` strings with backslash escapes, MySQL backslash escapes; a statement it cannot read with certainty is
  refused. A read on PostgreSQL is sent with the extended protocol (one statement by construction). On SQL Server,
  where the keyword check is the only guard, `openquery`, `openrowset`, `opendatasource` and `xp_`/`sp_` names are
  refused too.

### 22.4 Webhook

Rate-limit entries exist only for known tokens (an unknown token answers 404 without an entry) and the map is swept
of expired entries; the body is read only after the token and the flow checks passed, and never more than 256 KB.

### 22.5 Engine and stores

- **A cancel is never lost.** A run saved as `waiting` while its row has a cancel requested is due at once (wake time
  the epoch) on every store. The claim query and the conditional update agree on what is due.
- **`maxRunDays` bounds every wait.** A wait without a deadline is parked until `startedAt + maxRunDays`; a wait with
  one until the earlier of the two. When that time comes the run ends `timed_out`.
- **`maxRunSeconds` counts across claims**: the active time a run has used is kept in its state, so a run reclaimed
  after a crash does not get a new budget.
- **Ending a run is repeatable.** Closing its tasks, cancelling its children and signalling its parent happen before
  the final save and are idempotent, so a crash in between repeats them when the run is reclaimed. A parent that waits
  on a child also looks at the child every 5 minutes and leaves by the child's result if it ended unseen.
- **A subflow is started once.** The child of a `run_flow` step is started with the key `<parent run>:<step>:<visit>`;
  starting again with the same key answers the existing child.
- **`maxConcurrentRuns` holds across replicas.** On PostgreSQL, MySQL and SQL Server the claim counts the slots and
  takes the queued runs in one transaction that locks the flows concerned; SQLite has one writer already.
- **A flow's row is not written at every checkpoint**: its last-run fields are written when a run starts and ends.
- **Nothing reads "the first 100 step rows"**: cancelling children and rebuilding event waits read the waiting steps
  of a run, all of them.
- **Loops:** entering a loop from outside (not from its own body) starts it over with the newly rendered items.
- **Steps closed with their run** include a step waiting for a retry.
- **An `inline` plugin step** has the step timeout and the abort signal like any other; only its checkpoint is shared.
- **Tasks go with their runs.** Pruning runs and deleting a flow delete the tasks and task actors of those runs;
  deleting a flow with `force` closes its open tasks first (their notifications too).
- A later wake-up never replaces a nearer one in a worker, and a worker tracks its claims by claim token.
- Closing the tasks of a run reads and updates them in one statement or one locked transaction, and creating a task
  for a run that ended meanwhile closes it at once.

Event waits are kept in the memory of one instance until the event transport of the next contract; that contract
moves them into the store.

## 23. Tracing and debugging a run

So a person can see whether a flow works, what each step saw and decided, and where and why a run stands still.
Binds the three servers, the terminal, the MCP tools and the Console.

### 23.1 Why a run waits (every run, always)

A run that is `queued` or `waiting` says what it waits for. `GET /runs/{id}` and each item of `GET /runs` carry
`waitingFor`, absent for other statuses:

```json
{ "kind": "task", "nodeId": "review", "since": "2026-12-25T10:00:00.000Z", "until": "2026-12-27T10:00:00.000Z",
  "ref": "<task id>", "detail": "Finance reviews the order: groups finance" }
```

| `kind` | When | `ref`, `detail` |
|---|---|---|
| `task` | a task step waits for a person | the task id; the task's title and its actors |
| `event` | `wait_for_event` | the event type; the type and the `match` values |
| `timer` | `wait` | none; "until <time>" |
| `retry` | a failed step waits for its next attempt | none; "attempt 2 of 3: <the error's message>" |
| `subflow` | `run_flow` waits for its child | the child run id; the child's flow name and status |
| `debugger` | a debug run is paused (23.3) | none; "paused before <step name>" |
| `queue` | queued because the flow has `maxConcurrentRuns` runs already | none; "<n> of <max> runs of this flow are active" |
| `worker` | queued for more than 10 seconds for no other reason | none; "no worker picked it up" (flows disabled, worker stopped, or busy) |

`waitingFor` also carries `data`, the facts of the wait as fields, so a client writes its own translated sentence and
never reads `detail` (English, for terminals and logs): `task` `{ title, actors: { users, groups, permission? } }`;
`event` `{ type, match }`; `retry` `{ attempt, maxAttempts, error }`; `subflow` `{ flow, status? }` (`status` only on
`GET /runs/{id}`); `debugger` `{ step }` (the step's name); `queue` `{ active, max }`; `timer` and `worker` none.
`data` is stored with the wait (column `WaitDataJson`, at most 2 KB) and is on list items too.

`since` is when the wait began, `until` the time it ends by itself (a due time, a timeout, the next attempt, the end
of `maxRunDays`), `nodeId` the step (absent for `queue` and `worker`). The kind, the step and `since` are columns of
the run row (`WaitKind`, `WaitNodeId`, `WaitSince`; migration), written when the run parks and cleared when it
resumes, so the list needs no state; `queue` and `worker` are worked out when the answer is built (for a list: one
count per flow on the page). `GET /runs` takes `waitingFor=<kind>` (several, comma-separated) and `waitingOver=<duration>`
(e.g. `1h`, `2d`: waiting since longer than that), and sorts by `since` with `sort=waiting`.

### 23.2 Trace of a step (debug runs)

A run started with `debug: true` records for each step a `trace` on its step row (column `TraceJson`, at most 64 KB,
cut with `truncated: true`; secrets masked as everywhere):

```json
{ "evaluations": [ { "path": "url", "source": "https://api/{{ trigger.data.id }}", "value": "https://api/42" } ],
  "vars": { "total": 1400 },
  "decision": { "expression": "vars.total > 1000", "value": true, "port": "true" },
  "mocked": false,
  "events": [ { "at": "…", "what": "started" }, { "at": "…", "what": "parked", "detail": "task <id>" },
              { "at": "…", "what": "resumed", "detail": "signal: task completed" } ] }
```

- `evaluations`: every template and expression of the step's config that contains an expression, in the order of
  the config, with its text and the value it rendered to (at most 50 per step, each value cut at 2,000 characters).
- `vars`: the run's variables as the step saw them (cut at 16 KB).
- `decision`: for `if`, `switch`, `check`, a loop's test and a task's outcome: what was evaluated, its value and the
  port taken.
- `events`: what the engine did with the step: `started`, `retry scheduled` (with the error and the time),
  `parked`, `resumed` (with the reason: `signal`, `timer`, `cancel`, `lease expired`), `timed out`, `aborted`,
  `mocked`.

A run that is not a debug run records none of it and costs nothing more. `debug` needs `flows:edit` besides
`flows:run` (403 `forbidden`). A debug run has `debug: true` on the run and in the lists (filter `debug=true|false`),
is started from any version, and is otherwise an ordinary run.

### 23.3 Pausing, stepping and mocking (debug runs)

The start of a debug run takes, besides `input`:

- `pause`: `"first"` (pause before the first step), `"each"` (before every step) or absent;
- `breakpoints`: step ids to pause before;
- `mocks`: `{ "<step id>": { "port": "out", "output": { … } } }`: such a step is not executed; it ends `completed`
  by that port with that output (`trace.mocked` true). The port must be one of the step's; an unknown step id or
  port is 400 `invalid_request`. A trigger, `end` and `fail` cannot be mocked.
- `fromRun`: a run id whose `input` and trigger payload are used instead of `input` (also allowed without `debug`).

A paused run is `waiting` with `waitingFor.kind = "debugger"`; nothing of the step has run. A pause ends by itself
after 1 hour: the run is cancelled with the error code `debug_timeout`.

`POST /runs/{id}/debug` (`flows:edit` and `flows:run`; 409 `not_paused` when the run is not paused; 409
`not_debug` for an ordinary run) with `{ action, breakpoints?, mocks? }`:

| `action` | Effect |
|---|---|
| `step` | runs the step it stands before and pauses before the next one |
| `continue` | runs until the next breakpoint, a wait or the end |
| `stop` | cancels the run |

`breakpoints` and `mocks` in the body replace the run's. They are kept in the run's state. The pause is a signal
wait like any other, so it survives a restart and works across server copies.

### 23.4 Terminal and MCP

- `flows run <name> [--draft] [--debug] [--pause first|each] [--break <step>...] [--mock <step>=<port>[:<json>]]
  [--from-run <id>]`.
- `flows run show <id>` prints `waitingFor` in words; `flows run trace <id> [--step <id>]` prints each step with its
  evaluations, decision and events; `flows run debug <id> step|continue|stop`.
- `flows runs --waiting-for <kind> --waiting-over <duration> --debug`.
- MCP tool `flows_run_explain` (`flows:read`): for a run id, its status, `waitingFor`, the failing step with its
  error and rendered input, and the trace when there is one: the answer to "why did this run fail" and "where is it
  stuck".

### 23.5 Console

- **Runs list:** a "Waiting for" column (the kind as a badge, the detail, how long), filters for the kind and for
  "waiting longer than", a Debug badge.
- **Run detail:** under the status, a line that says what the run waits for, since when and until when, with a link
  to the task or the child run; for `queue` and `worker` what to do about it. Each step of a debug run shows its
  trace: the evaluations as "text → value", the variables, the decision, the engine's events with times. A button
  "Run again with this input" (asks: published version or draft, debug or not).
- **Builder: Debug.** Next to "Run draft", "Debug" opens a dialog (input or a recent run's input, pause at the first
  step by default) and starts a debug run of the draft. The canvas then shows the run live: steps coloured by status,
  the step the run stands before marked, breakpoints toggled by clicking a step's marker (kept per flow in the
  browser). A panel shows the selected step's input, output, error and trace and the run's variables, and offers for
  a step that has not run "Skip with this output" (a mock: port and JSON). Toolbar: Step, Continue, Stop, Restart.
  The builder stays read-only while a debug run of it is open; closing the panel leaves the run as it is.
- All texts in the 11 languages.

### 23.6 Tests

`waitingFor` for each kind on every store, cleared on resume; the list filters; a debug run's trace for a template,
an `if`, a retry, a wait; nothing recorded for an ordinary run; pause first, each and breakpoints; step, continue,
stop; a pause survives a restart of the engine; mocks (port and output used, the step not executed, a bad port
refused); `fromRun`; the permission rules; `debug_timeout`. Shared vectors: engine vectors gain debug cases (start
options → the sequence of pauses, step rows and traces).

## 24. A faulty file is its own fault (2026-12-25)

Found when a new validation rule made three demo files invalid and no flow ran on the server. Changes section 12;
binds flow sources and job sources on the three servers.

- A file (or item) of a source that cannot be read, fails validation or repeats a name is **that item's** fault. The
  other items of the source load, and the worker and the triggers start. An item that was good at the last load keeps
  that good definition while its file is faulty.
- The fault is reported, never silent: the source's `error` (the first message, plus "(and N more faulty items)"),
  the list `faults: [{ item, message }]` on the source's state and in `GET /sources`, the notification and the
  attention item of the source, the events `flow:source-error` / `job:source-error`, and the log.
- Startup, reload and the file watcher behave the same.
- `failOnError` covers only a source that cannot be loaded at all (a named file that does not exist, a directory
  that cannot be read, a package that is not installed).
- A failure that does stop the flows plugin from starting is logged as an error whatever logger the host set.
- Each server has a test that starts its demo from the demo's own entry, requires that no source reports an error,
  and runs one flow to completion.

## 25. Flows overview (2026-12-26)

One place that answers "are the flows healthy, what runs now, what fails, what is slow", as the Events page has
since its Overview tab.

### 25.1 `GET /flows/stats`

Permission `flows:read` (who has it sees every run already). Query `range`: `1h`, `24h` (default) or `7d`; anything
else is 400 `invalid_field` (`range`). The answer is computed from the stored runs when asked: it is the same on
every copy and after a restart, and no sampler runs.

```
{
  "range": "24h",
  "from": "2026-12-25T10:00:00.000Z",     // to - range
  "to":   "2026-12-26T10:00:00.000Z",     // now, rounded up to the next bucket boundary (UTC)
  "bucketSeconds": 3600,                  // 60 for 1h (60 buckets), 3600 for 24h (24) and for 7d (168)
  "flows": { "total": 12, "enabled": 9 },
  "now":   { "running": 2, "waiting": 5, "queued": 0, "waitingSince": "2026-12-26T08:12:00.000Z" },
  "runs":  { "total": 340, "completed": 301, "failed": 21, "timedOut": 3, "cancelled": 8, "active": 7 },
  "durationMs": { "avg": 840, "p95": 4100, "max": 61000, "sample": 333 },
  "buckets": [ { "at": "2026-12-25T10:00:00.000Z", "started": 14, "completed": 12, "failed": 1 }, ... ],
  "topFlows": [ { "flowId": "…", "flowName": "…", "runs": 120, "failed": 4, "avgMs": 610, "lastRunAt": "…" } ],
  "failing":  [ { "flowId": "…", "flowName": "…", "failed": 9, "lastFailedAt": "…", "lastError": "step_failed" } ]
}
```

- `now` is not limited by the range: runs in each active status at this moment, and `waitingSince` the oldest
  time a waiting run has waited since (`null` when none waits).
- `runs` counts the runs **created** in `[from, to)` by the status they have now; `active` is queued + running +
  waiting among them; `total` is the sum of the five.
- `buckets` is dense (a bucket with nothing has zeros), oldest first. A run is counted in the bucket of its
  `createdAt`: `started` every run, `completed` those now completed, `failed` those now failed or timed out.
- `durationMs` is over the finished runs created in the range that have `startedAt` and `completedAt`, the most
  recently completed 5,000 of them at most (`sample` says how many): `completedAt - startedAt`, `avg` rounded to a
  whole number, `p95` by nearest rank, all three `null` when the sample is empty.
- `topFlows`: at most 10, most runs first, then name, then id; `failed` counts failed and timed out; `avgMs` from
  that flow's rows of the same sample (`null` when it has none); `lastRunAt` its latest `createdAt` in the range.
- `failing`: at most 10 flows with a failed or timed-out run in the range, most failures first, then the most
  recent failure, then id; `lastError` is the error code of the most recent one (`null` when it has none).
- Debug runs are counted like any other run. A run of a flow that was deleted keeps the name stored on the run.
- Command `flows stats [--range 1h|24h|7d]`: the same answer as text (flows, now, runs, duration, then the top
  and failing flows as tables), `--json` for the answer itself.

Settled by the Node implementation (the vectors are the judge):

- When `now` is exactly on a bucket boundary, `to` is the boundary after it.
- A flow appears once in `topFlows` and in `failing`, under the name stored on its latest run in the range (a
  deleted flow keeps that name, a renamed flow shows its newest).
- `lastFailedAt` is `completedAt`, or `createdAt` without one, of the latest failed or timed-out run; ties go to
  the larger run id; `lastError` is that run's error code.
- `avg` rounds half up; `p95` is element `ceil(0.95 * n) - 1` of the ascending list; a negative duration counts
  as 0.
- No `range` or an empty one is `24h`; a repeated `range` is 400. The permission is checked before the range.
- A bucket is found from the prefix of the stored ISO `createdAt` (16 characters for minutes, 13 for hours), so
  the grouping is the same on every database.
- MCP tool `flows_stats` (`range`), listed with the plugin's other read tools.
- A vector case with `"noRuns": true` seeds only the flows.
- The Console's runs list takes `rfrom` and `rto` in its URL (sent as `from` and `to`); "Waiting longest" asks for
  every wait kind, so queued runs count; a reload asks 30 s after the last answer and an event never causes one
  within 10 s of the last request.

Rules from the review of 2026-12-26:

- `stats` is a reserved flow name (with `runs`, `tasks`, `actions` and the others): a flow cannot be created or
  renamed to it; a flow that already has the name is reached by its id.
- `GET /flows/runs?flow=` with a value that matches no flow is used as a flow id (the runs of a deleted flow, or
  none): it is no longer 404. The Console links a flow's rows by flow id; a row of a flow that no longer exists
  opens its runs, never a flow page.
- MCP `flows_stats` with `range: null` is the default range on every server.
- The Console shows the time the answer was received as "Updated", not `to`. An event never causes a request
  while the poller is backing off after an error.
- The answer is cached for 10 seconds per range (events/cache spec 35.5), which bounds what a caller or many open
  pages can cost.
- The vectors also carry: an average that lands on .5, a negative duration, `now` off a bucket boundary, a debug
  run, two failures of one flow at the same time (the larger run id wins), two flows with the same name and run
  count (the id orders them), a waiting run without `waitSince`.

Cost: the counts are grouped in the store (by flow and status, and by bucket and status); only the duration
sample reads rows. The route has no cache; the Console asks it at most every 10 seconds.

Shared vectors `2026-12-26-flows-stats-vectors.json`: `{ now, flows: [...], runs: [...], cases: [{ range,
expected }] }`. Each server seeds its memory store and its SQLite store with them, sets the clock to `now` and
compares the whole answer.

### 25.2 Console: `/x/flows/overview`

A button "Overview" on the Flows list (first of the row of buttons) and a "Flows" link back. For `flows:read`.

- A range switch `1h | 24h | 7d` kept in the URL (`range`).
- Tiles: enabled flows (of total; opens the list filtered), running now, waiting now (with "oldest since …";
  opens the runs filtered by status), runs in the range, failed in the range with the share of finished runs
  (opens the runs filtered by status and time), duration average and p95, open tasks (only with `flows:tasks`).
- A chart of the buckets: started, completed and failed over time, with the chart parts the Events overview uses.
- Two tables: "Most active flows" (name, runs, failed, average duration, last run; a row opens the flow) and
  "Failing flows" (name, failures, last failure, last error; a row opens that flow's failed runs in the range).
- "Waiting longest": the five longest-waiting runs (the existing runs list, `sort=waiting`), a row opens the run.
- It reloads on `flow:*` events (at most once per 10 s) and otherwise every 30 s, never overlapping, backing off
  after errors and pausing in a hidden tab, as the Events page does. Empty states say what would fill them.
- Every text in the 11 languages.
