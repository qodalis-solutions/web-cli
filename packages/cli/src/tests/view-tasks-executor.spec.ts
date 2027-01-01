import { Terminal } from '@xterm/xterm';
import { Subject } from 'rxjs';
import { ICliCommandProcessor, ICliExecutionContext, ICliTerminalWriter, CliProcessCommand } from '@qodalis/cli-core';
import { CliCommandExecutor } from '../lib/executor';
import { CliCommandProcessorRegistry } from '../lib/registry';
import { CliExecutionProcess } from '../lib/context/cli-execution-process';
import { CliStateStoreManager_TOKEN } from '../lib/tokens';
import { viewFor } from '../lib/view/cli-output-view';
import { CliInputReader } from '../lib/services/cli-input-reader';
import { NoopFilePickerProvider } from '../lib/services/file-picker';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const count = (lines: string[], text: string) => lines.filter((l) => l.includes(text)).length;

interface Rig {
    term: Terminal;
    ctx: ICliExecutionContext;
    executor: CliCommandExecutor;
    registry: CliCommandProcessorRegistry;
    bar: { isRunning: boolean };
    /** Clears every interval made through `context.createInterval`, as the engine's dispose does. */
    clearIntervals(): void;
    /** A key the person types: dropped while the engine counts progress as running, else it answers the pending question. */
    type(key: string): boolean;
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
        writeImage: async (_s: unknown, o?: { drop?: () => boolean }) => {
            await sleep(150);
            if (o?.drop?.()) return;
            term.write('[image]\r\n');
        },
        wrapInColor: (t: string) => t,
        wrapInBackgroundColor: (t: string) => t,
    } as unknown as ICliTerminalWriter;
    const registry = new CliCommandProcessorRegistry();
    const executor = new CliCommandExecutor(registry);
    const store = { getState: () => ({}), initialize: async () => {}, updateState: () => {}, update: async () => {} };
    const bar = { isRunning: false };
    const intervals: ReturnType<typeof setInterval>[] = [];
    let answer: ((key: string) => void) | undefined;
    const ctx: any = {
        createInterval: (cb: () => void, ms: number) => {
            const id = setInterval(cb, ms);
            intervals.push(id);
            return { clear: () => clearInterval(id), setDelay: () => {} };
        },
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
        reader: {
            readConfirm: (question: string) =>
                new Promise<boolean>((resolve) => {
                    writer.write(question);
                    answer = (key) => resolve(key === 'y');
                }),
        },
        enterFullScreenMode() {},
        // Leaving full screen brings the prompt back, as the engine does
        exitFullScreenMode() {
            (ctx as any).showPrompt();
        },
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
        // Rows a long line wrapped into are joined again
        for (let i = viewportOnly ? buffer.baseY : 0; i < buffer.length; i++) {
            const row = buffer.getLine(i)!;
            const text = row.translateToString(!(buffer.getLine(i + 1)?.isWrapped));
            if (row.isWrapped && lines.length) lines[lines.length - 1] += text;
            else lines.push(text);
        }
        while (lines.length && !lines[lines.length - 1]) lines.pop();
        return lines;
    };
    return { term, ctx, executor, registry, bar, writes, screen, clearIntervals: () => intervals.forEach(clearInterval),
        type: (key: string) => (bar.isRunning || !answer ? false : (answer(key), (answer = undefined), true)), dispose: () => (term.dispose(), host.remove()) };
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

    it('a block that no longer fits after the terminal narrowed moves finished tasks up, each once (F6, H5)', async () => {
        r = rig({ rows: 24 });
        const list = await viewFor(r.ctx).tasks({ title: 'Resize' });
        const label = (i: number) => `日本語のタスク-${String(i).padStart(2, '0')}-長いラベルです`;
        for (let i = 0; i < 21; i++) {
            const t = list.add(label(i));
            if (i < 10) t.succeed('済みですとても長いメモ');
            else t.start('作業中ですとても長い');
        }
        await sleep(100);
        r.term.resize(30, 24);
        await sleep(300);
        const all = await r.screen();
        for (let i = 0; i < 10; i++) expect(count(all, `✓ ${label(i)}`)).withContext(`finished ${i}`).toBe(1);
        expect(count(all, 'Resize')).toBe(1);
        const view = await r.screen(true);
        const cursor = r.term.buffer.active.cursorY;
        const blockRows = view.slice(0, cursor).filter((l) => /[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏] /.test(l) || l.includes('… and')).length;
        expect(blockRows).toBeLessThanOrEqual(22);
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

    /** The engine's own reader on the rig's terminal: it writes its question straight to the terminal. */
    function useRealReader(): any[] {
        const modes: any[] = [];
        const host: any = {
            onAbort: r.ctx.onAbort,
            terminal: r.term,
            filePickerProvider: new NoopFilePickerProvider(),
            writeToTerminal: (t: string) => r.term.write(t),
            getTerminalRows: () => 24,
            getTerminalCols: () => 80,
            pushMode: (m: any) => (modes.push(m), m.activate?.()),
            popMode: () => modes.pop(),
        };
        (r.ctx as any).reader = new CliInputReader(host);
        return modes;
    }

    /** After the run resolved: no block, no interval, input works. */
    async function expectFinal(): Promise<void> {
        expect(r.bar.isRunning).withContext('input locked').toBeFalse();
        const writes = r.writes.length;
        await sleep(500);
        expect(r.writes.length).withContext('writes after the run').toBe(writes);
    }

    it('a run from code without capture ends the list when the command exits silently without done() (H1)', async () => {
        r = rig();
        r.registry.registerProcessor(
            proc('quiet', async (_c, x) => {
                const list = await x.view.tasks({ title: 'Run' });
                list.add('a').start();
                x.process.exit(1, { silent: true });
            }),
        );
        await r.executor.run!('quiet', { capture: false }, r.ctx);
        await expectFinal();
        expect(await r.screen()).toContain('– a');
    });

    it('a run from code without capture ends the list after a nested command exited (H1)', async () => {
        r = rig();
        r.registry.registerProcessor(proc('innerexit', async (_c, x) => x.process.exit(0)));
        r.registry.registerProcessor(
            proc('nest', async (_c, x) => {
                const list = await x.view.tasks({ title: 'Run' });
                list.add('a').start();
                await x.executor.executeCommand('innerexit', x);
            }),
        );
        await r.executor.run!('nest', { capture: false }, r.ctx);
        await expectFinal();
        expect(await r.screen()).toContain('– a');
    });

    it('a run from code without capture ends the list after an alias started twice and ended once (H1)', async () => {
        r = rig();
        r.registry.registerProcessor(
            proc('twice', async (_c, x) => {
                const list = await x.view.tasks({ title: 'Run' });
                list.add('a').start();
                (x.process as any).start();
            }),
        );
        await r.executor.run!('twice', { capture: false }, r.ctx);
        await expectFinal();
        expect(await r.screen()).toContain('– a');
    });

    it('the timer stops when the engine disposes its intervals (H2)', async () => {
        r = rig();
        const list = await viewFor(r.ctx).tasks({ title: 'T' });
        list.add('a').start();
        await sleep(200);
        r.clearIntervals();
        const writes = r.writes.length;
        await sleep(400);
        expect(r.writes.length).toBe(writes);
        await list.done();
    });

    it('a piped command that ends without done() leaves the – lines (H3)', async () => {
        r = rig();
        r.registry.registerProcessor(
            proc('lazy', async (_c, x) => {
                const list = await x.view.tasks({ title: 'Lazy' });
                list.add('a');
                list.add('b').start();
            }),
        );
        const captured = await r.executor.capture('lazy', r.ctx);
        expect(captured).toContain('– a');
        expect(captured).toContain('– b');
        expect(captured).not.toContain('\x1b');
    });

    it('a run from code without capture during a live list draws no second block (H4)', async () => {
        r = rig();
        r.registry.registerProcessor(
            proc('inner', async (_c, x) => {
                const list = await x.view.tasks({ title: 'Inner' });
                const t = list.add('inner-task');
                t.start();
                await sleep(250);
                t.succeed('ok');
                await list.done();
            }),
        );
        const outer = await viewFor(r.ctx).tasks({ title: 'Outer' });
        outer.add('outer-task').start();
        const run = r.executor.run!('inner', { capture: false }, r.ctx);
        await sleep(150);
        const during = (await r.screen()).join('\n');
        expect(during).not.toMatch(/[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏] inner-task/);
        await run;
        await outer.done();
        const lines = await r.screen();
        expect(count(lines, 'Inner')).toBe(1);
        expect(count(lines, '✓ inner-task')).toBe(1);
        expect(count(lines, 'Outer')).toBe(1);
    });

    it('a tab in a label or a note is a space (H6)', async () => {
        r = rig();
        const list = await viewFor(r.ctx).tasks();
        list.add('a\tb').start('x\ty');
        expect((await r.screen()).join('\n')).toMatch(/a b {2}x y/);
        await list.done();
    });

    it('the block comes back after 5 seconds when an image never settles (H6)', async () => {
        r = rig();
        const { timing } = await import('../lib/view/view-tasks');
        const saved = timing.hold;
        timing.hold = 150;
        try {
            (r.ctx.writer as any).writeImage = () => new Promise(() => {});
            const list = await viewFor(r.ctx).tasks({ title: 'T' });
            list.add('a').start();
            (r.ctx.writer as any).writeImage('x');
            await sleep(60);
            expect(await r.screen()).not.toContain('T');
            await sleep(300);
            expect(count(await r.screen(), 'T')).toBe(1);
            await list.done();
        } finally {
            timing.hold = saved;
        }
    });

    it('a real pipe gets the – lines of a list that was not closed (J1)', async () => {
        r = rig();
        let received: unknown;
        r.registry.registerProcessor(
            proc('lazy', async (_c, x) => {
                const list = await x.view.tasks({ title: 'Lazy' });
                list.add('a');
                list.add('b').start();
            }),
        );
        r.registry.registerProcessor(proc('sink', async (c) => void (received = c.data)));
        await r.executor.executeCommand('lazy | sink', r.ctx);
        expect(String(received)).toContain('– a');
        expect(String(received)).toContain('– b');
    });

    it('a task that finished while the repaint was held is still written once after a resize (J2)', async () => {
        r = rig({ rows: 24 });
        let release!: () => void;
        (r.ctx.writer as any).writeImage = () => new Promise<void>((res) => (release = res));
        const list = await viewFor(r.ctx).tasks({ title: 'Held' });
        const label = (i: number) => `日本語のタスク-${String(i).padStart(2, '0')}-長いラベルです`;
        const tasks = Array.from({ length: 21 }, (_v, i) => {
            const t = list.add(label(i));
            t.start('作業中ですとても長い');
            return t;
        });
        await sleep(100);
        (r.ctx.writer as any).writeImage('x');
        tasks[0].succeed('済みですとても長いメモ');
        r.term.resize(30, 24);
        await sleep(100);
        release();
        await sleep(300);
        const all = await r.screen();
        // written once, cut to the new width
        expect(all.filter((l) => l.startsWith('✓ 日本語のタ')).length).toBe(1);
        await list.done();
    });

    it('a list made after its run was aborted leaves no hooks and no block registration (J3)', async () => {
        r = rig();
        const original = (r.ctx.process as any).end;
        (r.ctx.onAbort as Subject<void>).complete();
        const dead = await viewFor(r.ctx).tasks({ title: 'Dead' });
        dead.add('x').start();
        expect((r.ctx.process as any).end).toBe(original);
        expect(r.bar.isRunning).toBeFalse();
        const other: any = Object.create(r.ctx, { onAbort: { value: new Subject<void>() }, process: { value: { start() {}, end() {}, exit() {} } } });
        const live = await viewFor(other).tasks({ title: 'Live' });
        live.add('y').start();
        await sleep(150);
        expect((await r.screen()).join('\n')).toMatch(/[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏] y/);
        await live.done();
    });

    it('the spinner goes on after the engine cleared its intervals, as leaving full screen does (J4)', async () => {
        r = rig();
        const list = await viewFor(r.ctx).tasks({ title: 'T' });
        list.add('a').start();
        await sleep(200);
        r.clearIntervals();
        await sleep(300);
        list.add('b');
        const writes = r.writes.length;
        await sleep(400);
        expect(r.writes.length).toBeGreaterThan(writes + 2);
        await list.done();
    });

    describe('the cursor', () => {
        const hidden = () => r.writes.join('').split('\x1b[?25l').length - 1;
        const shown = () => r.writes.join('').split('\x1b[?25h').length - 1;

        it('is hidden once while the list is live and shown once after done()', async () => {
            r = rig();
            const list = await viewFor(r.ctx).tasks({ title: 'T' });
            list.add('a').start();
            await sleep(200);
            expect(hidden()).toBe(1);
            expect(shown()).toBe(0);
            await list.done();
            expect(shown()).toBe(1);
            expect(r.writes.join('').lastIndexOf('\x1b[?25h')).toBeGreaterThan(r.writes.join('').lastIndexOf('\x1b[?25l'));
        });

        it('comes back after Ctrl+C', async () => {
            r = rig();
            const list = await viewFor(r.ctx).tasks({ title: 'T' });
            list.add('a').start();
            (r.ctx.onAbort as Subject<void>).next();
            await list.done();
            expect([hidden(), shown()]).toEqual([1, 1]);
        });

        it('comes back after a command that throws', async () => {
            r = rig();
            r.registry.registerProcessor(
                proc('boom', async (_c, x) => {
                    (await x.view.tasks({ title: 'T' })).add('a').start();
                    throw new Error('kaboom');
                }),
            );
            await r.executor.executeCommand('boom', r.ctx);
            expect([hidden(), shown()]).toEqual([1, 1]);
        });

        it('comes back after a silent exit in a run from code', async () => {
            r = rig();
            r.registry.registerProcessor(
                proc('quiet', async (_c, x) => {
                    (await x.view.tasks({ title: 'T' })).add('a').start();
                    x.process.exit(1, { silent: true });
                }),
            );
            await r.executor.run!('quiet', { capture: false }, r.ctx);
            expect([hidden(), shown()]).toEqual([1, 1]);
        });

        it('is left alone in the line-per-task mode', async () => {
            r = rig({ cols: 20 });
            const list = await viewFor(r.ctx).tasks({ title: 'T' });
            list.add('a').succeed();
            await list.done();
            expect([hidden(), shown()]).toEqual([0, 0]);
        });
    });

    describe('prompts and full screen pause the list (E1)', () => {
        it('a question asked during a live list is visible, is answered by a typed key, and the list comes back after it', async () => {
            r = rig();
            const list = await viewFor(r.ctx).tasks({ title: 'Work' });
            list.add('a').start();
            await sleep(120);
            const answer = (r.ctx.reader as any).readConfirm('Proceed? ');
            await sleep(250);
            const asked = await r.screen();
            expect(asked.some((l) => l.includes('Proceed?'))).toBeTrue();
            expect(r.type('y')).toBeTrue();
            expect(await answer).toBeTrue();
            r.ctx.writer.writeln('');
            await sleep(250);
            const after = await r.screen();
            expect(after.filter((l) => l.includes('Proceed?')).length).toBe(1);
            expect(after.lastIndexOf('Work')).toBeGreaterThan(after.findIndex((l) => l.includes('Proceed?')));
            expect(r.bar.isRunning).toBeTrue();
            await list.done();
            expect(r.bar.isRunning).toBeFalse();
        });

        it('the block does not draw while a full-screen program runs, and comes back after it', async () => {
            r = rig();
            const list = await viewFor(r.ctx).tasks({ title: 'Work' });
            list.add('a').start();
            await sleep(120);
            (r.ctx as any).enterFullScreenMode({});
            expect(r.bar.isRunning).toBeFalse();
            const writes = r.writes.length;
            await sleep(400);
            expect(r.writes.length).toBe(writes);
            (r.ctx as any).exitFullScreenMode();
            await sleep(250);
            expect(r.writes.length).toBeGreaterThan(writes);
            expect(r.bar.isRunning).toBeTrue();
            await list.done();
        });
    });

    it('an image still loading when its command ended is not drawn (E2)', async () => {
        r = rig();
        r.registry.registerProcessor(proc('pic', async (_c, x) => void x.writer.writeImage('x')));
        await r.executor.executeCommand('pic', r.ctx);
        await sleep(400);
        expect(await r.screen()).not.toContain('[image]');
    });

    it('an image of a running command is drawn (E2)', async () => {
        r = rig();
        r.registry.registerProcessor(proc('pic', async (_c, x) => x.writer.writeImage('x')));
        await r.executor.executeCommand('pic', r.ctx);
        expect(await r.screen()).toContain('[image]');
    });

    it('the block stays away for as long as an image may download, 15 s and a second over (E2)', async () => {
        const { timing } = await import('../lib/view/view-tasks');
        expect(timing.hold).toBe(16000);
    });

    it('a list made after its command returned is plain lines and leaves the prompt alone (E3)', async () => {
        r = rig();
        let late!: Promise<void>;
        r.registry.registerProcessor(
            proc('later', async (_c, x) => {
                late = (async () => {
                    await sleep(80);
                    const list = await x.view.tasks({ title: 'Late' });
                    list.add('a').start();
                    list.add('b').succeed('ok');
                })();
            }),
        );
        await r.executor.executeCommand('later', r.ctx);
        await late;
        expect(r.bar.isRunning).toBeFalse();
        const writes = r.writes.length;
        await sleep(400);
        expect(r.writes.length).toBe(writes);
        const lines = await r.screen();
        expect(lines).toContain('Late');
        expect(lines).toContain('✓ b  ok');
        expect(lines.join('\n')).not.toMatch(/[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏]/);
    });

    it('the real reader\'s question is visible during a live list and a typed answer resolves it (X1)', async () => {
        r = rig();
        const modes = useRealReader();
        const list = await viewFor(r.ctx).tasks({ title: 'Work' });
        list.add('a').start();
        await sleep(150);
        const answer = (r.ctx.reader as any).readLine('Your name: ');
        await sleep(250);
        expect((await r.screen()).some((l) => l.includes('Your name:'))).toBeTrue();
        // typed keys reach the prompt (the engine drops them while progress is running)
        expect(r.bar.isRunning).toBeFalse();
        for (const key of ['o', 'k', '\r']) await modes[modes.length - 1].handleInput(key);
        expect(await answer).toBe('ok');
        await sleep(250);
        const lines = await r.screen();
        expect(lines.filter((l) => l.includes('Your name')).length).toBe(1);
        expect(lines.some((l) => l.includes('✔ Your name  ok'))).toBeTrue();
        expect(lines.lastIndexOf('Work')).toBeGreaterThan(lines.findIndex((l) => l.includes('Your name')));
        expect(r.bar.isRunning).toBeTrue();
        await list.done();
    });

    it('leaving full screen shows the prompt and the list goes on, not skipped (X2)', async () => {
        r = rig();
        const list = await viewFor(r.ctx).tasks({ title: 'Work' });
        list.add('a').start();
        const b = list.add('b');
        await sleep(100);
        (r.ctx as any).enterFullScreenMode({});
        (r.ctx as any).exitFullScreenMode();
        expect(r.bar.isRunning).toBeTrue();
        b.succeed('late');
        await sleep(250);
        const lines = await r.screen();
        expect(lines).toContain('✓ b  late');
        expect(lines.join('\n')).not.toContain('– a');
        await list.done();
    });

    it('Ctrl+C during a question starts the final block on its own line (X3)', async () => {
        r = rig();
        const list = await viewFor(r.ctx).tasks({ title: 'Work' });
        list.add('a').start();
        await sleep(100);
        useRealReader();
        void (r.ctx.reader as any).readLine('Proceed? ').catch(() => null);
        await sleep(100);
        (r.ctx.onAbort as Subject<void>).next();
        const lines = await r.screen();
        // the reader cleared its line: no blank line stands between it and the block
        expect(lines[0]).toBe('Work');
        // never glued to the question (the real reader clears its own line on Ctrl+C; a line it leaves behind stays whole)
        expect(lines.filter((l) => l.includes('Proceed?') && (l.includes('Work') || l.includes('✕ a'))).length).toBe(0);
        expect(lines).toContain('Work');
        expect(lines).toContain('✕ a  cancelled');
    });
});
