# AI Assistant Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A person tells the server what they want in the Console or the terminal, and the server carries it out with its own tools, commands and (behind a switch) shell, as that person, asking before every change.

**Architecture:** A server plugin `ai` runs the conversation loop and calls the server's tools in process through a new core tool service that the MCP endpoint also uses. Model providers are separate plugins that only translate Qodalis's own request and event shapes to one HTTP API each. The Console gets a generic side-panel slot and page context in its kit, and a module that renders one event stream; the terminal gets a plugin that reads the same stream. Node is the reference; Python and .NET port it against shared vectors and a scripted provider.

**Tech Stack:** Node (TypeScript, Express, vitest, supertest), Python (FastAPI, pytest), .NET 10 (ASP.NET Core, xUnit), Console (React 18, Vite, vitest), web-cli (pnpm, Nx, tsup, Jasmine on ChromeHeadless).

**Spec:** `docs/superpowers/specs/2026-12-30-ai-assistant-design.md` (this repo). Section numbers below (`§4.3`) refer to it. Every task's implementer reads the sections its task names before writing code. Issue: server-node#160.

## Global Constraints

- Branch `feature/ai-assistant` in every repo, from `develop`. Where a repo's working tree is on another feature (web-cli is on `feature/site-builder`), work in a worktree `wt-ai-assistant` next to the repo. Linear history, one commit per step group, no merge commits. No PR, no version bump, no push to `develop`/`main` in this plan.
- Models: implementation tasks run on Sonnet subagents (Haiku for mechanical ones: marking commands, translations); every task is reviewed by the main session or an Opus subagent before the next one that depends on it starts. Shut an agent down once its task is accepted.
- Node first. A port task (Parts C, D) starts only after the Node task it mirrors is reviewed. Console and terminal tasks (Part B) may run next to Node ones from A7 on: the HTTP contract is the spec.
- Every package shares one version: do not touch any `version` field.
- Nothing the assistant does goes around `QdTools` (§3.1): no direct call into a feature's service from the `ai` plugin.
- No change runs without an approval bound to its exact arguments (§5). A conversation grant never covers class `destructive` or the shell tools.
- A provider key, URL or model id never appears in a response to a caller without `ai:admin`, in a log line above debug, in an audit entry or an event (§anti-goals, §4.6 `GET /status`).
- A secret value never reaches a provider: `redactSecretValues` on every tool result before it is stored or sent (§4.3).
- A provider plugin only translates: no state, no storage, no tool calls (§2).
- Existing MCP tools keep their names; what the MCP endpoint sends is unchanged (§3.1, §9).
- Fixed values: 40 tools in a list, `tools_search` limit 8, 20000 characters of a tool result to the model, 1 MiB stored, 4000 in a `tool-result` event, 256 KiB of shell output, shell timeout 60 s, lease 60 s renewed every 15 s, takeover scan every minute, 15 minutes for an identity that cannot be revalidated, summarise at 70% of `contextWindow`, models cache 10 minutes, three provider tries, 2 running turns per person, attachments 4 × 5 MiB, context 2 KiB, SSE comment every 20 s, events of finished turns kept a day.
- Every list route is paged (`page`, `size`, `{ items, total }`, helpers of `packages/abstractions/src/paging.ts`).
- Console: all new texts in the 11 languages; lists keep the pager in the URL; every Save is disabled while its form is invalid, through the shared form components. Never the word "dashboard" for the product; the marketplace is "Plugin store" in visible text. The interface never names a provider outside settings and usage.
- Node code style: 4 spaces, single quotes, semicolons. Tests: vitest in `src/__tests__/`, run with `npx vitest run src/__tests__/<file>`; type check with `npm run build`. A new plugin package needs its alias in `vitest.config.ts` and its manifest block written by `npm run sync:plugin-config`.
- Kill every process a task starts (test runners, servers, browsers) before reporting: `pkill -f "karma|ChromeHeadless|vitest"` and check with `ps`.

## Review Focus

1. **The provider's stream breaks or hangs in the middle of an answer** (connection dropped, no bytes for a minute): the turn ends with `done: error`, the text received so far is stored, the conversation is `idle` (never stuck `running`), and the person can send the next message. Test in Task A5 (scripted provider that throws after two deltas, and one that never ends with a 60 s idle timeout injected as 50 ms).
2. **The model asks for something malformed**: an unknown tool, arguments that fail the schema, arguments that are not an object, two calls with the same `callId`. Each becomes an error tool result the model can read; the turn continues; nothing runs. Test in Task A5.
3. **A tool returns something huge or not text** (a 10 MB table, binary shell output, a result with NUL bytes): the model gets 20000 characters with the cut line, 1 MiB is stored, the event carries 4000, no crash and no invalid JSON in the stream. Test in Task A5 and A3.
4. **Two tabs and a flaky network**: the same approval decided twice (second gets 409 `approval_stale`), a message sent while a turn runs (409 `turn_running`), a client that reconnects with `after=<seq>` (gets each later event once, none twice). Test in Task A7.
5. **Time passes around an approval**: approved days later when the tool no longer exists, its schema changed, or the person lost the permission (an error tool result, not a crash, and nothing runs); the person's session ends while a turn runs (`identity_ended`, pending approvals kept, Continue works after sign-in). Test in Task A6.

---

## File map

**Node (`server-node`)**

| File | Responsibility |
|---|---|
| `src/tools/qd-tools.ts` | `QdTools`: list, get, classify, preview, call for a caller (§3.1) |
| `src/mcp/mcp-types.ts`, `mcp-controller.ts` | `classify?`, `preview?`, `blocks?`; the controller delegates to `QdTools` |
| `packages/abstractions/src/qd-caller.ts`, `cli-command-processor.ts` | `origin` on the caller; `readOnly`, `destructive` on processors |
| `src/services/qd-shell-runner.ts`, `src/mcp/providers/shell-provider.ts` | one command without a terminal; the `shell_*` tools (§3.3) |
| `plugins/ai/model.ts` | every type of §2 and §4.2, error classes, constants |
| `plugins/ai/providers.ts` | provider registry, models with manual entries, the 10-minute cache |
| `plugins/ai/store.ts`, `memory-store.ts`, `sql-store.ts` | `AiStore` and its two implementations |
| `plugins/ai/approvals.ts`, `tool-list.ts`, `guard.ts`, `budget.ts`, `truncate.ts` | the pure rules of §5.1, §5.2, §4.5, §4.1 |
| `plugins/ai/instructions.ts`, `history.ts`, `builtin-tools.ts` | §4.8, §4.7, `tools_search` and `docs_*` |
| `plugins/ai/turn.ts`, `identity.ts`, `lease.ts` | the turn runner, who it runs as, ownership and takeover (§4.3) |
| `plugins/ai/service.ts` | the plugin service `ai`: `registerProvider`, `complete`, `capabilities` (§4.4) |
| `plugins/ai/controller.ts`, `events.ts`, `console-page.ts`, `plugin.ts`, `index.ts` | routes and SSE (§4.6), declared events, the Console extension, the entry |
| `plugins/ai/testing/scripted-provider.ts` | the scripted provider for tests (§11) |
| `plugins/ai/assistant-guide.json` | the operator guide, generated in web-cli |
| `plugins/ai-anthropic/`, `ai-openai/`, `ai-ollama/` (`plugin.ts`, `provider.ts`, `models.ts`, `index.ts`) | connection type, tester, capability table, translation |
| `plugins/admin/mcp.ts` | the `plugins_*` tools (§9) |

**Console (`qodalis-console`)**: `kit/src/extension/types.ts` (panel), `kit/src/extension/pageContext.tsx`, `kit/src/extension/streamEvents.ts`, `kit/src/components/Markdown.tsx`, `kit/src/components/OutputBlocks.tsx`, `src/components/ExtensionPanels.tsx`, `src/layouts/ConsoleLayout.tsx`, `modules/ai/src/*`.

**web-cli**: `docs/assistant/*.md`, `tools/build-assistant-guide.js`, `packages/plugins/ai/*`, exports in `packages/plugins/markdown/src/public-api.ts` and `packages/plugins/server/src/public-api.ts`, vectors `docs/superpowers/specs/2026-12-30-ai-assistant-vectors.json`.

**Vectors file** (one JSON object; each task adds its key and the Node test that reads it): `toolClasses`, `approvalDecisions`, `argsHash`, `ownSettingsGuard`, `toolList`, `truncation`, `budget`, `capabilities`, `instructions`, `turns`, `providers.anthropic`, `providers.openai`, `providers.ollama`. The source of truth is the file in web-cli; each server keeps a copy in its fixtures (`server-node/src/__tests__/fixtures/`) and a test fails when the copy differs.

---

# Part A: Node server (reference)

### Task A1: The tool service

**Spec:** §3.1.

**Files:**
- Create: `src/tools/qd-tools.ts`, `src/__tests__/qd-tools.test.ts`
- Modify: `src/mcp/mcp-types.ts`, `src/mcp/mcp-controller.ts`, `src/mcp/index.ts`, `src/create-qd-server.ts` (the providers thunk near line 1136 and the plugin services), `packages/abstractions/src/qd-caller.ts`, the audit sink in `src/extensions/qd-builder.ts`

**Interfaces:**
- Produces:
  ```ts
  export type QdToolClass = 'read' | 'change' | 'destructive';
  export interface QdToolOrigin { kind: string; id?: string }
  export interface QdToolInfo { name: string; description: string; inputSchema: McpInputSchema;
      requiredPermissions: string[]; annotations?: McpToolAnnotations; provider: string; hasPreview: boolean }
  export interface QdTools {
      list(caller: QdCaller, options?: { readOnly?: boolean }): Promise<QdToolInfo[]>;
      get(caller: QdCaller, name: string): Promise<QdToolInfo | undefined>;
      classify(caller: QdCaller, name: string, args: Record<string, unknown>): Promise<QdToolClass>;
      preview(caller: QdCaller, name: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<{ blocks: CliOutputBlock[] } | undefined>;
      call(caller: QdCaller, name: string, args: Record<string, unknown>, options?: { signal?: AbortSignal; origin?: QdToolOrigin }): Promise<McpToolResult>;
  }
  export const QD_TOOLS_SERVICE = 'tools';
  export class QdToolNotFoundError extends Error {}
  ```
- `McpTool` gains `classify?(args, context): QdToolClass` and `preview?(args, context): Promise<{ blocks: CliOutputBlock[] }>`; `McpToolResult` gains `blocks?: CliOutputBlock[]`; `McpToolCallContext.request` becomes optional; `QdCaller` gains `origin?: QdToolOrigin`.

- [ ] **Step 1: Write the failing tests** in `qd-tools.test.ts` (a server built with `createQdServer`, two fake providers registered with `addMcpToolProvider`, a caller with and without a permission):
  - `list` leaves out a tool whose `requiredPermissions` the caller lacks; `get` of it is `undefined`; `call` of it throws `QdToolNotFoundError`.
  - `list` works with `mcp` not enabled on the server.
  - on a name collision the first provider's tool is the one returned.
  - `call` with arguments that fail the schema returns `{ isError: true }` and does not run the tool; a tool that throws returns `{ isError: true, text: <message> }`.
  - `classify`: `destructiveHint` → `'destructive'`, `readOnlyHint` → `'read'`, neither → `'change'`; a tool's own `classify` wins.
  - `preview` returns `undefined` for a tool without one, and never calls `tool.call`.
  - `call(..., { origin: { kind: 'ai', id: 'c1' } })`: an audit entry written by the tool during the call has `metadata.via === 'ai'` and `metadata.viaId === 'c1'`; one written outside has neither.
  - inside `tool.call`, `getQdCaller()` is the caller passed in.
- [ ] **Step 2:** `npx vitest run src/__tests__/qd-tools.test.ts` → FAIL (module missing).
- [ ] **Step 3:** Implement `createQdTools(deps)` in `src/tools/qd-tools.ts` by moving `visibleTools` and the body of `callTool` out of `createMcpController`; the controller keeps only JSON-RPC, the `mcp.tools` / `exclude` / `readOnly` filters and the bearer token, and calls the service. Register the service under `QD_TOOLS_SERVICE`. Fix the built-in providers that read `context.request`.
- [ ] **Step 4:** `npx vitest run src/__tests__/qd-tools.test.ts src/__tests__/mcp.test.ts src/__tests__/config-mcp.test.ts src/__tests__/data-explorer-mcp-tools.test.ts src/__tests__/flows-mcp.test.ts` → PASS (the MCP tests unchanged), then `npm run build`.
- [ ] **Step 5:** Commit `Server: the tool service, shared by the MCP endpoint`.

### Task A2: Commands say whether they change something

**Spec:** §3.2, §9 (the review of classes).

**Files:**
- Modify: `packages/abstractions/src/cli-command-processor.ts`, `src/mcp/providers/commands-provider.ts`, `src/mcp/mcp-render.ts`, every command processor under `src/` and `plugins/*/` (the marks), every `plugins/*/mcp.ts` and `src/mcp/providers/*.ts` (annotations review)
- Create: `src/__tests__/command-marks.test.ts`, `src/__tests__/tool-classes.test.ts`; vectors key `toolClasses`

**Interfaces:**
- Produces: `ICliCommandProcessor.readOnly?: boolean`, `destructive?: boolean`; a command tool's result carries `blocks`; vectors `toolClasses: { [toolName]: 'read' | 'change' | 'destructive' }` for every tool of a server with all plugins.

- [ ] **Step 1: Failing tests.** `command-marks.test.ts`: a processor with `readOnly` gives a tool with `readOnlyHint: true`; `destructive` gives `destructiveHint: true`; a sub-processor without a mark inherits its parent's, with its own mark overrides it; a processor with both marks makes registration throw `a command cannot be both readOnly and destructive: <path>`; a command whose output has a table returns `blocks` with that table and the same `text` as before. `tool-classes.test.ts`: build a server with every plugin (as `messaging-plugin-entry.test.ts` loads entries), list all tools as an administrator, and assert that the set of names equals the keys of `toolClasses` and that `QdTools.classify(caller, name, {})` equals the value for each.
- [ ] **Step 2:** run both → FAIL.
- [ ] **Step 3:** Add the fields, the inheritance and the validation; fill `blocks` in `commandResult`.
- [ ] **Step 4:** Mark every command and review every tool's annotations. Rule: lists, gets, shows, searches, status, logs, exports that write nothing on the server are `readOnly`; delete, remove, purge, drop, restart, uninstall, `migrations_up/down`, `docker_exec`, revoke are `destructive`; the rest stays unmarked. Write the resulting table to the vectors file under `toolClasses`.
- [ ] **Step 5:** run both tests and `npx vitest run src/__tests__/mcp.test.ts` → PASS; `npm run build`.
- [ ] **Step 6:** Commit `Commands and tools declare read-only and destructive`.

### Task A3: The shell runner and its tools

**Spec:** §3.3. **Review Focus 3.**

**Files:**
- Create: `src/services/qd-shell-runner.ts`, `src/mcp/providers/shell-provider.ts`, `src/__tests__/shell-runner.test.ts`
- Modify: `src/create-qd-server.ts`, `src/mcp/mcp-controller.ts` (`QdMcpOptions.shell?: boolean`, default false)

**Interfaces:**
- Produces:
  ```ts
  export interface ShellRunRequest { command: string; cwd?: string; timeoutMs?: number }
  export interface ShellRunResult { exitCode: number | null; output: string; truncated: boolean; timedOut: boolean }
  export class QdShellRunner {
      available(): boolean;   // enableShell and mode 'users' or 'anonymous'
      run(request: ShellRunRequest, caller: QdCaller, signal?: AbortSignal): Promise<ShellRunResult>;
      start(request: ShellRunRequest, caller: QdCaller): Promise<{ id: string }>;
      read(id: string, caller: QdCaller, options?: { after?: number }): { output: string; next: number; running: boolean; exitCode: number | null };
      stop(id: string, caller: QdCaller): Promise<void>;
  }
  ```
- Tools `shell_run { command, cwd?, timeoutSeconds? }`, `shell_start { command, cwd? }`, `shell_read { id, after? }`, `shell_stop { id }`; permission `shell:execute`; `shell_read` is `readOnlyHint`, the others `destructiveHint`. The provider's name is `shell`.

- [ ] **Step 1: Failing tests:** `run` of `echo hi` returns exit code 0 and `hi`; a command writing 1 MiB returns 256 KiB with `truncated: true` and both the first and the last line present; `sleep 5` with `timeoutMs: 100` returns `timedOut: true` and leaves no child process (check with `process-tree.ts`); aborting the signal kills it; a command printing bytes `0x00 0xff` returns a string that `JSON.stringify` round-trips; a caller without `shell:execute` in users mode is refused with `permission_denied`; in `token`, `custom` and `locked` modes `available()` is false and the provider returns no tools; the environment has only what `buildShellEnv` gives; a running command counts against `maxSessionsPerUser`; each `run` writes one audit entry `shell.run` with command, cwd, exit code; `read` of another person's background id is refused; with `mcp: true` and no `mcp.shell` the endpoint's `tools/list` has no `shell_*`, the tool service has them.
- [ ] **Step 2:** `npx vitest run src/__tests__/shell-runner.test.ts` → FAIL.
- [ ] **Step 3:** Implement with `child_process.spawn` (no PTY), the shell and `-c` form of `getShellInfo`, tree kill through `src/services/process-tree.ts`, a ring that keeps the first and last 128 KiB.
- [ ] **Step 4:** run the test and `npx vitest run src/__tests__/shell-security.test.ts` → PASS; `npm run build`; `ps aux | grep -c "sleep 5"` shows no leftover.
- [ ] **Step 5:** Commit `Shell: run one command without a terminal, as tools`.

### Task A4: The `ai` plugin: types, providers registry, stores, entry

**Spec:** §1, §2, §2.1, §4.1, §4.2.

**Files:**
- Create: `plugins/ai/` (`package.json`, `tsconfig.json`, `README.md`, `LICENSE`, `index.ts`, `plugin.ts`, `model.ts`, `providers.ts`, `store.ts`, `memory-store.ts`, `sql-store.ts`, `service.ts`, `testing/scripted-provider.ts`), `src/__tests__/ai-store.test.ts`, `src/__tests__/ai-providers.test.ts`, `src/__tests__/ai-plugin-entry.test.ts`
- Modify: `vitest.config.ts` (alias `@qodalis/server-plugin-ai`), the root workspace list that names plugin packages

**Interfaces:**
- Produces in `model.ts`: the types of §2 verbatim (`IQdAiProvider`, `AiModelInfo`, `AiCapabilities`, `AiChatRequest`, `AiToolDefinition`, `AiMessage`, `AiPart`, `AiChatEvent`), `AiProviderError { code: 'auth' | 'rate_limited' | 'overloaded' | 'context_too_long' | 'bad_request' | 'unavailable'; retryAfterMs? }`, `AiCapabilityError { capability }`, `AiUsage { input; output; cacheRead; cacheWrite }`, the records `AiConversation`, `AiStoredMessage`, `AiApproval`, `AiEvent`, `AiUsageRow` with the fields of §4.2, `AI_PREFIX = '/api/v1/qd/ai'`, `AI_SERVICE = 'ai'`.
- `providers.ts`: `class AiProviders { register(p: IQdAiProvider): void; forConnection(c: QdResolvedConnection): IQdAiProvider | undefined; models(c: QdResolvedConnection, manual: AiModelInfo[]): Promise<AiModelInfo[]>; invalidate(): void }`.
- `store.ts`: `interface AiStore { kind: 'memory' | 'sql'; ... }` with: conversations (`create`, `get`, `update(id, patch, expect?: { status })` returning false when `expect` does not match, `list(userId, paging, q?)`, `delete`, `takeOverCandidates(now)`, `deleteOlderThan`, `deleteForUser`), messages (`append`, `list(conversationId, paging)`, `all(conversationId)`), approvals (`create`, `get`, `decide(id, patch)` returning false unless `pending`, `pending(conversationId)`, `expire(conversationId)`), events (`append(conversationId, type, data)` returning `seq`, `after(conversationId, seq, limit)`, `prune(before)`), usage (`add`, `sumBillable(userId | undefined, from, to)`, `byDay(userId, from, to)`, `byUser(from, to, paging)`).
- `testing/scripted-provider.ts`: `scriptedProvider(script: Array<AiChatEvent[] | ((request: AiChatRequest) => AiChatEvent[]) | Error>): IQdAiProvider & { requests: AiChatRequest[] }`, `type: 'test'`, `connectionType: 'ai-test'`, one model `test-model` with every capability true.
- `service.ts`: `class AiService { registerProvider(p): void; ... }` (the rest in A5 and A7).

- [ ] **Step 1: Failing tests.** `ai-store.test.ts` runs one suite against the memory store and the SQL store on SQLite: `events.append` gives 1, 2, 3 per conversation and `after(id, 1)` gives 2 and 3 in order; `update` with a non-matching `expect` changes nothing and returns false; `approvals.decide` twice returns true then false; `deleteForUser` removes conversations, messages, approvals and events and keeps usage rows; `sumBillable` adds `input + output + cacheWrite + ceil(cacheRead / 10)`; lists are paged and return `{ items, total }`; tables are named `QdAiConversations`, `QdAiMessages`, `QdAiApprovals`, `QdAiEvents`, `QdAiUsage`. `ai-providers.test.ts`: a manual model with the same id replaces the provider's; a second `models()` within 10 minutes does not call the provider; `invalidate()` makes it call again; `forConnection` matches on `connectionType`. `ai-plugin-entry.test.ts`: the manifest block equals `expectedQodalisBlock` (order 66, `optional: { databases, users }`, `provides: ['ai']`, the entries of §4.1 with their types and defaults); without `connection` or `model` the plugin reports `needsConfiguration`; a `model` whose capabilities have `tools: false` is refused by the settings validation with a message naming `tools`; the service `ai` is set.
- [ ] **Step 2:** run the three → FAIL.
- [ ] **Step 3:** Implement, copying the shape of `plugins/tasks` (`store.ts`, `memory-store.ts`, `sql-store.ts` with `codeSource` migrations and `qdTableName('Ai' + base)`, `plugin.ts` resolving `database` through `context.connections.forSetting('database')`). Run `npm run sync:plugin-config`.
- [ ] **Step 4:** run the three and `npx vitest run src/__tests__/plugin-config-manifest.test.ts` → PASS; `npm run build`.
- [ ] **Step 5:** Commit `AI plugin: provider contract, stores and settings`.

### Task A5: The rules and the turn

**Spec:** §4.3 (steps 1 to 6 and the rules except identity, lease and restart), §4.5, §5.1, §5.2, §4.1 budgets. **Review Focus 1, 2, 3.**

**Files:**
- Create: `plugins/ai/approvals.ts`, `tool-list.ts`, `guard.ts`, `budget.ts`, `truncate.ts`, `builtin-tools.ts`, `turn.ts`, `src/__tests__/ai-rules.test.ts`, `src/__tests__/ai-turn.test.ts`, `src/__tests__/ai-test-helpers.ts`; vectors keys `approvalDecisions`, `argsHash`, `ownSettingsGuard`, `toolList`, `truncation`, `budget`, `turns`

**Interfaces:**
- Consumes: `QdTools` (A1), `AiStore`, `AiProviders`, `scriptedProvider` (A4).
- Produces:
  ```ts
  // approvals.ts
  export const SHELL_ASK_TOOLS = ['shell_run', 'shell_start', 'shell_stop'];
  export function decideApproval(i: { tool: string; cls: QdToolClass; alwaysAsk: string[]; grants: string[] }): { action: 'run' | 'ask'; canGrant: boolean };
  export function argsHash(args: Record<string, unknown>): string;   // sha256 hex of canonical JSON
  // guard.ts
  export function targetsOwnSettings(tool: string, args: Record<string, unknown>): boolean;
  // tool-list.ts
  export function selectTools(i: { visible: QdToolInfo[]; builtin: QdToolInfo[]; pagePlugin?: string; loaded: string[] }): QdToolInfo[];   // sorted by name
  export function matchesList(name: string, list: string[]): boolean;   // case ignored, trailing *
  // truncate.ts
  export function truncateMiddle(text: string, limit: number): { text: string; truncated: boolean };
  // budget.ts
  export function billableTokens(u: AiUsage): number;
  export function utcDayRange(now: Date): { from: Date; to: Date }; export function utcMonthRange(now: Date): { from: Date; to: Date };
  // turn.ts
  export class AiTurnRunner {
      constructor(deps: { store: AiStore; tools: QdTools; providers: AiProviders; settings: () => AiSettings; connection: () => QdResolvedConnection | undefined; now?: () => Date; idleTimeoutMs?: number; ... });
      send(conversationId: string, caller: QdCaller, message: { text: string; attachments?: AiPart[]; context?: AiPageContext }): Promise<{ turnId: string; seq: number }>;
      decide(conversationId: string, approvalId: string, caller: QdCaller, d: { decision: 'approve' | 'deny'; scope?: 'once' | 'conversation'; args?: Record<string, unknown>; reason?: string }): Promise<void>;
      stop(conversationId: string): Promise<void>;
      idle(conversationId: string): Promise<void>;   // resolves when the conversation is not running (tests)
  }
  export class AiError extends Error { constructor(public code: string, message: string, public status: number, public extra?: object) }
  ```
- `ai-test-helpers.ts`: `aiHarness(options)` returning `{ runner, store, provider, tools, events(conversationId), caller }` over a real `createQdServer` with fake tools `t_read` (read), `t_change` (change, with a preview), `t_delete` (destructive), `t_big` (returns 10 MB), `t_secret` (returns a registered secret).

- [ ] **Step 1: Failing rule tests** in `ai-rules.test.ts`, each reading its vectors key and asserting every case:
  - `approvalDecisions`: the six rules of §5.1 in order, including: `shell_read` with class read → run; `shell_run` in `grants` → ask, `canGrant` false; destructive in `grants` → ask, false; read in `alwaysAsk` → ask, `canGrant` true; change in `grants` → run; change not in `grants` → ask, true.
  - `argsHash`: `{b:1,a:{d:2,c:[3,{f:1,e:2}]}}` and the same with keys in another order give one hash; `1` and `1.0` the same; `"1"` differs.
  - `ownSettingsGuard`: `config_set` with section `ai` or `ai-anthropic` → true; `plugins_settings_set` with plugin `ai-ollama` → true; the command tools for `config set ai.shell true` and `admin plugins` settings of `ai` → true; `config_set` on `flows` → false; `fs_write` anywhere → false.
  - `toolList`: 40 visible → all plus built-ins; 41 visible → built-ins, the page plugin's tools and `loaded` only; output sorted by name; a `loaded` name no longer visible is dropped.
  - `truncation`: 20001 characters → 20000 or fewer with a line `[... N characters cut ...]` between the kept first and last parts; 20000 → unchanged.
  - `budget`: `{input:100,output:50,cacheRead:1001,cacheWrite:10}` → 261; the UTC day of `2026-12-31T23:59:59Z` and `2027-01-01T00:00:00Z` differ.
- [ ] **Step 2:** `npx vitest run src/__tests__/ai-rules.test.ts` → FAIL. Implement the six files. Run → PASS. Commit `AI plugin: approval, tool list, guard, budget and truncation rules`.
- [ ] **Step 3: Failing turn tests** in `ai-turn.test.ts` (scripted provider; assert the exact event type sequence and the stored messages; add each as a case under vectors `turns` with `script`, `actions`, `events`, `messages`):
  - plain answer: `turn, text, text, usage, done(completed)`; status `idle`.
  - a read tool: `tool-call(class read), tool-result` without `approval`; the second provider request contains the tool result.
  - a change tool: `tool-call, approval(canGrant true, preview blocks present), done(waiting_approval)`; the tool has not run; `decide approve` → `approval-decided, tool-result, ..., done(completed)`.
  - deny with reason `no`: the tool never runs; the next provider request has a tool message `isError: true` containing `declined` and `no`.
  - approve with edited `args`: the tool gets the edited arguments; the approval's `argsHash` is the hash of the edited ones; the provider sees a note that they were changed; edited arguments failing the schema → `AiError('bad_request', ..., 400)` and the approval stays `pending`.
  - `scope: 'conversation'` on a change tool: the same tool in the next turn runs without an approval; on a destructive tool → 400; the shell tools likewise.
  - two calls in one batch, one read and one change: the read one runs, then `waiting_approval`; the provider is not called again until the decision.
  - a call that targets the assistant's own settings: no approval, a tool result `The assistant cannot change its own settings.`
  - `maxSteps: 2` with a provider that always calls a read tool → `done(limit)` after two provider calls.
  - `dailyTokensPerUser` reached → `send` throws `AiError('budget_user', ..., 429)`; `monthlyTokens` → `budget_server`.
  - a third concurrent turn of one person → `too_many_turns` (429); `send` on a running conversation → `turn_running` (409).
  - `stop` during a tool: its signal aborts, `done(stopped)`, status `idle`, pending approvals `expired`.
  - `AiProviderError('overloaded')` twice then an answer → one completed turn, three provider calls; `auth` → `done(error, code provider_auth)` after one call.
  - **Review Focus 1:** a provider that throws after two `text` deltas → `done(error)`, an assistant message with the two deltas stored, status `idle`, the next `send` works; a provider that never yields with `idleTimeoutMs: 50` → the same within a second.
  - **Review Focus 2:** an unknown tool name → error tool result `Unknown tool`, the turn continues; arguments failing the schema → error tool result naming the property, the tool not called; `args` that is an array → the same; two calls with one `callId` → the second gets an error result and runs nothing.
  - **Review Focus 3:** `t_big` → the provider's next request has at most 20000 characters of it with the cut line, the stored message at most 1 MiB with `truncated: true`, the `tool-result` event at most 4000; every event round-trips through `JSON.stringify`.
  - `t_secret` → the secret is absent from the provider's recorded requests, the stored message and the events (the mask is there instead).
  - `tools_search` for a word in a tool's description returns it and adds it to `loadedTools`; the next provider request lists that tool.
  - with `shell: false` no `shell_*` tool is in any provider request; `exclude: ['t_*']` removes the fakes.
- [ ] **Step 4:** run → FAIL. Implement `turn.ts` and `builtin-tools.ts` (`tools_search`; `guide_search` and `guide_read` over `assistant-guide.json`, an empty array until A8). Run `npx vitest run src/__tests__/ai-turn.test.ts src/__tests__/ai-rules.test.ts` → PASS; `npm run build`.
- [ ] **Step 5:** Commit `AI plugin: the turn, approvals and tool calls`.

### Task A6: Who a turn runs as, ownership, restart

**Spec:** §4.3 ("Who a turn runs as", the lease rule, "Restart and crashes"). **Review Focus 5.**

**Files:**
- Create: `plugins/ai/identity.ts`, `plugins/ai/lease.ts`, `src/__tests__/ai-identity.test.ts`, `src/__tests__/ai-takeover.test.ts`
- Modify: `plugins/ai/turn.ts`, `plugins/ai/plugin.ts` (shutdown hook, start scan, the minute timer)

**Interfaces:**
- Produces:
  ```ts
  // identity.ts
  export class AiIdentity {
      constructor(deps: { auth?: IQdServerAuth; anonymous: () => QdServerAuthContext; now: () => Date });
      capture(context: QdServerAuthContext | undefined): StoredIdentity;          // { context, at }
      current(stored: StoredIdentity): Promise<QdCaller | undefined>;             // undefined: identity_ended
  }
  // lease.ts
  export const LEASE_MS = 60_000; export const RENEW_MS = 15_000; export const SCAN_MS = 60_000;
  export class AiLease { readonly ownerId: string; hold(conversationId): () => void; takeOver(): Promise<void>; shutdown(): Promise<void> }
  ```
- `AiTurnRunner` gains `continue(conversationId: string, caller: QdCaller): Promise<void>` and calls `identity.current` before every provider call and every tool call.

- [ ] **Step 1: Failing tests.**
  - `ai-identity.test.ts`: permissions removed between two tool calls → the second call is an `Unknown tool` error result (the tool is no longer visible); `revalidate` returning nothing → `done(error, code identity_ended)`, status `interrupted`, pending approvals still `pending`; a later `continue` with a fresh caller runs the turn on; an auth without `revalidate` → the stored context works at 14 minutes and ends at 16 (inject `now`); no auth provider → the anonymous administrator owns the conversation and nothing is refused; an API-token context is accepted.
  - **Review Focus 5:** an approval approved after the tool was unregistered → an error tool result, nothing runs, the turn continues; after the tool's schema changed so the stored arguments fail → the same, naming the property; after the person lost the tool's permission → the same.
  - `ai-takeover.test.ts` (two runners over one store, injected clock): a `running` conversation whose lease expired is taken over as `interrupted` with the open call answered `Interrupted before it finished; its outcome is unknown.`; one with a live lease held by the other runner is left alone; after `shutdown()` the conversation is `restarting`, and the other runner's `takeOver()` answers the open call `The server restarted while this ran; check its outcome.` and finishes the turn by itself (the scripted provider's next step is consumed); `restarting` with an identity that no longer revalidates → `interrupted`; `waiting_approval` is untouched by both paths; `stop` issued on the runner that does not own the turn stops it on the one that does (through the event bus); the minute timer also deletes conversations not updated for `retentionDays` (none when 0, never a `running` one) and events of finished turns older than a day.
- [ ] **Step 2:** run both → FAIL. Implement. Run both and `ai-turn.test.ts` → PASS; `npm run build`.
- [ ] **Step 3:** Commit `AI plugin: turn identity, ownership and restart`.

### Task A7: The API, the stream, the service for plugins

**Spec:** §4.4, §4.6, §4.7, §4.8, §6.3, §6.4, §10. **Review Focus 4.**

**Files:**
- Create: `plugins/ai/controller.ts`, `events.ts`, `console-page.ts`, `instructions.ts`, `history.ts`, `src/__tests__/ai-api.test.ts`, `src/__tests__/ai-stream.test.ts`, `src/__tests__/ai-complete.test.ts`, `src/__tests__/ai-history.test.ts`; vectors keys `instructions`, `capabilities`
- Modify: `plugins/ai/service.ts`, `plugin.ts`, `turn.ts`

**Interfaces:**
- Produces the routes and events of §4.6 exactly; `AiService.complete(request, caller, signal?)` and `capabilities(model?)` of §4.4; `buildInstructions(i: { server: ServerInfo; person: { name: string; language: string }; context?: AiPageContext; extra: string }): string`; `fitHistory(i: { messages: AiStoredMessage[]; summary?: string; summaryUpTo?: number; contextWindow: number; summarise: (text: string) => Promise<string> }): Promise<{ messages: AiMessage[]; summary?: string; summaryUpTo?: number }>`.
- Permissions `ai:use`, `ai:admin`, `ai:audit`, group `AI assistant`. Route permission: `{ path: AI_PREFIX, read: 'ai:use', write: 'ai:use' }`. Declared event `ai:conversation-updated` to `{ user }` only. The Console extension: id `ai`, group `operations`, `widgets: ['panel', 'palette']`, permission `ai:use`.

- [ ] **Step 1: Failing API tests** (`ai-api.test.ts`, supertest, users plugin with three accounts: one with `ai:use`, one with `ai:use` + `ai:admin` + `ai:audit`, one with neither):
  - without `ai:use` every route is 403.
  - `GET /status` without `ai:admin`: the JSON text contains neither the provider type, the model id, the base URL nor the key; with `ai:admin` it has `providerType`, `model`, `smallModel`. Not configured → `{ configured: false }`.
  - another person's conversation → 404 on every route; with `ai:audit`, `GET` works and `POST /messages` is 404.
  - lists reject `size=0` and `size=101` with 400 and return `{ items, total }`.
  - `DELETE` while running → 409; `PATCH` sets the title.
  - attachments: five → 400; one of 5 MiB + 1 byte → 400 `attachment_refused`; an image while the model lacks `images` → 400 `capability_missing` with `capability: 'images'`; a `text/plain` file while the model lacks `files` reaches the provider as a text part.
  - `context` over 2 KiB → 400.
  - `GET /usage` returns the caller's rows by day and model; `GET /usage/all` needs `ai:audit`.
  - `GET /models` needs `ai:admin` and returns each model with `capabilities` and `listed`.
  - deleting an account deletes its conversations; its usage rows stay.
  - audit entries exist for `ai.approval.approved`, `ai.approval.denied`, `ai.conversation.deleted`; the tool's own audit entry has `metadata.via: 'ai'` and the conversation id.
- [ ] **Step 2: Failing stream tests** (`ai-stream.test.ts`, a real HTTP listener and a fetch reader): each event has `event:`, `id:` equal to `seq`, and JSON `data:`; **Review Focus 4:** a client that reads three events, disconnects and reconnects with `after=3` gets exactly the later events, once; `after` beyond the last `seq` waits and then gets the next one; the second decision on one approval → 409 `approval_stale`; `POST /messages` during a turn → 409 `turn_running`; the turn completes with no client connected; a comment line arrives when nothing happens (interval injected as 30 ms).
- [ ] **Step 3: Failing service and history tests.** `ai-complete.test.ts`: `complete` returns the text, writes a usage row with the caller's `purpose`, and counts against the caller's budget; with `schema` on a model without `structuredOutput` an invalid first answer causes exactly one repair call; a request needing `images` on a model without it throws `AiCapabilityError`; not configured → `capabilities()` is `undefined`. `ai-history.test.ts`: under 70% of `contextWindow` the messages pass unchanged; over it the oldest whole turns are replaced by one summary message and `summaryUpTo` advances, a tool call never separated from its result; `context_too_long` from the provider triggers the same once and then gives `done(error, code context_too_long)`; the first completed turn produces a `title` event from the small model. `instructions` vector: `buildInstructions` of the vector's input equals the vector's text exactly.
- [ ] **Step 4:** run the four files → FAIL. Implement. Write the instructions text once in `instructions.ts` and copy it into the vectors file. Run the four and all `ai-*.test.ts` → PASS; `npm run build`.
- [ ] **Step 5:** Start the demo server with the plugin and the scripted provider wired in `demo/`, run one turn with `curl` (message, events, approval), then stop the server and check `ps`. Commit `AI plugin: API, event stream and the service for plugins`.

### Task A8: The operator guide and the vectors copy

**Spec:** §4.5 ("The operator guide"), §11.

**Files (web-cli):** create `docs/assistant/` (`01-overview.md`, `02-plugins.md`, `03-flows.md`, `04-jobs.md`, `05-reports.md`, `06-data.md`, `07-tasks.md`, `08-messaging.md`, `09-commands.md`, `10-shell.md`, `11-connections-and-secrets.md`), `tools/build-assistant-guide.js`, `tools/build-assistant-guide.test.js`.
**Files (server-node):** `plugins/ai/assistant-guide.json`, `src/__tests__/fixtures/2026-12-30-ai-assistant-vectors.json`, `src/__tests__/ai-fixtures-fresh.test.ts`.

**Interfaces:**
- Produces: `assistant-guide.json` as `[{ topic: string, title: string, text: string }]`, `topic` the file name without number and extension; `node tools/build-assistant-guide.js [--out <file>]`.

- [ ] **Step 1:** Write each topic (40 to 120 lines): what the person usually asks, the tools to use in order (real names from `toolClasses`), what to check before asking for approval, what to avoid. The flows topic says: read `flows_schema` and `flows_steps`, write YAML, `flows_check_yaml`, `flows_save_draft`, never publish without being asked. The overview repeats: a flow or a job for anything recurring; create things unpublished.
- [ ] **Step 2:** Failing test for the build tool: the output has one entry per file in file order; a file without a first-level heading fails the build with its name; a tool name in backticks that is not a key of `toolClasses` fails the build with the name and the file.
- [ ] **Step 3:** Implement, run `node --test tools/build-assistant-guide.test.js` → PASS. Generate the JSON and copy it and the vectors file into server-node. `ai-fixtures-fresh.test.ts` compares both copies with `../web-cli` when that folder exists and skips otherwise.
- [ ] **Step 4:** In server-node: `guide_search` for `publish` returns the flows topic first; `guide_read` of an unknown topic is an error result listing the topics. `npx vitest run src/__tests__/ai-turn.test.ts src/__tests__/ai-fixtures-fresh.test.ts` → PASS.
- [ ] **Step 5:** Commit in both repos: `AI assistant: operator guide and shared vectors`.

### Task A9: `ai-anthropic`

**Spec:** §2, §2.1, §2.2, §8.

**Files:** create `plugins/ai-anthropic/` (`package.json`, `tsconfig.json`, `README.md`, `LICENSE`, `index.ts`, `plugin.ts`, `provider.ts`, `models.ts`), `src/__tests__/ai-anthropic.test.ts`; vectors key `providers.anthropic`; alias in `vitest.config.ts`.

**Interfaces:**
- Consumes: `IQdAiProvider`, `AiProviderError`, `AiService.registerProvider` (A4).
- Produces: `anthropicProvider(options?: { fetch?: typeof fetch }): IQdAiProvider` with `type: 'anthropic'`, `connectionType: 'anthropic'`; the connection type `anthropic` (kind `ai`, fields `apiKey` secret required, `baseUrl` url advanced) and its tester; `toAnthropicBody(request: AiChatRequest): object`; `fromAnthropicStream(lines: AsyncIterable<string>): AsyncIterable<AiChatEvent>`.

- [ ] **Step 1:** Read the provider's current API documentation first (Messages API: streaming events, tool use, extended thinking and its signatures, prompt caching, the models list, error types). Model ids, context sizes and prices in `models.ts` come from there.
- [ ] **Step 2: Failing tests** from `providers.anthropic` (recorded, no network; `fetch` injected): for each case `toAnthropicBody(request)` equals `body`; `fromAnthropicStream(recorded)` equals `events`. Cases: text only; one tool call; two parallel tool calls; a tool result sent back; reasoning with `effort` (the signature lands in `end.providerData` and a following request carries it back; a message whose `providerData.type` is `openai` is sent without it); an image part; `cacheBreakpoints`; `responseSchema`; usage with cache counts. Errors: 401 → `auth`; 429 with `retry-after: 2` → `rate_limited`, `retryAfterMs: 2000`; 529 → `overloaded`; a too-long prompt error → `context_too_long`; a network failure → `unavailable`. The key appears in no thrown message. `models()` merges the API list with the table and gives an unknown id `tools: false`, `listed: 'api'`. The tester returns `ok: false` with a scrubbed message on 401. Entry test: `requires: { ai: '*' }`, order 67, the manifest block current.
- [ ] **Step 3:** run → FAIL. Implement over HTTP (`fetch`, server-sent events), record the fixtures from a real key once by hand if available, otherwise from the documentation's examples, and mark in the vectors which were recorded. Run → PASS; `npm run sync:plugin-config`; `npm run build`.
- [ ] **Step 4:** Commit `AI provider: Anthropic`.

### Task A10: `ai-openai`

As A9 with these differences. **Files:** `plugins/ai-openai/`, `src/__tests__/ai-openai.test.ts`, vectors `providers.openai`. **Produces:** `openAiProvider(options?)`, `type: 'openai'`, connection type `openai` (`apiKey` secret, `baseUrl` default `https://api.openai.com/v1`, `organization` advanced, `apiVersion` advanced), `toOpenAiBody`, `fromOpenAiStream`. API: Chat Completions, `POST {baseUrl}/chat/completions` with `stream: true` and `stream_options.include_usage`.

- [ ] **Step 1:** Read the current Chat Completions documentation (streamed tool-call deltas, usage in the last chunk, structured outputs, the models list, Azure's `api-version` query and `api-key` header).
- [ ] **Step 2: Failing tests:** the A9 cases that apply, plus: tool-call arguments arriving in fragments across chunks become one `tool-call` event with parsed arguments; fragments that never form valid JSON become a `tool-call` with `args: {}` followed by `end` with reason `error` (the turn's Review Focus 2 path handles it); an endpoint that sends no usage yields a `usage` event of zeros; with `apiVersion` set the URL has `?api-version=` and the header is `api-key`; `organization` sets its header; a model without streaming support (flagged in the table) is called without `stream` and yields one `text` event.
- [ ] **Step 3:** run → FAIL, implement, run → PASS, sync, build. Commit `AI provider: OpenAI-compatible`.

### Task A11: `ai-ollama`

As A9. **Files:** `plugins/ai-ollama/`, `src/__tests__/ai-ollama.test.ts`, vectors `providers.ollama`. **Produces:** `ollamaProvider(options?)`, `type: 'ollama'`, connection type `ollama` (`baseUrl` default `http://localhost:11434`, `apiKey` secret optional), `toOllamaBody`, `fromOllamaStream`. API: `POST /api/chat` (newline-delimited JSON), models from `GET /api/tags`, capabilities from `POST /api/show`.

- [ ] **Step 1:** Read Ollama's current API documentation (chat with tools, thinking, structured `format`, what `show` reports).
- [ ] **Step 2: Failing tests:** text; a tool call (arguments already an object); a tool result; `capabilities` from `show` (`tools` only when reported); a model that reports no tools is listed with `tools: false`; no `apiKey` sends no authorization header; connection refused → `unavailable` with a message that names the base URL; `prices` absent.
- [ ] **Step 3:** run → FAIL, implement, run → PASS, sync, build. Commit `AI provider: Ollama`.

### Task A12: Plugin tools in the admin plugin

**Spec:** §9 (Plugins row).

**Files:** create `plugins/admin/mcp.ts` (or extend the file that defines `updates_list`), `src/__tests__/admin-plugins-mcp.test.ts`; modify the admin builder to register the provider.

**Interfaces:**
- Produces tools: `plugins_search { query?, platform? }`, `plugins_info { name }`, `plugins_installed {}`, `plugins_plan { name, version?, action: 'install' | 'update' | 'remove' }` (read); `plugins_install { name, version?, withDependencies?=true }`, `plugins_update { name, version?, force? }`, `plugins_settings_set { plugin, values }` (change); `plugins_remove { name, force? }` (destructive); `plugins_settings_get { plugin }` (read). Permissions: reads `admin:access`, the rest also `plugins:install`; settings `config:read` / `config:write`. `plugins_install`, `plugins_update` and `plugins_remove` have `preview` returning the plan as a table block plus a callout when a restart is needed.

- [ ] **Step 1: Failing tests** (the marketplace client faked as in the existing admin plugin tests): each tool calls the same service method as its command and returns the same data; `preview` of `plugins_install` lists the plugin and what it requires and installs nothing; a blocked plan makes `plugins_install` an error result with the reason; `plugins_settings_get` returns a secret setting as `{ secret: true, set: true }` and never its value; `plugins_settings_set` with a plain value for a secret setting is an error result that says to pass a `secret://` reference, and with a reference stores it; `plugins_remove` is classified `destructive`; all are absent without `admin:access`. Add the nine names to vectors `toolClasses` and rerun `tool-classes.test.ts`.
- [ ] **Step 2:** run → FAIL, implement over the services the commands already use (`admin-server-plugins-command.ts`), run → PASS; `npm run build`.
- [ ] **Step 3:** Commit `Admin plugin: tools for Plugin store plugins and their settings`.

### Task A13: Previews and classes on existing tools

**Spec:** §9, §5.1 (`data_query`).

**Files:** modify `plugins/flows/mcp.ts`, `plugins/reports/mcp.ts`, `plugins/jobs/definitions/mcp.ts`, `plugins/messaging` (its tools file), `src/mcp/providers/config-provider.ts`, `src/mcp/providers/data-explorer-provider.ts`; create `src/__tests__/tool-previews.test.ts`; one shared helper `src/tools/diff-block.ts` exporting `diffBlock(before: string, after: string, language: string): CliOutputBlock`.

- [ ] **Step 1: Failing tests:** `flows_save_draft` preview: a callout with the check's errors (or "valid") and a diff block of the YAML against the current draft (against empty for a new flow), and no draft is saved; `flows_publish` preview: the diff against the published version; `flows_action_save`, `reports_create`, `reports_update`, `jobs_definitions_save`: the check or compile result plus a diff, nothing saved; `messaging_send` preview: the rendered subject and text and the recipients, nothing queued; `config_set` preview: old and new value, a secret shown as the mask on both sides; `data_query` `classify`: `select 1` → `read`, `update t set a = 1` → `change`, any statement on a read-only source → `read`; `data_saved_run` likewise from the saved statement.
- [ ] **Step 2:** run → FAIL, implement with each feature's existing check or compile function, run → PASS, rerun `tool-classes.test.ts`, `npm run build`, then the full `npm test` once and kill leftovers.
- [ ] **Step 3:** Commit `Tools: previews for flows, reports, jobs, messaging and config; data queries classified by statement`.

---

# Part B: Console and terminal

### Task B1: Kit and Console: the panel slot, page context, stream, Markdown, output blocks

**Spec:** §6.1.

**Files (qodalis-console):** modify `kit/src/extension/types.ts`, `kit/src/extension/defineExtension.tsx`, `kit/src/index.ts`, `src/layouts/ConsoleLayout.tsx`, `src/components/Sidebar.tsx`, `src/pages/extension/useExtensionHost.tsx`; create `kit/src/extension/pageContext.tsx`, `kit/src/extension/streamEvents.ts`, `kit/src/components/Markdown.tsx`, `kit/src/components/OutputBlocks.tsx`, `src/components/ExtensionPanels.tsx`, tests next to each (`*.test.ts(x)`).

**Interfaces:**
- Produces:
  ```ts
  // types.ts
  export interface ConsolePanel { label: string; labels?: Record<string, string>; icon?: string; shortcut?: string;
      component: ComponentType<{ context: ConsoleExtensionContext; onClose(): void }>; badge?(context: ConsoleExtensionContext): Promise<number | undefined> }
  // ConsoleExtension.panel?: ConsolePanel; ExtensionOptions.panel?: ConsolePanel; widgets accepts 'panel'
  export interface PageContextValue { plugin: string; kind: string; id: string; title: string; data?: unknown }
  // ConsoleExtensionContext.page(): { route: string; page?: PageContextValue }
  // pageContext.tsx
  export function usePageContext(value: PageContextValue | undefined): void;
  // streamEvents.ts
  export interface StreamEvent { seq: number; type: string; data: unknown }
  export function streamEvents(context: ConsoleExtensionContext, path: string,
      options: { after?: number; signal: AbortSignal; onEvent(e: StreamEvent): void; onState?(s: 'open' | 'retrying'): void }): Promise<void>;
  // components
  export function Markdown(props: { children: string; onNavigate?(path: string): void }): JSX.Element;
  export function OutputBlocks(props: { blocks: OutputBlock[] }): JSX.Element;   // text, table, key-value, code, diff, callout; unknown kinds as their text
  ```

- [ ] **Step 1: Failing tests:** `streamEvents` parses `event:`/`id:`/`data:` records split across chunks, ignores comment lines, and after the connection drops reconnects with `after=<last seq>` (fetch mocked) without delivering an event twice; it stops on abort and on 401/403/404 without retrying. `usePageContext` publishes on mount, replaces on change, clears on unmount; `context.page()` returns the route and the value. `ExtensionPanels`: an extension with `widgets: ['panel']` gets a button; clicking opens its component; opening a second closes the first; the open panel and its width are restored from `localStorage`; the registered shortcut toggles it; no panel extension → no button; `ConsoleLayout` reserves the panel's width on desktop and shows it full screen on a phone. `Markdown` renders GFM tables and code, opens an internal link through `onNavigate`, and an external one in a new tab with `rel="noreferrer"`; raw HTML is shown as text. `OutputBlocks` renders each block kind; a diff block marks added and removed lines.
- [ ] **Step 2:** `npx vitest run kit/src/extension kit/src/components/Markdown.test.tsx kit/src/components/OutputBlocks.test.tsx src/components/ExtensionPanels.test.tsx` → FAIL. Implement (`Markdown` moves `modules/tasks/src/markdown.tsx` into the kit and the tasks, content and reports modules import it from there). Run → PASS; `npm run build`; `npm run lint`.
- [ ] **Step 3:** Publish page context from the modules flows (`flow`, `run`), reports (`report`), jobs (`job`), tasks (`task`, `project`), data-explorer (`source`), and the Plugins page (`plugin`): one `usePageContext` call each where the selection is known, with a test per module asserting the value for a selected item.
- [ ] **Step 4:** Commit `Kit: side panels, page context, event streams, Markdown and output blocks`.

### Task B2: The Assistant module

**Spec:** §6.2, §6.3, §6.4.

**Files:** create `modules/ai/` (`package.json`, `vite.config.ts`, `tailwind.config.js`, `postcss.config.js`, `README.md`, `src/index.tsx`, `api.ts`, `serverPlugin.ts`, `conversation.ts`, `useConversation.ts`, `AssistantPanel.tsx`, `Messages.tsx`, `ToolRow.tsx`, `ApprovalCard.tsx`, `ArgsForm.tsx`, `Composer.tsx`, `AiPage.tsx`, `HistoryTab.tsx`, `UsageTab.tsx`, `i18n.ts`, `messages.ts`, `messages.<11 locales>.ts`, `styles.css`, tests), copying the tasks module's build files.

**Interfaces:**
- Consumes: B1; the routes and events of §4.6.
- Produces: `conversation.ts`, pure:
  ```ts
  export interface ConversationView { items: ViewItem[]; status: 'idle' | 'running' | 'waiting_approval' | 'interrupted' | 'error'; lastSeq: number; title?: string; usage?: UsageView; error?: { code: string; message: string } }
  export type ViewItem = { kind: 'user'; text: string } | { kind: 'assistant'; id: string; text: string; reasoning: string }
      | { kind: 'tool'; callId: string; name: string; title: string; args: unknown; cls: string; state: 'running' | 'done' | 'error' | 'waiting'; result?: ToolResultView; approval?: ApprovalView };
  export function fromMessages(messages: StoredMessage[], pending: Approval[]): ConversationView;
  export function reduce(view: ConversationView, event: StreamEvent): ConversationView;   // ignores seq <= lastSeq
  ```
  The default export is `defineExtension(AiPage, { serverPlugin, panel: { label: 'Assistant', icon, shortcut: 'mod+j', component: AssistantPanel }, palette })`.

- [ ] **Step 1: Failing tests.** `conversation.test.ts`: the event sequences of vectors `turns` reduce to the expected views (text deltas concatenated per `messageId`; `tool-call` then `tool-result` sets `done` or `error`; `approval` sets `waiting` with the card; `approval-decided` clears it; `done` sets the status; an event with `seq <= lastSeq` changes nothing); `fromMessages` of a stored conversation equals the view reduced from its events. Component tests with a mocked `fetch` and stream: the panel shows the not-configured text when `status.configured` is false, with a "Set up" link only when `canAdmin`; sending a message posts `{ text, context }` with the page context chip's value, and without it after the chip is removed; Stop shows only while running and posts `/stop`; an approval card shows the arguments and the preview blocks, **Run** posts `approve` with `scope: 'once'`, the don't-ask-again button shows only when `canGrant` and posts `scope: 'conversation'`, **No** posts `deny` with the typed reason; editing an argument posts `args`; a 409 `approval_stale` reloads the conversation instead of showing an error; a shell approval shows the command in a code block and no don't-ask-again button; the attach button is hidden unless `capabilities.images` or `files`; the reasoning row is absent unless the model has `reasoning`; a `tool-result` of class change or destructive triggers the page reload once; the budget line appears under 20% left; no text anywhere contains a provider's name. `HistoryTab`: paged with the pager in the URL, search by title, delete with a confirm. `UsageTab`: the person's table; with `ai:audit` the per-person table. `messages.test.ts`: the 11 locales have the same keys.
- [ ] **Step 2:** `npx vitest run modules/ai` → FAIL. Implement. Run → PASS; `npm run build`; `npm run lint`.
- [ ] **Step 3:** Run it for real: the Node demo server with the scripted provider (A7 step 5) serving this Console build; in a browser open the panel with the shortcut, run a turn with an approval, reload the page in the middle of a turn and see it continue, open History. Stop the server, close the browser, check `ps`.
- [ ] **Step 4:** Commit `Console: the Assistant panel and page`.

### Task B3: The terminal plugin

**Spec:** §7.

**Files (web-cli):** scaffold with `pnpm run create-plugin -- --name ai --description "Ask the server's assistant" --processor-name CliAi`; then in `packages/plugins/ai/src/lib/`: `services/ai-client.ts`, `services/sse.ts`, `render.ts`, `processors/cli-ai-command-processor.ts` (with sub-processors `chat`, `history`, `show`, `usage`), `src/tests/*.spec.ts`. Modify `packages/plugins/markdown/src/public-api.ts` (export `renderMarkdown`), `packages/plugins/server/src/public-api.ts` (export `renderBlock` and `BlockRenderEnv`).

**Interfaces:**
- Produces: `parseSse(buffer: string): { events: { type: string; seq: number; data: unknown }[]; rest: string }`; `class AiClient { constructor(context: ICliExecutionContext, server: string | undefined); status(); create(); send(id, text); events(id, after, onEvent, signal); decide(id, approvalId, body); stop(id); list(paging); messages(id, paging); usage() }`; the module `aiModule` with `dependencies: ['@qodalis/cli-server']`.

- [ ] **Step 1: Failing specs:** `parseSse` handles records split across chunks and comment lines; `ai hello` creates a conversation, posts the message, writes the text deltas, and ends by printing the conversation id; an `approval` event shows the preview and a `readSelect` with Run / Run, don't ask again / No (the middle one absent when `canGrant` is false) and posts the choice; a `null` from the reader (aborted) posts `deny`; Ctrl+C (the context's signal) posts `/stop`; `ai chat` loops until an empty line; `--server <name>` picks that server and an unknown name is an error naming the linked servers; no connected server → a message that says to connect one; `not_configured` → a message that says an administrator must set it up; `ai history --json` writes JSON; no output contains a provider's name.
- [ ] **Step 2:** `npx nx test ai` → FAIL. Implement. `npx nx test ai`, `npx nx test markdown`, `npx nx test server` → PASS; `npx nx build ai`; `pkill -f "karma|ChromeHeadless"`.
- [ ] **Step 3:** Commit `Terminal: the ai command`.

---

# Part C: Python server

Each task ports the named Node tasks to `server-python` (`src/qodalis_server/` for core, `plugins/<name>/qodalis_server_<name>/` for plugins, tests under `tests/`), with the same names in snake case and the same behaviour. The vectors file and `assistant-guide.json` are copied into the server's fixtures with the same freshness test. The same test names as Node, in pytest. Run with `pytest tests/<file> -q`.

### Task C1: Core prerequisites (A1, A2, A3)
- [ ] `QdTools` in `src/qodalis_server/tools/qd_tools.py` with `list`, `get`, `classify`, `preview`, `call`; the MCP router delegates to it; `origin` on the caller and in audit metadata. Tests of A1.
- [ ] `read_only` / `destructive` on processors, annotations, `blocks`; mark every command and tool; `test_tool_classes` equals vectors `toolClasses` exactly (a difference from Node is a bug in one of the two: report it, do not edit the vectors).
- [ ] `QdShellRunner` with `asyncio.create_subprocess_exec` (no PTY) and the `shell_*` tools. Tests of A3, including no leftover child.
- [ ] Commit per bullet.

### Task C2: The plugin: stores, rules, turn, identity, takeover (A4, A5, A6)
- [ ] Package `plugins/ai` (`qodalis-server-plugin-ai`, module `qodalis_server_ai`): model, providers registry, memory and SQL stores, the scripted provider. Tests of A4.
- [ ] The rule functions against the vectors keys of A5, then the turn runner against vectors `turns` (every case: the same event types and stored messages as Node) and the Review Focus 1 to 3 tests.
- [ ] Identity, lease, shutdown and takeover. Tests of A6, Review Focus 5.
- [ ] Commit per bullet.

### Task C3: API and service (A7, A8)
- [ ] Routes with `StreamingResponse` for the events, permissions, events, audit, attachments, usage, `complete`, history, instructions (equal to the vector text). Tests of A7, Review Focus 4.
- [ ] The guide and fixtures copies with the freshness test.
- [ ] Commit.

### Task C4: Providers (A9, A10, A11)
- [ ] `ai-anthropic`, `ai-openai`, `ai-ollama` packages over `httpx`: for every case of vectors `providers.*`, the body sent equals `body` and the events parsed from the recorded stream equal `events`; the error mapping tests. One commit per provider.

### Task C5: Tools (A12, A13)
- [ ] `plugins_*` tools in the admin plugin; previews and `classify` on the existing tools. Tests of A12 and A13. Commit.

---

# Part D: .NET server

As Part C, in `server-dotnet`: core in `src/Qodalis.Server` and `src/Qodalis.Server.Abstractions`, plugins as `plugins/ai/Qodalis.Server.Plugin.Ai` (and `AiAnthropic`, `AiOpenAi`, `AiOllama`), tests in `tests/Qodalis.Server.Tests`. `chat` is `IAsyncEnumerable<AiChatEvent>`; providers use `HttpClient` through `IHttpClientFactory`; the runner is registered with `IHostedService` for the lease timer and shutdown. Run with `dotnet test tests/Qodalis.Server.Tests/Qodalis.Server.Tests.csproj --filter "FullyQualifiedName~Ai"`.

### Task D1: Core prerequisites (A1, A2, A3)
- [ ] `IQdTools` / `QdTools`, the MCP controller delegating, `Origin` on the caller and in audit metadata. Tests of A1.
- [ ] `ReadOnly` / `Destructive` on processors, annotations, `Blocks`; marks; the `toolClasses` test.
- [ ] `QdShellRunner` with `System.Diagnostics.Process` (no PTY, `Kill(entireProcessTree: true)`) and the tools. Tests of A3.

### Task D2: The plugin (A4, A5, A6)
- [ ] Model, registry, in-memory and SQL stores, scripted provider. Tests of A4.
- [ ] Rules and the turn against the vectors; Review Focus 1 to 3.
- [ ] Identity, lease, shutdown, takeover; Review Focus 5.

### Task D3: API and service (A7, A8)
- [ ] Controller with server-sent events written to the response body, `AddAi()` builder extension, permissions, audit, usage, `Complete`, history, instructions. Tests of A7, Review Focus 4. Guide and fixtures copies.

### Task D4: Providers (A9, A10, A11)
- [ ] The three provider projects against vectors `providers.*`.

### Task D5: Tools (A12, A13)
- [ ] `plugins_*` tools; previews and `Classify`.

Commit per bullet, as in Part C.

---

# Part E: Docs and wrap-up

### Task E1: Documentation
- [ ] web-cli `docs/ai`: a topic "AI assistant" (what it is, enabling it, providers, approvals, the shell switch) and "Tools for the assistant" for plugin authors (annotations, `classify`, `preview`, `readOnly` / `destructive` on commands); run `node tools/build-llms.js` and `node tools/check-docs-code-blocks.js`.
- [ ] READMEs of the four plugins in each server (settings table, permissions, what leaves the server); the admin plugin README (`plugins_*` tools); each server's MCP section (`classify`, `preview`, `blocks`, `mcp.shell`); the Console site's page for the Assistant; the kit's `docs/extensions.md` (panel slot, page context, `streamEvents`).
- [ ] `CHANGELOG.md` entries under the next version's heading in each repo, without a version bump.
- [ ] Commit per repo.

### Task E2: Whole-feature check
- [ ] In each server: the full test suite once. Node `npm test`; Python `pytest -q`; .NET `dotnet test`. Console `npm test` and `npm run build`. web-cli `npx nx affected -t build,test`.
- [ ] Docker: `./docker-run-all.sh` with the `ai` plugin and the scripted provider in each demo; one turn with an approval against each of the three servers from the Console; `./docker-stop-all.sh`.
- [ ] If a key is available, one real turn per provider on the Node demo ("list the installed plugins"), and one against a local Ollama.
- [ ] `ps aux | grep "nx.js\|karma\|ChromeHeadless\|vitest\|dotnet\|uvicorn" | grep -v grep` shows nothing left.
- [ ] Update server-node#160 with what was built and what was left out.

**Not in this plan (release work, done when the owner asks):** the version bump of every package, the release order web-cli → Console → servers → mcp-cli's guide snapshot, adding `@qodalis/cli-ai` to the Console's embedded terminal (it needs the web-cli npm release first), the Plugin store entries.
