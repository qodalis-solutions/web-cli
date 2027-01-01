import {
    type ICliCommandProcessor,
    type CliProcessCommand,
    type ICliExecutionContext,
    type CliProcessorMetadata,
    type CliSelectOption,
    DefaultLibraryAuthor,
} from '@qodalis/cli-core';

type DemoRun = (context: ICliExecutionContext) => Promise<boolean>;

const cancelled = (context: ICliExecutionContext): false => {
    context.writer.writeWarning('Input cancelled.');
    return false;
};

const WORDS = [
    'Angular', 'Astro', 'Alpine', 'Ember', 'Express', 'FastAPI', 'Fastify', 'Gatsby', 'Hono', 'Koa',
    'Laravel', 'Lit', 'Next.js', 'Nest', 'Nuxt', 'Phoenix', 'Preact', 'Qwik', 'Rails', 'React',
    'Remix', 'Solid', 'Svelte', 'Vue', 'Vite',
];

const PLACES = Array.from({ length: 42 }, (_, i) => ({
    label: `Place ${String(i + 1).padStart(2, '0')}`,
    value: `place-${i + 1}`,
    description: i % 5 === 0 ? 'A favourite' : undefined,
}));

/** One entry per control: `input-demo <name>` runs it, `input-demo all` runs every one. */
const DEMOS: { name: string; description: string; run: DemoRun }[] = [
    {
        name: 'line',
        description: 'readLine: suggestions, validate while typing, a length limit',
        run: async (context) => {
            const value = await context.reader.readLine('Framework: ', {
                placeholder: 'start typing, Tab takes the suggestion',
                suggestions: WORDS,
                validateOnType: true,
                maxLength: 12,
                validate: (v) => (v.trim().length < 2 ? 'At least two characters' : null),
            });
            if (value === null) return cancelled(context);
            context.writer.writeSuccess(`Framework: ${value}`);
            return true;
        },
    },
    {
        name: 'password',
        description: 'readPassword: Ctrl+R shows the text, validate',
        run: async (context) => {
            const value = await context.reader.readPassword('Enter a secret: ', {
                reveal: true,
                validate: (v) => (v.length < 6 ? 'At least 6 characters' : null),
            });
            if (value === null) return cancelled(context);
            context.writer.writeSuccess(`Secret received (${value.length} characters)`);
            return true;
        },
    },
    {
        name: 'confirm',
        description: 'readConfirm: Yes / No with y, n and the arrow keys',
        run: async (context) => {
            const value = await context.reader.readConfirm('Do you want to continue?', true);
            if (value === null) return cancelled(context);
            context.writer.writeInfo(`You chose: ${value ? 'Yes' : 'No'}`);
            return true;
        },
    },
    {
        name: 'select',
        description: 'readSelect: 42 searchable options with a window and Home/End/PageUp/PageDown',
        run: async (context) => {
            const value = await context.reader.readSelect('Pick a place:', PLACES, {
                searchable: true,
                default: 'place-3',
                pageSize: 7,
            });
            if (value === null) return cancelled(context);
            context.writer.writeSuccess(`Place: ${value}`);
            return true;
        },
    },
    {
        name: 'inline',
        description: 'readSelectInline: a horizontal picker',
        run: async (context) => {
            const value = await context.reader.readSelectInline('Size:', [
                { label: 'Small', value: 'sm' },
                { label: 'Medium', value: 'md' },
                { label: 'Large', value: 'lg' },
                { label: 'Extra Large', value: 'xl' },
                { label: 'XXL', value: 'xxl' },
            ]);
            if (value === null) return cancelled(context);
            context.writer.writeSuccess(`Size: ${value}`);
            return true;
        },
    },
    {
        name: 'multi',
        description: 'readMultiSelect: at least two, a to toggle all, i to invert',
        run: async (context) => {
            const value = await context.reader.readMultiSelect(
                'Select toppings (at least 2):',
                [
                    { label: 'Cheese', value: 'cheese', checked: true },
                    { label: 'Pepperoni', value: 'pepperoni' },
                    { label: 'Mushrooms', value: 'mushrooms' },
                    { label: 'Olives', value: 'olives' },
                    { label: 'Onions', value: 'onions' },
                    { label: 'Peppers', value: 'peppers' },
                    { label: 'Pineapple', value: 'pineapple', description: 'Controversial!' },
                ],
                { min: 2, pageSize: 5 },
            );
            if (value === null) return cancelled(context);
            context.writer.writeSuccess(`Toppings: ${value.join(', ')}`);
            return true;
        },
    },
    {
        name: 'number',
        description: 'readNumber: ↑/↓ change the value by 5',
        run: async (context) => {
            const value = await context.reader.readNumber('How many items?', { min: 0, max: 100, step: 5, default: 10 });
            if (value === null) return cancelled(context);
            context.writer.writeSuccess(`Count: ${value}`);
            return true;
        },
    },
    {
        name: 'slider',
        description: 'readNumber as a slider from 0 to 100',
        run: async (context) => {
            const value = await context.reader.readNumber('Volume:', { min: 0, max: 100, default: 40, step: 1, slider: true });
            if (value === null) return cancelled(context);
            context.writer.writeSuccess(`Volume: ${value}`);
            return true;
        },
    },
    {
        name: 'date',
        description: 'readDate: a month grid, limited to 2024 to 2030',
        run: async (context) => {
            const value = await context.reader.readDate('Start date:', {
                format: 'YYYY-MM-DD',
                min: '2024-01-01',
                max: '2030-12-31',
            });
            if (value === null) return cancelled(context);
            context.writer.writeSuccess(`Start date: ${value}`);
            return true;
        },
    },
    {
        name: 'file',
        description: 'readFile: the file picker',
        run: async (context) => {
            const files = await context.reader.readFile('Select a file:', { accept: '.json,.txt,.yaml', multiple: true });
            if (files === null) {
                context.writer.writeInfo('No file selected (skipped).');
                return true;
            }
            for (const file of files) {
                context.writer.writeSuccess(`File: ${file.name} (${file.size} bytes)`);
            }
            return true;
        },
    },
    {
        name: 'text',
        description: 'readText: several lines, Shift+Enter adds one',
        run: async (context) => {
            const value = await context.reader.readText('Tell us more:', {
                placeholder: 'Enter sends, Shift+Enter adds a line',
                maxLines: 4,
                submit: 'enter',
            });
            if (value === null) return cancelled(context);
            await context.view.keyValue(
                [
                    ['Lines', String(value.split('\n').length)],
                    ['Characters', String(value.length)],
                ],
                { title: 'Text' },
            );
            return true;
        },
    },
    {
        name: 'search',
        description: 'readSearch: a search over a local list that answers after 300 ms',
        run: async (context) => {
            const value = await context.reader.readSearch(
                'Find a framework:',
                async (query, signal) => {
                    await new Promise<void>((resolve) => setTimeout(resolve, 300));
                    if (signal.aborted) return [];
                    const q = query.toLowerCase();
                    return WORDS.filter((w) => w.toLowerCase().includes(q)).map(
                        (w): CliSelectOption => ({ label: w, value: w.toLowerCase() }),
                    );
                },
                { placeholder: 'type to search', minChars: 1, allowCustom: true },
            );
            if (value === null) return cancelled(context);
            context.writer.writeSuccess(`Found: ${value}`);
            return true;
        },
    },
    {
        name: 'form',
        description: 'readForm: several fields in one form, with a conditional field and validation',
        run: async (context) => {
            const value = await context.reader.readForm(
                'New user',
                [
                    { name: 'name', section: 'Account', label: 'Name', kind: 'text', required: true, help: 'The sign-in name', placeholder: 'ada' },
                    { name: 'email', section: 'Account', label: 'Email', kind: 'text', required: true, validate: (v) => (String(v).includes('@') ? null : 'Must be a valid email') },
                    { name: 'role', section: 'Access', label: 'Role', kind: 'select', default: 'user', options: [{ label: 'User', value: 'user' }, { label: 'Admin', value: 'admin' }] },
                    { name: 'age', section: 'Account', label: 'Age', kind: 'number', min: 18, max: 120 },
                    { name: 'since', section: 'Account', label: 'Since', kind: 'date', min: '2020-01-01' },
                    { name: 'groups', section: 'Access', label: 'Groups', kind: 'multiselect', options: [{ label: 'Finance', value: 'finance' }, { label: 'IT', value: 'it' }, { label: 'HR', value: 'hr' }] },
                    { name: 'password', section: 'Access', label: 'Password', kind: 'password', when: (values) => values['role'] === 'admin', required: true },
                    { name: 'notes', section: 'Notes', label: 'Notes', kind: 'textarea' },
                    { name: 'active', section: 'Notes', label: 'Active', kind: 'confirm', default: true },
                ],
                { submitLabel: 'Create' },
            );
            if (value === null) return cancelled(context);
            await context.view.keyValue(
                Object.entries(value).map(([k, v]): [string, string] => [k, k === 'password' ? '••••' : JSON.stringify(v)]),
                { title: 'Form' },
            );
            return true;
        },
    },
    {
        name: 'tabs',
        description: 'context.view.tabs: key/values, a 40-row table and a tab that loads for 600 ms',
        run: async (context) => {
            const shown = await context.view.tabs(
                [
                    {
                        title: 'Overview',
                        render: (view) =>
                            view.keyValue([
                                ['Status', { text: 'running', status: 'running' }],
                                ['Mode', 'worker'],
                                ['Uptime', '3h 12m'],
                            ]),
                    },
                    {
                        title: 'Rows',
                        badge: '40',
                        render: (view) =>
                            view.table(
                                ['#', 'Name', 'State'],
                                Array.from({ length: 40 }, (_, i): (string | number)[] => [i + 1, `Item ${i + 1}`, i % 3 === 0 ? 'idle' : 'busy']),
                            ),
                    },
                    {
                        title: 'Slow',
                        render: async (view) => {
                            await new Promise((resolve) => setTimeout(resolve, 600));
                            await view.list(['Loaded after 600 ms', 'The other tabs stayed usable']);
                        },
                    },
                ],
                { title: 'input-demo · tabs' },
            );
            if (shown === null) return cancelled(context);
            return true;
        },
    },
    {
        name: 'steps',
        description: 'readSteps: a short wizard; Esc goes back one step',
        run: async (context) => {
            const value = await context.reader.readSteps([
                { name: 'project', title: 'Name the project', ask: (r, v) => r.readLine('Project: ', { default: String(v['project'] ?? '') || undefined }) },
                {
                    name: 'kind',
                    title: 'Pick a kind',
                    ask: (r) => r.readSelect('Kind:', [{ label: 'Web', value: 'web' }, { label: 'Server', value: 'server' }]),
                },
                { name: 'platforms', title: 'Server platforms', when: (v) => v['kind'] === 'server', ask: (r) => r.readMultiSelect('Platforms:', [{ label: 'Node', value: 'node', checked: true }, { label: 'Python', value: 'python' }, { label: '.NET', value: 'dotnet' }]) },
                { name: 'go', title: 'Confirm', ask: (r) => r.readConfirm('Create it?', true) },
            ]);
            if (value === null) return cancelled(context);
            await context.view.keyValue(
                Object.entries(value).map(([k, v]): [string, string] => [k, JSON.stringify(v)]),
                { title: 'Steps' },
            );
            return true;
        },
    },
];

class CliInputDemoSubProcessor implements ICliCommandProcessor {
    author = DefaultLibraryAuthor;
    processors: ICliCommandProcessor[] = [];
    command: string;
    description: string;
    private readonly run: DemoRun;

    constructor(command: string, description: string, run: DemoRun) {
        this.command = command;
        this.description = description;
        this.run = run;
    }

    async processCommand(_command: CliProcessCommand, context: ICliExecutionContext): Promise<void> {
        await this.run(context);
    }
}

export class CliInputDemoCommandProcessor implements ICliCommandProcessor {
    command = 'input-demo';
    description = 'Demonstrates all interactive input reader capabilities';
    author = DefaultLibraryAuthor;
    metadata?: CliProcessorMetadata = {
        icon: '📝',
    };

    processors: ICliCommandProcessor[] = [
        ...DEMOS.map((d) => new CliInputDemoSubProcessor(d.name, d.description, d.run)),
        new CliInputDemoSubProcessor('all', 'Every control, one after the other', async (context) => {
            for (const demo of DEMOS) {
                context.writer.writeln();
                if (!(await demo.run(context))) return false;
            }
            context.writer.writeSuccess('All input methods working correctly!');
            return true;
        }),
    ];

    async processCommand(
        _command: CliProcessCommand,
        context: ICliExecutionContext,
    ): Promise<void> {
        const { writer } = context;
        writer.writeln('Usage: input-demo <control>');
        writer.writeln();
        await context.view.table(
            ['Control', 'Shows'],
            this.processors.map((p) => [p.command, p.description ?? '']),
        );
    }

    writeDescription(context: ICliExecutionContext): void {
        context.writer.writeln(
            'Interactive demo showcasing every input control, one sub-command each: line, password, confirm, select, inline, multi, number, slider, date, file, text, search, form, tabs, steps; "all" runs them one after the other.',
        );
    }
}
