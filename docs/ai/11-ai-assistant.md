## AI assistant

### AI assistant: what it is and how to turn it on (Node and Python servers)

The AI assistant lets a person with the permission `ai:use` tell the server what they want in plain language, and the server carries it out with its own tools and commands, as that person, asking before it changes anything.

- **Where a person meets it:** the **Assistant** panel of Qodalis Console (button in the menu, `Mod+J`, on every page; the page it knows is the one the person is on), the Console page `/x/ai` (History, Usage), the terminal command `ai` of `@qodalis/cli-ai` (`pkg add ai`), and the REST API at `/api/v1/qd/ai`. This topic is written for the Node and Python servers; the .NET server gets the assistant in a later release.
- **Four plugins per server.** The core `ai` (Node `@qodalis/server-plugin-ai`, Python `qodalis-server-plugin-ai`) holds the conversation loop, approvals, stores, budgets and API. The model comes from one provider plugin: `ai-anthropic`, `ai-openai` (OpenAI, Azure OpenAI and any OpenAI-compatible endpoint, local ones included) or `ai-ollama`. Plugin ids are `ai`, `ai-anthropic`, `ai-openai` and `ai-ollama`; a provider requires `ai`.
- **Turn it on:** add `ai` and one provider (from the Plugin store or in code), create a connection of the provider's type (kind `ai`) with its key on the Connections tab, set the plugin's `connection` and `model` (the model must support tools), and give people the permission `ai:use`. Until the connection and the model are set, the plugin is not loaded (the Plugins page says "needs configuration", the assistant's routes answer 404 and the Console hides the panel); it loads after the settings are saved and the server is restarted. `GET /api/v1/qd/ai/status` answers `configured: false` only from a loaded plugin whose connection later stops resolving.
- **Permissions:** `ai:use` (talk, own conversations and usage), `ai:admin` (see the provider and model, list models, change settings), `ai:audit` (read other people's conversations, everyone's usage). The assistant has no more rights than the person: a tool the person may not use is neither offered to the model nor callable.
- **A server without the users plugin** has no accounts: the assistant is as open as the rest of that server (all conversations belong to the anonymous administrator, no permission is checked).

```bash
# Node
npm install @qodalis/server-plugin-ai @qodalis/server-plugin-ai-anthropic
# Python
pip install qodalis-server-plugin-ai qodalis-server-plugin-ai-anthropic
```

### AI assistant: settings, budgets and what leaves the server

The `ai` plugin has these settings; the two required ones are the connection and the model.

- `connection` (kind `ai`), `model`, `smallModel` (titles, summaries; default the model), `effort` (`off`, `low`, `medium` (default) or `high`, for a model that reasons; `off` means no reasoning and the fastest answer, worth trying with local models when answers are slow), `models` (models added by hand: id and capabilities).
- `database` (a SQL connection that keeps conversations and usage; default the default SQL connection when the databases plugin is loaded, else memory; "None (in memory)" loses them on restart; a named connection that is unknown or whose databases plugin is missing fails the plugin), `instructions` (text appended to the assistant's instructions), `retentionDays` (90; 0 keeps everything).
- `tools` (allow-list of tool names, a trailing `*` allowed; empty means all), `exclude` (deny-list, applied after `tools`), `alwaysAsk` (tools that ask every time; default `plugins_install` and `plugins_update`), `shell` (default false).
- `maxSteps` (model calls per turn, 25), `dailyTokensPerUser` (2000000 billable tokens per person per UTC day; 0 is no limit), `monthlyTokens` (0, whole server per UTC month). Billable tokens of a call are `input + output + cacheWrite + ceil(cacheRead / 10)`.
- The assistant cannot change its own settings: a call that targets the settings of `ai` or `ai-*` is refused before any approval.
- **Tools.** On a server with more than 40 visible tools the model gets the built-in tools, the tools of the current page and the ones it loaded; the instructions name the tool areas, `tools_search` (up to 12 tools, names and descriptions) loads more, and the tools that fit the person's message are loaded before the first step: the tools the matching guide topic names, the feature tools of an area the message names, then the best matches of a search by whole words. `tools_search` matches whole words only ("sites" finds `site` tools, "them" finds nothing by itself). A tool the guide names is callable only once it is in the list; if the model calls a visible tool that is not in its list, the tool is loaded and the model is told to call it again. The model also gets the guide topic that fits the request. A call that failed is not run again with the same arguments in the same turn. When a step ends with no answer and no call, the model gets one more step; if that is empty too, the person sees "The model returned no answer. Ask again or rephrase the request." Read tools `users_list`, `users_get` and `users_groups` (permission `users:read`) let the assistant look up accounts and groups, never credentials or tokens.
- **Operator guide.** The assistant reads a built-in guide with `guide_search` and `guide_read`; its topics are `overview`, `plugins`, `flows`, `jobs`, `reports`, `data`, `tasks`, `messaging`, `commands`, `shell`, `connections-and-secrets` and `site` (the site builder: sites, pages, themes and publishing).

**What leaves the server.** The conversation, the assistant's instructions (server name and version, loaded plugins, the tool areas, the person's name and language, the page they are on), the tool definitions and the **results of the tools** are sent to the provider at the address of the connection: Anthropic `https://api.anthropic.com`, OpenAI `https://api.openai.com/v1` (or the Azure, gateway or local address you set), Ollama `http://localhost:11434` (or the remote address you set; a local Ollama keeps the data on the machine or network). The provider key stays on the server and goes only to that address. Secret values are redacted from a tool result before it is stored or sent, and the person never talks to the provider: the Console and the terminal talk to the Qodalis server only. `exclude` keeps tools, and so their data, away from the model; the data explorer's masking and read-only rules apply as for any caller.

### AI assistant: approvals, the shell and restarts

Nothing changes without the person's approval of the real arguments; every call goes through the server's tool service, with the person's permissions, limits, masking and audit.

Each call has a class: `read` (changes nothing), `change`, or `destructive` (deletes or cannot be undone). The server decides in this order: a shell tool except `shell_read` asks; a `destructive` call asks; a tool in `alwaysAsk` asks; a `read` call runs; a `change` the person allowed for this conversation runs; anything else asks.

- An approval is bound to the exact arguments (a SHA-256 of their canonical JSON). The person may edit them in the Console card; the call then runs with the edited ones and the model is told. A **preview** (output blocks: text, table, key-value, code, diff, callout) shows what the call would do; it is shown to the person and **never sent to the model**.
- "Run, don't ask again for this in this conversation" adds the tool to the conversation's grants. It is never offered for `destructive` calls or the shell. A tool in `alwaysAsk` asks every time: "don't ask again" is not offered for it (its approvals answer `canGrant: false`). Edited arguments never carry the mask back: a value sent back as the approval showed it (redacted) is the original value again.
- Data queries (`data_query`, `data_saved_run`) are classified **per statement**: a read (a `SELECT`, or any statement on a read-only source) runs, an `INSERT` or an `UPDATE` or `DELETE` with a condition is a change and asks, a `DROP`, `TRUNCATE`, `DELETE` or `UPDATE` without a `WHERE`, several statements, a routine call or a text the server cannot check is destructive and always asks.
- **The shell.** The tools `shell_run` (optional `timeoutSeconds`, default 60 seconds, capped by the shell's maximum duration), `shell_start`, `shell_read` and `shell_stop` run one command without a terminal. The assistant has them only when the server's shell is on (access mode `users` or `anonymous`), the person has `shell:execute` and the plugin's setting `shell` is on. They are not on the MCP endpoint unless its option is set (`mcp.shell` on Node, `QdMcpOptions(shell=True)` on Python).
- Approving and denying are audited (`ai.approval.approved`, `ai.approval.denied`); the action is audited by its feature with `metadata.via` `ai` and the conversation id in `metadata.viaId`.
- **Restarts.** On a graceful shutdown the plugin stops its model calls, gives running tool calls a short grace (Node 10 seconds; Python the restart's drain timeout minus 2 seconds, 8 by default; option `shutdownGraceMs`), and sets each turn to `restarting`; the turn goes on after the restart when the person's identity still holds. After a crash the conversation is `interrupted` and the person presses **Continue** (`POST /conversations/{id}/continue`). Pending approvals survive a restart.

### AI assistant: the HTTP API and events

Prefix `/api/v1/qd/ai` on every server that has the plugin; every list takes `page` and `size` and answers `{ items, total }`.

- `GET /status` (`ai:use`): `{ configured, assistant: { capabilities }, shell, budget: { usedToday, dailyLimit }, canAdmin }`; `providerType`, `model` and `smallModel` only with `ai:admin`. `GET /models` (`ai:admin`).
- `GET` and `POST /conversations`, `GET`, `PATCH` and `DELETE /conversations/{id}`, `GET /conversations/{id}/messages`: the person's own conversations (`ai:audit` reads others').
- `POST /conversations/{id}/messages` with `{ text, attachments?, context? }` answers `202 { turnId, seq }`; the turn runs without the request. `attachments` are at most 4 of 5 MiB (images need the model's `images`, PDF and text files its `files`); `context` is `{ route, page? }`, at most 2 KiB.
- `GET /conversations/{id}/events?after=<seq>`: server-sent events (`event:` the type, `id:` the `seq`, `data:` JSON; a comment line every 20 seconds). Types: `turn`, `text`, `reasoning`, `tool-call`, `tool-result`, `approval`, `approval-decided`, `usage`, `title`, `done`. A client that reconnects with `after` misses nothing.
- `POST /conversations/{id}/approvals/{approvalId}` with `{ decision: "approve" | "deny", scope?: "once" | "conversation", args?, reason? }`, `POST /conversations/{id}/stop`, `POST /conversations/{id}/continue`: answer 202.
- `GET /usage` and `GET /usage/all` (`ai:audit`): tokens by day and model, by person (each person has `userName`, the name of their latest conversation) and in total; every sum also has `cost`, `null` when no price is known.
- Errors (HTTP and `done.code`): `not_configured`, `turn_running` (409), `too_many_turns` (429, two running turns per person), `budget_user`, `budget_server`, `capability_missing`, `provider_auth`, `provider_unavailable`, `context_too_long`, `approval_stale` (409), `identity_ended`, `attachment_refused`, `not_found`.

The Console's panel is built on the extension kit (see "Qodalis Console: pages, plugin pages and extensions"): a panel slot, `context.page()` and `streamEvents`.
