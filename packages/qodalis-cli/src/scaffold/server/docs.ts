import { DOCS_URL } from './versions';
import { mdText } from './escape';
import type { ServerVars } from './vars';

const fence = '`'.repeat(3);

const platformNames = (v: ServerVars): string => ['Node.js', v.hasPython ? 'Python' : '', v.hasDotnet ? '.NET' : ''].filter(Boolean).join(', ');

/** The root README.md: also the npm package's README. */
export function rootReadme(v: ServerVars, prog: string): string {
    const layout = [`- \`package.json\`, \`src/\`, \`tests/\`: the **Node.js** package \`${v.packageName}\` (this folder is what \`${prog} publish\` publishes and what the Plugin store lists)`];
    if (v.hasPython) layout.push(`- \`python/\`: the **Python** package \`${v.pythonPackage}\` (module \`${v.pythonModule}\`), see [python/README.md](python/README.md)`);
    if (v.hasDotnet) layout.push(`- \`dotnet/\`: the **.NET** package \`${v.dotnetPackage}\`, see [dotnet/README.md](dotnet/README.md)`);
    const others =
        v.hasPython || v.hasDotnet
            ? `
## Other platforms

The same command is written for ${[v.hasPython ? 'Python' : '', v.hasDotnet ? '.NET' : ''].filter(Boolean).join(' and ')} too. Each lives in its own folder with its own README (run, test, publish). PyPI and NuGet packages are published with their own tools; the Plugin store finds them through \`qodalis.platforms\` of the npm package's \`package.json\`, so the **npm package must be published and submitted with \`${prog} publish\`** for the others to be listed. Keep the platforms in step: change the command in every folder you ship, and raise the version in each (\`package.json\`${v.hasPython ? ', `python/pyproject.toml`' : ''}${v.hasDotnet ? ', the `.csproj`' : ''}).
`
            : '';
    return `# ${mdText(v.title)}

${mdText(v.description) || `A Qodalis CLI server plugin: the \`${v.name}\` command.`}

A [Qodalis CLI](https://cli.qodalis.com) server plugin: it adds the \`${v.name}\` command (and \`${v.name} list\`) to a Qodalis CLI server, so it runs in the web terminal, over the REST API and as an MCP tool. Platforms: ${platformNames(v)}. Guide: ${DOCS_URL}

## Layout

${layout.join('\n')}

## Run it against a server

${fence}bash
npm install
npm run build
${fence}

- **A server built in code** (\`@qodalis/cli-server-node\`): install the package next to the server (\`npm install ../${v.name}-plugin\`, or the published name) and register the module.

${fence}typescript
import { createCliServer } from '@qodalis/cli-server-node';
import { ${v.pascal}Module } from '${v.packageName}';

const { app } = createCliServer({
    configure: (builder) => builder.addModule(new ${v.pascal}Module()),
});
app.listen(8047);
${fence}

- **Installed at runtime**: once published and listed, install it from the Console's Plugin store or with \`admin plugins install ${v.name}\` in the web terminal. The server loads \`dist/plugin.js\` (\`qodalis.entry\`) on its next start.

Then run \`${v.name}\`, \`${v.name} Ada\` or \`${v.name} list --limit 2\` in the terminal.

## Test

${fence}bash
npm test
${fence}

The tests call the processor with \`CliCollectingOutput\` (output v2); see \`tests/${v.name}.test.ts\`.

## Publish

${fence}bash
${prog} login
${prog} publish
${fence}

\`${prog} publish\` checks \`package.json\` (the \`qodalis\` block: \`kind\`, \`plugin\`, \`entry\`, \`platforms\`, \`autoInstall\`), publishes to npm and submits the plugin to the Plugin store. Raise \`version\` first.
${others}
## Going further

- Settings the Console edits (\`config set ${v.name}.settings.<key>\`): declare them in \`src/plugin.ts\` with \`context.settings(...)\` and describe them in \`qodalis.config\` of \`package.json\`.
- Other plugins it needs: \`qodalis.requires\` / \`optional\` / \`provides\` in \`package.json\` (the server loads the plugin after them).
- Permissions, an HTTP API, MCP tools and a Console page: ${DOCS_URL}
`;
}

export function pythonReadme(v: ServerVars, prog: string): string {
    return `# ${mdText(v.pythonPackage)}

The Python package of the \`${v.name}\` Qodalis CLI server plugin${v.description ? `: ${mdText(v.description)}` : ''}. The Node.js package (\`${v.packageName}\`) is at the project root; the Plugin store lists this package through its \`qodalis.platforms\`, so publish the npm package with \`${prog} publish\` too. Guide: ${DOCS_URL}

## Run it against a server

${fence}bash
python3 -m venv .venv && . .venv/bin/activate
pip install -e ".[test]"
${fence}

- **A server built in code** (\`qodalis-cli-server\`): register the module.

${fence}python
from qodalis_cli import CliServerOptions, create_cli_server
from ${v.pythonModule} import ${v.pascal}Module

result = create_cli_server(CliServerOptions(configure=lambda builder: builder.add_module(${v.pascal}Module())))
${fence}

- **Installed**: \`pip install ${v.pythonPackage}\` in the server's environment; the server finds it through the \`qodalis_cli.plugins\` entry point of \`pyproject.toml\` (\`${v.pythonModule}.plugin:create_plugin\`) and loads it on its next start.

## Test

${fence}bash
pytest
${fence}

## Publish

${fence}bash
pip install build twine
python -m build
twine upload dist/*
${fence}

PyPI packages are published with their own tools, not \`${prog}\`. Raise \`version\` in \`pyproject.toml\` first.
`;
}

export function dotnetReadme(v: ServerVars, prog: string): string {
    return `# ${mdText(v.dotnetPackage)}

The .NET package of the \`${v.name}\` Qodalis CLI server plugin${v.description ? `: ${mdText(v.description)}` : ''}. The Node.js package (\`${v.packageName}\`) is at the project root; the Plugin store lists this package through its \`qodalis.platforms\`, so publish the npm package with \`${prog} publish\` too. Guide: ${DOCS_URL}

## Run it against a server

${fence}bash
dotnet build
${fence}

- **A server built in code** (\`Qodalis.Cli\`): reference the package (or this project) and register the module.

${fence}csharp
builder.Services.AddControllers().AddCli(cli => cli.AddModule(new ${v.dotnetNamespace}.${v.pascal}Module()));
${fence}

- **Installed**: \`${v.dotnetPackage}\` is loaded through the \`[assembly: CliPlugin(...)]\` entry in \`${v.pascal}PluginEntry.cs\` (from the Console's Plugin store, or \`cli.AddPlugin<${v.pascal}PluginEntry>()\` in code).

## Test

${fence}bash
dotnet test tests
${fence}

## Publish

${fence}bash
dotnet pack -c Release
dotnet nuget push bin/Release/${v.dotnetPackage}.*.nupkg --api-key <key> --source https://api.nuget.org/v3/index.json
${fence}

NuGet packages are published with their own tools, not \`${prog}\`. Raise \`Version\` in the \`.csproj\` first.
`;
}

/** AGENTS.md: a short guide for AI coding assistants. */
export function agentsMd(v: ServerVars, prog: string): string {
    const rows = [`| \`src/${v.name}-processor.ts\` | \`Cli${v.pascal}CommandProcessor\` (command \`${v.name}\`, sub-command \`list\`), output v2 |`, `| \`src/${v.name}-module.ts\` | \`${v.pascal}Module\`: what a server registers |`, '| `src/plugin.ts` | `createPlugin(context)`: the entry a server loads (`qodalis.entry`) |', '| `package.json` | the `qodalis` block (`kind: "server"`, `plugin`, `entry`, `platforms`, `autoInstall`): do not drop it, the Plugin store reads it |'];
    if (v.hasPython) rows.push(`| \`python/${v.pythonModule}/\` | the same command for Python servers (\`module.py\`, \`plugin.py\`) |`);
    if (v.hasDotnet) rows.push(`| \`dotnet/\` | the same command for .NET servers (\`Cli${v.pascal}CommandProcessor.cs\`, \`${v.pascal}PluginEntry.cs\`) |`);
    return `# AGENTS.md

\`${v.packageName}\` is a Qodalis CLI server plugin: ${mdText(v.description) || `the \`${v.name}\` command`}. Platforms: ${platformNames(v)}.

API reference for server plugins, with examples: https://cli.qodalis.com/llms-full.txt (topic "Server plugins"); guide ${DOCS_URL}

## Commands

${fence}bash
npm install
npm run build        # tsc -> dist/ (dist/plugin.js is the entry)
npm test             # vitest
${prog} login && ${prog} publish
${fence}
${v.hasPython ? `\nPython (in \`python/\`): \`pip install -e ".[test]"\`, \`pytest\`, \`python -m build\`, \`twine upload dist/*\`.\n` : ''}${v.hasDotnet ? `\n.NET (in \`dotnet/\`): \`dotnet build\`, \`dotnet test tests\`, \`dotnet pack -c Release\`, \`dotnet nuget push\`.\n` : ''}
## Structure

| Path | Purpose |
|---|---|
${rows.join('\n')}

## Rules

- Write commands with the output method (\`handleOutputAsync(command, out)\` in Node, \`handle_output(command, out)\` in Python, \`HandleOutputAsync(command, output, ct)\` in .NET): one implementation, the server downgrades it for clients that do not render output v2.
- Import from \`@qodalis/cli-server-abstractions\` (Python \`qodalis_cli_server_abstractions\`, .NET \`Qodalis.Cli\`), never from the host server's internals. The server shares its own copy of the abstractions with the plugin.
- Rows of a table hold raw values (numbers, booleans); typed columns format them in the terminal.
- Keep the platforms in step, and every version (\`package.json\`${v.hasPython ? ', `pyproject.toml`' : ''}${v.hasDotnet ? ', the `.csproj`' : ''}) the same release number.
- \`python/\` and \`dotnet/\` are never part of the npm package (\`files\` in \`package.json\` lists only \`dist\` and the README).
- Build and test before you report a change as done.
`;
}
