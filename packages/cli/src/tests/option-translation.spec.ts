import { ICliCommandProcessor } from '@qodalis/cli-core';
import { CliTestHarness } from '@qodalis/cli-testing';
import { CliHelpCommandProcessor } from '../lib/processors/system/cli-help-command-processor';

const sample = (): ICliCommandProcessor => ({
    command: 'tool',
    description: 'Does the thing',
    longDescription: 'A longer text about the thing.',
    examples: ['tool run --mode fast', 'tool run --mode slow'],
    metadata: { module: 'sample' },
    parameters: [
        { name: 'level', type: 'string', required: false, description: 'How deep to go', allowedValues: ['low', 'high'], examples: ['low'] },
        { name: 'keyed', type: 'string', required: false, description: 'Has an explicit key', descriptionKey: 'my.explicit' },
        { name: 'plain', type: 'string', required: false, description: 'Never translated' },
    ],
    processors: [
        {
            command: 'run',
            description: 'Runs it',
            parameters: [{ name: 'mode', type: 'string', required: true, description: 'Speed of the run', allowedValues: ['fast', 'slow'] }],
            async processCommand(_c, ctx) {
                ctx.process.output('ran');
            },
        },
    ],
    async processCommand() {},
});

const DE: Record<string, string> = {
    'cli.tool.description': 'Macht das Ding',
    'cli.tool.long_description': 'Ein längerer Text über das Ding.',
    'cli.tool.examples.0': 'tool run --mode fast  # schnell',
    'cli.tool.options.level.description': 'Wie tief',
    'cli.tool.options.level.choices.low': 'niedrig',
    'cli.tool.options.level.examples.0': 'niedrig',
    'my.explicit': 'Hat einen eigenen Schlüssel',
    'cli.tool.run.description': 'Führt es aus',
    'cli.tool.options.mode.description': 'Geschwindigkeit des Laufs',
    'cli.tool.run.options.mode.choices.fast': 'schnell',
    'cli.validation.missing_required': 'Pflichtparameter fehlen: {names}',
    'cli.run.aborted': 'Der Befehl wurde abgebrochen.',
    'cli.run.timeout': 'Der Befehl wurde nicht in {ms} ms fertig.',
    'cli.run.prompt': 'Der Befehl stellte eine Frage ({method}).',
};

describe('translated options, sub-commands, long descriptions, examples and choices', () => {
    let harness: CliTestHarness;
    beforeEach(() => {
        harness = new CliTestHarness();
        harness.registerProcessors([new CliHelpCommandProcessor(), sample()]);
    });

    it('English (no pack) shows the literal text', async () => {
        const out = (await harness.execute('help tool')).output;
        for (const text of ['Does the thing', 'A longer text about the thing.', 'tool run --mode fast', 'How deep to go', 'Has an explicit key', 'Runs it']) {
            expect(out).toContain(text);
        }
    });

    it('help <command> in another language: description, long description, examples, options, choices, sub-commands', async () => {
        harness.translator.addTranslations('de', DE);
        harness.translator.setLocale('de');
        const out = (await harness.execute('help tool')).output;
        for (const text of ['Macht das Ding', 'Ein längerer Text über das Ding.', '# schnell', 'Wie tief', 'low (niedrig)', 'niedrig', 'Hat einen eigenen Schlüssel', 'Führt es aus']) {
            expect(out).withContext(text).toContain(text);
        }
        // identifiers stay, and what has no translation keeps its English text
        expect(out).toContain('--level');
        expect(out).toContain('Never translated');
        expect(out).not.toContain('How deep to go');
        const sub = (await harness.execute('help tool run')).output;
        expect(sub).toContain('Geschwindigkeit des Laufs');
        expect(sub).toContain('fast (schnell)');
        expect(sub).toContain('slow');
    });

    it('the validation message for a missing option is translated', async () => {
        harness.translator.addTranslations('de', DE);
        harness.translator.setLocale('de');
        const result = await harness.execute('tool run');
        expect(result.stderr.join('\n')).toContain('Pflichtparameter fehlen: --mode');
    });

    describe('describe() and help --json', () => {
        beforeEach(() => {
            harness.translator.addTranslations('de', DE);
            harness.translator.setLocale('de');
        });

        it('returns the current language by default, English with locale en, and never translates identifiers', () => {
            const tool = harness.registry.describe().find((c) => c.name === 'tool')!;
            expect(tool.description).toBe('Macht das Ding');
            expect(tool.longDescription).toBe('Ein längerer Text über das Ding.');
            expect(tool.examples![0]).toBe('tool run --mode fast  # schnell');
            expect(tool.examples![1]).toBe('tool run --mode slow');
            // Options are listed by name, not in the order they were declared
            const option = (list: { name: string }[], name: string) => list.find((p) => p.name === name) as any;
            expect(option(tool.parameters, 'level')).toEqual(jasmine.objectContaining({ name: 'level', description: 'Wie tief', allowedValues: ['low', 'high'], allowedValueLabels: { low: 'niedrig' } }));
            expect(option(tool.parameters, 'level').examples).toEqual(['niedrig']);
            expect(tool.parameters.map((p) => p.name)).toEqual(['keyed', 'level', 'plain']);
            expect(tool.parameters[tool.parameters.length - 1].description).toBe('Never translated');
            expect(tool.commands[0].description).toBe('Führt es aus');
            expect(tool.commands[0].parameters[0].description).toBe('Geschwindigkeit des Laufs');
            const en = harness.registry.describe({ locale: 'en' }).find((c) => c.name === 'tool')!;
            expect(en.description).toBe('Does the thing');
            expect(en.longDescription).toBe('A longer text about the thing.');
            expect(en.examples).toEqual(['tool run --mode fast', 'tool run --mode slow']);
            expect(option(en.parameters, 'level').description).toBe('How deep to go');
            expect(option(en.parameters, 'level').allowedValueLabels).toBeUndefined();
            expect(en.commands[0].name).toBe('run');
            expect(harness.translator.getLocale()).toBe('de');
        });

        it('help --json follows the current language', async () => {
            const result = await harness.execute('help tool --json');
            expect(JSON.parse(result.stdout[0]).description).toBe('Macht das Ding');
            harness.translator.setLocale('en');
            expect(JSON.parse((await harness.execute('help tool --json')).stdout[0]).description).toBe('Does the thing');
        });
    });

    describe('run() messages', () => {
        beforeEach(() => {
            harness.translator.addTranslations('de', DE);
            harness.translator.setLocale('de');
        });

        it('aborted, timeout and prompt errors use the language pack', async () => {
            harness.registerProcessor({ command: 'hang', description: 'h', processCommand: () => new Promise<void>(() => undefined) });
            harness.registerProcessor({ command: 'ask', description: 'a', processCommand: async (_c, ctx) => void (await ctx.reader.readLine('x')) });
            const timeout = await harness.run('hang', { timeoutMs: 20 });
            expect(timeout.error?.message).toBe('Der Befehl wurde nicht in 20 ms fertig.');
            const controller = new AbortController();
            controller.abort();
            expect((await harness.run('hang', { signal: controller.signal })).error?.message).toBe('Der Befehl wurde abgebrochen.');
            expect((await harness.run('ask')).error?.message).toContain('Der Befehl stellte eine Frage (readLine).');
            expect((await harness.run('ask')).error?.code).toBe('prompt');
        });
    });
});
