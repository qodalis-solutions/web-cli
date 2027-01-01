import { Subject } from 'rxjs';
import { visibleLength } from '@qodalis/cli-core';
import { ICliCommandProcessor, ICliExecutionContext, ICliTerminalWriter, CliProcessCommand } from '@qodalis/cli-core';
import { CliCommandExecutor } from '../lib/executor';
import { CliCommandProcessorRegistry } from '../lib/registry';
import { CliExecutionProcess } from '../lib/context/cli-execution-process';
import { CliStateStoreManager_TOKEN } from '../lib/tokens';
import { viewFor } from '../lib/view/cli-output-view';

/** What a person sees: every writeln/write of the terminal's own writer. */
function terminalWriter() {
    const shown: string[] = [];
    const writer = new Proxy({} as ICliTerminalWriter, {
        get: (_t, prop) => {
            if (prop === 'writeln' || prop === 'write') return (t = '') => shown.push(t);
            if (prop === 'wrapInColor' || prop === 'wrapInBackgroundColor') return (t: string) => t;
            return () => undefined;
        },
    });
    return { writer, shown };
}

function context(writer: ICliTerminalWriter, executor: CliCommandExecutor): ICliExecutionContext {
    const store = { getState: () => ({}), initialize: async () => {}, updateState: () => {}, update: async () => {} };
    const services = {
        get: () => undefined,
        getRequired: (t: unknown) => (t === CliStateStoreManager_TOKEN ? { getProcessorStateStore: () => store } : undefined),
        getAll: () => [],
        has: () => false,
        set: () => {},
    };
    const ctx: any = {
        writer,
        services,
        executor,
        spinner: { show() {}, hide() {} },
        progressBar: { show() {}, update() {}, hide() {} },
        onAbort: new Subject<void>(),
        terminal: { cols: 80 },
        reader: {},
        translator: { t: (_k: string, d: string) => d },
        logger: { log() {}, info() {}, warn() {}, error() {}, debug() {} },
        setContextProcessor() {},
        showPrompt() {},
        clearLine() {},
        clearCurrentLine() {},
        refreshCurrentLine() {},
        get view() {
            return viewFor(this);
        },
    };
    ctx.process = new CliExecutionProcess(ctx);
    return ctx;
}

const proc = (command: string, run: (c: CliProcessCommand, x: ICliExecutionContext) => Promise<void>): ICliCommandProcessor =>
    ({ command, description: command, processCommand: run }) as ICliCommandProcessor;

describe('context.view in a command line', () => {
    let registry: CliCommandProcessorRegistry;
    let executor: CliCommandExecutor;
    let terminal: ReturnType<typeof terminalWriter>;
    let ctx: ICliExecutionContext;
    let piped: unknown;

    beforeEach(() => {
        registry = new CliCommandProcessorRegistry();
        executor = new CliCommandExecutor(registry);
        terminal = terminalWriter();
        ctx = context(terminal.writer, executor);
        registry.registerProcessor(proc('show', (_c, x) => x.view.table(['A'], [['1']])));
        registry.registerProcessor(proc('boom', (_c, x) => x.view.error('Boom happened', { detail: 'because', hint: 'try again' })));
        registry.registerProcessor(
            proc('boomexit', async (_c, x) => {
                await x.view.error('Bad thing');
                x.process.exit(1);
            }),
        );
        registry.registerProcessor(
            proc('boomfail', async (_c, x) => {
                await x.view.error('Boom', { detail: 'because', hint: 'try again' });
                x.process.exit(1);
            }),
        );
        piped = undefined;
        registry.registerProcessor(
            proc('sink', async (c) => {
                piped = c.data;
            }),
        );
    });

    it('typed at the prompt it is coloured and shown', async () => {
        await executor.executeCommand('show', ctx);
        expect(terminal.shown.join('\n')).toContain('\x1b[1mA');
    });

    it('into a pipe it passes plain text on and shows nothing', async () => {
        await executor.executeCommand('show | sink', ctx);
        expect(String(piped)).toContain('A');
        expect(String(piped)).toContain('1');
        expect(String(piped)).not.toContain('\x1b');
        expect(terminal.shown.join('\n')).not.toContain('─');
    });

    it('into a file it writes plain text and shows nothing', async () => {
        let content = '';
        const fs = {
            resolvePath: (p: string) => p.trim(),
            exists: () => false,
            createFile: (_p: string, c: string) => (content = c),
            writeFile: (_p: string, c: string) => (content = c),
            persist: async () => {},
        };
        (ctx.services as any).get = (t: unknown) => (t === 'cli-file-system-service' ? fs : undefined);
        await executor.executeCommand('show > out.txt', ctx);
        expect(content).toContain('A');
        expect(content).toContain('1');
        expect(content).not.toContain('\x1b');
        expect(terminal.shown.join('\n')).not.toContain('─');
    });

    it('run() returns its output as plain text', async () => {
        const result = await executor.run!('show', undefined, ctx);
        expect(result.output).toContain('1');
        expect(result.output).not.toContain('\x1b');
        expect(terminal.shown).toEqual([]);
    });

    it('the last stage of a pipe is coloured and fitted to the terminal', async () => {
        (ctx as any).terminal = { cols: 20 };
        registry.registerProcessor(proc('first', async (_c, x) => x.process.output('x')));
        registry.registerProcessor(proc('wide', (_c, x) => x.view.table(['A', { header: 'B', truncate: 'end' }], [['1', 'y'.repeat(60)]])));
        await executor.executeCommand('first | wide', ctx);
        const text = terminal.shown.join('\n');
        expect(text).toContain('\x1b[1mA');
        expect(terminal.shown.every((l) => visibleLength(l) <= 20)).toBeTrue();
    });

    it('>> and $(...) get plain text', async () => {
        let content = '';
        const fs = {
            resolvePath: (p: string) => p.trim(),
            exists: () => true,
            readFile: () => '',
            appendFile: (_p: string, c: string) => (content = c),
            writeFile: (_p: string, c: string) => (content = c),
            createFile: (_p: string, c: string) => (content = c),
            persist: async () => {},
        };
        (ctx.services as any).get = (t: unknown) => (t === 'cli-file-system-service' ? fs : undefined);
        await executor.executeCommand('show >> out.txt', ctx);
        expect(content).toContain('1');
        expect(content).not.toContain('\x1b');
        const captured = await executor.capture('show', ctx);
        expect(captured).toContain('1');
        expect(captured).not.toContain('\x1b');
    });

    const fsInto = (ctx_: ICliExecutionContext, files: Record<string, string>) => {
        const fs = {
            resolvePath: (p: string) => p.trim(),
            exists: () => false,
            createFile: (p: string, c: string) => (files[p] = c),
            writeFile: (p: string, c: string) => (files[p] = c),
            persist: async () => {},
        };
        (ctx_.services as any).get = (t: unknown) => (t === 'cli-file-system-service' ? fs : undefined);
    };
    const count = (lines: string[], text: string) => lines.filter((l) => l.includes(text)).length;

    it('an error block is not pipe data and shows once on the terminal, coloured', async () => {
        await executor.executeCommand('boom | sink', ctx);
        expect(String(piped ?? '')).not.toContain('Boom');
        expect(count(terminal.shown, 'Boom happened')).toBe(1);
        expect(terminal.shown.join('\n')).toContain('\x1b[1mBoom happened');
        expect(terminal.shown.join('\n')).toContain('try again');
    });

    it('an error block is not written to a > file and shows on the terminal', async () => {
        const files: Record<string, string> = {};
        fsInto(ctx, files);
        await executor.executeCommand('boom > out.txt', ctx);
        expect(JSON.stringify(files)).not.toContain('Boom');
        expect(count(terminal.shown, 'Boom happened')).toBe(1);
    });

    it('2> gets the error block as plain text', async () => {
        const files: Record<string, string> = {};
        fsInto(ctx, files);
        await executor.executeCommand('boom 2> err.txt', ctx);
        expect(files['err.txt']).toBe('Boom happened\nbecause\ntry again');
    });

    it('$(...) does not take the error block, run() reports it as plain error text', async () => {
        const cap = await executor.capture('boom', ctx);
        expect(cap).not.toContain('Boom');
        // `$(...)` still shows errors, like writeError
        expect(count(terminal.shown, 'Boom happened')).toBe(1);
        terminal.shown.length = 0;
        const result = await executor.run!('boom', undefined, ctx);
        expect(result.output).toContain('Boom happened');
        expect(result.output).not.toContain('\x1b');
        expect(result.output).not.toContain('✕');
        expect(terminal.shown).toEqual([]);
    });

    it('a command that only shows an error and exits 1 gets no second exit line, like writeError', async () => {
        await executor.executeCommand('boomexit', ctx);
        expect(count(terminal.shown, 'Bad thing')).toBe(1);
        expect(terminal.shown.join('\n')).not.toContain('Process exited');
    });

    it('piped, a table is headers and rows, a key/value is key: value lines, a hint is absent', async () => {
        registry.registerProcessor(proc('t2', (_c, x) => x.view.table(['A', 'B'], [['1', '2'], ['3', '4']])));
        registry.registerProcessor(proc('kv', (_c, x) => x.view.keyValue([['Size', '12']])));
        registry.registerProcessor(proc('hn', async (_c, x) => {
            await x.view.hint('advice');
            await x.view.section('Title');
        }));
        await executor.executeCommand('t2 | sink', ctx);
        expect(String(piped).split('\n')).toEqual(['A  B', '1  2', '3  4']);
        await executor.executeCommand('kv | sink', ctx);
        expect(String(piped)).toBe('Size: 12');
        await executor.executeCommand('hn | sink', ctx);
        expect(String(piped)).toBe('Title');
    });

    it('a failed run() carries the plain error text as its message', async () => {
        const result = await executor.run!('boomfail', undefined, ctx);
        expect(result.exitCode).toBe(1);
        expect(result.error?.message.startsWith('Boom')).toBeTrue();
        expect(result.error?.message).not.toContain('✕');
        expect(result.error?.message).not.toContain('→');
    });
});
