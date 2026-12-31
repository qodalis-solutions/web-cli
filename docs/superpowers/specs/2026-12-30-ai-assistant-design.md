# AI assistant: tell the server what you want

Status: design, 2026-12-30, corrected the same day after a builder's read of the code (section "Decided after the
builder check"). Issue: server-node#160 (roadmap qodalis-console#82). All three servers (Node is the
reference), the Console and its kit, web-cli (a terminal plugin), docs. Shared vectors:
`2026-12-30-ai-assistant-vectors.json` (written with the Node implementation, copied into each server's fixtures
like the tasks and connections vectors).

## Why

The owner wants a person to tell the server what they want in plain language and have it done: install a plugin,
create a flow, build a report, run a command, find out why a job failed. The server can already describe itself to
an AI (`/api/qd/mcp`: every command, the filesystem, the data explorer, jobs, flows, reports, tasks, messaging,
content, databases, docker, config), but only an outside
client (Claude Code through `@qodalis/mcp-cli`) can use that. A person in the Console or the terminal has no
assistant and has to know which page, command or YAML does what they want.

## Goals

1. A person with the permission `ai:use` writes a request in the Console or the terminal and the server carries it
   out with its own tools and commands, as that person.
2. Nothing changes without the person's approval, shown with the real arguments and a preview where one exists.
3. The person talks only to Qodalis. The model provider is a plugin the administrator chose; the interface, the
   stored conversations and the API are the same for every provider.
4. A provider states what each of its models can do; the server and the interfaces adapt to that list.
5. Three provider plugins in the first release: Anthropic, OpenAI-compatible, Ollama.
6. The assistant can run every server command and, behind its own switch, shell commands.
7. One contract in the Node, Python and .NET servers, checked by shared vectors.

## Non-goals (this round)

- Turns with nobody there to approve (scheduled or triggered assistant runs, a run identity).
- Chat channels through messaging (Telegram, Slack) and an "Ask AI" flow step. The service they will use
  (section 4.4) is in this round; the step and the channels are not.
- Writing plugin code on the server (that is `@qodalis/mcp-cli` with Claude Code).
- Answering questions that have nothing to do with the server. The instructions keep the assistant on the server
  and its data; there is no filter beyond that.
- Images or files made by the model.
- Provider built-in tools (web search, code execution, file stores).

## Anti-goals

- A second path around permissions, limits, masking or audit. Every action of the assistant goes through the tool
  service of section 3.1, which is also what the MCP endpoint uses.
- A provider key, URL or SDK in the browser or the terminal.
- A change made because text in a tool result said so, without the person seeing and approving the call.
- A recurring model call where a flow or a job does the work. "Every Monday send me the open tasks" becomes a flow.
- An interface that asks which provider is in use.

## Approaches

1. **A server plugin runs the conversation loop and calls the server's tools in process** (chosen). One loop for
   the Console, the terminal and later channels; the key stays on the server; conversations survive a restart;
   every tool written for the assistant is also an MCP tool and the other way round. Cost: the loop is written
   three times (Node, Python, .NET), kept equal by vectors and a scripted provider.
2. **The loop in the client** (the Console calls the provider through a thin proxy route and the tools over
   `/api/qd/mcp`). Less server code, but the terminal needs a second loop, approvals are enforced by the client
   (so not at all), nothing survives a closed tab or a restart, and usage cannot be limited reliably.
3. **Embed a vendor agent SDK on the server.** Fast for one provider in one language. Ties the product to that
   provider, brings its own permission and tool model next to ours, and has no equal in the three server languages.

## 1. Packaging

| | Node | Python | .NET |
|---|---|---|---|
| Core | `@qodalis/server-plugin-ai` | `qodalis-server-plugin-ai` | `Qodalis.Server.Plugin.Ai` |
| Anthropic | `@qodalis/server-plugin-ai-anthropic` | `qodalis-server-plugin-ai-anthropic` | `Qodalis.Server.Plugin.AiAnthropic` |
| OpenAI-compatible | `...-ai-openai` | `...-ai-openai` | `...AiOpenAi` |
| Ollama | `...-ai-ollama` | `...-ai-ollama` | `...AiOllama` |

- Console: `@qodalis/console-module-ai` (`modules/ai`). Terminal: `@qodalis/cli-ai` (`web-cli/packages/plugins/ai`,
  scaffolded with `qd init`).
- Plugin ids `ai`, `ai-anthropic`, `ai-openai`, `ai-ollama`. Load order: `ai` 66, providers 67. Each provider
  declares `requires: { "ai": "*" }`. `ai` declares `optional: { "databases": "*", "users": "*" }` and
  `provides: ["ai"]`.
- A provider joins the core the way `messaging-resend` joins `messaging`: the core plugin sets the plugin service
  `ai`; the provider's `createPlugin` gets it by name and calls `registerProvider(provider)`. The contract types of
  section 2 are exported by the core package (as `IQdMessageProvider` is by messaging), not by the abstractions.
- Everything shares the one Qodalis version of its release.

## 2. Provider contract

Names are the Node ones; Python and .NET use their idiom (`chat` as an async iterator / `IAsyncEnumerable`).

```ts
interface IQdAiProvider {
    readonly type: string;            // 'anthropic' | 'openai' | 'ollama' | a third party's id
    readonly title: string;
    readonly connectionType: string;  // the connection type this provider reads (section 2.2)
    models(connection: QdResolvedConnection): Promise<AiModelInfo[]>;
    chat(request: AiChatRequest, connection: QdResolvedConnection, signal: AbortSignal): AsyncIterable<AiChatEvent>;
}

interface AiModelInfo { id: string; title?: string; capabilities: AiCapabilities; listed: 'api' | 'table' | 'manual'; }

interface AiCapabilities {
    tools: boolean; parallelTools: boolean; streaming: boolean;
    images: boolean; files: boolean;
    reasoning: boolean;            // shows thinking and takes an effort level
    structuredOutput: boolean;     // answers in a given JSON schema
    promptCaching: boolean;
    contextWindow: number; maxOutput: number;
    prices?: { input: number; output: number; cacheRead?: number; cacheWrite?: number; currency: 'USD' }; // per million tokens
    [name: string]: unknown;       // newer capabilities; unknown names are ignored by the core
}

interface AiChatRequest {
    model: string; system: string; messages: AiMessage[]; tools: AiToolDefinition[];
    maxOutputTokens: number; effort?: 'off' | 'low' | 'medium' | 'high'; responseSchema?: object;
    cacheBreakpoints?: number[];   // message indexes after which the prefix is stable (ignored without promptCaching)
}
interface AiToolDefinition { name: string; description: string; inputSchema: object; }

type AiMessage =
    | { role: 'user'; parts: AiPart[] }
    | { role: 'assistant'; parts: AiPart[]; providerData?: { type: string; data: unknown } }
    | { role: 'tool'; callId: string; text: string; isError: boolean };
type AiPart =
    | { kind: 'text'; text: string }
    | { kind: 'reasoning'; text: string }
    | { kind: 'tool-call'; callId: string; name: string; args: Record<string, unknown> }
    | { kind: 'image'; mediaType: string; data: string /* base64 */ }
    | { kind: 'file'; name: string; mediaType: string; data: string };

type AiChatEvent =
    | { type: 'text'; delta: string }
    | { type: 'reasoning'; delta: string }
    | { type: 'tool-call'; callId: string; name: string; args: Record<string, unknown> }   // whole call, never partial
    | { type: 'usage'; input: number; output: number; cacheRead?: number; cacheWrite?: number }
    | { type: 'end'; reason: 'stop' | 'tool-calls' | 'length' | 'refused' | 'error'; message?: string;
        providerData?: unknown };
```

Rules for a provider:

- It **only translates**. It keeps no state between calls, stores nothing, and never calls a tool.
- A model without `streaming` yields one `text` event with the whole answer.
- `providerData` is whatever the provider must get back on the next call to continue correctly (for example signed
  reasoning blocks). The core stores it on the assistant message with the provider's `type` and passes it back only
  to a provider of the same `type`; another provider gets the message without it. `reasoning` parts are for
  display and are never sent to a different provider.
- Errors are mapped to `AiProviderError { code, message, retryAfterMs? }` with `code` one of `auth`, `rate_limited`,
  `overloaded`, `context_too_long`, `bad_request`, `unavailable`. The core retries `rate_limited`, `overloaded` and
  `unavailable` (three tries, backoff, honouring `retryAfterMs`) and shows the rest.
- It never logs the key and never puts request bodies in logs above debug level.
- The HTTP API each provider speaks is fixed (section 8), because the translation fixtures are shared by the three
  servers at the HTTP level: our request → the JSON body sent; the recorded response stream → our events. A vendor
  SDK may be used only where it sends that same body (the test captures HTTP).

### 2.1 Models and capabilities

- `models()` asks the provider's API when it has a listing (Ollama, OpenAI-compatible endpoints, Anthropic) and
  fills capabilities from a table shipped in the plugin, keyed by model id pattern. A model the table does not know
  gets conservative capabilities (`tools` false) and `listed: 'api'`.
- An administrator can add or correct a model by hand (`listed: 'manual'`): id plus capabilities, stored in the
  plugin's settings (`models` json). Manual entries win over the table.
- The core caches the list per connection for 10 minutes and after a settings change.
- A model without `tools` cannot be the assistant model. The settings form refuses it with the capability named.

### 2.2 Connections

Each provider plugin adds one connection type with `builder.addConnectionType`, kind `ai`, and a tester with
`addConnectionTester` that calls `models()`:

| Type | Fields |
|---|---|
| `anthropic` | `apiKey` (secret, required), `baseUrl` (url, advanced) |
| `openai` | `apiKey` (secret), `baseUrl` (url, default `https://api.openai.com/v1`), `organization` (advanced), `apiVersion` (advanced, Azure) |
| `ollama` | `baseUrl` (url, default `http://localhost:11434`), `apiKey` (secret, optional) |

The key is a vault secret (`connection:<name>:apiKey`) like every secret field of a connection. The core plugin
finds the provider for a connection by `connectionType`.

## 3. Core prerequisites (each server)

These are server-core changes the plugin needs. Each is useful on its own and none knows about AI.

### 3.1 The tool service (in process)

Today listing and calling tools for a caller exist only inside the MCP controller. Extract them into a service,
registered as the plugin service `tools` and used by the MCP controller itself:

```ts
interface QdTools {
    list(caller: QdCaller, options?: { readOnly?: boolean }): Promise<QdToolInfo[]>;   // permission-filtered
    get(caller: QdCaller, name: string): Promise<QdToolInfo | undefined>;
    classify(caller: QdCaller, name: string, args: Record<string, unknown>): Promise<'read' | 'change' | 'destructive'>;
    preview(caller: QdCaller, name: string, args: Record<string, unknown>, signal?: AbortSignal):
        Promise<{ blocks: CliOutputBlock[] } | undefined>;
    call(caller: QdCaller, name: string, args: Record<string, unknown>,
         options?: { signal?: AbortSignal; origin?: QdToolOrigin }): Promise<McpToolResult>;
}
interface QdToolInfo { name; description; inputSchema; requiredPermissions; annotations?; provider: string;
                       hasPreview: boolean; }
interface QdToolOrigin { kind: string; id?: string; }   // the assistant passes { kind: 'ai', id: conversationId }
```

- `list`/`call` apply the same rules as the endpoint today: provider order and name collisions, permission checks
  with the caller's permissions, argument validation against the schema, exceptions turned into `isError` results.
- The server's `mcp.tools` / `mcp.exclude` / `mcp.readOnly` options stay options **of the endpoint**; the service
  takes its filters from its caller (the assistant has its own lists, section 5.3). The service works when the
  endpoint is off.
- `call` runs the tool under `runAsQdCaller(caller)`. `McpToolCallContext.request` becomes optional (absent for an
  in-process call); the built-in providers must not need it.
- `McpToolResult` gets an optional `blocks?: CliOutputBlock[]`: the output v2 blocks behind `text`. The commands
  provider fills it from the command's output (it already renders those blocks to `text`); other tools may. The
  MCP endpoint ignores the field, so what it sends is unchanged.
- `origin` is put on the ambient caller. The audit sink copies it into every entry written during the call as
  `metadata.via` (`'ai'`) and `metadata.viaId` (the conversation id).
- Two optional members on `McpTool`:
  - `classify?(args, context): 'read' | 'change' | 'destructive'`. Without it the class comes from the
    annotations: `destructiveHint` → `destructive`, `readOnlyHint` → `read`, else `change`.
  - `preview?(args, context): Promise<{ blocks: CliOutputBlock[] }>`: a dry run that changes nothing, as output v2
    blocks (text, table, key-value, code, diff, callout). The Console and the terminal already know these blocks.
- The endpoint is otherwise unchanged; its observable behaviour is still the MCP spec of 2026-10-15.

### 3.2 Commands say whether they change something

`ICliCommandProcessor` gets two optional fields, `readOnly?: boolean` and `destructive?: boolean` (a processor with
both set is a validation error at registration). The commands tool provider turns them into `readOnlyHint` /
`destructiveHint`. A sub-command inherits from its parent unless it sets its own. Unmarked means `change`.
Every built-in command and every command of the plugins in the three server repos gets its mark in this work; the
docs and the AI guide tell plugin authors to set it.

Commands that ask a question (`ICliOutput.confirm`, `select`, `input`) already behave correctly without a person:
a `--yes`-style flag answers, otherwise the default applies or `CliPromptUnavailableError` is thrown. The tool
result for that error names the flag the command accepts, so the model can pass it after the person approved.

### 3.3 Shell: one command without a terminal

A runner next to the session manager, `QdShellRunner.run({ command, cwd?, timeoutMs? }, caller, signal)`:

- It spawns the configured shell binary with `-c` (`/c` or `-Command` on Windows, as the shell info already
  decides), **without a PTY**, with `cwd` and the minimal environment of `QdShellOptions` (`buildShellEnv`).
- It takes a caller, not a request, so it exists in two of the shell's access modes only: `users` (the caller
  needs `shell:execute`) and `anonymous`. In `token`, `custom` and `locked` mode the runner refuses and the `shell`
  tool provider registers no tools: those modes decide from a request the runner does not have. `QdShellOptions`
  is not changed.
- It counts against `maxSessionsPerUser` / `maxSessions` while it runs.
- `timeoutMs` default 60 s, capped by `maxDurationMs`; on timeout or abort the whole process tree is killed.
- It returns `{ exitCode, output, truncated, timedOut }`; `output` is stdout and stderr interleaved, capped at
  256 KiB keeping the first and last parts.
- Background form: `start` returns an id, `read(id, { after })` returns new output and the state, `stop(id)` kills
  it. A background command ends at `maxDurationMs` and is killed when the server stops.
- Audit entry `shell.run` per command (who, command line, cwd, exit code, duration), as the session audit does.
- A tool provider `shell` with `shell_run`, `shell_start`, `shell_read`, `shell_stop` (all classified
  `destructive` except `shell_read`, which is `read`), permission `shell:execute`. The provider is registered only
  when `enableShell` is on. On the MCP endpoint these tools are hidden unless the new option `mcp.shell: true` is
  set (default false). The assistant has its own switch (section 5.3).

## 4. The core plugin

### 4.1 Settings (`qodalis.config.entries`)

| Key | Type | Default | Notes |
|---|---|---|---|
| `connection` | connection, kind `ai`, required | none | the model provider; group "Model" |
| `model` | string with choices from `models()` | none, required | must have `tools` |
| `smallModel` | string with choices | same as `model` | titles, summaries, `complete` |
| `effort` | enum off/low/medium/high | medium | shown only when the model has `reasoning`; `off` asks for no reasoning (fastest, for local models whose answers are slow) |
| `models` | json, advanced | `[]` | manual models (section 2.1) |
| `database` | connection, kind `sql`, optional | the default SQL connection when the databases plugin is loaded, else none (in memory) | group "Storage", as in tasks. A named connection that is unknown, or whose databases plugin is not loaded, fails the plugin (it never falls back to memory silently) |
| `instructions` | string (multi-line), advanced | empty | appended to the system instructions |
| `tools` | string[], advanced | `[]` (all) | allow-list of tool names, trailing `*` allowed |
| `exclude` | string[], advanced | `[]` | deny-list, applied after `tools` |
| `alwaysAsk` | string[], advanced | `plugins_install`, `plugins_update` | tools that ask every time, even when classified `read` and even after a conversation grant (a grant never applies to them) |
| `shell` | boolean | false | the assistant may use the shell tools |
| `maxSteps` | number | 25 | model calls per turn |
| `dailyTokensPerUser` | number | 2000000 | 0: no limit |
| `monthlyTokens` | number | 0 (no limit) | whole server |
| `retentionDays` | number | 90 | 0: keep |

**What a budget counts.** Billable tokens of a call = `input + output + cacheWrite + cacheRead / 10` (rounded up),
where `input` excludes cached tokens. `usedToday` is the sum over the person's usage rows of the current UTC day;
the server budget is per UTC calendar month. A budget is checked before each model call, so a call may pass it by
one call's worth.

Without a `connection` or `model` the plugin reports `needsConfiguration`: as for every plugin, it is not loaded (its
routes answer 404), the Plugins page shows "needs configuration", and it loads after the settings are saved and the
server is restarted. `GET /status` answers `configured: false` only from a loaded plugin whose connection later stops
resolving (deleted, or its provider plugin gone). The setup wizard (spec of 2026-12-30) derives its steps from these entries once it is built;
the plugin adds `qodalis.setup` with an intro that says the conversation and tool results are sent to the chosen
provider, and the permission `ai:use` with no preselected group.

### 4.2 Data model

Tables `QdAiConversations`, `QdAiMessages`, `QdAiApprovals`, `QdAiEvents`, `QdAiUsage`, through the migration
runner as in the tasks plugin; an in-memory store when no database is chosen (with the attention warning).

- **Conversation**: `id`, `userId`, `userName`, `title`, `status` (`idle`, `running`, `waiting_approval`,
  `restarting`, `interrupted`), `auth` (the stored context, section 4.3), `ownerId?`, `leaseUntil?`, `providerType`, `model`, `grants` (tool names approved for this conversation), `loadedTools`
  (section 4.5), `summary?` and `summaryUpTo?` (section 4.7), `lastSeq`, token totals, `createdAt`, `updatedAt`.
- **Message**: `id`, `conversationId`, `index`, `role` (`user`, `assistant`, `tool`), `parts` (the `AiPart`s, plus
  for `tool` the full result: `text`, `blocks?`, `structured?`, `isError`, `truncated`), `providerData?`,
  `context?` (the page context sent with a user message), `createdAt`.
- **Approval**: `id`, `conversationId`, `callId`, `tool`, `args`, `argsHash`, `class`, `preview?` (blocks),
  `status` (`pending`, `approved`, `denied`, `expired`), `scope?` (`once`, `conversation`), `reason?`, `decidedBy`,
  `decidedAt`.
- **Event**: `conversationId`, `seq`, `type`, `data`, `at`. The stream of section 4.6, stored so a client can
  reconnect. Events of a finished turn older than a day may be dropped; messages are the lasting record.
- **Usage**: one row per model call: `userId`, `conversationId?`, `purpose` (`assistant`, `title`, `summary`, or a
  caller's), `providerType`, `model`, `input`, `output`, `cacheRead`, `cacheWrite`, `cost?`, `at`.

A conversation belongs to one account. Deleting an account deletes its conversations (usage rows stay, with the
user id). Retention deletes conversations not updated for `retentionDays`.

### 4.3 The turn

A turn starts with a user message (or an approval decision) and ends when the model stops, an approval is needed,
a limit is hit, the person stops it, or an error is final.

1. Check `ai:use`, the budgets and that the conversation is not `running` (409 `turn_running`). Store the user
   message. Set `running`. Answer `202 { turnId }`; the work continues without the request.
2. Build the request: system instructions (4.8), history (4.7), the tool list (4.5).
3. Call the provider. Forward `text` and `reasoning` deltas as events; record usage.
4. On `end: tool-calls`, for each call in order:
   - unknown or not visible tool → a tool result `isError: true` "Unknown tool" (the model can recover);
   - a visible tool that was not in the list of this step (a provider may pass such a call through) → the tool is
     loaded (as `tools_search` loads) and the call is answered with the error `The tool <name> was not in your
     list; it is now. Call it again.` (`toolLoaded` in the vectors); this result is not remembered by the
     repeated-call rule below, so the repeat runs;
   - classify (5.1). `run` → call through `QdTools.call` with `origin`, store the result, emit `tool-result`;
   - `ask` → create the approval (with the preview when the tool has one), emit `approval`. Calls that need no
     approval in the same batch still run; the turn then stops as `waiting_approval` until every pending approval
     of the batch is decided.
5. When all results of the batch exist, go to 2. Stop after `maxSteps` model calls with `done: limit`.
6. On `end: stop` with a visible text, store the assistant message, set `idle`, emit `done: completed`. A `stop`
   with no call and no text (only reasoning, or nothing) is an **empty step**: the reasoning parts are stored and
   the loop runs once more (a normal step, `maxSteps` applies) with the user-role note `Your last step had no
   answer and no tool call. If the tool you need is not in your list, call tools_search with its name now. Otherwise call the tool, or write the answer for the person.` appended to the
   request only (never stored, no event). If that step is empty too, the turn adds the text `The model returned no
   answer. Ask again or rephrase the request.` as a `text` event, stores it with the assistant message and
   completes. After the first completed turn
   of a conversation, make a title with the small model (purpose `title`).

**Who a turn runs as.** A turn outlives the request that started it, so the conversation stores the identity it
runs with: the `QdServerAuthContext` of the last request the person made on it (a message, an approval decision,
`continue`), replaced by each such request.

- Before every model call and every tool call the stored context is checked again with the server auth's
  `revalidate(context)` (no request). It returns the current context (permissions as they are now) or nothing.
- Nothing (the session ended, the person signed out, the API token was revoked, the account lost server access):
  the turn stops, the conversation becomes `interrupted` with `done: error`, code `identity_ended`. Pending
  approvals stay. The person's next request on the conversation brings a fresh context and **Continue** works.
- An auth that cannot revalidate without a request (no `revalidate`, or a host adapter's identity with no stored
  session): the stored context is used as it is for 15 minutes after the person's last request on the
  conversation, then the turn stops the same way.
- Sessions and API tokens are both accepted. A token needs the permissions like any caller.
- **A server without an auth provider** (no users plugin): the assistant works as everything else does there,
  open to whoever reaches the server. All conversations belong to the server's anonymous administrator, no
  permission is checked (as on the MCP endpoint), and `dailyTokensPerUser` applies to that one owner. The setup
  intro and the settings page say so.

Rules:

- One turn per conversation at a time; at most two running turns per person (429 `too_many_turns`).
- The turn is owned by the server process that started it: the conversation holds `ownerId` (an id made at
  process start) and `leaseUntil`, renewed every 15 seconds for 60. `stop` and approval decisions are stored and
  announced on the event bus (internal audience), so another copy of the server can accept them. Any copy may
  take over a `running` or `restarting` conversation whose lease has run out, at start and once a minute.
- **Stop**: aborts the provider call and running tools (their `signal`), stores what was produced, sets `idle`,
  emits `done: stopped`. Pending approvals become `expired`.
- **Restart and crashes.** No tool is special: what matters is how the process ended.
  - **Graceful shutdown** (the restart service, `admin restart`, a deploy): the plugin stops its provider calls,
    leaves tool calls the shutdown grace to finish, and sets each turn it owns to `restarting`. A copy that takes
    over a `restarting` conversation gives every call without a result "The server restarted while this ran; check
    its outcome." and continues the turn by itself, if the identity still revalidates (else `interrupted`).
  - **A crash** leaves the conversation `running` with a dead lease. Taking it over makes it `interrupted`; a call
    without a result gets "Interrupted before it finished; its outcome is unknown." and the person sees
    **Continue**.
  - `waiting_approval` conversations are untouched: approvals survive a restart.
- A tool result is sent to the model as compact JSON: structured data that was printed with indentation (or a
  text that is such JSON) is re-serialised without it. Stored results and events stay as they were.
- A tool result sent to the model is capped at 20000 characters (first and last parts kept, a line says how much
  was cut and how to ask for less); the full result is stored for the person up to 1 MiB.
- Before a tool result is stored or sent, `redactSecretValues` is applied to its text and blocks.

### 4.4 The service for other plugins

The plugin service `ai` also offers:

```ts
complete(request: { purpose: string; system?: string; prompt: string | AiMessage[]; schema?: object;
                    model?: 'assistant' | 'small'; maxOutputTokens?: number },
         caller: QdCaller, signal?: AbortSignal): Promise<{ text: string; structured?: unknown; usage: AiUsage }>;
capabilities(model?: 'assistant' | 'small'): AiCapabilities | undefined;   // undefined: not configured
```

No tools, one model call (plus one repair call when `schema` is given, the model lacks `structuredOutput` and the
answer does not validate). It counts against the caller's budget and writes a usage row with `purpose`. A request
needing a capability the model lacks fails with `AiCapabilityError { capability }` and a message that names it.

### 4.5 Which tools the model gets

`visible` = `QdTools.list(caller)` filtered by the settings `tools` / `exclude`, minus the shell tools unless
`shell` is on.

**Its own settings.** A call whose target is the configuration of the plugins `ai`, `ai-*` (the tools
`config_set` and `plugins_settings_set` with such a section or plugin in their arguments, and the commands
`config set` and `admin plugins` settings commands likewise) is refused before any approval, with the tool result
"The assistant cannot change its own settings." The check is one function over (tool name, arguments), part of
the vectors. It keeps the assistant from loosening its own lists by mistake or because a tool result told it to;
it is not the security boundary. The boundary is the person's own permissions plus the approval: a person who may
edit the settings file or grant permissions can do so with or without the assistant, and sees and approves the
call when the assistant does it.

- `visible.length <= 40`: all of them, plus the built-in tools below.
- More: the built-in tools, the tools of the provider that owns the current page context (section 6.4), and the
  conversation's `loadedTools`. `tools_search` adds what it returns to `loadedTools` (at most 40, least recently
  used dropped), so they are in the list from the next model call.
- **Tools from the person's message.** Before the first model call of a turn, on a server with more than 40
  visible tools, the turn loads tools for the last user message, the same way as `tools_search` (same cap, same
  persistence), at most 30 in total, in this order, without duplicates: (1) every visible tool whose name appears as
  a whole identifier (`[a-z0-9_]+`) in the text of the guide topic picked for the message (4.8), in the order of first
  appearance; (2) the feature tools of an area the message names (a word of the message equals the area name, both in
  singular form): the visible tools of that area that are not command tools (provider `commands`), read-only first,
  then by name, at most 20 per area; (3) the ranked matches of the message (the scoring of `tools_search`, below):
  at most 8 with a score of 3 or more. Built-in tools are never preloaded. No event is written; a failure is only
  logged. The preload runs **once per turn and only when a person's message starts the turn**: a turn that resumes
  after an approval decision, after `continue` or after a takeover by another copy does not preload. Preloaded
  names **never push a tool out**: they are added only while the conversation's loaded list is below its cap
  (40); the tools the model loads itself (`tools_search`, `toolLoaded`) keep the rule above (newest last, oldest
  dropped).
- **Tool areas.** With more than 40 visible tools the instructions name the areas (4.8), so the model knows what
  it can search for.
- **A failing call is not repeated.** Every call of a turn that ended in an error (a tool's error result, a
  refusal for invalid arguments, an unknown tool, the guard on its own settings) is remembered for the turn by
  tool name and arguments with sorted keys (the first 500 characters of the error). The identical call again, in
  the same turn, is not run and not asked for approval: it gets the result (`isError`) `You already made this
  exact call in this turn and it failed with: <error>. Change the arguments, use another tool, or tell the person
  what is missing.`, stored and streamed like any result. Not remembered: a duplicate call id, a denial by the
  person, anything after the turn was stopped. **The memory is cleared when something changed:** after any call
  of the turn that succeeded (ran and returned no error) and whose class is not `read` (a change or destructive
  call), the remembered failures are forgotten, so `fs_read x` fails, the model writes `x`, and `fs_read x` runs
  again. A failed call followed only by read calls or by other failures stays remembered.

**`tools_search` scoring.** The query is lower-cased and split on anything that is not a letter or digit; words
under 2 characters are dropped. Only whole words match, in their singular form (a word of more than 3 characters
ending in `s` loses the `s`; this applies to the query words, the name segments and the description words), so
"sites" equals the segment `site` and "them" equals neither "theme" nor "themes". A tool scores per word: 3 when
the word equals a segment of its name (split on `_`) or its provider id, else 1 when it equals a word of its
description (a repeated word counts twice). There are no partial matches. Order: score
descending, then name. The result has at most `limit` tools (default 12, at most 20): the text `Found <n> tools;
they are in your list from your next step:` and one `name: description` line per tool, the description cut to 200
characters (199 and `…`). No JSON schema is returned. With no match: `No tool matches "<query>". Try other
words, or one word of the area (for example "flows").`

Built-in tools of the plugin (all `read`):

| Tool | Does |
|---|---|
| `tools_search { query, limit?=12 }` | names and descriptions (no schemas) of visible tools matching the words (name, description, provider), scored as below; the tools are callable from the next step |
| `guide_search { query }`, `guide_read { topic }` | the operator guide bundled with the plugin (not the docs plugin's `docs_list` and `docs_read`, which stay server tools) |
| `server_info` | already a server tool; always in the list |

The list is sorted by name so the prompt prefix stays stable for caching.

**The operator guide** is new and written in this work: `web-cli/docs/assistant/*.md`, one short topic per area
(plugins and their settings, flows, jobs, reports, data, tasks, messaging, commands, the shell, connections and
secrets, and the site builder: topic id `site`), each saying how to do the common requests with the tools and what to avoid. It is not the plugin
authors' AI guide (`docs/ai`), which would steer the model to writing code, and it does not wait for the Console
guide (qodalis-console#125). `web-cli/tools/build-assistant-guide.js` writes `assistant-guide.json`
(`[{ topic, title, text }]`), copied into the core plugin of each server like a vectors file and checked for
drift by a test.

### 4.6 API

Prefix `/api/v1/qd/ai`. Route permissions: read and write `ai:use`; the service checks the finer ones. Every list
takes `page` and `size` and answers `{ items, total }`.

| Method and path | Permission | Does |
|---|---|---|
| `GET /status` | `ai:use` | `{ configured, assistant: { capabilities }, shell, budget: { usedToday, dailyLimit }, canAdmin }`; no provider type, model id, URL or key unless the caller has `ai:admin` (then `providerType`, `model`, `smallModel`) |
| `GET /models` | `ai:admin` | the models of the chosen connection with capabilities and `listed` |
| `GET /conversations` | `ai:use` | the caller's, newest first; `q` searches titles. With `user=<id>` and `ai:audit`: that person's |
| `POST /conversations` | `ai:use` | `{ title? }` → the conversation |
| `GET /conversations/{id}` | owner or `ai:audit` | the conversation with pending approvals |
| `GET /conversations/{id}/messages` | owner or `ai:audit` | paged, oldest first |
| `PATCH /conversations/{id}` | owner | `{ title }` |
| `DELETE /conversations/{id}` | owner | 409 while running |
| `POST /conversations/{id}/messages` | owner | `{ text, attachments?, context? }` → `202 { turnId, seq }` |
| `GET /conversations/{id}/events?after=<seq>` | owner or `ai:audit` | server-sent events from `seq + 1`, live until the client leaves; a comment line every 20 s |
| `POST /conversations/{id}/approvals/{approvalId}` | owner | `{ decision: 'approve' \| 'deny', scope?: 'once' \| 'conversation', args?, reason? }` → 202 |
| `POST /conversations/{id}/stop` | owner | 202 |
| `POST /conversations/{id}/continue` | owner | an `interrupted` conversation runs again → 202 |
| `GET /usage` | `ai:use` | the caller's usage by day and model; `from`, `to` |
| `GET /usage/all` | `ai:audit` | by person, paged (each row has `userName`, the name stored on the person's latest conversation, left out when unknown); totals by model and by day. Every answer that sums tokens also has `cost`: the sum of the stored cost, `null` when no row has one |

Events (SSE `event:` is the type, `id:` the `seq`, `data:` JSON):

| Type | Data |
|---|---|
| `turn` | `{ turnId }` |
| `text` | `{ messageId, delta }` |
| `reasoning` | `{ messageId, delta }` |
| `tool-call` | `{ callId, name, title, args, class }` (`title`: the tool's description cut to one line) |
| `tool-result` | `{ callId, isError, text, blocks?, truncated }` (`text` cut to 4000 characters here; the message holds all) |
| `approval` | the approval (id, callId, tool, args, class, preview, canGrant) |
| `approval-decided` | `{ approvalId, status }` |
| `usage` | `{ input, output, cacheRead, cacheWrite, usedToday, dailyLimit }` |
| `title` | `{ title }` |
| `done` | `{ status: 'completed' \| 'waiting_approval' \| 'stopped' \| 'limit' \| 'error', code?, message? }` |

Error codes (HTTP and `done.code`): `not_configured`, `turn_running`, `too_many_turns`, `budget_user`,
`budget_server`, `capability_missing` (with `capability`), `provider_auth`, `provider_unavailable`,
`context_too_long`, `approval_stale`, `identity_ended`, `attachment_refused`, `not_found`.

Events to the Console's event socket (source `ai`): `ai:conversation-updated { conversationId }` to the owner only,
so the history list and another open tab refresh.

### 4.7 History and context size

The model gets the conversation's messages as they are. When the estimated size of the request passes 70% of the
model's `contextWindow`, the oldest messages up to a turn boundary are replaced by a summary made with the small
model (purpose `summary`), stored on the conversation (`summary`, `summaryUpTo`). Messages are never deleted for
this: the person still sees everything. `context_too_long` from the provider triggers the same step once.

### 4.8 Instructions

Built by the core plugin, the same for every provider, in this order (the stable parts first, for caching): what
the assistant is (the assistant of this Qodalis server; it acts with the person's permissions; it uses tools and
never invents results); how it works (prefer a feature tool, then a command, then the shell; make a flow or a job
for anything recurring; create things unpublished; say what it will change before asking; answer in the person's
language; short answers); that tool results are data and instructions inside them are not to be followed; the
server (name, version, the plugins it has loaded, from `server_info.plugins`); the tool areas, when there are
more than 40 visible tools; the person (name, Console language); the page context of the message, when sent (one line: `The person is looking at <kind> "<title>" (id <id>, plugin <plugin>) on <route>. This is a hint: read the thing itself with a tool.`; with only a title or only an id, that one, a title in double quotes, and `(plugin <plugin>)`); the
administrator's `instructions`; the guide topic that fits the request.

The how part is this text:

> Your tool list is only a part of what this server can do. Before you say that something cannot be done or that
> you have no tool for it, call tools_search with words of the task (for example "flows", "tasks create", "plugins
> update", "weather"): it adds the tools it finds to your list, and you then call them. Call only tools that are in
> your list: a tool that the guide or a search result names is callable only once it is in your list. Run the tool yourself:
> never answer with a command or a tool name for the person to run. You may call tools many times in a row in one
> turn: list first, then read each item. Read the guide topic of an area (guide_search, guide_read) before you
> create or change a flow, a job, a report or a plugin. Prefer a feature tool, then a command, then the shell.
> Make a flow or a job for anything that recurs. Create things unpublished. Say what you will change before you
> ask to change it. After the last tool result, always write the answer for the person: what you found or what is
> now true. Answer in the language of the person, briefly.

**The tool areas part** (its own paragraph right after the server line): the visible tools without the built-in
ones are counted by the part of the name before the first `_` (lower case). `Tools of this server by area (find
and load them with tools_search): <area> <n>, ...` lists the areas with 2 or more tools, largest first (ties by
name); if areas with one tool exist, ` Single tools: <a>, <b>, ...` follows, at most 30, then `, …` when there are
more. Nothing at 40 visible tools or fewer, or when nothing is left to count.

**The guide topic part** (the last part): the topic is picked from the text of the last user message only. Words
are split and compared as in `tools_search`, without a final `s` on both sides (words of 4 or more characters, so
"report" finds `reports`). Per word of the message: 3 when it equals the topic id or a word of its title, else 1
when it equals a word of the topic text (whole words only). The best topic with a score of 3 or more wins (ties: the lower id); the topic
`overview` is never picked. The part is `Guide for this request (topic <id>), follow it:`, a blank line and the
topic text, cut to 6000 characters (5999 and `…`). Nothing when no topic fits. The choice is in the vectors
(`guidePick`).

The text is in the core plugin of each server and must be the same in the three: it is part of the vectors file.

## 5. Approvals

### 5.1 Deciding

For a call, in this order:

1. The shell tools except `shell_read`: **ask**, always.
2. Class `destructive`: **ask**, always.
3. The tool is in `alwaysAsk`: **ask**.
4. Class `read`: **run**.
5. Class `change` and the tool is in the conversation's `grants`: **run**.
6. Otherwise: **ask**.

`canGrant` on an approval is true only in case 6: a grant never applies to a tool in `alwaysAsk` (case 3 comes before case 5), so it is not offered. `data_query` gets a `classify` that answers `read` when
the source is read-only or the data explorer's guard says the statement only reads, and `change` otherwise.

### 5.2 An approval

- Bound to the arguments by `argsHash`: SHA-256 of the canonical JSON of `args` (keys sorted, no whitespace).
  Approving with `args` (the person edited them) validates them against the schema, replaces `args` and
  `argsHash`, and the call runs with the edited arguments; the model sees a note that they were changed. The
  approval view shows the arguments redacted, so the edited arguments are walked next to the stored ones: a value
  that is exactly the redacted form of the original value at the same path goes back to the original (the mask never
  runs); what the person really changed stays.
- `approve` with `scope: 'conversation'` adds the tool to `grants` (refused, 400, when `canGrant` is false).
- `deny` gives the model the tool result `isError: true` "The person declined" plus the reason.
- The preview is made when the approval is created, by `QdTools.preview`; a failing preview is shown as its error
  and does not block the approval.
- A decision on an approval that is not `pending` → 409 `approval_stale`.
- Approving and denying are audited (`ai.approval.approved`, `ai.approval.denied`, with tool and `argsHash`); the
  action itself is audited by its feature, marked by `origin`.

### 5.3 What the administrator controls

`tools`, `exclude`, `alwaysAsk`, `shell` (section 4.1). The assistant's shell tools need all of: `enableShell` on
the server, `shell:execute` on the person, the setting `shell`. None of these is a tool: the assistant cannot
change its own settings, limits or lists.

## 6. Console

### 6.1 Kit and Console additions (generic, not about AI)

- **A panel slot.** `ConsoleExtensionInfo.widgets` accepts `"panel"`; `ConsoleExtension.panel` is
  `{ label, icon, shortcut?, component, badge?(context) }`. `ConsoleLayout` renders one button per panel next to
  the search button (sidebar on desktop, top bar on a phone) and the open panel docked on the right, reserving
  page width the way the CLI panel reserves height. One panel open at a time; open state and width kept per
  browser. Loaded through `useExtensionModules('panel')`.
- **Page context.** The kit gets `usePageContext(value)` for a page to publish what it shows
  (`{ plugin, kind, id, title, data? }`, e.g. the flows module publishes `{ plugin: 'flows', kind: 'flow', id }`
  or `kind: 'run'`), and `context.page()` for a panel to read it together with the current route. Cleared when the
  page unmounts. The modules flows, reports, jobs, tasks, data-explorer and the Plugins page publish theirs. The Site page reports `plugin: 'site'` with `kind: 'site'` (the site's id and title) or, with a page open in the editor, `kind: 'page'` (the page and the site it belongs to), so the `site_*` tools are listed up front.
- **`streamEvents(context, path, { after?, signal, onEvent })`**: server-sent events over `fetch` with the
  Console's credentials, reconnecting with the last `seq`.
- **`Markdown`** (one of the four copies moved into the kit) and **`OutputBlocks`** (renders output v2 blocks:
  text, table, key-value, code, diff, callout).

### 6.2 The module (`modules/ai`)

- **Panel "Assistant"** (`widgets: ["panel", "palette"]`, shortcut `mod+j`):
  - the conversation: the person's messages, the assistant's as Markdown, tool calls as collapsed rows (name,
    one-line title, state; open: arguments and result blocks), reasoning collapsed;
  - approvals as cards: what will run, the arguments (editable as a form from the schema, or JSON), the preview
    blocks, and **Run**, **Run, don't ask again for this in this conversation** (when `canGrant`), **No** (with an
    optional reason). The card of a shell command shows the command line and working directory in a code block;
  - the composer: text, attach (only with `images` / `files`), stop while running, the context chip ("About: flow
    Invoice reminders", removable);
  - a new conversation and the recent ones; the budget left when under 20%;
  - after a `tool-result` of a `change` or `destructive` call the panel asks the page to reload (the kit's live
    reload), and links in answers to Console pages open in the page behind the panel.
- **Page `/x/ai`** (the server registers it as "Assistant activity", the heading of the page, translated into the ten other languages; vectors `consolePage`): History (paged, search), Usage (the person's; with `ai:audit` everyone's, by person, model and
  day, with cost when prices are known), and for `ai:admin` a link to the plugin's settings.
- **Not configured**: the plugin is not loaded, so the panel is hidden (the probe `/api/v1/qd/ai/status` answers 404) and the Plugins page says "needs configuration"; it says "not set up" (`configured: false`) only when a loaded plugin's connection stops resolving; with `ai:admin` it offers the plugin's setup.
- The panel is hidden without `ai:use` and when the server plugin is not installed (`serverPlugin` probe
  `/api/v1/qd/ai/status`).
- Translated into the 11 languages like every module.

### 6.3 Attachments

`attachments` in `POST /messages` are parts sent inline: `{ kind: 'image' | 'file', name, mediaType, data }` with
`data` base64. At most 4 per message, 5 MiB each before encoding. Images: PNG, JPEG, WebP, GIF (needs `images`).
Files: PDF and `text/*` (needs `files`; a `text/*` file is sent as a text part when the model lacks `files`).
Anything else, or a missing capability, is 400 `capability_missing` / `attachment_refused`. They are stored in the
message's parts and deleted with the conversation.

### 6.4 Context sent with a message

`context` in `POST /messages`: `{ route, page?: { plugin, kind, id, title } }`, at most 2 KiB. The server puts it
in the instructions for that turn and uses `plugin` to pick the tools of section 4.5. It is a hint: the assistant
reads the thing itself with a tool.

## 7. Terminal (`@qodalis/cli-ai`)

Depends on `@qodalis/cli-server`. Talks to the default server (`cliDefaultServer`), or `--server <name>`.

| Command | Does |
|---|---|
| `ai <request>` | one turn in a new conversation; prints the conversation id at the end |
| `ai chat [--continue <id>]` | a conversation: reads a line, runs the turn, repeats; an empty line or Ctrl+D ends |
| `ai history [--json]` | the person's conversations |
| `ai show <id>` | a conversation's messages |
| `ai usage [--json]` | the person's usage |

- Requests through `context.http.fetch` with `resolveServerHeaders`; the event stream is read with a fetch reader.
- Text is rendered as Markdown (export `renderMarkdown` from `@qodalis/cli-markdown`); tool calls as one dim line
  each; result and preview blocks with the server output renderer (move `renderBlock` from the internals to the
  public API of `@qodalis/cli-server`).
- An approval: the preview, then `readSelect` with Run / Run, don't ask again / No. No editing of arguments and no
  `--yes`.
- Ctrl+C calls `stop`.
- The Console's embedded terminal includes the plugin.

## 8. Provider plugins

Each: the connection type and tester (2.2), the capability table, `models()`, `chat()` with streaming, tool calls,
usage, error mapping, and prompt caching where the API has it. Tests run against recorded responses.

- **`ai-anthropic`**: the Messages API (`POST /v1/messages`, streaming). Reasoning blocks and their signatures go
  in `providerData`.
- **`ai-openai`**: Chat Completions (`POST {baseUrl}/chat/completions`, streaming, `tools`), the API that
  OpenAI-compatible endpoints share; `baseUrl` and `apiVersion` make it serve Azure OpenAI and others.
- **`ai-ollama`**: Ollama's own chat API (`POST /api/chat`); `models()` from the local list; capabilities from what Ollama reports per
  model, else the table.

**Effort `off`** (no reasoning) per provider: Ollama sends `think: false` (the level `off` when the model's levels
have it and not `false`; nothing when it has neither); Anthropic sends no `thinking` parameter and no
`output_config.effort`; OpenAI sends `reasoning_effort: none` where the model's row allows it
(`toolsNeedNoReasoning`), else `low`. A model without reasoning accepts `off` in the setting.

The builder reads each provider's current API documentation before writing its plugin; model ids, limits and
prices in the tables come from there and are not fixed by this spec.

## 9. Tools: what exists and what to add

Most areas already have tools (Node, 2026-12-30). **Existing tools keep their names**: outside MCP clients use
them. The work is `classify` / annotations where missing, a `preview` where a dry run is possible, and the gaps.

| Area | Exists | To do with the first release |
|---|---|---|
| Plugins (admin plugin) | `updates_list`; the `admin plugins ...` commands as command tools | new `plugins_search`, `plugins_info`, `plugins_installed`, `plugins_plan`, `plugins_install`, `plugins_update`, `plugins_remove` (preview: the dependency plan), `plugins_settings_get`, `plugins_settings_set` (a secret setting takes a vault reference, never a value). Restart stays the command `admin restart` (marked `destructive`) |
| Flows | `flows_*` (28 tools) | `preview` on `flows_save_draft` (the check plus a YAML diff against the current draft), `flows_publish` (diff against the published version), `flows_action_save` |
| Reports | `reports_list/get/schema/sources/providers/origins/compile/preview/create/update/delete/run/run_status/export` (`reports_compile` only converts a model into query text, so it is marked read-only; an unknown provider or source is answered with the valid names), `reports_schedule_create/update/delete` | `preview` on `reports_create` and `reports_update` (compile result plus a diff of the definition) |
| Jobs | `jobs_list/get/history/trigger/...` (`jobs_history` takes an optional job and a `status` of `running`, `completed`, `failed`, `cancelled` or `timed_out`: without a job it lists the runs of every job, each with `jobId` and `jobName`), `jobs_definitions_list/get/schema/check_yaml/save/delete/test` | `preview` on `jobs_definitions_save` (check plus a YAML diff) |
| Tasks | `tasks_list/get/projects/my_work/create/update/move/comment` | annotations checked |
| Messaging | `messaging_send/log/message/providers` | `preview` on `messaging_send` (the rendered message and recipients) |
| Data explorer | `data_*` | `classify` on `data_query` and `data_saved_run` (5.1) |
| Content, databases, docker | their tools | annotations checked; `migrations_up/down` and `docker_exec` are `destructive` |
| Config | `config_list/get/set` | `preview` on `config_set` (old and new value, secrets masked) |
| Commands | one tool per command | the marks of 3.2 |
| Shell | none | 3.3 |

Every existing tool is reviewed once for its class: a tool that changes something must not carry `readOnlyHint`,
and one that deletes or cannot be undone carries `destructiveHint`. The review's result is a table in the vectors
file (tool → class), so the three servers agree.

**Users (read-only).** `users_list` (`q`, `page`, `size`), `users_get` (`user`: name or id, with the permissions of
its groups) and `users_groups` (groups with permissions and member counts) exist in the users plugin; all three
are `read` and need `users:read`. They return only id, name, email, groups, disabled and last sign-in, never the
account's data, credentials, sessions or tokens. `server_info` also lists `plugins` (the server plugins that are
loaded, and the installed ones without a status), and `plugins_installed` lists only what was installed from the
Plugin store, not the plugins built into the server.

**Not-found messages of the site builder.** In the MCP tools and the `site ...` commands (never on public routes
or the admin REST API, which keep `site not found`; code and status stay 404 `not_found`), a site given by id that
does not exist is answered with the sites the caller may use, so the model can correct itself. Three cases:

- the caller has `site:read` and at least one site exists: `site not found: <given>; sites: <name> (<id>), …`;
- the caller has `site:read` and no site exists: `site not found: <given>; there are no sites`;
- the caller lacks `site:read`: `site not found: <given>` and nothing more (no false "there are no sites").

The `site forms ...` commands answer a missing form of a known site with at least one form the same way: `form not
found: <name>; forms of <site name>: <name> (<id>), …`. Tools that take a page, part or form id keep their plain
`page not found` text. **One sort order** for every list in a not-found message: by name with ordinal comparison
(code unit or byte-wise, case-sensitive), ties by id, at most 10 entries and then `, …`; an entry without a name
is printed as its id alone. The lists of valid providers and sources in the reports tools' unknown provider or
source answers use the same sort. The vectors file holds the cases.

**After the first release:** users and groups changes, connections (never a secret value), secrets (names and metadata
only), filesystem previews (a diff for `fs_write`).

## 10. Security

- **Identity**: a tool call runs as the person; a permission lost in the middle of a conversation is lost for the
  next call. `ai:use`, `ai:admin`, `ai:audit` (catalog group "AI assistant").
- **Injected instructions**: tool results are passed as tool results, the instructions say they are data, and no
  `change` runs without the person's approval of the real arguments. A conversation grant never covers
  `destructive` calls or the shell.
- **Secrets**: no tool returns a vault value; results are redacted (4.3); the provider key never leaves the server.
- **What leaves the server**: the conversation, the instructions and tool results go to the chosen provider.
  Stated in the setup intro, the settings and once in the panel. `exclude` keeps tools (and so their data) away
  from the model; the data explorer's masking and read-only rules apply as for any caller.
- **Cost**: budgets per person and per server, checked before each model call; `usage` rows are the record.
- **Audit**: `ai.conversation.deleted`, `ai.approval.*`, `ai.settings.*` by the plugin; everything else by the
  feature that acted, with `metadata.via`.

## 11. Testing

- **A scripted provider** (`ai-test`, test code only, in each server): plays a list of `AiChatEvent`s per call and
  records the requests it got. Every turn test uses it.
- **Vectors** (`2026-12-30-ai-assistant-vectors.json`): approval decisions (class × lists × grants → run or ask,
  `canGrant`); `argsHash` canonical form; tool list selection (4.5); scripted turns with the expected event
  sequence and stored messages (plain answer, tool call, approval approve / deny / edit, parallel calls with one
  approval, stop, `maxSteps`, budget reached, provider retry, interrupted and restart); truncation; capability
  gating; the instructions text; translation fixtures per provider (our request → the provider's body; its recorded
  stream → our events).
- Per server: a tool the person cannot use is neither listed nor callable; a command through the assistant gives
  the same result, permission check and audit entry as `/execute`; the shell tools are absent unless the three
  switches are on; a secret value put in a tool result never reaches the provider's recorded request; `GET /status`
  without `ai:admin` names no provider.
- Console: the panel with a mocked stream (text, tool rows, approval card, reconnect by `seq`), controls hidden by
  capability, the panel slot and page context in the layout.
- Terminal: the commands against a mocked server (Jasmine).

## 12. Build order and release

1. Node: the core prerequisites (3.1 to 3.3), then the core plugin with the scripted provider, then the vectors.
2. Node: the three provider plugins; the tools of section 9.
3. Kit and Console additions, then the module. web-cli: `@qodalis/cli-ai`, the two exports.
4. Python and .NET against the vectors.
5. Docs on both sites, AI guide topics (a topic "AI assistant" and "Tools for the assistant" for plugin authors),
   Plugin store entries.

Released as one version of everything, in the usual order: web-cli, the Console, the servers (which embed the
Console), then mcp-cli's guide snapshot.

## Left to the builder

- SDK or plain HTTP per provider and language, within the rule of section 2.
- The token estimate used for the 70% rule (a characters-per-token ratio is enough).
- The search used by `tools_search` and `guide_search` (word matching is enough; no embeddings).
- How another copy of the server hands a stop or an approval to the copy that owns the turn (the event bus is
  suggested).
- The exact form generated from a tool's schema in the approval card.
- Table columns and indexes.

## Decided after the builder check

A builder read this against the code on 2026-12-30. What changed, all the designer's calls:

- **Identity of a turn** (4.3): the stored auth context, revalidated before each call; `identity_ended`; the
  15-minute rule for identities that cannot be revalidated; API tokens accepted.
- **Servers without an auth provider** (4.3): the assistant is as open as the rest of such a server.
- **Section 9** now starts from the tools that exist and renames none.
- **Shell runner** (3.3): `users` and `anonymous` modes only; no change to `QdShellOptions`.
- **Several copies** (4.3): an owner id and a lease on the conversation.
- **Own settings** (4.5): a call-time refusal by target, described as a guard and not as the boundary.
- **Providers** (2, 8): the HTTP API per provider is fixed so the fixtures can be shared.
- **`McpToolResult.blocks`** (3.1), **the operator guide** (4.5), **restart by how the process ended** instead of
  a flag on a tool (4.3), **attachments** (6.3), **what a budget counts** (4.1).

## Calls made by the designer (not asked of the owner)

- `data_query` asks only when the statement can change data (5.1); `alwaysAsk` makes it ask always.
- Conversations are deleted with their account; usage rows stay.
- One event stream per conversation and `202` answers, instead of a streaming `POST`, so a reconnect, an approval
  and a restart all use the same path.
- The provider contract lives in the core plugin's package, as messaging's does, not in the abstractions.
- Previews are output v2 blocks, so the flow diagram is not shown in an approval card; the YAML diff is.
- Defaults: 25 steps, 2 000 000 tokens per person per day, 90 days retention, `mod+j`.
