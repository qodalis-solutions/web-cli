import { isLazyCommand } from '@qodalis/cli-core';
import { CliTestHarness } from '@qodalis/cli-testing';
import { textModule } from '../lib/module';

const COMMANDS = ['diff', 'json', 'lorem', 'random', 'seq', 'string', 'yes'];

describe('textModule', () => {
    let harness: CliTestHarness;

    beforeEach(() => {
        harness = new CliTestHarness();
        harness.registerProcessors(textModule.processors ?? []);
    });

    it('is named after the package', () => {
        expect(textModule.name).toBe('@qodalis/cli-text');
    });

    it('offers exactly the text commands', () => {
        const names = (textModule.processors ?? []).map((p) => p.command).sort();
        expect(names).toEqual(COMMANDS);
    });

    it('registers every command as a stub that loads on first use', () => {
        for (const processor of textModule.processors ?? []) {
            expect(isLazyCommand(processor)).withContext(processor.command).toBeTrue();
        }
    });

    it('keeps the `str` alias of the string command', () => {
        expect(harness.registry.findProcessor('str', [])?.command).toBe('string');
    });

    it('carries the translations of the string command description', () => {
        expect(textModule.translations?.['es']?.['cli.string.description']).toBeTruthy();
    });

    it('string runs', async () => {
        const result = await harness.execute('string upper hello');
        expect(result.stderr).toEqual([]);
        expect(result.output).toContain('HELLO');
    });

    it('json runs', async () => {
        const result = await harness.execute(`json minify '{ "a b": [1, 2] }'`);
        expect(result.output).toBe('{"a b":[1,2]}');
        const unquoted = await harness.execute('json minify {"a":1}');
        expect(unquoted.output).toBe('{"a":1}');
    });

    it('json format pretty-prints', async () => {
        const result = await harness.execute('json format {"a":1}');
        expect(result.output).toContain('"a": 1');
    });

    it('diff runs', async () => {
        const result = await harness.execute('diff --a "v1.2.0" --b "v1.2.0"');
        expect(result.stderr).toEqual([]);
        expect(result.output).toContain('No differences found');
    });

    it('lorem runs', async () => {
        const result = await harness.execute('lorem words --count=3');
        expect(result.stderr).toEqual([]);
        expect(result.output.trim().split(/\s+/).length).toBe(3);
    });

    it('random runs', async () => {
        const result = await harness.execute('random number --min=7 --max=7');
        expect(result.stderr).toEqual([]);
        expect(result.output).toContain('7');
    });

    it('seq reads quoted numbers', async () => {
        expect((await harness.execute('seq "1" 3')).output).toBe('1\n2\n3');
        expect((await harness.execute('seq 2')).output).toBe('1\n2');
    });

    it('seq counts from 1 to the end', async () => {
        const result = await harness.execute('seq 3');
        expect(result.output).toContain('1');
        expect(result.output).toContain('2');
        expect(result.output).toContain('3');
    });

    it('yes repeats a quoted text without its quotes', async () => {
        const result = await harness.execute('yes "a b" --count=2');
        expect(result.stdout).toEqual(['a b', 'a b']);
    });

    it('replaces the stubs with the real commands after the first use', async () => {
        await harness.execute('seq 2');
        for (const name of COMMANDS) {
            const processor = harness.registry.findProcessor(name, []);
            expect(processor).withContext(name).toBeDefined();
            expect(isLazyCommand(processor!)).withContext(name).toBeFalse();
        }
    });
});
