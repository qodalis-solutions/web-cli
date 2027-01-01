## Recipes

### Recipe: a complete web plugin end to end

Build, test and register a `dice` web plugin (`dice roll --sides 20 --count 2`) from scaffold to host app.

```bash
qd init --name dice --description "Roll dice" --processor-name Dice
cd qodalis-cli-dice
```

```typescript
// src/lib/processors/cli-dice-command-processor.ts
import {
    CliProcessCommand,
    ICliCommandProcessor,
    ICliExecutionContext,
} from '@qodalis/cli-core';
import { LIBRARY_VERSION } from '../version';

class DiceRollProcessor implements ICliCommandProcessor {
    command = 'roll';
    description = 'Roll one or more dice';
    acceptsRawInput = true;                                  // lets users type `--sides 20` as well as `--sides=20`
    parameters = [
        { name: 'sides', aliases: ['s'], description: 'Sides per die', required: false, type: 'number', defaultValue: 6,
          validator: (v: any) => (Number(v) >= 2 ? { valid: true } : { valid: false, message: 'at least 2 sides' }) },
        { name: 'count', aliases: ['c'], description: 'Number of dice', required: false, type: 'number', defaultValue: 1 },
    ];

    async processCommand(command: CliProcessCommand, context: ICliExecutionContext): Promise<void> {
        const sides = Number(command.args['sides'] ?? 6);       // defaultValue is not applied automatically
        const count = Number(command.args['count'] ?? 1);
        const rolls = Array.from({ length: count }, () => 1 + Math.floor(Math.random() * sides));
        context.writer.writeln(`${rolls.join(' ')}  (total ${rolls.reduce((a, b) => a + b, 0)})`);
        context.process.output(rolls);                           // pipe-able
    }
}

export class CliDiceCommandProcessor implements ICliCommandProcessor {
    command = 'dice';
    description = 'Roll dice';
    author = { name: 'Jane Doe', email: 'jane@example.com' };
    version = LIBRARY_VERSION;
    processors = [new DiceRollProcessor()];
    metadata = { icon: '🎲', module: 'generators' };

    async processCommand(command: CliProcessCommand, context: ICliExecutionContext): Promise<void> {
        await context.executor.showHelp(command, context);
    }
}
```

```typescript
// src/public-api.ts (generated; module export)
import { ICliModule } from '@qodalis/cli-core';
import { CliDiceCommandProcessor } from './lib/processors/cli-dice-command-processor';
import { API_VERSION } from './lib/version';

export * from './lib/processors/cli-dice-command-processor';
export * from './lib/version';

export const diceModule: ICliModule = {
    apiVersion: API_VERSION,
    name: '@qodalis/cli-dice',
    processors: [new CliDiceCommandProcessor()],
    translations: { es: { 'cli.dice.description': 'Tirar dados' } },
};
```

```typescript
// src/tests/index.spec.ts
import { CliTestHarness } from '@qodalis/cli-testing';
import { CliDiceCommandProcessor } from '../lib/processors/cli-dice-command-processor';

describe('dice', () => {
    it('rolls the requested number of dice', async () => {
        const harness = new CliTestHarness();
        harness.registerProcessor(new CliDiceCommandProcessor());
        const result = await harness.execute('dice roll --sides 6 --count 3');
        expect(result.data.length).toBe(3);
        expect(result.data.every((n: number) => n >= 1 && n <= 6)).toBe(true);
    });

    it('rejects one-sided dice', async () => {
        const harness = new CliTestHarness();
        harness.registerProcessor(new CliDiceCommandProcessor());
        const result = await harness.execute('dice roll --sides 1');
        expect(result.output).toContain('at least 2 sides');
    });
});
```

```bash
npx tsup                      # dist/public-api.{js,mjs,d.ts} + dist/umd/index.global.js
npm publish --access public   # then in any Qodalis terminal: pkg add @qodalis/cli-dice
                              # (pkg publish @qodalis/cli-dice lists it in the plugin store after review)
```

```tsx
// Host app (React); Angular: providers: [resolveCliModuleProvider(diceModule)]
import { Cli } from '@qodalis/react-cli';
import { diceModule } from '@qodalis/cli-dice';

export const App = () => <Cli modules={[diceModule]} />;
```

- `CliTestHarness` comes from `@qodalis/cli-testing` (add it as a dev dependency together with a test runner in a standalone project; the monorepo already runs Jasmine/Karma).
- The validator error is printed by the engine (`Invalid parameters:` + message), so the command never runs with bad input.

### Recipe: a server command used from the browser terminal

Add a `sysinfo` command to a Node CLI server and run it from a web terminal configured with that server.

```typescript
// server.ts (Node, Express): npm install @qodalis/server-node @qodalis/server-abstractions
import os from 'node:os';
import {
    CliCommandProcessor,
    CliProcessCommand,
    CliStructuredResponse,
} from '@qodalis/server-abstractions';
import { createQdServer } from '@qodalis/server-node';

class CliSysinfoCommandProcessor extends CliCommandProcessor {
    command = 'sysinfo';
    description = 'Server host information';

    async handleAsync(): Promise<string> {
        return `${os.hostname()} (${os.platform()})`;
    }

    async handleStructuredAsync(_: CliProcessCommand): Promise<CliStructuredResponse> {
        return {
            exitCode: 0,
            outputs: [
                {
                    type: 'key-value',
                    entries: [
                        { key: 'Host', value: os.hostname() },
                        { key: 'Platform', value: `${os.platform()} ${os.release()}` },
                        { key: 'CPUs', value: String(os.cpus().length) },
                        { key: 'Uptime', value: `${Math.round(os.uptime() / 60)} min` },
                    ],
                },
            ],
        };
    }
}

const { app } = createQdServer({
    allowedOrigins: ['http://localhost:4200'],          // the web app's origin (CORS + WebSocket upgrades)
    configure: (builder) => builder.addProcessor(new CliSysinfoCommandProcessor()),
});
app.listen(8047, () => console.log('CLI server on http://localhost:8047'));
```

```typescript
// Web app: tell the terminal about the server (CliOptions.servers). Since 3.0 the engine does not read
// `servers`: the server client is a module (serverModule, or fullPreset which includes it).
import { CliOptions } from '@qodalis/cli-core';
import { fullPreset } from '@qodalis/cli-preset-full';

export const options: CliOptions = {
    servers: [{ name: 'node', url: 'http://localhost:8047' }],
};
export const modules = [...fullPreset];
// Angular: <cli [options]="options" [modules]="modules"></cli>
// React: <Cli options={options} modules={modules} />   Vue: <Cli :options="options" :modules="modules" />
```

```bash
# in the browser terminal
sysinfo          # bare name (no local command named sysinfo)
node:sysinfo     # explicit server
server ls        # connected servers
```

- The same command in .NET: `cli.AddProcessor<CliSysinfoCommandProcessor>()` with a `CliCommandProcessor` subclass; in Python: `builder.add_processor(...)` with a `CliCommandProcessor` subclass (see the server plugin topics).
- Enable `mcp: true` in `createQdServer` to expose `sysinfo` as an MCP tool too.

### Recipe: a web plugin with an interactive prompt

A `signup` web command that asks for a name, a plan, extra options and confirmation, handling Ctrl+C at every step.

```typescript
import {
    CliProcessCommand,
    ICliCommandProcessor,
    ICliExecutionContext,
} from '@qodalis/cli-core';

export class CliSignupCommandProcessor implements ICliCommandProcessor {
    command = 'signup';
    description = 'Create an account interactively';

    async processCommand(_: CliProcessCommand, context: ICliExecutionContext): Promise<void> {
        const { reader, writer } = context;

        const email = await reader.readLine('Email: ', {
            placeholder: 'you@example.com',
            validate: (v) => (/^\S+@\S+\.\S+$/.test(v) ? null : 'Enter a valid email'),
        });
        if (email === null) return writer.writeWarning('Cancelled');

        const plan = await reader.readSelect('Plan:', [
            { label: 'Free', value: 'free', description: '1 project' },
            { label: 'Pro', value: 'pro', description: 'unlimited projects' },
        ], { default: 'free' });
        if (plan === null) return writer.writeWarning('Cancelled');

        const extras = await reader.readMultiSelect('Extras:', [
            { label: 'Newsletter', value: 'newsletter', checked: true },
            { label: 'Beta features', value: 'beta' },
        ]);
        if (extras === null) return writer.writeWarning('Cancelled');

        writer.writeKeyValue({ Email: email, Plan: plan, Extras: extras.join(', ') || '-' });
        const confirmed = await reader.readConfirm('Create the account?', true);
        if (!confirmed) return writer.writeWarning('Not created');

        context.spinner?.show('Creating account');
        try {
            await context.http.post('https://api.example.com/accounts', { email, plan, extras });
            context.spinner?.hide();
            writer.writeSuccess(`Account created for ${email}`);
        } catch (e) {
            context.spinner?.hide();
            writer.writeError(`Failed: ${e}`);
            context.process.exit(1);
        }
    }
}
```

```typescript
// test: queue answers in prompt order
const harness = new CliTestHarness();
harness.registerProcessor(new CliSignupCommandProcessor());
harness.setReaderResponses('ada@example.com', 'pro', ['beta'], false);
const result = await harness.execute('signup');
expect(result.output).toContain('ada@example.com');
expect(result.stderr.join('\n')).toContain('Not created');      // writeWarning goes to stderr
```

- Every `reader` method resolves `null` on Ctrl+C/Escape: check it before using the value.
- Pick the control by the shape of the answer: a short value `readLine` (`suggestions`, `validateOnType`, `maxLength`), a secret `readPassword` (`reveal`), a choice `readSelect` / `readSelectInline` / `readConfirm`, several choices `readMultiSelect` (`min`, `max`), a quantity `readNumber` (`step`, or `slider: true` with `min` and `max`), a day `readDate` (month grid), a message or description `readText` (several lines; `submit: 'enter'` for a chat line, `'ctrl-enter'` when Enter should add a line), a choice from a list that is long or lives elsewhere `readSearch`.
- A search select: give `readSearch` a function `(query, signal) => options`. Return `[]` for a query you stopped caring about when `signal.aborted`; a rejection shows its message under the input and keeps the previous results. `minChars` holds the first call back, `allowCustom: true` accepts the typed text when nothing matches.

```typescript
const city = await reader.readSearch('City:', async (query) => {
    const hits = await context.http.get<{ id: string; name: string }[]>(`https://api.example.com/cities?q=${encodeURIComponent(query)}`);
    return hits.map((c) => ({ label: c.name, value: c.id }));
}, { minChars: 2, placeholder: 'start typing' });
if (city === null) return writer.writeWarning('Cancelled');

const notes = await reader.readText('Notes:', { maxLines: 6, validate: (v) => (v.trim() ? null : 'Write something') });
```

- Several related values: one `readForm` instead of a run of prompts (`kind` per field, `required`, `validate(value, values)`, `when(values)` to show a field only for some answers); it resolves the record or `null`. Ask it only for what the command line did not give: build the `fields` from the missing arguments. A sequence where each answer decides the next question is `readSteps` (Esc goes back a step).

```typescript
const values = await reader.readForm('New user', [
    ...(name ? [] : [{ name: 'name', label: 'Name', kind: 'text' as const, required: true }]),
    { name: 'email', label: 'Email', kind: 'text', required: true, validate: (v) => (/^\S+@\S+$/.test(String(v)) ? null : 'Enter a valid email') },
    { name: 'active', label: 'Active', kind: 'confirm', default: true },
]);
if (values === null) return writer.writeWarning('Cancelled');
```

- In tests `CliTestHarness.setReaderResponses` queues the answer for every reader method, `readText`, `readSearch`, `readForm` (queue the record) and `readSteps` included.
- `readConfirm` resolves `boolean | null`; `!confirmed` treats abort as "no".

### Recipe: a command that shows details and a log as tabs

`context.view.tabs` shows several views, one at a time. A tab draws with the same `context.view` methods a command uses; its `render` runs the first time the tab is shown, so a slow tab does not delay the others. Always `await` it. Captured output (a pipe) gets every tab under its title.

```typescript
import {
    CliProcessCommand,
    ICliCommandProcessor,
    ICliExecutionContext,
} from '@qodalis/cli-core';

export class CliStatusCommandProcessor implements ICliCommandProcessor {
    command = 'status';
    description = 'Show a service as tabs';

    async processCommand(_: CliProcessCommand, context: ICliExecutionContext): Promise<void> {
        const logs = ['12:00:01 started', '12:00:05 ready'];
        // ←/→ or Tab switch, 1–9 jump, ↑/↓ scroll, q closes and leaves the shown tab in the scrollback
        const shown = await context.view.tabs(
            [
                {
                    title: 'Overview',
                    render: (view) => view.keyValue({ Status: { text: 'running', status: 'running' }, Mode: 'worker' }),
                },
                {
                    title: 'Logs',
                    badge: String(logs.length),
                    render: (_view, writer) => logs.forEach((line) => writer.writeln(line)),
                },
            ],
            { title: 'status' },
        );
        if (shown === null) context.writer.writeWarning('Cancelled');
    }
}
```

A form groups its fields as tabs with `section` (`{ name: 'email', section: 'Account', label: 'Email', kind: 'text' }`): Ctrl+← / Ctrl+→ switch section, submit checks every section and marks the ones with an error with `!`.
