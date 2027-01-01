# @qodalis/cli-core

Interfaces, models, themes and utilities shared by every [Qodalis CLI](https://github.com/qodalis-solutions/web-cli) package. Plugins depend only on this package, never on a framework.

[![npm](https://img.shields.io/npm/v/@qodalis/cli-core.svg)](https://www.npmjs.com/package/@qodalis/cli-core)
[![Build](https://github.com/qodalis-solutions/web-cli/actions/workflows/build.yml/badge.svg?branch=develop)](https://github.com/qodalis-solutions/web-cli/actions/workflows/build.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://github.com/qodalis-solutions/web-cli/blob/main/LICENSE)

## Install

```bash
npm install @qodalis/cli-core
```

## A command and its module

```typescript
import {
    API_VERSION,
    CliProcessCommand,
    ICliCommandProcessor,
    ICliExecutionContext,
    ICliModule,
} from '@qodalis/cli-core';

class GreetCommandProcessor implements ICliCommandProcessor {
    command = 'greet';
    description = 'Greet someone by name';
    valueRequired = true;

    async processCommand(command: CliProcessCommand, context: ICliExecutionContext): Promise<void> {
        context.writer.writeSuccess(`Hello, ${command.value}!`);
    }
}

export const greetModule: ICliModule = {
    apiVersion: API_VERSION,
    name: 'my-app-commands',
    processors: [new GreetCommandProcessor()],
};
```

A command draws through `context.view` and asks through `context.reader`:

```typescript
async processCommand(command: CliProcessCommand, context: ICliExecutionContext): Promise<void> {
    const values = await context.reader.readForm('Deploy', [
        { name: 'target', label: 'Target', kind: 'select', required: true, options: [
            { label: 'Staging', value: 'staging' },
            { label: 'Production', value: 'production' },
        ] },
        { name: 'replicas', label: 'Replicas', kind: 'number', min: 1, max: 10, default: 2 },
    ]);
    if (values === null) return; // cancelled
    await context.view.keyValue(values as Record<string, string | number>, { title: 'Deploying' });
}
```

Hosts register the module through the `modules` input/prop, `resolveCliModuleProvider()` (Angular) or `engine.registerModule()`.

## Main types

| Type | Purpose |
| --- | --- |
| `ICliModule` | What a plugin exports: `processors`, `services`, `translations`, `permissions`, `guards`, `dependencies`, `priority`, `configure()` and lifecycle hooks (`onInit`, ...) |
| `ICliCommandProcessor` | A command: `command`, `description`, `parameters`, sub-command `processors`, `processCommand()` |
| `ICliExecutionContext` | Passed to every command: `writer`, `reader`, `state`, `http`, `clipboard`, `spinner`, `progressBar`, `services`, full-screen mode, abort signal |
| `ICliTerminalWriter` | Output: `writeln`, `writeSuccess`, `writeError`, `writeTable`, `writeJson`, `writeBox`, `wrapInColor`, ... |
| `ICliInputReader` | Prompts: `readLine` (`validate`, `validateOnType`, `suggestions`, `maxLength`), `readPassword` (`reveal`, `validate`), `readConfirm`, `readSelect`, `readSelectInline`, `readMultiSelect` (paging, `min`/`max`), `readNumber` (`step`, `slider`), `readDate`, `readFile`, `readText` (several lines), `readSearch`, `readForm` (several fields on one screen; a `section` becomes a tab) and `readSteps` |
| `ICliOutputView` | `context.view`: `table`, `keyValue`, `tree`, `list`, `section`, `error` (with a `hint`), `hint`, `badge`, `tasks` and `tabs`. Captured output (pipes, `$(...)`) gets plain text. Always `await` a call |
| `CliProcessCommand` | The parsed command: `command`, `value`, `positionals`, `args` (typed by the parameter descriptors), `rawArgs` (every option value as typed), `rawCommand` |
| `CliRunOptions`, `CliCommandResult`, `runCommand` | Calling a command from code: `context.run(command, { signal, timeoutMs, capture, interactive, inContext, input })` gives `{ exitCode, data, output, error }`; `runCommand(context, command, options)` is `context.run` with a fallback for hosts that predate it |
| `CliCommandDescription` | What `registry.describe()` and `help --json` list: every command, sub-command and parameter, as JSON |
| `ICliFileSystem`, `ICliFileSystem_TOKEN` | The file-system contract commands use (promise-based, typed `CliFileSystemError`); `getFileSystem(context)` / `requireFileSystem(context)` resolve it, `CliMemoryFileSystem` is an in-memory one for tests, `runCliFileSystemContract` (in `@qodalis/cli`'s testing helpers) checks a provider; `~` is `home()`, errors carry the path as given and are recognised by `isCliFileSystemError` (a brand, not `instanceof`) |
| `translateOptionDescription` and friends | The lookup of translated command, option, example and choice texts (`cli.<path>.options.<name>.description`, then `descriptionKey`, then the literal) |
| `isJsonOutput(args, { output? })`, `writeJsonResult`, `runCommand`, `translatorForLocale` | The `--json` convention (one JSON line, data through `process.output`; `{ output: false }` for a command whose `--output` names a file), calling another command from a command, and a translator for another language than the current one (`translatorForLocale`, over the optional `ICliTranslationService.tIn`; `withLocale` is the fallback) |
| `CliOptions` | Options shared by the engine and wrappers (`servers`, `logLevel`, `packageSources`, ...) |
| `API_VERSION` | The module API version a plugin is built against |

The package also holds the built-in themes, the panel and server models, and helpers used by plugins.

## Documentation

- [Core concepts](https://cli.qodalis.com/docs/core-concepts) and [creating a plugin](https://cli.qodalis.com/docs/create-plugin)
- [AI plugin development](https://cli.qodalis.com/docs/ai-plugin-development) and the API guide at [llms-full.txt](https://cli.qodalis.com/llms-full.txt)
- [Migrating to 2.0](https://cli.qodalis.com/docs/migrations/v2)

## License

[MIT](https://github.com/qodalis-solutions/web-cli/blob/main/LICENSE)
