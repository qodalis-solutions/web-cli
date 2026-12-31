# Qodalis CLI

> Qodalis CLI is a terminal for web applications: a command line you embed in Angular, React, Vue or plain TypeScript, extend with plugins, and connect to a server (Node.js, .NET or Python) to run commands there. It also works with no server at all. Qodalis Console, the web interface for the same servers, is a separate product with its own documentation. Under the hood, the engine is an xterm.js terminal extended with plugins: web plugins (TypeScript `ICliModule`s from `@qodalis/cli-core` running in the browser) and server plugins (command processors for the Node.js, .NET and Python CLI servers).

Commands are registered through modules: a web plugin exports an `ICliModule` whose `processors` implement `ICliCommandProcessor`. Scaffold and publish plugins with `qd` (`npm i -g qodalis`, then `qd init` and `qd publish`). AI assistants can use the `@qodalis/mcp-cli` MCP server (`claude mcp add qd -- npx -y @qodalis/mcp-cli`) for docs search, API lookup and plugin scaffolding.

## Plugin development

- [llms-full.txt](https://cli.qodalis.com/llms-full.txt): Complete plugin development reference in one Markdown file (web plugins, server plugins, recipes)
- [Build plugins with AI](https://cli.qodalis.com/docs/ai-plugin-development): MCP developer tools, setup for Claude Code, example prompts
- [AI assistant in the terminal](https://cli.qodalis.com/docs/ai-assistant): The `ai` command (`@qodalis/cli-ai`): what it needs, `ai`, `ai chat`, `ai history`, `ai show`, `ai usage`, approvals, stopping, continuing, `--json`, what leaves the server
- [Create a plugin](https://cli.qodalis.com/docs/plugins/create-your-own): Scaffolding, structure, building and publishing a web plugin
- [The qd command-line tool](https://cli.qodalis.com/docs/qd): Install, sign in, `qd init`, `qd publish`, claiming a package, tokens and CI, command reference, troubleshooting
- [Publishing a plugin](https://cli.qodalis.com/docs/publishing-plugins): The plugin store: keyword, `qodalis` block, `pkg publish`, review, versions and integrity
- [Command processors](https://cli.qodalis.com/docs/core-concepts/command-processors): The `ICliCommandProcessor` interface
- [Execution context](https://cli.qodalis.com/docs/core-concepts/execution-context): What a command can access while it runs
- [Writer API](https://cli.qodalis.com/docs/core-concepts/writer-api): Terminal output helpers
- [Input reader](https://cli.qodalis.com/docs/core-concepts/input-reader): Interactive prompts

## Integration

- [Getting started](https://cli.qodalis.com/docs/getting-started): Install and embed the terminal per framework
- [Configuration](https://cli.qodalis.com/docs/configuration): `CliOptions`
- [Engine API](https://cli.qodalis.com/docs/engine-api): `CliEngine` for plain TypeScript
- [Server integration](https://cli.qodalis.com/docs/server-integration): Node.js, .NET and Python servers
- [Reports](https://console.qodalis.com/docs/reports): Reports plugin: definitions, data providers, exports, schedules, terminal and MCP
- [Flows](https://console.qodalis.com/docs/flows): Flows plugin: triggers, steps in YAML, people and tasks, custom actions, parameters, jobs defined at runtime, your own steps, API and permissions
- [Tasks](https://console.qodalis.com/docs/tasks): Tasks plugin: projects, boards, My work, notifications, flows and tasks (steps, trigger, a flow as a project member), `todo` commands, MCP tools, permissions, API
- [Connections](https://console.qodalis.com/docs/connections): Named connections to databases and services that plugins pick by name: add one in the Console, Default and None, upgrade, data explorer sources, the `connection` setting, choice providers, API
- [Secrets](https://console.qodalis.com/docs/secrets): The secrets vault: key, references, types, versions, expiry and rotation, folders and access rules, environments, import and export, HashiCorp Vault, AWS Secrets Manager and Azure Key Vault, commands, API
- [Android app](https://cli.qodalis.com/docs/android-app): The terminal on Google Play (`com.qodalis.cli`) and as a PWA
- [Connect your own server from the app](https://cli.qodalis.com/docs/android-app/connect-your-server): https address, allowed origins, `server add`, troubleshooting
- [Migration to 3.0](https://cli.qodalis.com/docs/migrations/v3): Where each command went, what was removed, plugin authors
- [Migration to 2.0](https://cli.qodalis.com/docs/migrations/v2): Removed and renamed APIs

## Optional

- [Plugins](https://cli.qodalis.com/docs/plugins): The plugin store catalog and the official plugins (`@qodalis/cli-<name>`)
- [API reference](https://cli.qodalis.com/api/): TypeDoc for all packages
- [Source code](https://github.com/qodalis-solutions/web-cli): web-cli monorepo, `AGENTS.md` for contributors
