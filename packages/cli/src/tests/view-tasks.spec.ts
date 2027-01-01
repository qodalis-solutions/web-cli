import { Terminal } from '@xterm/xterm';
import { Subject } from 'rxjs';
import { ICliExecutionContext, ICliTerminalWriter, stripAnsi } from '@qodalis/cli-core';
import { CapturingTerminalWriter } from '../lib/services/capturing-terminal-writer';
import { viewChunks, viewFor } from '../lib/view/cli-output-view';

const realRenderer = viewChunks.renderer;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface Rig {
    term: Terminal;
    ctx: ICliExecutionContext;
    abort: AbortController;
    process: { ended: number; end(): void; exit(): void };
    bar: { isRunning: boolean };
    /** What reached `terminal.write`. */
    writes: string[];
    /** Lines the writer's own `writeln` saw, when it does not draw on the terminal. */
    plain: string[];
    /** The screen and scrollback as trimmed lines. */
    screen(): Promise<string[]>;
    dispose(): void;
}

function rig(options: { cols?: number; rows?: number; plainWriter?: boolean; muted?: boolean } = {}): Rig {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const term = new Terminal({ cols: options.cols ?? 80, rows: options.rows ?? 24, scrollback: 2000 });
    term.open(host);
    const writes: string[] = [];
    const realWrite = term.write.bind(term);
    term.write = ((data: string, cb?: () => void) => (writes.push(String(data)), realWrite(data, cb))) as typeof term.write;
    const plain: string[] = [];
    const inner = {
        write: (t: string) => realWrite(t),
        writeln: (t = '') => (options.plainWriter ? plain.push(t) : realWrite(`${t}\r\n`)),
    } as unknown as ICliTerminalWriter;
    const writer = options.muted ? new CapturingTerminalWriter(inner, { muted: true }) : inner;
    const abort = new AbortController();
    const process = { ended: 0, end() { this.ended++; }, exit() { this.ended++; } };
    const bar = { isRunning: false };
    const ctx = {
        writer,
        terminal: term,
        translator: { t: (_k: string, f: string) => f },
        onAbort: new Subject<void>(),
        signal: abort.signal,
        process,
        progressBar: bar,
    } as unknown as ICliExecutionContext;
    const screen = async () => {
        await new Promise<void>((r) => realWrite('', r));
        const buffer = term.buffer.active;
        const lines: string[] = [];
        for (let i = 0; i < buffer.length; i++) lines.push(buffer.getLine(i)!.translateToString(true));
        while (lines.length && !lines[lines.length - 1]) lines.pop();
        return lines;
    };
    return { term, ctx, abort, process, bar, writes, plain, screen, dispose: () => (term.dispose(), host.remove()) };
}

const count = (lines: string[], text: string) => lines.filter((l) => l.includes(text)).length;

describe('context.view.tasks', () => {
    let r: Rig;
    afterEach(() => {
        r?.dispose();
        viewChunks.renderer = realRenderer;
    });

    it('draws the block once however often it is redrawn', async () => {
        r = rig();
        const list = await viewFor(r.ctx).tasks({ title: 'Installing 3 packages' });
        const a = list.add('cli-guid');
        const b = list.add('cli-files');
        list.add('cli-users');
        b.start('fetching');
        a.succeed('3.7.0');
        await sleep(400);
        const lines = await r.screen();
        expect(lines.filter((l) => l)).toEqual(['Installing 3 packages', '✓ cli-guid   3.7.0', jasmine.stringMatching(/^[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏] cli-files {2}fetching$/), '○ cli-users']);
        await list.done();
    });

    it('done() resolves the counts and leaves the final block with the cursor below it', async () => {
        r = rig();
        const list = await viewFor(r.ctx).tasks({ title: 'T' });
        list.add('a').succeed();
        list.add('b').fail('boom');
        list.add('c');
        const counts = await list.done();
        expect(counts).toEqual({ succeeded: 1, failed: 1, skipped: 1 });
        expect(await list.done()).toEqual(counts);
        const lines = await r.screen();
        expect(lines).toEqual(['T', '✓ a', '✕ b  boom', '– c']);
        expect(r.term.buffer.active.cursorY).toBe(4);
        expect(r.term.buffer.active.cursorX).toBe(0);
        expect(r.bar.isRunning).toBeFalse();
    });

    it('puts normal output above the live block, once (Review Focus 1)', async () => {
        r = rig();
        const list = await viewFor(r.ctx).tasks({ title: 'T' });
        list.add('a').start();
        r.ctx.writer.writeln('hello');
        await sleep(200);
        const lines = await r.screen();
        expect(count(lines, 'hello')).toBe(1);
        expect(count(lines, 'T')).toBe(1);
        expect(lines.findIndex((l) => l === 'hello')).toBeLessThan(lines.indexOf('T'));
        await list.done();
    });

    it('leaves no stale copy of the block when the terminal is resized (Review Focus 2)', async () => {
        r = rig();
        const list = await viewFor(r.ctx).tasks({ title: 'Installing some packages right now' });
        list.add('a-rather-long-package-name').start('with a long note that wraps when narrow');
        list.add('b');
        await sleep(200);
        r.term.resize(40, 24);
        await sleep(300);
        const lines = await r.screen();
        expect(count(lines, 'Installing some')).toBe(1);
        expect(count(lines, 'a-rather-long')).toBe(1);
        expect(count(lines, '○ b')).toBe(1);
        await list.done();
    });

    it('finalises a list that the command did not end, and input works again (Review Focus 3)', async () => {
        r = rig();
        const endBefore = r.process.end;
        const list = await viewFor(r.ctx).tasks({ title: 'T' });
        list.add('a').start();
        list.add('b');
        expect(r.bar.isRunning).toBeTrue();
        r.process.end();
        expect(r.bar.isRunning).toBeFalse();
        expect(r.process.ended).toBe(1);
        const lines = await r.screen();
        expect(lines).toEqual(['T', '– a', '– b']);
        const writes = r.writes.length;
        await sleep(250);
        expect(r.writes.length).toBe(writes);
        expect(r.process.end).toBe(endBefore);
    });

    it('keeps the list live across a silent exit, which only sets the exit code', async () => {
        r = rig();
        const list = await viewFor(r.ctx).tasks({ title: 'T' });
        const a = list.add('a');
        a.start();
        (r.process as any).exit(1, { silent: true });
        expect(r.bar.isRunning).toBeTrue();
        a.fail('x');
        await list.done();
        expect(await r.screen()).toEqual(['T', '✕ a  x']);
    });

    it('never redraws more than the screen holds, and writes each result once (Review Focus 4)', async () => {
        r = rig({ rows: 24 });
        const list = await viewFor(r.ctx).tasks({ title: 'Many' });
        const label = (i: number) => `job-${String(i).padStart(3, '0')}`;
        const tasks = Array.from({ length: 200 }, (_v, i) => list.add(label(i)));
        for (const [i, task] of tasks.entries()) {
            task.start();
            task.succeed(`r${i}`);
        }
        await list.done();
        const up = Math.max(0, ...r.writes.map((w) => Number(/\x1b\[(\d+)A/.exec(w)?.[1] ?? 0)));
        expect(up).toBeLessThanOrEqual(22);
        const lines = await r.screen();
        for (let i = 0; i < 200; i++) expect(count(lines, label(i))).withContext(label(i)).toBe(1);
        expect(count(lines, 'Many')).toBe(1);
    });

    it('ignores calls after the task or the list finished (Review Focus 5)', async () => {
        r = rig();
        const list = await viewFor(r.ctx).tasks();
        const a = list.add('a');
        const b = list.add('b');
        a.succeed('ok');
        a.fail('late');
        a.progress(0.5);
        a.start();
        await list.done();
        b.succeed();
        list.add('c').succeed();
        expect(await list.done()).toEqual({ succeeded: 1, failed: 0, skipped: 1 });
        expect(await r.screen()).toEqual(['✓ a  ok', '– b']);
    });

    it('writes one plain line per finished task for captured output', async () => {
        r = rig({ muted: true });
        const list = await viewFor(r.ctx).tasks({ title: 'T' });
        const a = list.add('a');
        list.add('b').start();
        a.succeed('1.0');
        list.add('c').fail('no');
        await list.done();
        const text = (r.ctx.writer as CapturingTerminalWriter).getCapturedText();
        expect(text).toBe('T\n✓ a  1.0\n✕ c  no\n– b');
        expect(text).not.toContain('\x1b');
        expect(r.writes.length).toBe(0);
    });

    it('writes coloured lines, no block, on a narrow terminal', async () => {
        r = rig({ cols: 20, plainWriter: true });
        const list = await viewFor(r.ctx).tasks({ title: 'T' });
        list.add('a').succeed('1');
        await list.done();
        expect(r.plain.map(stripAnsi)).toEqual(['T', '✓ a  1']);
        expect(r.plain[1]).toContain('\x1b[32m✓');
        expect(r.writes.join('')).not.toContain('\x1b[');
    });

    it('marks running tasks cancelled and drops pending ones when aborted', async () => {
        r = rig();
        const list = await viewFor(r.ctx).tasks({ title: 'T' });
        list.add('a').start();
        list.add('b');
        r.abort.abort();
        const counts = await list.done();
        expect(counts).toEqual({ succeeded: 0, failed: 1, skipped: 0 });
        expect(await r.screen()).toEqual(['T', '✕ a  cancelled']);
        expect(r.bar.isRunning).toBeFalse();
    });

    it('returns the live list for a second call', async () => {
        r = rig();
        const view = viewFor(r.ctx);
        const first = await view.tasks({ title: 'One' });
        expect(await view.tasks({ title: 'Two' })).toBe(first);
        await first.done();
        expect(await view.tasks()).not.toBe(first);
    });

    it('rejects when the chunk cannot load', async () => {
        r = rig();
        viewChunks.renderer = () => Promise.reject(new Error('offline'));
        await expectAsync(viewFor(r.ctx).tasks()).toBeRejectedWithError(Error);
    });
});
