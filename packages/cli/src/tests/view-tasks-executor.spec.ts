import { Terminal } from '@xterm/xterm';
import { Subject } from 'rxjs';
import { ICliCommandProcessor, ICliExecutionContext, ICliTerminalWriter, CliProcessCommand } from '@qodalis/cli-core';
import { CliCommandExecutor } from '../lib/executor';
import { CliCommandProcessorRegistry } from '../lib/registry';
import { CliExecutionProcess } from '../lib/context/cli-execution-process';
import { CliStateStoreManager_TOKEN } from '../lib/tokens';
import { viewFor } from '../lib/view/cli-output-view';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const count = (lines: string[], text: string) => lines.filter((l) => l.includes(text)).length;

interface Rig {
    term: Terminal;
    ctx: ICliExecutionContext;
    executor: CliCommandExecutor;
    registry: CliCommandProcessorRegistry;
    bar: { isRunning: boolean };
    writes: string[];
    screen(viewportOnly?: boolean): Promise<string[]>;
    dispose(): void;
}

/** The real executor over a real terminal: the host writer draws on the terminal. */
function rig(options: { cols?: number; rows?: number } = {}): Rig {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const term = new Terminal({ cols: options.cols ?? 80, rows: options.rows ?? 24, scrollback: 2000, allowProposedApi: true });
    term.open(host);
    const writes: string[] = [];
    const realWrite = term.write.bind(term);
    term.write = ((data: string, cb?: () => void) => (writes.push(String(data)), realWrite(data, cb))) as typeof term.write;
    const line = (t = '') => term.write(`${t}\r\n`);
    const writer = {
        write: (t: string) => term.write(t),
        writeln: line,
        writeError: (t: string) => line(`ERR ${t}`),
        writeInfo: line,
        writeSuccess: line,
        writeWarning: line,
        writeImage: async () => {
            await sleep(150);
            term.write('[image]\r\n');
        },
        wrapInColor: (t: string) => t,
        wrapInBackgroundColor: (t: string) => t,
    } as unknown as ICliTerminalWriter;
    const registry = new CliCommandProcessorRegistry();
    const executor = new CliCommandExecutor(registry);
    const store = { getState: () => ({}), initialize: async () => {}, updateState: () => {}, update: async () => {} };
    const bar = { isRunning: false };
    const ctx: any = {
        writer,
        terminal: term,
        services: {
            get: () => undefined,
            getRequired: (t: unknown) => (t === CliStateStoreManager_TOKEN ? { getProcessorStateStore: () => store } : undefined),
            getAll: () => [],
            has: () => false,
            set: () => {},
        },
        executor,
        spinner: { show() {}, hide() {} },
        progressBar: bar,
        onAbort: new Subject<void>(),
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
    const screen = async (viewportOnly = false) => {
        await new Promise<void>((r) => realWrite('', r));
        const buffer = term.buffer.active;
        const lines: string[] = [];
        for (let i = viewportOnly ? buffer.baseY : 0; i < buffer.length; i++) lines.push(buffer.getLine(i)!.translateToString(true));
        while (lines.length && !lines[lines.length - 1]) lines.pop();
        return lines;
    };
    return { term, ctx, executor, registry, bar, writes, screen, dispose: () => (term.dispose(), host.remove()) };
}

const proc = (command: string, run: (c: CliProcessCommand, x: ICliExecutionContext) => Promise<void>): ICliCommandProcessor =>
    ({ command, description: command, processCommand: run }) as ICliCommandProcessor;

describe('context.view.tasks through the executor', () => {
    let r: Rig;
    afterEach(() => r?.dispose());

    it('a command that throws keeps its error and shows the title once (F1)', async () => {
        r = rig();
        r.registry.registerProcessor(
            proc('boom', async (_c, x) => {
                const list = await x.view.tasks({ title: 'Work' });
                list.add('a').start();
                list.add('b');
                throw new Error('kaboom');
            }),
        );
        await r.executor.executeCommand('boom', r.ctx);
        await sleep(200);
        const lines = await r.screen();
        expect(count(lines, 'Work')).toBe(1);
        expect(count(lines, 'kaboom')).toBe(1);
        expect(lines).toContain('– a');
        expect(lines).toContain('– b');
        expect(r.bar.isRunning).toBeFalse();
    });

    it('a command that exits with an error keeps the list final and input working (F1)', async () => {
        r = rig();
        r.registry.registerProcessor(
            proc('quit', async (_c, x) => {
                const list = await x.view.tasks({ title: 'Work' });
                list.add('a').start();
                x.process.exit(2);
            }),
        );
        await r.executor.executeCommand('quit', r.ctx);
        const lines = await r.screen();
        expect(count(lines, 'Work')).toBe(1);
        expect(lines).toContain('– a');
        expect(r.bar.isRunning).toBeFalse();
    });

    it('a command started inside the one that owns the list does not end the list (F2)', async () => {
        r = rig();
        r.registry.registerProcessor(proc('inner', async (_c, x) => x.writer.writeln('inner output')));
        r.registry.registerProcessor(proc('innerexit', async (_c, x) => x.process.exit(0)));
        let task!: { succeed(note?: string): void };
        r.registry.registerProcessor(
            proc('outer', async (_c, x) => {
                const list = await x.view.tasks({ title: 'Outer' });
                task = list.add('t');
                task.succeed = task.succeed.bind(task);
                const t = list.add('u');
                t.start();
                await x.executor.executeCommand('inner', x);
                expect(r.bar.isRunning).toBeTrue();
                await x.executor.executeCommand('innerexit', x);
                expect(r.bar.isRunning).toBeTrue();
                t.succeed('late');
                await sleep(100);
                expect(r.bar.isRunning).toBeTrue();
                await list.done();
            }),
        );
        await r.executor.executeCommand('outer', r.ctx);
        const lines = await r.screen();
        expect(count(lines, 'Outer')).toBe(1);
        expect(lines).toContain('✓ u  late');
        expect(count(lines, 'inner output')).toBe(1);
        expect(r.bar.isRunning).toBeFalse();
    });

    it('a second list on the terminal writes lines and nothing throws (F3)', async () => {
        r = rig();
        const first = await viewFor(r.ctx).tasks({ title: 'First' });
        first.add('a').start();
        const other: any = Object.create(r.ctx, { process: { value: { start() {}, end() {}, exit() {} } } });
        const second = await viewFor(other).tasks({ title: 'Second' });
        second.add('x').succeed('ok');
        await sleep(200);
        await second.done();
        await first.done();
        const lines = await r.screen();
        expect(count(lines, 'First')).toBe(1);
        expect(lines).toContain('Second');
        expect(lines).toContain('✓ x  ok');
        expect(r.bar.isRunning).toBeFalse();
    });

    it('view.error while live goes above the block, once (F4)', async () => {
        r = rig();
        const list = await viewFor(r.ctx).tasks({ title: 'T' });
        list.add('a').start();
        await viewFor(r.ctx).error('Something failed');
        await sleep(150);
        const lines = await r.screen();
        expect(count(lines, 'Something failed')).toBe(1);
        expect(count(lines, 'T')).toBeGreaterThan(0);
        expect(lines.findIndex((l) => l.includes('Something failed'))).toBeLessThan(lines.indexOf('T'));
        await list.done();
    });

    it('writeImage keeps the block away until the image painted (F4)', async () => {
        r = rig();
        const list = await viewFor(r.ctx).tasks({ title: 'T' });
        list.add('a').start();
        const pending = (r.ctx.writer as any).writeImage('x');
        await sleep(40);
        expect(await r.screen()).not.toContain('T');
        await pending;
        await sleep(150);
        const lines = await r.screen();
        expect(lines.indexOf('[image]')).toBeLessThan(lines.indexOf('T'));
        expect(count(lines, '[image]')).toBe(1);
        expect(count(lines, 'T')).toBe(1);
        await list.done();
    });

    it('a burst of output erases and repaints the block once (F5)', async () => {
        r = rig({ rows: 80 });
        const list = await viewFor(r.ctx).tasks({ title: 'T' });
        list.add('a').start();
        await sleep(10);
        const before = r.writes.filter((w) => /\x1b\[\d+A/.test(w)).length;
        for (let i = 0; i < 60; i++) r.ctx.writer.writeln(`row ${i}`);
        await sleep(20);
        const after = r.writes.filter((w) => /\x1b\[\d+A/.test(w)).length;
        expect(after - before).toBeLessThanOrEqual(2);
        expect(count(await r.screen(), 'row 59')).toBe(1);
        await list.done();
    });

    it('a block that no longer fits after the terminal narrowed moves finished tasks up (F6)', async () => {
        r = rig({ rows: 24 });
        const list = await viewFor(r.ctx).tasks({ title: 'Resize' });
        const label = (i: number) => `日本語のタスク-${String(i).padStart(2, '0')}`;
        for (let i = 0; i < 21; i++) {
            const t = list.add(label(i));
            if (i < 10) t.succeed('済');
            else t.start('作業中です');
        }
        await sleep(100);
        r.term.resize(30, 24);
        await sleep(300);
        const lines = await r.screen(true);
        const block = lines.filter((l) => l.includes('タスク') || l.includes('Resize'));
        expect(block.length).toBeLessThanOrEqual(22);
        for (let i = 0; i < 21; i++) expect(count(lines, label(i))).withContext(label(i)).toBeLessThanOrEqual(1);
        await list.done();
    });

    it('draws the first progress of a pending task at once (F8)', async () => {
        r = rig();
        const list = await viewFor(r.ctx).tasks({ title: 'T' });
        const t = list.add('a');
        t.progress(0.5);
        expect((await r.screen()).join('\n')).toContain('50%');
        await list.done();
    });

    it('cleans the title and the labels in colour mode (F7)', async () => {
        r = rig({ cols: 40 });
        const list = await viewFor(r.ctx).tasks({ title: `Line one\nline two\x1b[31m red ${'x'.repeat(100)}` });
        list.add('la\x1b[2Jbel\r\nnext').start('no\ttab');
        const text = (await r.screen()).join('\n');
        expect(text).not.toContain('\x1b');
        expect(text.split('\n').filter((l) => l.startsWith('Line one')).length).toBe(1);
        expect(text).toContain('label next');
        expect((await r.screen()).length).toBe(2);
        await list.done();
    });
});
