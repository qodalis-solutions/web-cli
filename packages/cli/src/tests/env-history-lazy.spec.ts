import { CliEnvironment, ICliEnvironment_TOKEN } from '../lib/services/cli-environment';
import { expandEnvironmentVars } from '../lib/executor/cli-script-executor';
import { CliEnvCommandProcessor, CliExportCommandProcessor, CliUnsetCommandProcessor, envChunks } from '../lib/processors/cli-env-command-processor';
import { CliProcessorsRegistry_TOKEN } from '../lib/tokens';
import { CliHelpCommandProcessor } from '../lib/processors/system/cli-help-command-processor';
import { CliHistoryCommandProcessor, historyChunks } from '../lib/processors/system/cli-history-command-processor';
import { createFakeView } from './fixtures/fake-view';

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

describe('help of the commands whose text is in a chunk', () => {
    const originalHistory = historyChunks.body;
    const originalEnv = envChunks.body;
    afterEach(() => {
        historyChunks.body = originalHistory;
        envChunks.body = originalEnv;
    });

    async function help(processor: any, word: string) {
        const lines: string[] = [];
        const exits: number[] = [];
        const registry = { processors: [processor], findProcessor: () => processor };
        const context: any = {
            view: createFakeView((t) => lines.push(t)),
            terminal: { cols: 100 },
            signal: { aborted: false },
            spinner: { hide: () => {} },
            executor: { getGlobalParameters: () => [] },
            services: {
                getRequired: (t: any) => (t === CliProcessorsRegistry_TOKEN ? registry : undefined),
                get: () => undefined,
            },
            translator: { t: (_: string, fallback: string) => fallback },
            process: { exit: (code: number) => exits.push(code) },
            writer: {
                writeln: (t = '') => lines.push(t),
                write: (t: string) => lines.push(t),
                writeError: (t: string) => lines.push(t),
                writeBox: () => {},
                wrapInColor: (t: string) => t,
            },
        };
        await new CliHelpCommandProcessor().processCommand(
            { command: `help ${word}`, args: {}, chainCommands: [], rawCommand: `help ${word}` } as any,
            context,
        );
        return { text: lines.join('\n'), exits };
    }

    it('help history with a deferred chunk prints the usage lines before Subcommands', async () => {
        let release!: () => void;
        const gate = new Promise<void>((r) => (release = r));
        historyChunks.body = (async () => {
            await gate;
            return originalHistory();
        }) as any;
        const pending = help(new CliHistoryCommandProcessor(), 'history');
        release();
        const { text, exits } = await pending;
        expect(text).toContain('history search <q>');
        expect(text.indexOf('history search <q>')).toBeLessThan(text.indexOf('Subcommands'));
        expect(exits).toEqual([]);
    });

    it('help env contains the description', async () => {
        const { text } = await help(new CliEnvCommandProcessor(), 'env');
        expect(text).toContain('printenv VAR');
    });

    it('a chunk that cannot load: help export still prints the rest and exits 0', async () => {
        envChunks.body = (() => Promise.reject(new Error('offline'))) as any;
        const processor = new CliExportCommandProcessor();
        const { text, exits } = await help(processor, 'export');
        expect(text).toContain('Set environment variables');
        expect(text).toContain('Options');
        expect(text).not.toContain('Could not load');
        expect(exits).toEqual([]);
    });

    it('a load that succeeds while the signal is aborted is dropped silently and not cached', async () => {
        const load = jasmine.createSpy('env').and.callFake(originalEnv);
        envChunks.body = load as any;
        const processor = new CliEnvCommandProcessor();
        const aborted = fakeContext({ signal: { aborted: true } });
        await processor.processCommand({ command: 'env', value: '' } as any, aborted.context);
        expect(aborted.errors).toEqual([]);
        expect(aborted.exits).toEqual([]);
        const env = new CliEnvironment();
        env.set('B', '2', 'session');
        const out: string[] = [];
        const { context } = fakeContext({
            services: { getRequired: () => env },
            writer: { writeln: (t: string) => out.push(t), wrapInColor: (t: string) => t },
        });
        await processor.processCommand({ command: 'env', value: '', args: {} } as any, context);
        expect(load).toHaveBeenCalledTimes(2);
        expect(out.join('\n')).toContain('B=2');
    });
});

describe('subclasses of the shells', () => {
    it('a method override of processCommand is called, and super.processCommand reaches the lazy body', async () => {
        const calls: string[] = [];
        class Traced extends CliHistoryCommandProcessor {
            override async processCommand(command: any, context: any): Promise<void> {
                calls.push('override');
                await super.processCommand(command, context);
            }
        }
        const info: string[] = [];
        const { context } = fakeContext({
            services: { getRequired: () => ({ getHistory: () => [] }) },
            writer: { writeInfo: (t: string) => info.push(t), writeln: () => {}, wrapInColor: (t: string) => t },
        });
        await new Traced().processCommand({ command: 'history' } as any, context);
        expect(calls).toEqual(['override']);
        expect(info).toEqual(['📜 No command history yet']);
    });
});
