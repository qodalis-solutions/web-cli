## Web plugins

### Scaffolding a web plugin with create-cli-plugin

`qd init` (the `qodalis` package; the old package `@qodalis/create-cli-plugin` was removed in 3.0) generates a ready-to-build web plugin, either standalone (its own npm project) or inside the web-cli monorepo.

```bash
# Standalone, interactive (npm i -g qodalis; or: npx qodalis init)
qd init

# Standalone, non-interactive (the name is the first argument or --name)
qd init weather --description "Weather forecasts" --processor-name Weather

# Inside the web-cli monorepo (builds the scaffolder first)
pnpm run qd -- init weather --description "Weather forecasts" --processor-name Weather
```

- Flags: `-n, --name <name>` (lowercase; becomes the command; the package is `@qodalis/cli-<name>` in the monorepo, `<scope>/cli-<name>` elsewhere), `-d, --description <description>` (default `CLI extension for <name>`), `-p, --processor-name <name>` (PascalCase; default: PascalCase of the name; the class is `Cli<ProcessorName>CommandProcessor`). Without `--name` it prompts.
- Monorepo mode is detected by walking up to a directory with a `pnpm-workspace.yaml` mentioning `packages/plugins`; the plugin is created in `packages/plugins/<name>/` with `project.json`, `tsconfig.spec.json`, a `tsconfig.base.json` path alias `@qodalis/cli-<name>` -> `./dist/<name>` and an `angular.json` Karma test entry. Build with `pnpm nx build <name>`, test with `pnpm nx test <name>`.
- Standalone mode never uses the reserved `@qodalis` scope: `--scope acme` gives `@acme/cli-<name>`, `--package @acme/foo` sets the whole name, and without either the package is `<name>-qodalis-plugin` (interactive runs without a name ask for the scope, defaulting to the `npm whoami` user). Standalone mode creates `./qodalis-cli-<name>/`, runs `pnpm install` (or `npm install`), and also writes `.gitignore`, `pnpm-workspace.yaml` and `AGENTS.md`. Build with `npx tsup` (or `npm run build`), publish with `qd publish` (or `npm publish --access public`; see "qd: publishing and claiming a package"). `--no-install` skips the dependency install.

Generated layout (both modes):

```text
src/
  public-api.ts                        # exports the processor, version and `<name>Module: ICliModule`
  cli-entrypoint.ts                    # UMD entry: bootCliModule(module) for `pkg add`
  lib/
    index.ts                           # barrel
    version.ts                         # LIBRARY_VERSION, API_VERSION = 3
    processors/cli-<name>-command-processor.ts
  tests/index.spec.ts                  # Jasmine-style describe/it/expect
tsup.config.ts                         # CJS + ESM + d.ts, plus IIFE bundle in dist/umd
package.json                           # name @qodalis/cli-<name> (monorepo) or your own, dependency @qodalis/cli-core
```

### ICliModule

`ICliModule` (from `@qodalis/cli-core`) is the unit a web plugin exports: it bundles command processors, services, guards, permissions and translations, plus lifecycle hooks.

```typescript
import { API_VERSION, ICliModule } from '@qodalis/cli-core';

export const weatherModule: ICliModule = {
    apiVersion: API_VERSION,          // required; modules below the runtime's API_VERSION (3) are rejected at boot
    name: '@qodalis/cli-weather',     // required; unique id
    version: '1.0.0',
    description: 'Weather forecasts',
    dependencies: [],                 // module names booted before this one
    priority: 0,                      // lower boots first (default 0)
    processors: [new CliWeatherCommandProcessor()],
    services: [],                     // CliProvider[] registered in the shared container
    guards: [],                       // ICliCommandGuard[] run before every command
    permissions: [],                  // CliPermissionDefinition[] ({ name: 'weather:read', description? })
    translations: { es: { 'cli.weather.description': 'Previsión del tiempo' } },
    async onInit(context) {},         // after services are registered, before processors initialize
    async onSetup(context) { return true; }, // first-run setup; true marks it done (persisted)
    async onAfterBoot(context) {},    // all modules booted, terminal interactive
    async onDestroy(context) {},      // teardown
};
```

- `config?: Record<string, any>` and `configure?(config): ICliModule` support configurable modules; implement `ICliConfigurableModule<TConfig>` and return a copy: `configure(config) { return { ...this, config }; }`. Hosts then pass `weatherModule.configure({ units: 'metric' })`.
- Only `apiVersion` and `name` are required. Use the `API_VERSION` constant (core exports `API_VERSION = 3`; scaffolded plugins keep their own copy in `src/lib/version.ts`).
- Removed in 2.0.0-rc.1: `ICliUmdModule`, `bootUmdModule`, `registerProcessor(s)`, `resolveCommandProcessorProvider`, `CliCommandProcessor_TOKEN` and the `processors` input/prop. Always wrap processors in a module.

### ICliCommandProcessor

`ICliCommandProcessor` is the interface every web command implements; only `command` and `processCommand` are required.

```typescript
import {
    CliProcessCommand,
    ICliCommandProcessor,
    ICliExecutionContext,
} from '@qodalis/cli-core';

export class CliHelloCommandProcessor implements ICliCommandProcessor {
    command = 'hello';
    aliases = ['hi'];
    description = 'Greets someone';
    author = { name: 'Jane Doe', email: 'jane@example.com' };
    version = '1.0.0';
    acceptsRawInput = true;           // text after the command -> command.value / command.positionals
    metadata = { icon: '👋', module: 'text' };  // help category, see "Help categories"
    parameters = [
        { name: 'shout', aliases: ['s'], description: 'Upper-case the greeting', required: false, type: 'boolean' },
    ];

    async processCommand(command: CliProcessCommand, context: ICliExecutionContext): Promise<void> {
        const name = command.positionals?.[0] ?? 'world';
        const text = `Hello, ${name}!`;
        context.writer.writeln(command.args['shout'] ? text.toUpperCase() : text);
    }
}
```

All members:

| Member | Type | Purpose |
|---|---|---|
| `command` | `string` | Command word (matched case-insensitively). |
| `aliases?` | `string[]` | Alternative names. |
| `description?` | `string` | Shown by `help`; translated via key `cli.<command>.description`. |
| `author?` | `ICliCommandAuthor` | `{ name, email }`. `DefaultLibraryAuthor` is the Qodalis author; use your own for third-party plugins. |
| `version?` | `string` | Shown by `help` and `--version`. No default: help shows none when it is unset, and `--version` on a sub-command reports its parent's. |
| `acceptsRawInput?` | `boolean` | Capture text after the command as `command.value` instead of treating it as sub-commands. |
| `valueRequired?` | `boolean` | Like `acceptsRawInput`, and the engine errors (`Value required`) unless a positional value, piped data or named args are given; required-parameter checks are skipped when positional input exists. |
| `metadata?` | `CliProcessorMetadata` | `sealed`, `hidden`, `requireServer`, `module`, `icon`, `requiredCoreVersion`, `requiredCliVersion`, `requireAuth`, `requiredGroups`, `requiredPermissions`, `literalInput` (see the metadata topic). |
| `processors?` | `ICliCommandChildProcessor[]` | Sub-commands (`parent` is set by the engine). |
| `parameters?` | `ICliCommandParameterDescriptor[]` | Flags (`--name value`, `--name=value`, `-n`). |
| `hooks?` | `ICliProcessorHook[]` | `{ when: 'before' \| 'after', execute(context): Promise<void> }`. |
| `stateConfiguration?` | `CliStateConfiguration` | Per-processor persisted state (root processors only). |
| `configurationOptions?` | `ICliConfigurationOption[]` | Settings shown by the `configure` command. |
| `extendsProcessor?` | `boolean` | Wrap an existing processor with the same `command` instead of replacing it. |
| `originalProcessor?` | `ICliCommandProcessor` | Set by the registry when `extendsProcessor` is true; delegate with `this.originalProcessor.processCommand(command, context)`. |
| `processCommand(command, context)` | `Promise<void>` | Runs the command. |
| `writeDescription?(context)` | `void` | Custom long help text. |
| `validateBeforeExecution?(command, context)` | `{ valid, message? }` | Reject a command before it runs; `message` is printed as an error. |
| `initialize?(context)` | `Promise<void>` | Called once at boot (with the processor's own state store). |
| `onData?(data, context)` | `Promise<void>` | Raw terminal input while this processor is the context processor (full-screen apps). |
| `onResize?(cols, rows, context)` | `void` | Terminal resized while in full-screen mode. |
| `onDispose?(context)` | `void` | Full-screen mode ended, terminal disconnected or component destroyed. |
| `controls?` | `ICliCommandControls` | Keys a full-screen command reads, so touch hosts can show them as buttons (see below). |

Execution order for one command: parse -> find processor -> global parameter handlers (`--help`, ...) -> extract `value`/`positionals` -> command guards -> `valueRequired` check -> required-parameter and `validator` checks -> `validateBeforeExecution` -> `before` hooks -> `processCommand` -> `after` hooks.

### CliProcessCommand and argument parsing

`CliProcessCommand` is the parsed command passed to `processCommand`: words, flags, positional values and piped data.

```typescript
type CliProcessCommand = {
    command: string;              // command text without flags, e.g. 'todo add'
    chainCommands: string[];      // command words, e.g. ['todo', 'add']
    rawCommand: string;           // the line as typed
    value?: string;               // text after the command/sub-command words (flags removed, quotes kept); only with acceptsRawInput/valueRequired
    positionals?: string[];       // shell-split arguments: quotes removed, escapes applied, flags excluded
    args: Record<string, any>;    // flags, keyed by parameter name AND each alias (typed by the parameter descriptors)
    rawArgs?: Record<string, string | string[]>; // the text of every flag value as typed, by name and alias (a list for a repeated flag)
    data?: any;                   // piped input from the previous command (`a | b`)
};
```

- Flag forms: `--name=value` (always works), `--name value` / `-n 5` (space form: only when the parameter is declared, its `type` is not `'boolean'`, **and** the processor accepts positional input via `acceptsRawInput` or `valueRequired`; otherwise the value word is taken as a sub-command and the command is not found), `-n5`, `-abc` (= `-a -b -c` when each letter is a declared boolean). A flag without value is `true`.
- Values that look numeric become numbers, `'true'`/`'false'` become booleans, **except** for a parameter declared with `type: 'string'`, which is never converted (declare ids, cursors and anything with leading zeros as `string`; an undeclared integer beyond `Number.MAX_SAFE_INTEGER` also stays text, and `command.rawArgs` always has the text as typed). For declared parameters: `type: 'boolean'` maps `true/'true'/'1'/'yes'/'y'/1` to `true`, anything else to `false`; `type: 'array'` collects repeated flags (`--tag a --tag b` -> `['a', 'b']`). Other types keep the parsed value; convert yourself (`Number(command.args['count'])`).
- Undeclared flags still land in `args` under their typed name.
- Read a flag that has aliases with `getParameterValue(descriptor, command.args)` (exported from `@qodalis/cli-core`), or just `command.args['name']` (aliases are mirrored for declared parameters).
- `defaultValue` is shown by `help` only; it is not injected into `args`. Apply it yourself: `const units = command.args['units'] ?? 'metric';`.
- Prefer `command.positionals` to `command.value` (quotes handled, `"my file.txt"` is one argument).

### Parameters

`ICliCommandParameterDescriptor` declares a flag: name, aliases, type, required, default (help only) and an optional validator.

```typescript
import { ICliCommandParameterDescriptor } from '@qodalis/cli-core';

const parameters: ICliCommandParameterDescriptor[] = [
    {
        name: 'count',
        aliases: ['c'],
        description: 'How many items to generate',
        required: false,
        type: 'number',            // 'string' | 'number' | 'boolean' | 'array' | 'object' | string
        defaultValue: 1,           // shown in help; not applied automatically
        validator: (value) =>
            Number(value) > 0 && Number(value) <= 100
                ? { valid: true }
                : { valid: false, message: 'count must be between 1 and 100' },
    },
    { name: 'json', description: 'Print JSON', required: false, type: 'boolean' },
];
```

- Set `acceptsRawInput = true` on a processor whose parameters take values if users should be able to type `--count 5`; without it only `--count=5` works.
- `required: true` parameters are checked only in named-argument mode (no positional value and no piped data); the error is `Missing required parameters: --name`.
- `validator` runs when the flag is present; failures print `Invalid parameters:` with each message and the command does not run.
- Every command also gets the global `--help` handling; a processor declaring a parameter with the same name or alias takes it over.

### Sub-commands

Sub-commands are nested processors in `processors`; the engine walks the command words down the tree and runs the deepest match.

```typescript
import {
    CliProcessCommand,
    ICliCommandProcessor,
    ICliExecutionContext,
} from '@qodalis/cli-core';

class NotesAddProcessor implements ICliCommandProcessor {
    command = 'add';
    description = 'Add a note';
    valueRequired = true;                      // `notes add buy milk` -> value 'buy milk'

    async processCommand(command: CliProcessCommand, context: ICliExecutionContext) {
        const text = command.positionals!.join(' ');      // quotes removed; command.value keeps them
        const notes: string[] = context.state.getState()['notes'] ?? [];
        context.state.updateState({ notes: [...notes, text] });
        await context.state.persist();
        context.writer.writeSuccess('Note added');
    }
}

class NotesListProcessor implements ICliCommandProcessor {
    command = 'list';
    aliases = ['ls'];
    description = 'List notes';

    async processCommand(_: CliProcessCommand, context: ICliExecutionContext) {
        const notes: string[] = context.state.getState()['notes'] ?? [];
        context.writer.writeList(notes, { ordered: true });
    }
}

export class CliNotesCommandProcessor implements ICliCommandProcessor {
    command = 'notes';
    description = 'Keep short notes';
    processors = [new NotesAddProcessor(), new NotesListProcessor()];
    stateConfiguration = { initialState: { notes: [] } };   // state is owned by the root processor

    async processCommand(command: CliProcessCommand, context: ICliExecutionContext) {
        await context.executor.showHelp(command, context);  // `notes` alone prints help
    }
}
```

- Resolution: match the first word against root `command`/`aliases`, then each following word against the current processor's `processors`. If a word matches no child, the command is not found, unless the current processor has no children and `acceptsRawInput`/`valueRequired` is set (then the rest is its value).
- Children share the root processor's state store (`context.state`).
- Translation keys for sub-commands include the path: `cli.notes.add.description`.

### Processor metadata, access control and permissions

`metadata` (`CliProcessorMetadata`) flags how the engine treats a processor: sealing, visibility, server requirement, version requirements and access control.

```typescript
metadata = {
    icon: '🌦',                       // string or CliIcon, shown in help
    module: 'network',               // help category (one of the ids in "Help categories")
    hidden: false,                   // true: not listed by `help`, still runnable
    sealed: false,                   // true: cannot be replaced/removed (can still be extended)
    requireServer: false,            // the command needs a connected server
    requiredCoreVersion: '3.0.0',    // skip the processor at boot if @qodalis/cli-core is older
    requiredCliVersion: '3.0.0',     // same for @qodalis/cli (a plugin states what it needs; it never imports @qodalis/cli)
    literalInput: false,             // true: pass the whole line verbatim (no pipes, ;, &&, $VAR expansion)
    requireAuth: true,               // a signed-in user is required
    requiredGroups: ['admin'],       // user must be in one of these groups (implies requireAuth)
    requiredPermissions: ['weather:write'], // user must hold all (implies requireAuth)
};
```

- `requireAuth`, `requiredGroups` and `requiredPermissions` are enforced by core guards only when an auth module registers an `ICliAuthorizationService` (e.g. `@qodalis/cli-users`); without one they are informational.
- Declare the permission names your module uses in `ICliModule.permissions` (`{ name: 'weather:write', description: 'Change weather settings' }`) so admins can list and grant them.
- Inside a command, check ad hoc with the authorization service: `context.services.get(ICliAuthorizationService_TOKEN)?.can('weather:write')`.

### Help categories

`help` groups commands into fixed categories. Set `metadata.module` to one of these ids (the type `CliCommandCategory` from `@qodalis/cli-core`); pick one for your command.

| Id | Name | Id | Name |
|---|---|---|---|
| `shell` | Shell | `system` | System |
| `settings` | Settings | `server` | Server |
| `files` | Files | `productivity` | Productivity |
| `text` | Text and data | `games` | Games |
| `network` | Network | `encoding` | Encoding |
| `generators` | Generators | `datetime` | Date and time |
| `browser` | Browser | | |

A command that sets none is listed under its plugin's name; a custom string still works and is shown as its own group. Order: Shell, Settings, the other categories alphabetically, custom groups, then connected servers. "Misc" and "Uncategorized" no longer exist. Sub-commands inherit their parent's category, so set it on the root processor only.

### Command guards

An `ICliCommandGuard` runs before every command (across all modules) and can block it; contribute guards through `ICliModule.guards`.

```typescript
import { ICliCommandGuard, ICliModule, API_VERSION } from '@qodalis/cli-core';

const businessHoursGuard: ICliCommandGuard = {
    name: 'business-hours',
    priority: 10,                                          // lower runs first
    appliesTo: (processor) => processor.command === 'deploy',
    canActivate: (command, processor, context) => {
        const hour = new Date().getHours();
        return hour >= 9 && hour < 17 ? true : 'deploy is only allowed 09:00-17:00';
    },
};

export const deployModule: ICliModule = {
    apiVersion: API_VERSION,
    name: '@acme/cli-deploy',
    processors: [/* ... */],
    guards: [businessHoursGuard],
};
```

- `canActivate` returns `CliCommandGuardResult`: `true`/`undefined` allow; `false` blocks with a default message; a `string` blocks with that message; or `{ allowed: boolean, message?: string }`. May be async.
- A guard that throws blocks the command (fail closed). Blocked commands exit with code -1 and the message printed as an error.

### ICliExecutionContext

`ICliExecutionContext` is the second argument of `processCommand`: the command's access to the terminal, input, state, services, HTTP and process control.

| Member | Use |
|---|---|
| `writer: ICliTerminalWriter` | Output (`writeln`, `writeSuccess`, `writeError`, tables, JSON, ...). |
| `view: ICliOutputView` | Output helpers in the CLI's one style: `table`, `keyValue`, `tree`, `list`, `section`, `error`, `hint`, `tasks`, `badge`. See "Output helpers". |
| `reader: ICliInputReader` | Interactive prompts (`readLine`, `readConfirm`, `readSelect`, ...). |
| `progressBar: ICliPercentageProgressBar` | `show(text?)`, `update(percent, { type?: 'replace' \| 'increment' })`, `setText`, `complete()`, `hide()`. |
| `spinner?: ICliSpinner` | `show(text?)`, `setText(text)`, `hide()`. |
| `textAnimator?: ICliTextAnimator` | `showText(text, { speed?, removeAfterTyping? })` typewriter effect. |
| `notifier: ICliNotifier` | Status line in the panel header: `info`, `success`, `warn`, `error`, `clear`; cleared when the command ends. |
| `state: ICliStateStore` | The processor's state store (see state topic). |
| `clipboard: ICliClipboard` | `write(text)`, `read()`. |
| `http: ICliHttpClient` | HTTP client wired to the command's abort signal. |
| `services: ICliServiceProvider` | DI container (`get`, `getRequired`, `getAll`, `has`, `set`). |
| `translator: ICliTranslationService` | `t(key, defaultValue, params?)`, `getLocale()`. |
| `executor: ICliCommandExecutorService` | `showHelp(command, context)`, `executeCommand(line, context)`. |
| `process: ICliExecutionProcess` | `exit(code?, { silent? })` ends the command (it throws to unwind unless `silent`), `output(data)` sets pipe data. |
| `signal?: AbortSignal` / `onAbort: Subject<void>` | Ctrl+C / kill; check for cooperative cancellation. |
| `interrupt?(): void` | What Ctrl+C does: aborts the running command, cancels a prompt, leaves a context. For a host's Stop button (no keyboard on a phone). |
| `backgroundServices: ICliBackgroundServiceRegistry` | Register/start daemons and jobs. |
| `events?: ICliEventBus` | Terminal event bus. |
| `logger: ICliLogger` | `log`, `info`, `warn`, `error`, `debug`. |
| `options?: CliOptions` | Host options (servers, logLevel, ...). |
| `userSession?: ICliUserSession` | Current user session, when an auth module is present. |
| `terminal: Terminal` | The raw xterm.js terminal (`cols`, `rows`, `write`). |
| `enterFullScreenMode(processor, { showCursor? })` / `exitFullScreenMode()` | Alternate screen; input routed to `processor.onData`. |
| `createInterval(cb, ms)` / `createTimeout(cb, ms)` | Managed timers, cleared on full-screen exit and destroy. |
| `setContextProcessor(processor, silent?, fullScreen?)` | Route subsequent input to a processor. |
| `submitCommand(line)` | Run a line as if typed (history + prompt). |
| `promptPathProvider?` | Set to `() => string \| null` to change the path shown in the prompt. |
| `showPrompt`, `currentLine`, `setCurrentLine`, `cursorPosition`, `clearLine`, `clearCurrentLine`, `refreshCurrentLine`, `promptLength` | Low-level line editing. |
| `isBooted?` | `true` once boot finished. |

```typescript
async processCommand(command: CliProcessCommand, context: ICliExecutionContext): Promise<void> {
    context.spinner?.show('Loading');
    try {
        const items = await context.http.get<{ name: string }[]>('https://api.example.com/items');
        context.spinner?.hide();
        context.writer.writeObjectsAsTable(items);
        context.process.output(items);              // available to the next command in a pipe
    } catch (e) {
        context.spinner?.hide();
        context.writer.writeError(`Request failed: ${e}`);
        context.process.exit(1);
    }
}
```

### Writer API

`context.writer` (`ICliTerminalWriter`) writes text, colors, tables, lists, JSON, boxes and links to the terminal. For tables, key/value blocks, trees, lists and errors prefer `context.view` (next section); these writer methods still work and keep their look.

```typescript
import { CliForegroundColor } from '@qodalis/cli-core';

const w = context.writer;
w.write('no newline');
w.writeln('line');                                   // writeln() alone prints an empty line
w.writeSuccess('Done');
w.writeInfo('FYI');
w.writeWarning('Careful');
w.writeError('Failed');                              // stderr in tests
w.writeln(w.wrapInColor('cyan text', CliForegroundColor.Cyan));
w.wrapInBackgroundColor('text', CliBackgroundColor.Blue);
w.writeJson({ a: 1 });                               // pretty, colorized
w.writeTable(['Name', 'Size'], [['a.txt', '1 KB']]);
w.writeObjectsAsTable([{ name: 'a', size: 1 }]);
w.writeList(['one', 'two'], { ordered: true, prefix: '-', color: CliForegroundColor.Green });
w.writeKeyValue({ Status: 'ok', Version: '1.0' }, { separator: ':', keyColor: CliForegroundColor.Yellow });
w.writeColumns(['a', 'b', 'c', 'd'], { columns: 2, padding: 2 });
w.writeDivider({ char: '-', length: 40, color: CliForegroundColor.White });
w.writeBox(['Line 1', 'Line 2'], { title: 'Notice', borderColor: CliForegroundColor.Cyan, padding: 1 });
w.writeLink('Docs', 'https://cli.qodalis.com');
w.writeIndented('indented', 2);                      // 2 spaces per level
w.writeToFile('report.txt', 'content');              // browser download
```

**Images and links**

```typescript
await w.writeImage(canvas, { alt: 'bar chart of 3 values', width: 64, height: 16 });  // width and height in terminal cells
await w.writeImage(blob);                      // a Blob, a canvas, or a data:, blob: or http(s) URL
w.writeLink('Docs', 'https://cli.qodalis.com');
```

- `writeImage(source, options?)` draws the image in the terminal (it scrolls and clears with the text). Without `width` and `height` the image has its natural size, at most the terminal's width and 20 rows; one of them given, the other follows the aspect. Limits: a blob or download over 4 MiB is refused (the text is written instead); a picture with 16 million pixels or more, or a side over 4096 px, is scaled down, and a scaled or re-encoded picture over 4 MiB is retried at half the size (four times at most); a header that claims over 100 million pixels is refused before anything is decoded. PNG, GIF and JPEG bytes are sent as they are (a JPEG's Exif orientation is respected); other formats (WebP, AVIF, ...) are decoded and re-encoded, a JPEG as a JPEG and the rest as PNG. A canvas is scaled the same way.
- **Always `await` it.** It never rejects: where the image cannot be drawn (a pipe, a file, `$(...)`, a terminal without a pixel size, a failed load) it writes the text `[image: <alt>]` (`[image]` without an alt) instead. Give every image an `alt`.
- **What a pipe receives:** the fallback text, unless the command calls `context.process.output(data)`: explicit output replaces what was captured and does not print. So a command with "data for programs, a picture for people" calls `context.process.output(text)` and writes only the image to the terminal (`chart bar` does it, and `--text` writes the characters).
- The terminal loads the image addon when the first image is written. Once a terminal has shown an image, later output from any source can draw inline images within the limits: 8 MiB per image sequence, 32 MB kept per terminal.
- Hand-written writers (`ICliTerminalWriter` doubles) must implement `writeImage`; in specs `CliTestHarness` records `harness.images` (`{ alt?, width?, height? }`) and writes the fallback text.
- Links: `writeLink` (OSC 8) and plain URLs open on click in a new tab without a confirm dialog; only `http`, `https` and `mailto` open, other schemes are ignored. Hovering an OSC 8 link shows where it goes.

- Colors: `CliForegroundColor` / `CliBackgroundColor` enums (`Black`, `Red`, `Green`, `Yellow`, `Blue`, `Magenta`, `Cyan`, `White`, `Reset`).
- Use `\r\n` or `writeln` for new lines; xterm needs carriage returns with raw `write`.

### Output helpers (`context.view`)

`context.view` (`ICliOutputView`, from `@qodalis/cli-core`) draws tables, key/value blocks, trees, lists, sections, errors and hints in the CLI's one style. Needs a host on Qodalis CLI 3.7 or later. **Always `await` a call**: the view loads its renderer lazily, and a call writes all its lines before its promise resolves.

```typescript
// Table: columns are strings or { header, align?, truncate?, optional?, minWidth? }; cells are text, numbers or { text, status?, link?, style? }
await context.view.table(
    [
        { header: 'Name', truncate: 'end' },             // shortened with … on a narrow terminal
        { header: 'Size', align: 'right' },
        'Status',
        { header: 'Note', optional: true },              // dropped from the right when the table does not fit
    ],
    [
        ['cli-guid', 1200, { text: 'loaded', status: 'success' }, 'core'],
        ['cli-files', 5400, { text: 'failed', status: 'error' }, null],   // null, undefined and '' draw a muted –
    ],
    { title: 'Packages', footer: '2 packages', empty: 'No packages' },
);
await context.view.keyValue({ Server: 'local', Status: { text: 'connected', status: 'success' } }, { title: 'Server' });
await context.view.tree([{ label: 'server', children: [{ label: 'list', detail: 'Linked servers' }, { label: 'health' }] }]);
await context.view.list(['one', 'two'], { ordered: true });
await context.view.section('Details');
await context.view.error('Could not reach the server', { detail: 'connect ECONNREFUSED', hint: 'Try: server health local' });
await context.view.hint('Run help to see every command');

// Task list: a live block, redrawn in place; always await tasks() and always call done()
const list = await context.view.tasks({ title: 'Installing 3 packages' });
const guid = list.add('cli-guid');                       // pending
const files = list.add('cli-files');
const users = list.add('cli-users');
guid.start('fetching');                                  // running, with a spinner
guid.succeed('3.7.0');                                   // done, the note is shown after the label
files.progress(0.62, 'downloading');                     // running, with a bar (0 to 1)
files.fail('not found');                                 // failed
users.skip('already installed');                         // skipped
const { succeeded, failed, skipped } = await list.done(); // final block; tasks still pending or running become skipped

await context.view.ready();                              // loads the renderer; afterwards badge() answers synchronously
context.view.badge('warning', 'slow');                   // "▲ slow" text for use inside a line or a cell

// Tabs: several views, one shown at a time (←/→ or Tab switch, 1–9 jump, ↑/↓ scroll, q closes)
const shown = await context.view.tabs([
    { title: 'Overview', render: (view) => view.keyValue({ Status: 'running', Mode: 'worker' }) },
    { title: 'Logs', badge: '12', render: (view, writer) => lines.forEach((l) => writer.writeln(l)) },
], { title: 'services · ticker', initial: 0, onChange: (index) => {} });   // number (the tab shown when it closed) | null (Ctrl+C)
```

- **Tabs** (`context.view.tabs`): a tab is `{ title, badge?, render(view, writer) }`; `render` draws with the same `view` methods (and the terminal's own writer: text, colours, tables, lists, key/values, links) and runs once, the first time the tab is shown and again when the terminal's width changed (never two renders of a tab at once; the old lines stay until the new ones are ready). The view is drawn on the alternate screen (a full-screen program, like a pager), so while it is open `context.reader.read*` and a nested `view.tabs` reject with `Not available while a tabbed view is open`. While it runs the tab shows `◐ Loading…` and the other tabs stay usable; a `render` that throws shows `✕ <message>` in that tab only. `writeImage`, `writeToFile` and `tasks()` are not available inside a tab. Closing with `q`, Enter or Esc prints the tab that was showing on the normal screen as if the command had printed it; Ctrl+C prints `✕ <title>  cancelled` and resolves `null`. Captured output (a pipe, a file, `$(...)`) and a single tab print every tab under `view.section(title)` with no frame and resolve `0`; no tabs resolves `null`. Always `await` it.

- A cell object can carry `plain`, what programs receive when the output is captured (default: `text`): `{ text: 'NULL', style: 'muted', plain: '' }` draws a muted `NULL` on a terminal and an empty field in a pipe.
- Statuses: `success`, `running`, `pending`, `warning`, `error`, `off`. The label is always written, so colour is never the only signal.
- **Narrow terminals:** a table shrinks the columns marked `truncate` (down to `minWidth`, default 6), then drops `optional` columns from the right, then folds every row into a record (`header  value` lines). Key/value wraps long values under their column, a tree shortens details before labels. Widths are visible widths; wide characters count as two cells.
- **Never make a column `optional` or `truncate` if the user must type its value next** (an id, a name to pass to another command). Keep those columns whole.
- **Pipes, files and `$(...)`:** the same calls write plain data for programs, no colour and no truncation: a table is its header line and one line per row with cells joined by two spaces (no rule, no padding, empty cells empty); key/value is `key: value` lines; a list is its items; a section is its title; a badge is `● label`; a link is `text (url)`. A `hint` writes nothing. `error` goes through the error channel like `writer.writeError`: never captured into pipe data, a file or `$(...)`, counted as an error, and written as plain text to `2>`.
- **Task lists (`view.tasks`):** each task is pending (`○`), running (a spinner, or a 12-cell bar after `progress()`), done (`✓`), failed (`✕`) or skipped (`–`). Calls on a task after it finished, or after `done()`, are ignored. One live list per context: a second `tasks()` call returns the live one. One live block per terminal: a list another context starts meanwhile writes one line per finished task. While it is live, normal output (`writer.writeln`, `view.table`) goes above the block, and input is ignored as while a progress bar shows; write through `context.writer`, not to the terminal directly. Ctrl+C turns running tasks into failed ones with the note `cancelled` and drops pending ones. If a command ends without `done()` the list is finalised (unfinished tasks are skipped). After a resize that shrinks a tall list, rows that had already wrapped off the top may remain in the scrollback. When there are more tasks than the screen holds, finished ones scroll into the normal output and the block keeps the running and pending ones (`… and N more`). Pipes, files, `$(...)` and terminals narrower than 30 columns get one line per finished task (`✓ label  note`, no colour when captured) and no block. The call rejects with an `Error` when the output helpers cannot load (there is no fallback drawing); no `ICliOutputView` double may leave `tasks` out. In tests, `harness.tasks` lists each list with the final state of its tasks.
- Use it for work on several items (`pkg add a b c` does); one item keeps `progressBar` or `spinner`, which are unchanged.
- When a command has a better machine form than these lines, also call `context.process.output(data)`; it is what the next command in a pipe receives.
- If the renderer cannot load (offline), the view falls back to the writer methods (`writeTable`, `writeKeyValue`, `writeList`, plain lines), so output is never lost.
- The writer methods (`writeTable`, `writeKeyValue`, ...) are unchanged and still work.

### Input reader

`context.reader` (`ICliInputReader`) shows interactive prompts; every method resolves `null` when the user aborts (Ctrl+C or Escape).

```typescript
const name = await context.reader.readLine('Name: ', {
    default: 'guest',
    placeholder: 'your name',
    validate: (v) => (v.trim() ? null : 'Name is required'),   // string = error, null = ok
});
if (name === null) return;                                       // aborted

const password = await context.reader.readPassword('Password: ');
const ok = await context.reader.readConfirm('Continue?', true);  // boolean | null
const env = await context.reader.readSelect('Environment:', [
    { label: 'Production', value: 'prod', description: 'live', group: 'Remote' },
    { label: 'Staging', value: 'stage', group: 'Remote' },
    { label: 'Local', value: 'local', disabled: true },
], { default: 'stage', searchable: true, onChange: (v) => {} });
const size = await context.reader.readSelectInline('Size:', [
    { label: 'S', value: 's' }, { label: 'M', value: 'm' },
]);
const tags = await context.reader.readMultiSelect('Tags:', [
    { label: 'bug', value: 'bug', checked: true }, { label: 'feature', value: 'feature' },
], { searchable: true });                                        // string[] | null
const count = await context.reader.readNumber('Count:', { min: 1, max: 10, default: 3 });
const date = await context.reader.readDate('Due date:', { format: 'YYYY-MM-DD', min: '2026-01-01' });
const files = await context.reader.readFile('Pick a file', { multiple: false });  // CliFileResult[] | null
```

More options and four more controls (all optional, old calls keep working; the list below is the whole reader):

```typescript
// readLine: suggestions (Tab or → takes the ghost text), errors while typing, a length limit ("12/12")
const fw = await context.reader.readLine('Framework: ', {
    suggestions: ['Angular', 'React', 'Vue'],      // or (value) => string[] | Promise<string[]>
    validateOnType: true,
    maxLength: 12,
});
// readPassword: Ctrl+R shows or hides the text; validate runs on Enter
const secret = await context.reader.readPassword('Secret: ', { reveal: true, validate: (v) => (v.length < 6 ? 'At least 6 characters' : null) });
// readSelect / readMultiSelect: pageSize (window), Home/End/PageUp/PageDown, "8–14 of 42";
// multi-select: min / max, `a` toggles all, `i` inverts (Ctrl+A / Ctrl+I while searchable)
const tools = await context.reader.readMultiSelect('Tools:', options, { min: 2, max: 4, pageSize: 7 });
// readNumber: step for ↑/↓, slider: true draws a track (needs min and max)
const volume = await context.reader.readNumber('Volume:', { min: 0, max: 100, default: 40, slider: true });
// readDate shows a month grid (←/→ day, ↑/↓ week, PageUp/PageDown month, `t` today); min and max dim the days outside
// readText: several lines. submit 'enter' (default): Enter sends, Shift+Enter / Alt+Enter / Ctrl+J add a line;
// 'ctrl-enter': Enter adds a line, Ctrl+Enter or Ctrl+D sends. maxLines (default 10) scrolls the rest
const notes = await context.reader.readText('Notes:', { placeholder: 'What happened?', maxLines: 6, submit: 'enter' });
// readSearch: the options come from a function called as the person types (debounced, default 150 ms).
// A newer query aborts the older signal; a late answer is dropped; a rejection shows as the error row
const user = await context.reader.readSearch('User:', async (query, signal) => {
    const users = await context.http.get<{ id: string; name: string }[]>(`https://api.example.com/users?q=${encodeURIComponent(query)}`);
    return signal.aborted ? [] : users.map((u) => ({ label: u.name, value: u.id }));
}, { minChars: 2, allowCustom: false });                // string | null (the typed text with allowCustom)
// readForm: one form for several values (Tab / Shift+Tab move, Enter goes on, Ctrl+S submits, Esc cancels).
// kinds: text, password, number, confirm, select, multiselect, date, textarea. A field has required, default, placeholder,
// help (a dim line while current), options (select kinds), min / max (a number, or YYYY-MM-DD for date),
// validate(value, values) => string | null, when(values) => boolean (a hidden field is not returned).
// section: 'Account' groups fields as tabs (Ctrl+← / Ctrl+→ or PageUp / PageDown switch; Tab past the last field goes to the next
// section; submit validates every section and marks those with an error with "!"); fields without one belong to options.generalLabel ('General').
// Values: string (text, password, textarea, date, select), number or null (number), boolean (confirm), string[] (multiselect)
const user = await context.reader.readForm('New user', [
    { name: 'name', label: 'Name', kind: 'text', required: true, help: 'The sign-in name' },
    { name: 'role', label: 'Role', kind: 'select', default: 'user', options: [{ label: 'User', value: 'user' }, { label: 'Admin', value: 'admin' }] },
    { name: 'password', label: 'Password', kind: 'password', required: true, when: (v) => v['role'] === 'admin' },
], { submitLabel: 'Create' });                           // Record<string, unknown> | null
// readSteps: a short wizard; each step asks with the reader. Esc goes back a step (the old answer is in `values`), on the first step it cancels
const setup = await context.reader.readSteps([
    { name: 'project', title: 'Name the project', ask: (r, v) => r.readLine('Project: ', { default: v['project'] as string | undefined }) },
    { name: 'port', title: 'Choose a port', when: (v) => v['project'] !== 'none', ask: (r) => r.readNumber('Port:', { default: 8080 }) },
]);                                                      // Record<string, unknown> | null
```

Every prompt shows the same way: `? Question` with a hint line while open, `✔ Question  answer` when answered and `✕ Question  cancelled` when Esc or Ctrl+C cancelled it, and a prompt never wraps a line it redraws.

### State store and persistence

Each root processor gets its own state store (`context.state`) configured by `stateConfiguration`; sub-commands share their root's store.

```typescript
export class CliCounterCommandProcessor implements ICliCommandProcessor {
    command = 'counter';
    stateConfiguration = {
        initialState: { count: 0 },
        storeName: 'counter',     // default: the command name
        autoPersist: true,        // save after every change (else call persist())
        scope: 'global' as const, // 'global' (browser, all tabs) | 'user' (per signed-in user) | 'session' (this terminal, memory)
        version: 1,
        migrate: (state, fromVersion) => state,
        syncAcrossTabs: true,
    };

    async processCommand(_: CliProcessCommand, context: ICliExecutionContext) {
        const { count } = context.state.getState<{ count: number }>();
        context.state.updateState({ count: count + 1 });
        // or: await context.state.update((s) => ({ count: s['count'] + 1 }));
        context.writer.writeln(`count = ${count + 1}`);
    }
}
```

- `ICliStateStore`: `getState<T>()`, `updateState(partial)`, `update(fn)`, `select(selector)` (Observable), `subscribe(cb)`, `reset()`, `persist()`, `initialize()`, `reload?()`.
- `configurationOptions` values (set with `configure`) are read with `getPluginConfigValue(context, '<command>', '<key>', defaultValue)` from `@qodalis/cli-core`.

### Configuration options

`configurationOptions` exposes processor settings in the built-in `configure` command (interactive menu and `configure get/set`).

```typescript
import { getPluginConfigValue, ICliConfigurationOption } from '@qodalis/cli-core';

configurationOptions: ICliConfigurationOption[] = [
    { key: 'units', label: 'Units', description: 'Temperature units', type: 'select', defaultValue: 'metric',
      options: [{ label: 'Metric', value: 'metric' }, { label: 'Imperial', value: 'imperial' }] },
    { key: 'maxDays', label: 'Max days', description: 'Forecast length', type: 'number', defaultValue: 3,
      validator: (v) => (v >= 1 && v <= 7 ? { valid: true } : { valid: false, message: '1-7' }) },
];

// in processCommand
const units = getPluginConfigValue(context, 'weather', 'units', 'metric');
```

- Option `type`: `'string' | 'number' | 'boolean' | 'select'`; `category` overrides the grouping (default: the processor's command name, which is also the category passed to `getPluginConfigValue`).

### Services and dependency injection

Modules register services with `services: CliProvider[]`; commands resolve them from `context.services` by token.

```typescript
import { API_VERSION, createCliToken, ICliModule } from '@qodalis/cli-core';

export interface IWeatherApi { current(city: string): Promise<string>; }
export const IWeatherApi_TOKEN = createCliToken<IWeatherApi>('weather-api');   // typed string token

class WeatherApi implements IWeatherApi {
    constructor(private readonly baseUrl: string) {}
    async current(city: string) { return `${city}: sunny`; }
}

export const weatherModule: ICliModule = {
    apiVersion: API_VERSION,
    name: '@acme/cli-weather',
    services: [
        { provide: 'weather-base-url', useValue: 'https://api.example.com' },
        { provide: IWeatherApi_TOKEN, useClass: WeatherApi, deps: ['weather-base-url'] },
        // { provide: TOKEN, useFactory: (url: string) => new WeatherApi(url), deps: ['weather-base-url'] },
        // { provide: TOKEN, useValue: x, multi: true }   // multi-provider: read with getAll
    ],
    processors: [/* ... */],
};

// in processCommand
const api = context.services.getRequired(IWeatherApi_TOKEN);   // throws if missing; get() returns undefined
```

- `CliProvider` = `{ provide, sealed?, transient?, multi? }` plus one of `useValue`, `useClass` (+ `deps`), `useFactory` (+ `deps`). `useClass`/`useFactory` are created lazily on first `get`, so `deps` may be registered later.
- `sealed: true` prevents overriding the token; `transient: true` creates a new instance per `get`.
- Well-known tokens are exported from `@qodalis/cli-core` (e.g. `ICliAuthorizationService_TOKEN`, `ICliCommandGuard_TOKEN`, `ICliServerAuthTokenProvider_TOKEN`, `ICliTranslationService_TOKEN`).

### Translations (i18n)

Plugins ship translations in `ICliModule.translations` and translate at runtime with `context.translator.t(key, englishDefault, params?)`.

```typescript
export const weatherModule: ICliModule = {
    apiVersion: API_VERSION,
    name: '@acme/cli-weather',
    processors: [new CliWeatherCommandProcessor()],
    translations: {
        es: { 'cli.weather.description': 'Mostrar el tiempo', 'cli.weather.now': 'Ahora en {city}' },
        fr: { 'cli.weather.description': 'Afficher la météo', 'cli.weather.now': 'Maintenant à {city}' },
    },
};

// in processCommand: English default inline, {param} interpolation
context.writer.writeln(context.translator.t('cli.weather.now', 'Now in {city}', { city }));
```

- `help` translates descriptions automatically with key `cli.<command path>.description` (e.g. `cli.weather.forecast.description`).
- Locale codes used by the official language packs: `de`, `es`, `fr`, `it`, `ja`, `ko`, `pt`, `ro`, `ru`, `zh`. Missing keys fall back to the default string.

### HTTP client

`context.http` (`ICliHttpClient`) is a fetch wrapper that parses JSON, throws `CliHttpError` on non-2xx and aborts on Ctrl+C.

```typescript
import { CliHttpError } from '@qodalis/cli-core';

try {
    const user = await context.http.get<{ name: string }>('https://api.example.com/me', { timeout: 5000 });
    await context.http.post('https://api.example.com/items', { name: 'x' }, { headers: { 'X-Key': 'k' } });
} catch (e) {
    if (e instanceof CliHttpError) context.writer.writeError(`${e.status} ${e.statusText}`);
    else throw e;
}
```

- Methods: `fetch(url, init?)` (raw `Response`), `get`, `post(url, body?)`, `put`, `patch`, `delete`, `head` (returns `Response`), `options`. Options extend `RequestInit` (minus `method`/`body`) with `timeout` (ms).

### Background services and jobs

`context.backgroundServices` runs daemons (long-lived) and jobs (one-shot) outside the command, on the main thread or in a Web Worker.

```typescript
export const heartbeatModule: ICliModule = {
    apiVersion: API_VERSION,
    name: '@acme/cli-heartbeat',
    async onAfterBoot(context) {
        context.backgroundServices.register({
            name: 'heartbeat',
            description: 'Logs every 10s',
            type: 'daemon',                                   // 'daemon' | 'job'
            async onStart(ctx) {
                ctx.createInterval(() => ctx.log('beat'), 10000);
                ctx.emit({ source: 'heartbeat', type: 'started' });
            },
            async onStop(ctx) { ctx.log('stopped'); },
            onError(error, ctx) { ctx.log(error.message, 'error'); },
        });
        await context.backgroundServices.start('heartbeat');
    },
};

// one-shot job from a command
await context.backgroundServices.startJob('export', async (ctx) => {
    ctx.log('exporting...');
    if (ctx.signal.aborted) return;
});
```

- `ICliServiceContext` (`ctx`): `signal`, `emit(event)`, `log(message, level?)` (`'info' | 'warn' | 'error'`), `createInterval`, `createTimeout`, `state`, `services`.
- Registry: `register`, `start(name)`, `stop(name)`, `restart(name)`, `startJob(name, task, { workerCompatible? })`, `getStatus(name)`, `list()`, `getLogs(name, limit?)`, `on(handler, { source?, type? })` (returns unsubscribe), `destroyAll()`.
- Worker mode: set `workerCompatible: true` and `workerFactory: () => new Worker(...)`; `onStart` is the main-thread fallback. Users manage services with the built-in `services` command.

### Full-screen mode and raw input

A processor can take over the terminal (games, editors, pagers) with `enterFullScreenMode`, receiving every keystroke in `onData`. The game plugins in [qodalis-solutions/cli-games](https://github.com/qodalis-solutions/cli-games) are complete examples.

```typescript
export class CliClockCommandProcessor implements ICliCommandProcessor {
    command = 'clock';
    description = 'Full-screen clock (q to quit)';
    private context?: ICliExecutionContext;

    async processCommand(_: CliProcessCommand, context: ICliExecutionContext): Promise<void> {
        this.context = context;
        context.enterFullScreenMode(this);                    // alternate screen, cursor hidden
        this.render();
        context.createInterval(() => this.render(), 1000);    // cleared automatically on exit
    }

    async onData(data: string, context: ICliExecutionContext): Promise<void> {
        if (data === 'q' || data === '\x1b') context.exitFullScreenMode();   // also restores the prompt
    }

    onResize(cols: number, rows: number): void { this.render(); }

    onDispose(): void { this.context = undefined; }

    private render(): void {
        const t = this.context?.terminal;
        if (!t) return;
        t.write('\x1b[H\x1b[2J');                             // home + clear
        t.write(new Date().toLocaleTimeString());
    }
}
```

- `onData` receives raw sequences: arrows `\x1b[A`/`\x1b[B`/`\x1b[C`/`\x1b[D`, Enter `\r`, Backspace `\x7f`, Escape `\x1b`, Ctrl+C `\x03` (passed through in full-screen mode).
- Pass `{ showCursor: true }` for REPL-style UIs.

### Touch keys for full-screen commands (controls)

A full-screen command lists the keys it reads in `controls`, so phones (which have no Ctrl, Esc or arrow keys) can show them as buttons.

Hosts on touch screens (the Qodalis CLI phone app) show them as buttons while the command runs and send each key's `data` to `onData`; help screens can list them.

```typescript
import { CliKeyData, ICliCommandControls } from '@qodalis/cli-core';

controls: ICliCommandControls = {
    keys: [
        { label: 'ESC', key: 'Esc', data: CliKeyData.escape, description: 'Quit' },
        { label: 'PAUSE', key: 'Space', data: CliKeyData.space, description: 'Pause' },
        { label: '←', key: 'Left', data: CliKeyData.left, description: 'Left', repeat: true },
        { label: 'SAVE', key: 'Ctrl+S', data: CliKeyData.ctrl('s'), description: 'Save' },
    ],
    swipe: true,              // swipes on the screen send arrows (games on a board)
    tap: CliKeyData.space,    // a tap sends this key's data
    // textInput: true,       // the command also reads typed text (editors): keep the keyboard open
};
```

- `data` is what a terminal sends for the key (`CliKeyData` has the arrows, Home/End, PgUp/PgDn, Esc, Enter, Backspace and `ctrl(letter)`); a letter key is just the letter (`'f'`).
- List the most used keys first; `repeat: true` repeats a held key.
- Without `textInput`, touch hosts close the on-screen keyboard so the command gets the screen (a hardware keyboard keeps working).

### Completion and suggestions

A module may provide an `ICliCompletionProvider` (`priority`, `getCompletions(context)` returning strings). Add the optional `getCompletionItems(context)` to return `CliCompletionItem` objects (`value`, optional `description`, optional `kind`: `'command' | 'option' | 'value' | 'file' | 'history'`); it is asked first, and `getCompletions` is used when it is absent or throws. The first provider with results wins.

```ts
const provider: ICliCompletionProvider = {
    priority: 50,
    getCompletions: (c) => ['prod', 'stage'].filter((v) => v.startsWith(c.token)),
    getCompletionItems: (c) => {
        const items: CliCompletionItem[] = [
            { value: 'prod', description: 'Production', kind: 'value' },
            { value: 'stage', description: 'Staging', kind: 'value' },
        ];
        return items.filter((i) => i.value.startsWith(c.token));
    },
};
```

- **The suggestion list:** while typing a command, sub-command or option (120 ms after the last key, at least one character typed) a small list with descriptions opens at the cursor; Tab opens it for any token with several candidates, values and files included. Keys: Down/Up move, Tab accepts (the first when nothing is selected), Enter accepts only after the selection moved (otherwise the line runs), Esc closes. Descriptions of commands and options come from the registry (translated); give other items a `description` in `getCompletionItems`.
- **Command palette and history search:** Ctrl+R opens a fuzzy search over the history (newest first); Ctrl+K (Cmd+K on macOS) on an empty line opens a palette of every command and sub-command with its description (`registry.describe()`, translated). Enter puts the choice on the line without running it (a command is followed by a space); Ctrl+R again moves to the next entry; Esc or a click outside closes it. Idle prompt only (no command running, also one started from code; no Shift); Ctrl+K with text still deletes to the end; newlines and tabs of an entry become one space each on the line; hidden server commands appear as `server:command`; with the keyboard up the picker sits at the top of the visible part. `hotkeys` lists both keys. Labels are the keys `cli.overlay.history|commands|empty|hint|filter`.
- **Setting:** `CliOptions.suggestions` (`'popover'` default, `'list'` for the 3.6 Tab listing) and `configure set system.suggestions popover|list`, which wins over the option and applies at once.
- **Ghost text:** without a single completion, the dim ghost text is the rest of the newest history entry that starts with the typed text (Right arrow or End accepts).
- **Look:** the list takes its font from the terminal and its colours from the terminal theme; a host overrides `--cli-overlay-bg`, `--cli-overlay-text`, `--cli-overlay-muted`, `--cli-overlay-accent`, `--cli-overlay-border`, `--cli-overlay-selected-bg`.
- Text of items is shown as text (no markup, control characters stripped).

### Extending an existing command

Set `extendsProcessor = true` to wrap a processor registered with the same `command` and delegate to `originalProcessor`.

```typescript
export class EchoTimestampProcessor implements ICliCommandProcessor {
    command = 'echo';
    extendsProcessor = true;
    acceptsRawInput = true;
    originalProcessor?: ICliCommandProcessor;              // set by the registry

    async processCommand(command: CliProcessCommand, context: ICliExecutionContext) {
        context.writer.write(`[${new Date().toISOString()}] `);
        await this.originalProcessor?.processCommand(command, context);
    }
}
```

- Without `extendsProcessor`, registering a processor with an existing command replaces it (unless the existing one has `metadata.sealed`).
- **A terminal UI over a server command** (what `@qodalis/cli-data-explorer` does for the server's `data` command): a server command is registered as `<server>:<command>` and, when no local command owns the bare name, also as `<command>`. A plugin that wants the bare name registers a normal local processor with `metadata.extendsServerCommand = true` (the CLI then does not report the server command as hidden) and runs the server command through the engine, `context.run('<server>:<command> <path> ... --json', { interactive: false })`, finding the server's command list through the `cli-server-manager` service (`connections.get(name).commands`). Without the plugin the bare name stays the server's own command; with an older server that lacks the command the plugin falls back to its own REST client. Not `extendsProcessor`: that merges sub-commands into a local command and would leave the server's alias in place when it was registered first.

### Registering a module in a host app

Hosts pass plugin modules to the terminal: Angular DI or `[modules]`, React/Vue `modules` prop, or `CliEngine.registerModule` in plain TypeScript. Since 3.0 the engine has only the shell commands: a host adds `...standardPreset` (`@qodalis/cli-preset-standard`: nano, htop, text, datetime, convert, browser, system, debug) or `...fullPreset` (`@qodalis/cli-preset-full`: standard plus `serverModule` from `@qodalis/cli-server`) to `modules` for the other built-in commands. The option `servers` needs `serverModule` (or `fullPreset`) in `modules`: the engine no longer reads it, and the boot log warns when it is set without the module.

```typescript
// Angular (NgModule)
import { CliModule, resolveCliModuleProvider } from '@qodalis/angular-cli';
import { guidModule } from '@qodalis/cli-guid';

@NgModule({
    imports: [BrowserModule, CliModule],
    providers: [resolveCliModuleProvider(guidModule), resolveCliModuleProvider(weatherModule)],
})
export class AppModule {}
// template: <cli></cli> or <cli-panel></cli-panel>; or pass [modules]="modules" on either
```

```tsx
// React
import { Cli, CliConfigProvider } from '@qodalis/react-cli';
import { fullPreset } from '@qodalis/cli-preset-full';

<Cli modules={[...fullPreset, guidModule, weatherModule]} />
// or share config: <CliConfigProvider modules={modules} options={options}><Cli /></CliConfigProvider>
```

```html
<!-- Vue 3 -->
<script setup lang="ts">
import { Cli } from '@qodalis/vue-cli';
import { fullPreset } from '@qodalis/cli-preset-full';
const modules = [...fullPreset, guidModule, weatherModule];
</script>
<template>
  <Cli :modules="modules" />
</template>
```

```typescript
// Vanilla TypeScript
import '@xterm/xterm/css/xterm.css';
import { CliEngine } from '@qodalis/cli';
import { CliLogLevel } from '@qodalis/cli-core';
import { standardPreset } from '@qodalis/cli-preset-standard';

const engine = new CliEngine(document.getElementById('terminal')!, { logLevel: CliLogLevel.INFO });
engine.registerModules([...standardPreset, weatherModule]);   // or registerModule(weatherModule); before start()
await engine.start();
```

- `<CliPanel>` (React/Vue) and `<cli-panel>` (Angular) accept the same `modules`.
- Configured modules: pass `weatherModule.configure({ ... })` instead of `weatherModule`.

### Runtime installation with pkg add (UMD)

Published plugins can be installed in a running terminal with `pkg add @qodalis/cli-<name>`, which loads the plugin's IIFE bundle and boots its module.

```bash
pkg add @qodalis/cli-weather     # alias: packages add
pkg ls
pkg remove @qodalis/cli-weather
```

```typescript
// src/cli-entrypoint.ts (bundled to dist/umd/index.global.js by tsup, format 'iife')
import { bootCliModule, ICliModule } from '@qodalis/cli-core';
import { CliWeatherCommandProcessor } from './lib/processors/cli-weather-command-processor';
import { API_VERSION } from './lib/version';

const module: ICliModule = {
    apiVersion: API_VERSION,
    name: '@qodalis/cli-weather',
    processors: [new CliWeatherCommandProcessor()],
};

bootCliModule(module);
```

- `package.json` fields `umd` and `unpkg` point at the IIFE bundle; packages are fetched from unpkg/jsdelivr by default (`CliOptions.packageSources` adds sources).
- `bootCliModule(module)` registers the module with the running terminal's module registry; it does nothing outside a browser terminal.
- Two terminals on one page: the script the engine injects carries a token (`data-cli-injection`), and `bootCliModule(module)` reads it while the script runs, so the module registers in the terminal that injected it, whichever terminal booted meanwhile. A bundle that registers after an `await` or a timer must read the token first and pass it on: `const injection = currentInjection(); await somethingAsync(); bootCliModule(module, { injection });` (`currentInjection` is exported by `@qodalis/cli-core` and is on `window.cliCore`). A registration whose terminal was destroyed in the meantime is dropped. Without a token (a bundle built against an older core, or one that registers late without it) the module goes to the page's current registry, as before. Call `bootCliModule` synchronously, as the scaffold does, when nothing needs to wait.
- UMD bundles must not use Angular decorators; use plain classes.

### Publishing to the plugin store

The plugin store (`https://plugins.qodalis.com/`, the built-in `pkg` source `qodalis` of kind `marketplace`) indexes plugins from npm, records each version's module API and the SHA-384 of its bundle, and lists a plugin after review. Plugins stay on npm; the plugin store hosts no code.

```json
{
  "name": "@acme/cli-weather",
  "keywords": ["qodalis-cli-plugin"],
  "unpkg": "dist/umd/index.global.js",
  "peerDependencies": { "@qodalis/cli-core": "^3.0.0" },
  "qodalis": {
    "apiVersion": 3,
    "category": "tools",
    "serverPackages": [{ "ecosystem": "npm", "name": "@acme/server-plugin-weather" }]
  }
}
```

```bash
npm publish --access public
pkg publish @acme/cli-weather    # in a Qodalis terminal: queue it for indexing and review (does not publish to npm)
pkg search weather               # once listed
pkg info weather                 # publisher, versions and which fit this CLI, server packages
pkg add weather                  # short names resolve through the plugin store
```

- The keyword `qodalis-cli-plugin` is how the indexer finds the package; `qd init` writes it and the `qodalis` block; `qd publish` checks them and submits the package (see "qd: publishing and claiming a package").
- `qodalis.apiVersion` is the module API the bundle needs (this CLI refuses a plugin whose API version is missing or lower than 3: `Plugin "<name>" was built for CLI 2. Install a version for CLI 3.`). The `@qodalis/cli-core` peer range decides which CLIs a version runs on: set it to the oldest core you built against (`^3.0.0`), never `*`. `category`: `tools`, `data`, `games`, `language`, `server` or `other`. `icon` / `screenshots` are package paths or URLs.
- `pkg add` installs the newest listed version whose API matches the CLI and whose core peer range accepts the running `@qodalis/cli-core`, refuses one that does not (`needs CLI 3.1.0 or newer`) or was flagged/unlisted (naming the newest that works), and refuses a bundle whose SHA-384 differs from the recorded one. The hash is saved (`Package.integrity`) and the bundle is loaded with the `integrity` attribute at every start.
- A package the plugin store does not list installs by full name with a warning, unless the host set `packageSources.marketplaceOnly: true`. `packageSources.marketplace` takes the base URL of any server implementing the plugin store HTTP API (public endpoints under `<base>api/v1/qd/marketplace`: `GET /plugins`, `/plugins/{name}`, `/plugins/{name}/versions/{version}`, `/resolve?name=`, `/categories`, `/stats`, `POST /submissions`; documented on the Publishing a plugin page) or `false` (off). When the plugin store does not answer within 4 s, `pkg` prints `Plugin store unreachable, searching npm` and uses npm and the CDNs.

### Testing with CliTestHarness

`CliTestHarness` (from `@qodalis/cli-testing`, a dev dependency; it was in `@qodalis/cli` before 3.0) runs commands through the real parser and executor without xterm or DOM, capturing output.

```typescript
import { CliTestHarness } from '@qodalis/cli-testing';
import { CliNotesCommandProcessor } from '../lib/processors/cli-notes-command-processor';
import { CliGreetCommandProcessor } from '../lib/processors/cli-greet-command-processor';

describe('notes', () => {
    let harness: CliTestHarness;

    beforeEach(() => {
        harness = new CliTestHarness();
        harness.registerProcessor(new CliNotesCommandProcessor());
    });

    it('adds and lists notes', async () => {
        await harness.execute('notes add "buy milk"');
        const result = await harness.execute('notes list');
        expect(result.lists[0]).toEqual(['buy milk']);
        expect(result.exitCode).toBe(0);
    });

    it('answers prompts', async () => {
        harness.registerProcessor(new CliGreetCommandProcessor());   // calls readLine then readConfirm
        harness.setReaderResponses('Ada', true);     // consumed in order by readLine, readConfirm, ...
        // harness.setReaderValidation();             // optional: a `validate` option refuses an answer like the real control (its message goes to stderr, the next answer is tried)
        const result = await harness.execute('greet');
        expect(result.output).toContain('Ada');
    });
});
```

- `harness.views` lists every `context.view` call in order as `{ kind: 'table' | 'keyValue' | 'tree' | 'list' | 'section' | 'error' | 'hint' | 'tasks' | 'tabs', args }`, with `args` the arguments as the command passed them: `expect(harness.views[0]).toEqual({ kind: 'table', args: [['A'], [['1']], undefined] })`. The harness also writes the view's data as plain text, in the shapes a pipe gets (table: header line and one line per row, cells joined by two spaces; `key: value`; list items; no hints), so `result.output` assertions see it. `view.error` goes to `result.stderr` (`[error] ...` for the message, detail and hint), like `writeError`.
- Result (`CliTestResult`): `stdout: string[]`, `stderr: string[]` (writeError/writeWarning), `output` (stdout joined by `\n`), `exitCode`, `data` (from `process.output`), `tables: { headers, rows }[]`, `lists: string[][]`.
- Harness API: `registerProcessor(p)`, `registerProcessors([...])`, `registerService(token, value)`, `initializeProcessors()`, `setReaderResponses(...values)`, `setUserSession(session)`, `setUserSessionProvider(fn)`, `execute(line)`, plus `registry`, `executor`, `services`, `translator`.
- Pipes work: `harness.execute('echo hello | grep hello')`. State is in memory per harness.
- In the monorepo, tests are Jasmine on Karma (`pnpm nx test <name>`, ChromeHeadless). Test files live in `src/tests/*.spec.ts`.

### Calling commands from code

A plugin (or an AI agent's tool) calls another command with `run()` and gets a result back, instead of typing a line and scraping the terminal. `context.run(...)` (also `context.executor.run(...)`, and `CliTestHarness.run(...)` in tests) never rejects and never touches the caller's `context.process`.

```ts
const result = await context.run({
    command: 'data query',
    args: ['SELECT id FROM users WHERE name = $1'],        // positional arguments, verbatim
    options: { json: true, source: 'main', param: ['1=Ada'], 'request-id': '0042' }, // option values, verbatim
}, { signal, timeoutMs: 30_000 });

if (result.exitCode === 0) use(result.data);              // what the command passed to process.output(...)
else console.log(result.error);                           // { message, code }, e.g. { code: 'read_only' }
```

- **Result**: `{ exitCode, data?, output?, error?: { message, code?, name? } }`. `data` is only what the command returned with `context.process.output(...)` (a command that just printed text has no `data`: its text is `output`, so a program never mistakes screen text for a value); `output` is what it printed (colours removed; stdout then diagnostics). `error.code` is `aborted`, `timeout`, `not_found`, `prompt`, `interactive`, the `errorCode` of the command's failure object, or `failed`; a command that throws reports its own `message` and `name` (exit code 1) in both forms.
- **Forms**: a string is parsed like a typed line (pipes, `&&`, quotes). The object form `{ command, args?, options? }` is not parsed and never guesses: `command` is the full command path, a string (`'data-explorer saved run'`) or an array of words (`['data-explorer', 'saved', 'run']`), and **every word must name a command or sub-command** (or an alias), else the run is `127` and the message names the unknown word. `args` are positionals passed one by one (`command.positionals`; `command.value` holds them quoted with `quoteShellWord`, so the word boundaries survive when a processor re-reads that text). Every `options` value reaches `command.args` as given (no quoting, no number conversion: `'0042'`, a 20-digit number, text with quotes or starting with `--` arrive unchanged); an option declared `repeatable` (or `type: 'array'`) always arrives as an array, as when typed. Guards, required-parameter checks and validation still apply.
- **Both forms resolve from the root commands**, ignoring the person's current context processor (the sub-commands of a REPL they are in); pass `inContext: true` to resolve among the context's commands instead.
- **Own scope**: each call has its own process (data, exit code), abort signal and writer, so concurrent `run()` calls never overwrite each other, and a run never changes the person's `$?` or last command result.
- **Options** (`CliRunOptions`): `signal` (an `AbortSignal`), `timeoutMs`, `capture` (default `true`: the output goes to `result.output` and nothing is printed; `false` prints it), `interactive` (default `false`), `inContext`, `input` (piped input, the command's `command.data`).
- **A run without a person never reaches one.** With `interactive: false`, `readLine`, `readConfirm`, `readSelect` and the other prompts reject at once with `error.code: 'prompt'`, and entering full-screen mode, entering a context processor, submitting a line to the terminal or subscribing to its keys is refused with `error.code: 'interactive'` (exit code 1). Whatever the command writes through `context.terminal` is captured like its writer. Pass the answers as options instead.
- **Time limit**: a non-interactive run stops after **60,000 ms** when `timeoutMs` is not given (`124`, `'timeout'`); `timeoutMs: 0` means no timeout; an interactive run has no default (a person is answering). If an interactive run is aborted while a prompt is open, the run ends at once but the prompt stays on the terminal until the person answers or presses Esc.
- **Cancellation**: aborting `signal`, aborting the command that started the run (Ctrl+C on that command reaches the runs it started) or `timeoutMs` ends the run. A run started from the host (not inside a command) is not touched by Esc or Ctrl+C at the idle prompt or by a typed command's exit; only an `interactive: true` run, which takes the terminal, is interrupted by Ctrl+C like a typed command: exit code `130` and `error.code: 'aborted'`, or `124` and `'timeout'`. A signal that is already aborted never starts the command; an abort that arrives while guards or hooks run is seen too: the command is not invoked (`context.signal` of a command that was invoked is the run's own signal and fires on abort). After an abort or a timeout the run's process entries are marked killed, not left "running". A command that ignores its signal cannot hold the caller past `timeoutMs`.
- **`runCommand(context, command, options)`** (core) is `context.run` with a fallback for hosts that predate it (it runs the command line through the executor and captures its text): use it instead of `context.run?.(...) ?? ...`.
- **Reading the options a command received**: `command.args` is typed by the parameter descriptors: `type: 'string'` is never converted (declare it for ids, cursors and anything with leading zeros), `number` and `boolean` convert (a `number` goes through JavaScript's `Number`: use `rawArgs` for an integer beyond 2^53), an option with another or no declared type, and an undeclared one, converts as it always did. `repeatable` options (and `type: 'array'`) collect every value into an array in `args`; an option that is not repeatable keeps the last value. `command.rawArgs` has the text of every value as typed, by name and alias (a list for a repeated option, no entry for a flag without a value).
- **Secret parameters**: declare `secret: true` on a parameter that takes a secret (a token, a password, a passphrase, a key). The engine masks its value as `***` in the command history and in the `command:executed` event, in every form the parser accepts (`--name v`, `--name=v`, `-n v`, `-n=v`, `-nv`, quoted with `"` or `'`), for each command of a pipeline or chain, for sub-commands, and for a lazy command whose code is not loaded (the manifest carries `secret`). A value that opens a quote never closed is masked up to the end of its command. Whatever the declarations, `--token`, `--password`, `--secret` and `--api-key` (`--api_key`, `--apikey`) are masked by name on every command. History saved before a rule existed is cleaned once after boot (and once per user history when it is loaded); a release with better rules raises the version and cleans it again.


**Discovering what can be called.** `registry.describe({ command?, includeHidden?, locale? })` returns a JSON-serialisable tree, in a stable order (commands, sub-commands, options and aliases sorted by name, whatever order the plugins loaded in; a `default` that is not plain data is left out): per command `name`, `path`, `aliases`, `description`, `longDescription`, `module`, `version`, `parameters` (`name`, `aliases`, `type`, `required`, `default`, `description`, `allowedValues`, `examples`, `repeatable`), `acceptsValue`, `examples`, `structuredOutput` and nested `commands`. In the terminal, `help --json` prints the whole tree and `help <command> --json` one command, as one JSON line. Plugins fill `longDescription`, `examples` and `supportsJsonOutput` on their processors, `repeatable` on parameters.

**Structured output convention** (what a command that a program can call does):

1. The option is `--json` (`CLI_JSON_OPTION`; `isJsonOutput(command.args)` also accepts `--output json`; a command whose `--output` names a file calls `isJsonOutput(command.args, { output: false })`). Declare it and set `supportsJsonOutput = true`.
2. Return the data with `context.process.output(data)`: the one way a pipe, a script or `run()` reads it.
3. In JSON mode print exactly one JSON line and nothing else: `writeJsonResult(context, data)` does both (and keeps terminal control characters out of the line). With `{ exitCode }` it records the exit code but does not stop the command: `return` right after it. Failures the engine itself reports before the command runs (a guard, "Command not found", a missing value) are plain text, also with `--json`: read `exitCode` first.
4. Exit `0` on success; on failure return `{ success: false, error, errorCode }` the same way and `context.process.exit(code, { silent: true })`.

Session-only state (not saved to the browser) is `stateConfiguration: { scope: 'session', ... }`; a remembered choice a person expects to survive a reload stays in the default scope.

### Files from a command

A command reads and writes files through core's `ICliFileSystem` (promise-based, UTF-8 text and bytes), never through the files plugin's own service, so it works with whatever provides files (the files plugin; a test double) and fails with a clear message when nothing does.

```ts
import { getFileSystem, requireFileSystem, isCliFileSystemError } from '@qodalis/cli-core';

async processCommand(command, context) {
    const fs = requireFileSystem(context);          // throws the translatable "add the files plugin" message
    // or: const fs = getFileSystem(context);       // undefined without a file system: answer with your own error
    try {
        const sql = await fs.readText(command.args['file'] as string);
        await fs.writeText('out.csv', csv, { mode: 'create' });   // overwrite (default) | create | append
        await fs.flush?.();                                        // save to the backing storage, when it has one
    } catch (error) {
        if (isCliFileSystemError(error, 'not_found')) { /* ... */ }
    }
}
```

- **Shape**: how other optional services are reached: `context.services.get(ICliFileSystem_TOKEN)` (the key `'cli-file-system'`; the files plugin's own service is `'cli-file-system-service'`), wrapped by the helpers `getFileSystem(context)` and `requireFileSystem(context)`. There is no member on the context, so a command run through `run()` sees the same file system as one typed at the prompt: it resolves from the shared services.
- **Methods**: `cwd()`, `home()`, `resolve(path)`, `readText`, `readBytes`, `writeText`, `writeBytes` (`{ mode }`), `exists`, `stat` (`kind`, `size` in bytes, `modified` in ms), `list`, `mkdir({ recursive })`, `remove({ recursive })`, `rename`, optional `flush()`. Relative paths use `cwd()`; `~` and `~/x` are `home()`, the empty path is `cwd()`, `..` stops at the root and a trailing slash is ignored. An error's `path` is the path as the caller gave it. `isCliFileSystemError(error, code?)` recognises the error by a brand property, not `instanceof`, so it works when the file system comes from another bundle's copy of core (the `pkg add` bundles include their own).
- **Errors**: every method rejects with `CliFileSystemError` and a `code`: `not_found`, `exists`, `not_a_directory`, `is_a_directory`, `permission`, `unsupported` (the files plugin stores text, so `writeBytes` of content that is not valid UTF-8 is `unsupported`). Writing needs the parent directory; `mkdir` without `recursive` fails with `exists`; removing a non-empty directory needs `recursive`.
- **Providers**: the files plugin registers it over its own service whichever way it is installed (`filesModule` from npm in Angular, React, Vue and plain hosts, and the `pkg add` bundle); `IFileSystemService_TOKEN` keeps working for code that needs permissions, `chmod`, `getNode`. With the server-backed service the tree and file contents are loaded once at start and read from that cache; writes reach the server without being awaited, so `flush()` does not report a server-side failure. A host or plugin that has its own storage registers an `ICliFileSystem` under `ICliFileSystem_TOKEN`.
- **Tests**: `new CliMemoryFileSystem({ '/home/q.sql': 'SELECT 1' }, '/home')` is an in-memory implementation; register it with `harness.registerService(ICliFileSystem_TOKEN, fs)`. A provider checks itself against the shared contract (in `@qodalis/cli-testing`, not in the runtime bundle of core): `import { runCliFileSystemContract } from '@qodalis/cli-testing'; runCliFileSystemContract({ describe, it, expect }, 'my fs', () => ({ fs, root: '/' }))`. Binary content either round-trips or is refused with `unsupported`.

### Translating a plugin's commands and options

Everything a command shows is looked up in the language packs (`lang-*` packages, or `harness.translator.addTranslations(locale, map)`) under keys derived from the command path, and falls back to the literal English text, so a plugin without translations keeps working.

| Text | Key (path joined with dots) |
| --- | --- |
| command or sub-command description | `cli.data.query.description` |
| long description (`longDescription`) | `cli.data.query.long_description` |
| example line `n`, from 0 (`examples`) | `cli.data.query.examples.0` |
| option description | `cli.data.query.options.source.description` |
| example value `n` of an option | `cli.data.query.options.size.examples.0` |
| label of a value an option accepts | `cli.data.query.options.output.choices.table` |

- **Order**: the derived key, then the descriptor's optional `descriptionKey` (also on commands), then the literal `description`.
- **Option keys are inherited**: `cli.data.options.source.description` serves every sub-command of `data` with a `--source`; `cli.data.saved.options.size.description` serves the `saved` sub-commands; the most specific key wins. Put a key at a parent only when the option means the same thing in every sub-command below it (`--source`, `--json`); an option whose text depends on the command (`--name`, `--version`, `--format`) gets its key on the command that owns it, so a future sub-command with an option of that name cannot pick up the wrong text. Sub-command names `options`, `examples`, `description` and `long_description` are reserved: they would collide with the keys.
- **Where it shows**: `help`, `help <command>` (description, long description, examples, options, choice labels as `value (label)`), the missing-required-parameter message, `registry.describe()` and `help --json`. Names, aliases, types and values are never translated. Option names in completion are plain identifiers; the suggestion list shows their (translated) descriptions next to them.
- **`describe({ locale })`**: by default the current language; `describe({ locale: 'en' })` is always English, which is what an AI plugin should ask for. A language other than the current one is read from the packs already registered, without switching the translator's language: the translation service has an optional `tIn(locale, key, default, params?)` and core exports `translatorForLocale(translator, locale)`, which returns a translator for that language (`undefined` when it is the current language or the service has no `tIn`: use the current translator, or `withLocale(translator, locale, fn)` as the fallback).
- **Messages of your own** (errors, prompts, confirmations): `context.translator.t('cli.<plugin>.messages.<id>', 'English text with {placeholders}', { placeholder: value })`. Keep the ids and English texts in one table (data-explorer: `automation/messages.ts`) so a spec can check every language pack has every key with the same placeholders (`translations.spec.ts`). Keep `errorCode` and other identifiers untranslated.
- **Packs**: the ten language packs (`de`, `es`, `fr`, `it`, `ja`, `ko`, `pt`, `ro`, `ru`, `zh`) hold the strings of plugins that ship with the CLI; a third-party plugin ships its own with `ICliModule.translations`. Technical tokens (`--json`, `@name`, CSV, NDJSON, code) stay in English.

### Building and publishing a web plugin

Web plugins build with tsup into CJS, ESM, type declarations and an IIFE bundle for runtime loading, then publish to npm.

```bash
# standalone plugin
npx tsup                       # or npm run build -> dist/public-api.{js,mjs,d.ts}, dist/umd/index.global.js
qd publish                     # checks, npm publish --access public (files: ["dist"]), then submits to the plugin store

# monorepo plugin
pnpm nx build <name>           # -> dist/<name>/
pnpm nx test <name>
pnpm nx lint <name>
```

- Mark `@qodalis/cli-core` as external in the library build (the scaffolded `tsup.config.ts` does); the IIFE build bundles everything (`noExternal: [/.*/]`).
- `@qodalis/cli-core` is a dependency; standalone plugins pin `^<scaffolder version>` (all `@qodalis/*` web packages share one version).
- To be found by `pkg browse` / `pkg search`, keep the `qodalis-cli-plugin` keyword and submit the name with `pkg publish <name>` (see "Publishing to the plugin store").

### Conventions for web plugins

Naming, structure and API-version rules that official and third-party web plugins follow.

- Package `@qodalis/cli-<name>` for official plugins (any scope for third-party); module export `<camelName>Module`; processor class `Cli<Name>CommandProcessor` in `src/lib/processors/cli-<name>-command-processor.ts`; module name = package name.
- Always set `apiVersion: API_VERSION` (3). Plugins depend only on `@qodalis/cli-core` (never on Angular/React/Vue).
- Translation keys: `cli.<command path>.<key>`; always pass the English default to `t()`.
- Use `context.writer` for output (never `console.log`), `context.http` for requests (abort on Ctrl+C), `context.reader` for prompts, `createInterval`/`createTimeout` for timers in full-screen apps.
- Check `null` from every reader method (user aborted). Exit with `context.process.exit(1)` on failure so pipes and `&&` stop (it throws to end the command; code after it does not run).
- TypeScript style in the monorepo: 4-space indent, single quotes, semicolons.
