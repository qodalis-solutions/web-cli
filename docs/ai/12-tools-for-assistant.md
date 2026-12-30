## Tools for the assistant

### Tools for the assistant: marking commands and tools (plugin authors)

Everything a plugin offers as a command or an MCP tool is also available to the AI assistant, so say what each one does to the server: whether it only reads, changes something, or cannot be undone.

- **Commands.** `ICliCommandProcessor` has two optional fields: `readOnly` (the command only lists, gets, searches or shows status) and `destructive` (it deletes or cannot be undone). Unmarked means `change`. A sub-command inherits its parent's mark unless it sets its own; a command cannot be both (a validation error at registration). The commands tool provider turns them into the MCP annotations `readOnlyHint` and `destructiveHint`. The Python names are `read_only` and `destructive`. The .NET server gets the same fields in a later release.
- **Tools.** The class of a tool call comes from its `classify(args, context)` function when it has one, else from its annotations: `destructiveHint` is `destructive`, `readOnlyHint` is `read`, anything else is `change`. Set `classify` when the class depends on the arguments (the data explorer classifies a query by statement). A tool that changes something must not carry `readOnlyHint`.
- **What the class does.** `read` runs without asking, `change` asks (the person may allow the tool for the conversation), `destructive` always asks. The server's `alwaysAsk` setting can make any tool ask every time. The MCP endpoint keeps its own rules (annotations and its `readOnly` option) and ignores the class.
- **Questions in commands.** A command that asks (`confirm`, `select`, `input`) has no person to ask when the assistant runs it: a `--yes`-style flag answers, else the default applies or `CliPromptUnavailableError` is thrown; the tool result names the flag, so the model can pass it after the person approved.

### Tools for the assistant: previews, blocks and secrets (plugin authors)

A tool can show the person what a call would do before they approve it, with a preview: a dry run that changes nothing and answers output blocks.

- `preview(args, context)` answers `{ blocks }` with output v2 blocks (text, table, key-value, code, diff, callout). The assistant calls it when it creates an approval and shows the blocks on the approval card; a failing preview is shown as its error and does not block the approval. **A preview is shown to the person and never sent to the model**, so it may show more than the model should see, but it must not carry secrets.
- `McpToolResult` has an optional `blocks`: the output blocks behind `text`. The commands provider fills it. The MCP endpoint ignores it, so what MCP clients receive does not change.
- A secret value never reaches the model: the assistant removes secret values from every tool result before it is stored or sent. A tool should still never return one (return a vault reference or `{ secret: true, set }`).
- Names: tool names are `[a-z0-9_-]` and at most 64 characters; the assistant gets at most 40 tools in full and finds the rest with `tools_search` (the answer holds 8).

```typescript
import { mcpJson, mcpObjectSchema, McpToolProvider } from '@qodalis/server-node';

const deployTools: McpToolProvider = {
    name: 'deploy',
    getTools: () => [
        {
            name: 'deploy_release',
            description: 'Deploy a release to an environment',
            inputSchema: mcpObjectSchema(
                { environment: { type: 'string', description: 'staging or production' }, version: { type: 'string', description: 'The release' } },
                ['environment', 'version'],
            ),
            requiredPermissions: ['deploy:run'],
            // production cannot be rolled back by the caller; anything else is a change
            classify: (args) => (args.environment === 'production' ? 'destructive' : 'change'),
            // a dry run: nothing is deployed
            preview: async (args) => ({
                blocks: [
                    { type: 'key-value', entries: [{ key: 'Environment', value: String(args.environment) }, { key: 'Version', value: String(args.version) }] },
                    { type: 'callout', tone: 'warning', title: 'Not undoable', value: 'The previous release stays until you deploy it again.' },
                ],
            }),
            call: async (args) => mcpJson({ deployed: args.version }, `Deployed ${args.version} to ${args.environment}`),
        },
    ],
};
```

```python
from qodalis_server import McpTool, McpToolResult
from qodalis_server.mcp import object_schema


async def classify(args, ctx):
    return "destructive" if args.get("environment") == "production" else "change"


async def preview(args, ctx):
    return {"blocks": [{"type": "key-value", "entries": [
        {"key": "Environment", "value": str(args["environment"])},
        {"key": "Version", "value": str(args["version"])},
    ]}]}


async def release(args, ctx):
    return McpToolResult(text=f"Deployed {args['version']} to {args['environment']}")


deploy_release = McpTool(
    name="deploy_release",
    description="Deploy a release to an environment",
    input_schema=object_schema({"environment": {"type": "string"}, "version": {"type": "string"}}, ["environment", "version"]),
    call=release,
    classify=classify,
    preview=preview,
)
```

### Tools for the assistant: the Console panel and page context (extension authors)

A Console module can add a panel beside every page and tell it what the person is looking at; the AI assistant panel is built this way.

- **The panel slot.** Register with `widgets: ["panel"]` and export a `panel`. The Console mounts it through `ConsolePanelMount` (`mount(element, context, onClose)`) in a React root of the module; `defineExtension(App, { panel: { label, icon, shortcut, component } })` still takes a React component and wraps it.
- **Page context.** `context.page()` is always present on `ConsoleExtensionContext` (a context built by a host or a test must supply it) and answers `{ route, page? }`. A page publishes what it shows with `usePageContext({ plugin, kind, id, title, data? })` from `@qodalis/console-kit`. The assistant sends it with each message; the server uses `plugin` to pick the tools for that page, and the model reads the thing itself with a tool.
- **`streamEvents(context, path, { after?, signal, onEvent })`** reads a server-sent event stream with the Console's credentials and reopens it with `after=<last seq>` when it drops. Optional context members: `reloadPage()`, `openRoute(route)`, `hrefFor(route)`.
