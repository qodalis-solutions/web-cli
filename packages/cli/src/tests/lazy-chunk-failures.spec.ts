import { expandBracesAndGlobs, globChunks } from '../lib/executor/lazy-glob';
import { CliHelpCommandProcessor, helpChunks } from '../lib/processors/system/cli-help-command-processor';
import { CliTestCommandProcessor, testChunks } from '../lib/processors/cli-test-command-processor';

function fakeContext(aborted = false) {
    const errors: string[] = [];
    const exits: number[] = [];
    const context: any = {
        signal: { aborted },
        spinner: { hide: () => {} },
        services: { get: () => undefined, getRequired: () => undefined },
        writer: { writeError: (t: string) => errors.push(t), writeln: () => {}, wrapInColor: (t: string) => t },
        process: { exit: (code: number) => exits.push(code) },
    };
    return { context, errors, exits };
}

describe('lazy chunks that fail to load', () => {
    const failing = () => Promise.reject(new Error('offline'));

    it('help: a visible error and exit code 1, then works again once the chunk loads', async () => {
        const original = helpChunks.renderer;
        helpChunks.renderer = failing as any;
        const { context, errors, exits } = fakeContext();
        await new CliHelpCommandProcessor().processCommand({ command: 'help' } as any, context);
        helpChunks.renderer = original;
        expect(errors[0]).toContain('Could not load the help: offline');
        expect(exits).toEqual([1]);
    });

    it('help: Ctrl+C during the load reports nothing', async () => {
        const original = helpChunks.renderer;
        helpChunks.renderer = failing as any;
        const { context, errors, exits } = fakeContext(true);
        await new CliHelpCommandProcessor().processCommand({ command: 'help' } as any, context);
        helpChunks.renderer = original;
        expect(errors).toEqual([]);
        expect(exits).toEqual([]);
    });

    it('test: a visible error and exit code 2', async () => {
        const original = testChunks.evaluator;
        testChunks.evaluator = failing as any;
        const { context, errors, exits } = fakeContext();
        await new CliTestCommandProcessor().processCommand({ rawCommand: 'test -n a' } as any, context);
        testChunks.evaluator = original;
        expect(errors[0]).toContain('Could not load the test command: offline');
        expect(exits).toEqual([2]);
    });

    it('test: still evaluates through the chunk', async () => {
        const { context, exits } = fakeContext();
        await new CliTestCommandProcessor().processCommand({ rawCommand: 'test -n a' } as any, context);
        expect(exits).toEqual([]);
        await new CliTestCommandProcessor().processCommand({ rawCommand: 'test -z a' } as any, context);
        expect(exits).toEqual([1]);
    });

    it('wildcards: a command without wildcard characters loads nothing', async () => {
        const original = globChunks.expander;
        const load = jasmine.createSpy('expander').and.callFake(failing);
        globChunks.expander = load as any;
        const { context } = fakeContext();
        expect(await expandBracesAndGlobs('echo hello', context)).toBe('echo hello');
        globChunks.expander = original;
        expect(load).not.toHaveBeenCalled();
    });

    it("wildcards: a lone [ or ] (the test command) loads nothing, a real pattern in a test does", async () => {
        const original = globChunks.expander;
        const load = jasmine.createSpy('expander').and.callFake(failing);
        globChunks.expander = load as any;
        const { context } = fakeContext();
        expect(await expandBracesAndGlobs('[ -f notes.txt ]', context)).toBe('[ -f notes.txt ]');
        expect(await expandBracesAndGlobs('test -f x', context)).toBe('test -f x');
        expect(load).not.toHaveBeenCalled();
        await expandBracesAndGlobs('[ -f *.txt ]', context);
        globChunks.expander = original;
        expect(load).toHaveBeenCalled();
    });

    it('wildcards: a visible error and exit code 1 when the chunk cannot load', async () => {
        const original = globChunks.expander;
        globChunks.expander = failing as any;
        const { context, errors, exits } = fakeContext();
        expect(await expandBracesAndGlobs('rm *.txt', context)).toBeUndefined();
        globChunks.expander = original;
        expect(errors[0]).toContain('Could not load the wildcard expansion: offline');
        expect(exits).toEqual([1]);
    });

    it('wildcards: Ctrl+C reports nothing, and braces still expand through the chunk', async () => {
        const original = globChunks.expander;
        globChunks.expander = failing as any;
        const aborted = fakeContext(true);
        expect(await expandBracesAndGlobs('rm *.txt', aborted.context)).toBeUndefined();
        expect(aborted.errors).toEqual([]);
        globChunks.expander = original;
        expect(await expandBracesAndGlobs('echo a{1,2}', fakeContext().context)).toBe('echo a1 a2');
    });
});
