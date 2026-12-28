import { CliProcessCommand, ICliCommandParameterDescriptor, ICliCommandProcessor, ICliExecutionContext } from '@qodalis/cli-core';
import { CliTestHarness } from '@qodalis/cli-testing';
import { CliHelpCommandProcessor } from '../lib/processors/system/cli-help-command-processor';

function inspector(parameters: ICliCommandParameterDescriptor[] = []): ICliCommandProcessor {
    return {
        command: 'inspect',
        description: 'Returns what it got',
        acceptsRawInput: true,
        parameters,
        async processCommand(c: CliProcessCommand, ctx: ICliExecutionContext) {
            ctx.process.output({ args: c.args, raw: c.rawArgs, positionals: c.positionals });
        },
    };
}

const param = (name: string, type: string, aliases?: string[]): ICliCommandParameterDescriptor => ({
    name,
    type,
    aliases,
    description: name,
    required: false,
});

describe('option values are not coerced when the descriptor says string', () => {
    let harness: CliTestHarness;
    beforeEach(() => {
        harness = new CliTestHarness();
        harness.registerProcessor(inspector([param('cursor', 'string', ['c']), param('n', 'number'), param('on', 'boolean'), param('tag', 'array')]));
    });

    it('a string option keeps its text in every form: --x=v, --x v, -c v, -cv', async () => {
        for (const line of ['inspect --cursor=0042', 'inspect --cursor 0042', 'inspect -c 0042', 'inspect -c0042', 'inspect --cursor "0042"']) {
            const result = await harness.execute(line);
            expect(result.data.args.cursor).withContext(line).toBe('0042');
            expect(result.data.args.c).withContext(line).toBe('0042');
        }
    });

    it('a string option keeps a 20-digit number and "true" as text', async () => {
        const big = (await harness.execute('inspect --cursor 18446744073709551615')).data;
        expect(big.args.cursor).toBe('18446744073709551615');
        expect((await harness.execute('inspect --cursor true')).data.args.cursor).toBe('true');
        expect((await harness.execute('inspect --cursor 1e3')).data.args.cursor).toBe('1e3');
    });

    it('a bare string flag is still true, as before', async () => {
        expect((await harness.execute('inspect --cursor')).data.args.cursor).toBe(true);
    });

    it('number and boolean descriptors convert as they always did', async () => {
        const result = await harness.execute('inspect --n 42 --on yes');
        expect(result.data.args.n).toBe(42);
        expect(result.data.args.on).toBeTrue();
    });

    it('an undeclared option keeps the conversion it always had; the exact text is in rawArgs', async () => {
        const result = await harness.execute('inspect --other=007 --flag=true --big=12345678901234567890 --dec=1.50');
        expect(result.data.args.other).toBe(7);
        expect(result.data.args.flag).toBeTrue();
        expect(result.data.args.big).toBe(Number('12345678901234567890'));
        expect(result.data.args.dec).toBe(1.5);
        expect(result.data.raw.other).toBe('007');
        expect(result.data.raw.big).toBe('12345678901234567890');
        expect(result.data.raw.dec).toBe('1.50');
    });

    it('rawArgs has the text of every value by name and alias; repeated options give a list; a bare flag has none', async () => {
        const result = await harness.execute('inspect -c 0042 --tag a --tag=b --n 5 --bare="two words"');
        expect(result.data.raw.cursor).toBe('0042');
        expect(result.data.raw.c).toBe('0042');
        expect(result.data.raw.tag).toEqual(['a', 'b']);
        expect(result.data.raw.n).toBe('5');
        expect(result.data.raw.bare).toBe('two words');
        const bare = await harness.execute('inspect --flag');
        expect(bare.data.raw.flag).toBeUndefined();
        expect(bare.data.args.flag).toBeTrue();
    });

    it('quoted values lose their quotes in the raw text and keep spaces', async () => {
        const result = await harness.execute(`inspect --cursor "a b" --other='it is'`);
        expect(result.data.args.cursor).toBe('a b');
        expect(result.data.raw.other).toBe('it is');
    });
});

describe('describe() and help --json', () => {
    let harness: CliTestHarness;

    const tree = (): ICliCommandProcessor => ({
        command: 'data',
        aliases: ['d'],
        description: 'Data things',
        longDescription: 'Longer text about data things.',
        examples: ['data list --json'],
        supportsJsonOutput: true,
        metadata: { module: '@acme/cli-data' },
        version: '2.3.4',
        acceptsRawInput: true,
        parameters: [
            { name: 'source', aliases: ['s'], type: 'string', required: true, description: 'The source', allowedValues: ['a', 'b'], examples: ['a'] },
            { name: 'tag', type: 'array', required: false, description: 'Tags' },
            { name: 'multi', type: 'string', repeatable: true, required: false, description: 'Many', defaultValue: 'x' },
        ],
        processors: [
            {
                command: 'list',
                description: 'List',
                async processCommand() {},
                processors: [{ command: 'deep', description: 'Deeper', async processCommand() {} }],
            },
            { command: 'secret', description: 'Hidden', metadata: { hidden: true }, async processCommand() {} },
        ],
        async processCommand() {},
    });

    beforeEach(() => {
        harness = new CliTestHarness();
        harness.registerProcessor(tree());
        harness.registerProcessor(new CliHelpCommandProcessor());
    });

    it('describes every command and sub-command with its parameters, as plain JSON', () => {
        const all = harness.registry.describe();
        const data = all.find((c) => c.name === 'data')!;
        expect(data).toEqual(
            jasmine.objectContaining({
                name: 'data',
                path: ['data'],
                aliases: ['d'],
                description: 'Data things',
                longDescription: 'Longer text about data things.',
                module: '@acme/cli-data',
                version: '2.3.4',
                acceptsValue: true,
                examples: ['data list --json'],
                structuredOutput: true,
            }),
        );
        const param = (name: string) => data.parameters.find((p) => p.name === name)!;
        // Options are listed by name, whatever the order they were declared in
        expect(data.parameters.map((p) => p.name)).toEqual(['multi', 'source', 'tag']);
        expect(param('source')).toEqual({ name: 'source', aliases: ['s'], type: 'string', required: true, description: 'The source', allowedValues: ['a', 'b'], examples: ['a'], repeatable: false });
        expect(param('tag').repeatable).toBeTrue();
        expect(param('multi')).toEqual(jasmine.objectContaining({ repeatable: true, default: 'x' }));
        expect(data.commands.map((c) => c.name)).toEqual(['list']);
        expect(data.commands[0].path).toEqual(['data', 'list']);
        expect(data.commands[0].module).toBe('@acme/cli-data');
        expect(data.commands[0].commands[0].path).toEqual(['data', 'list', 'deep']);
        expect(data.commands[0].structuredOutput).toBeFalse();
        expect(JSON.parse(JSON.stringify(all))).toEqual(all);
    });

    it('hidden commands only on request; one command by its words or an alias', () => {
        expect(harness.registry.describe({ includeHidden: true }).find((c) => c.name === 'data')!.commands.map((c) => c.name)).toEqual(['list', 'secret']);
        const one = harness.registry.describe({ command: 'd list deep' });
        expect(one.length).toBe(1);
        expect(one[0].path).toEqual(['data', 'list', 'deep']);
        expect(harness.registry.describe({ command: 'nope' })).toEqual([]);
    });

    it('help --json prints only the whole tree as one JSON line, and returns it', async () => {
        const result = await harness.execute('help --json');
        expect(result.stdout.length).toBe(1);
        const parsed = JSON.parse(result.stdout[0]);
        expect(parsed.find((c: any) => c.name === 'data').commands[0].name).toBe('list');
        expect(result.data).toEqual(parsed);
        expect(result.exitCode).toBe(0);
        expect(result.stderr).toEqual([]);
    });

    it('help <command> --json prints one command; an unknown one fails as JSON', async () => {
        const one = await harness.execute('help data list --json');
        expect(JSON.parse(one.stdout[0]).path).toEqual(['data', 'list']);
        const missing = await harness.execute('help nope --json');
        expect(JSON.parse(missing.stdout[0])).toEqual({ success: false, error: 'Unknown command: nope', errorCode: 'not_found' });
        expect(missing.exitCode).toBe(1);
        const viaRun = await harness.run('help data --json');
        expect((viaRun.data as any).name).toBe('data');
        expect(viaRun.output).toContain('"name":"data"');
    });

    it('plain help is unchanged', async () => {
        const result = await harness.execute('help data');
        expect(result.output).not.toContain('"name"');
    });
});

describe('repeatable options in rawArgs (N3)', () => {
    it('a repeatable option given once is a one-element list in rawArgs, as in the object form', async () => {
        const harness = new CliTestHarness();
        harness.registerProcessor(inspector([{ name: 'tag', type: 'string', repeatable: true, description: 't', required: false }, param('one', 'string')]));
        expect((await harness.execute('inspect --tag a')).data.raw.tag).toEqual(['a']);
        expect((await harness.execute('inspect --tag a --tag b')).data.raw.tag).toEqual(['a', 'b']);
        expect((await harness.execute('inspect --one a')).data.raw.one).toBe('a');
        expect(((await harness.run({ command: 'inspect', options: { tag: 'a' } })).data as any).raw.tag).toEqual(['a']);
    });
});
