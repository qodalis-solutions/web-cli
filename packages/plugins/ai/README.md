# @qodalis/cli-ai

Ask the server's AI assistant from the Qodalis CLI. You write a request in plain language and the server carries it out with its own tools and commands, as
you, and asks before it changes anything. The terminal never talks to a model provider: it talks to a Qodalis server that has the `ai` plugin.

## Install

```bash
npm install @qodalis/cli-ai
```

Or install it at runtime in a running terminal:

```bash
pkg add ai
```

A host that builds its own terminal adds `aiModule` (exported by `@qodalis/cli-ai`) to its modules.

## What you need

- A connected server with the `ai` plugin and a model set up (`server add` connects one). The commands talk to the default server; `--server <name>` picks
  another.
- The permission `ai:use` on that server. Without it the command says so.

## Commands

| Command | Does |
|---|---|
| `ai <request>` | One turn in a new conversation; prints the conversation id at the end |
| `ai chat [--continue <id>]` | A conversation: reads a message (several lines: Shift+Enter adds one), runs the turn, repeats. An empty line, Ctrl+C or Escape at the prompt ends it. `--continue` goes on with a conversation (an interrupted one runs again) |
| `ai history [--json]` | Your conversations (`--page`, `--size`) |
| `ai show <id> [--json]` | The messages of a conversation |
| `ai usage [--json]` | Your token usage by day |

```bash
ai why did the nightly job fail
ai chat
ai chat --continue 7f3c...
ai history --json
```

## How it behaves

- The answer is rendered as Markdown. Each tool call is one dim line; results and previews use the same renderer as other server commands.
- **Approvals.** When a call needs your approval the terminal shows what will run and its preview (when the tool has one), then asks **Run**,
  **Run, don't ask again** (when the server offers it for that tool; a tool the administrator set to always ask keeps asking) or **No**. You cannot edit the arguments here (the Console panel can) and there
  is no `--yes`: nothing changes without an answer.
- **Ctrl+C** stops the turn on the server.
- A failed turn, a restart of the server and a conversation that waits for an approval are reported in the terminal; `ai chat --continue <id>` picks them up.
- Output with `--json` is a JSON result like other commands, for scripts.

## What leaves the server

The conversation and the results of the tools go from the server to the model provider its administrator chose. The terminal only talks to the Qodalis
server. See the AI assistant section of the Console docs.

## Development

```bash
pnpm install
pnpm exec nx build ai
pnpm exec nx test ai
```

## Build

Builds two outputs:

- **Module** (CJS + ESM): `dist/public-api.js` and `dist/public-api.mjs`
- **IIFE bundle**: `dist/umd/index.global.js` (for browser runtime loading)
