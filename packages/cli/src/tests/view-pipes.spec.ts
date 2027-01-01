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
});
