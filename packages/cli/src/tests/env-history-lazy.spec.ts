import { CliEnvironment, ICliEnvironment_TOKEN } from '../lib/services/cli-environment';
import { expandEnvironmentVars } from '../lib/executor/cli-script-executor';
import { CliEnvCommandProcessor, CliExportCommandProcessor, CliUnsetCommandProcessor, envChunks } from '../lib/processors/cli-env-command-processor';
import { CliHistoryCommandProcessor, historyChunks } from '../lib/processors/system/cli-history-command-processor';

function fakeContext(extra: Record<string, any> = {}) {
    const errors: string[] = [];
    const exits: number[] = [];
    const context: any = {
        signal: { aborted: false },
        spinner: { hide: () => {} },
        services: { get: () => undefined, getRequired: () => undefined },
        writer: { writeError: (t: string) => errors.push(t), writeln: () => {}, writeInfo: () => {}, wrapInColor: (t: string) => t },
        process: { exit: (code: number) => exits.push(code), output: () => {} },
        ...extra,
    };
    return { context, errors, exits };
}

describe('saved variables at the first prompt', () => {
    it('$VAR of a saved variable expands before any env command ran (no body chunk requested)', async () => {
        const load = spyOn(envChunks, 'body').and.callThrough();
        const env = new CliEnvironment();
        const state = {
            getState: () => ({ profiles: { '': { vars: { GREETING: 'hello' }, unset: [] } }, global: {} }),
            subscribe: () => undefined,
            update: async () => undefined,
        };
        const { context } = fakeContext({
            state,
            services: { get: (t: any) => (t === ICliEnvironment_TOKEN ? env : undefined), getRequired: () => env },
        });
        await new CliExportCommandProcessor().initialize(context);
        expect(expandEnvironmentVars('echo $GREETING', context)).toBe('echo hello');
        expect(load).not.toHaveBeenCalled();
    });
});

describe('history and env commands load their code on first run', () => {
    const originalHistory = historyChunks.body;
    const originalEnv = envChunks.body;
    afterEach(() => {
        historyChunks.body = originalHistory;
        envChunks.body = originalEnv;
    });

    it('creating the processors and reading their metadata requests no chunk', () => {
        const history = jasmine.createSpy('history').and.callFake(originalHistory);
        const body = jasmine.createSpy('env').and.callFake(originalEnv);
        historyChunks.body = history as any;
        envChunks.body = body as any;
        const h = new CliHistoryCommandProcessor();
        const e = [new CliExportCommandProcessor(), new CliUnsetCommandProcessor(), new CliEnvCommandProcessor()];
        expect(h.processors!.map((p) => p.command)).toEqual(['list', 'clear', 'search']);
        expect(e.map((p) => p.command)).toEqual(['export', 'unset', 'env']);
        expect(history).not.toHaveBeenCalled();
        expect(body).not.toHaveBeenCalled();
    });

    it('history: the chunk loads on the first run only', async () => {
        const load = jasmine.createSpy('history').and.callFake(originalHistory);
        historyChunks.body = load as any;
        const info: string[] = [];
        const { context } = fakeContext({
            services: { getRequired: () => ({ getHistory: () => [] }) },
            writer: { writeInfo: (t: string) => info.push(t), writeln: () => {}, wrapInColor: (t: string) => t },
        });
        const processor = new CliHistoryCommandProcessor();
        await processor.processCommand({ command: 'history' } as any, context);
        await processor.processCommand({ command: 'history' } as any, context);
        expect(load).toHaveBeenCalledTimes(1);
        expect(info).toEqual(['📜 No command history yet', '📜 No command history yet']);
    });

    it('history: a chunk that fails gives the error line and exit code 1; a retry with a working chunk succeeds', async () => {
        historyChunks.body = (() => Promise.reject(new Error('offline'))) as any;
        const processor = new CliHistoryCommandProcessor();
        const failed = fakeContext();
        await processor.processCommand({ command: 'history' } as any, failed.context);
        expect(failed.errors[0]).toContain('offline');
        expect(failed.exits).toEqual([1]);

        historyChunks.body = originalHistory;
        const info: string[] = [];
        const { context, exits } = fakeContext({
            services: { getRequired: () => ({ getHistory: () => [] }) },
            writer: { writeInfo: (t: string) => info.push(t), writeln: () => {}, wrapInColor: (t: string) => t },
        });
        await processor.processCommand({ command: 'history' } as any, context);
        expect(exits).toEqual([]);
        expect(info).toEqual(['📜 No command history yet']);
    });

    it('env: a chunk that fails gives the error line and exit code 1; a retry works', async () => {
        envChunks.body = (() => Promise.reject(new Error('offline'))) as any;
        const processor = new CliEnvCommandProcessor();
        const failed = fakeContext();
        await processor.processCommand({ command: 'env', value: '' } as any, failed.context);
        expect(failed.errors[0]).toContain('offline');
        expect(failed.exits).toEqual([1]);

        envChunks.body = originalEnv;
        const env = new CliEnvironment();
        env.set('A', '1', 'session');
        const out: string[] = [];
        const { context, exits } = fakeContext({
            services: { getRequired: () => env },
            writer: { writeln: (t: string) => out.push(t), wrapInColor: (t: string) => t },
        });
        await processor.processCommand({ command: 'env', value: '', args: {} } as any, context);
        expect(exits).toEqual([]);
        expect(out.join('\n')).toContain('A=1');
    });

    it('Ctrl+C during the load reports nothing', async () => {
        envChunks.body = (() => Promise.reject(new Error('offline'))) as any;
        const { context, errors, exits } = fakeContext({ signal: { aborted: true } });
        await new CliExportCommandProcessor().processCommand({ command: 'export', value: '', args: {} } as any, context);
        expect(errors).toEqual([]);
        expect(exits).toEqual([]);
    });
});
