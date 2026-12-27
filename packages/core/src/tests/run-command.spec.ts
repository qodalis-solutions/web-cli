import { runCommand } from '../lib/utils/run-command';

describe('runCommand: context.run, with a fallback for hosts that predate it', () => {
    it('uses the engine\'s run when there is one', async () => {
        const calls: unknown[] = [];
        const context = { run: async (c: unknown, o: unknown) => (calls.push([c, o]), { exitCode: 0, data: 1 }) } as any;
        expect(await runCommand(context, 'x --json', { interactive: false })).toEqual({ exitCode: 0, data: 1 });
        expect(calls).toEqual([['x --json', { interactive: false }]]);
    });

    it('falls back to the executor\'s capture, turning the object form into a quoted line', async () => {
        const lines: string[] = [];
        const context = { process: { exitCode: undefined }, executor: { capture: async (l: string) => (lines.push(l), 'text') } } as any;
        const result = await runCommand(context, { command: ['data-explorer', 'query'], args: ['SELECT 1', "it's"], options: { json: true, source: 'a b', tag: ['x', 'y'], off: false } });
        expect(result).toEqual({ exitCode: 0, output: 'text' });
        expect(lines[0]).toBe(`data-explorer query 'SELECT 1' "it's" --json --source 'a b' --tag x --tag y`);
    });

    it('reports a failing exit code and a throw, and an engine that cannot capture', async () => {
        const failing = { process: { exitCode: 3 }, executor: { capture: async () => 'bad' } } as any;
        expect(await runCommand(failing, 'x')).toEqual({ exitCode: 3, output: 'bad', error: { message: 'bad', code: 'failed' } });
        const throwing = { process: {}, executor: { capture: async () => { throw new TypeError('boom'); } } } as any;
        const thrown = await runCommand(throwing, 'x');
        expect(thrown.error).toEqual({ message: 'boom', code: 'failed', name: 'TypeError' });
        expect((await runCommand({ process: {}, executor: {} } as any, 'x')).exitCode).toBe(1);
    });
});
