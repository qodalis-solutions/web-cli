import { CliServerOutput, ICliCommandOffers_TOKEN } from '@qodalis/cli-core';
import { executeOnServer } from '../lib/cli-server-proxy-processor';
import { lazyChunks } from '../lib/lazy-load';

/** A context whose writer keeps what it is given, as lines. */
function fakeContext(interactive = false) {
    const screen: string[] = [];
    const exits: number[] = [];
    const plain = (t: string) => t.replace(/\x1b\[[0-9;]*m/g, '');
    const writer: any = {
        write: () => undefined,
        writeln: (text = '') => screen.push(plain(text)),
        writeSuccess: (t: string) => screen.push(`ok ${t}`),
        writeError: (t: string) => screen.push(`error ${t}`),
        writeInfo: (t: string) => screen.push(`info ${t}`),
        writeWarning: (t: string) => screen.push(`warn ${t}`),
        writeTable: () => undefined,
        writeList: () => undefined,
        writeJson: () => undefined,
        writeKeyValue: () => undefined,
        wrapInColor: (t: string) => t,
    };
    // The view: the data as lines, after a tick (a real view loads its renderer first), so the order is a test
    const cell = (c: any): string => (c === null || c === undefined ? '' : typeof c === 'object' ? c.text : String(c));
    const view: any = {
        ready: async () => undefined,
        table: async (columns: any[], rows: any[][]) => {
            await new Promise((resolve) => setTimeout(resolve, 5));
            screen.push(`TABLE ${columns.map(cell).join(' | ')}`);
            for (const row of rows) screen.push(`ROW ${row.map(cell).join(' | ')}`);
        },
        keyValue: async (entries: [string, string][]) => {
            await new Promise((resolve) => setTimeout(resolve, 5));
            for (const [k, v] of entries) screen.push(`KV ${k}=${v}`);
        },
    };
    const context: any = {
        writer,
        view,
        terminal: { cols: 100, rows: 40 },
        translator: { t: (_k: string, fallback: string) => fallback, getLocale: () => 'en' },
        options: {},
        interactive,
        notifier: { info: () => undefined },
        process: { exit: (code: number) => exits.push(code) },
        services: { get: () => undefined },
        spinner: { show: () => undefined, hide: () => undefined },
    };
    return { context, screen, exits };
}

function connection(outputs: CliServerOutput[], streaming = true): any {
    return {
        connected: true,
        capabilities: { streaming },
        config: {},
        executeStream: async (_cmd: any, onOutput: (o: CliServerOutput) => void) => {
            outputs.forEach(onOutput);
            return { exitCode: 0 };
        },
        execute: async () => ({ exitCode: 0, outputs }),
    };
}

const run = (outputs: CliServerOutput[], context: any, streaming = true) =>
    executeOnServer(connection(outputs, streaming), 'node', { command: 'x' }, { command: 'x', args: {} } as any, context);

const HEADING: CliServerOutput = { type: 'heading', text: 'Title' } as any;
const RICH_TEXT: CliServerOutput = { type: 'text', value: 'rich', spans: [{ text: 'rich', tone: 'success' }] } as any;

describe('server output renderers load on first use', () => {
    let live: jasmine.Spy;
    let pager: jasmine.Spy;

    beforeEach(() => {
        live = spyOn(lazyChunks, 'live').and.callThrough();
        pager = spyOn(lazyChunks, 'pager').and.callThrough();
    });

    it('plain text output (v1) loads no renderer, streaming or not', async () => {
        const text: CliServerOutput[] = [
            { type: 'text', value: 'one', style: 'success' },
            { type: 'text', value: 'two' },
            { type: 'table', headers: ['A'], rows: [['1']] },
        ];
        for (const streaming of [true, false]) {
            const { context, screen } = fakeContext();
            await run(text, context, streaming);
            expect(screen).toEqual(['ok one', 'two', 'TABLE A', 'ROW 1']);
        }
        expect(live).not.toHaveBeenCalled();
        expect(pager).not.toHaveBeenCalled();
    });

    it('the first v2 block loads the renderer, once for the whole response, and the order of the blocks is kept', async () => {
        const { context, screen } = fakeContext();
        await run(
            [{ type: 'text', value: 'before' }, HEADING, { type: 'text', value: 'between' }, RICH_TEXT, { type: 'text', value: 'after' }],
            context,
        );
        expect(live).toHaveBeenCalledTimes(1);
        expect(screen.filter((l) => l.trim())).toEqual(['before', 'Title', 'between', 'rich', 'after']);
    });

    it('does not open the pager chunk for a table that is not interactive', async () => {
        const { context } = fakeContext(true);
        await run([{ type: 'table', headers: ['A'], columns: [{ title: 'A', type: 'text' }], rows: [['1']] } as any], context);
        expect(pager).not.toHaveBeenCalled();
    });

    it('loads the pager chunk when a table asks for it, and runs the row command it returns', async () => {
        const openTablePager = jasmine.createSpy('openTablePager').and.resolveTo({ run: undefined });
        pager.and.resolveTo({ openTablePager } as any);
        const { context } = fakeContext(true);
        await run(
            [{ type: 'table', headers: ['A'], columns: [{ title: 'A', type: 'text' }], rows: [['1']], interactive: true } as any],
            context,
        );
        expect(pager).toHaveBeenCalledTimes(1);
        expect(openTablePager).toHaveBeenCalledTimes(1);
    });

    describe('when the renderer cannot be loaded', () => {
        it('prints a clear error, ends the command with exit code 1 and leaves the terminal usable', async () => {
            live.and.rejectWith(new Error('Loading chunk 7 failed'));
            const failing = fakeContext();
            await run([{ type: 'text', value: 'plain before' }, HEADING, { type: 'text', value: 'dropped' }], failing.context);

            expect(failing.screen[0]).toBe('plain before');
            expect(failing.screen.join('\n')).toContain('Could not load the output renderer');
            expect(failing.screen.join('\n')).toContain('Loading chunk 7 failed');
            expect(failing.screen.join('\n')).not.toContain('dropped');
            expect(failing.exits).toEqual([1]);

            // The next command works: the renderer loads this time
            live.and.callThrough();
            const next = fakeContext();
            await run([HEADING, { type: 'text', value: 'fine' }], next.context);
            expect(next.screen.filter((l) => l.trim())).toEqual(['Title', 'fine']);
            expect(next.exits).toEqual([]);
        });

        it('does not touch plain text output of the same command', async () => {
            live.and.rejectWith(new Error('offline'));
            const { context, screen, exits } = fakeContext();
            await run([{ type: 'text', value: 'only text' }], context);
            expect(screen).toEqual(['only text']);
            expect(exits).toEqual([]);
        });
    });
});

describe('a chunk of the package that cannot be loaded', () => {
    const TABLE: CliServerOutput = {
        type: 'table',
        headers: ['A'],
        columns: [{ title: 'A', type: 'text' }],
        rows: [['1']],
        interactive: true,
    } as any;
    const ACTIONS: CliServerOutput = { type: 'actions', items: [{ label: 'Restart', command: 'admin restart' }] } as any;

    /** The context of the lazy spec, with a recording offers service. */
    function withOffers(interactive: boolean) {
        const base = fakeContext(interactive);
        const hides: number[] = [];
        const offered: { value?: string[] } = {};
        base.context.spinner = { show: () => undefined, hide: () => hides.push(1) };
        base.context.services = {
            get: (token: string) =>
                token === ICliCommandOffers_TOKEN
                    ? { offer: (_c: unknown, commands: string[]) => (offered.value = commands) }
                    : undefined,
        };
        return { ...base, hides, offered };
    }

    it('the table pager: error line, spinner hidden, exit 1, the numbered offers still made, the next command works', async () => {
        const pager = spyOn(lazyChunks, 'pager').and.rejectWith(new Error('Loading chunk pager failed'));
        const failing = withOffers(true);
        await run([TABLE, ACTIONS], failing.context);

        const text = failing.screen.join('\n');
        expect(text).toContain('Could not load the table pager: Loading chunk pager failed. Run the command again.');
        expect(failing.exits).toEqual([1]);
        expect(failing.offered.value).toEqual(['admin restart']);

        pager.and.resolveTo({ openTablePager: async () => ({ run: undefined }) } as any);
        const next = withOffers(true);
        await run([TABLE], next.context);
        expect(next.exits).toEqual([]);
        expect(pager).toHaveBeenCalledTimes(2);
    });

    it('the shell session: error line, exit 1, nothing opened, the next command works', async () => {
        const shell = spyOn(lazyChunks, 'shell').and.rejectWith(new Error('Loading chunk shell failed'));
        const failing = withOffers(true);
        await run([{ type: 'session', path: '/ws/v1/qd/shell' } as any], failing.context);

        expect(failing.screen.join('\n')).toContain('Could not load the shell session: Loading chunk shell failed. Run the command again.');
        expect(failing.exits).toEqual([1]);

        shell.and.callThrough();
        const next = withOffers(true);
        await run([{ type: 'text', value: 'fine' }], next.context);
        expect(next.screen).toEqual(['fine']);
        expect(next.exits).toEqual([]);
    });

    it('the renderer: the spinner is hidden too', async () => {
        spyOn(lazyChunks, 'live').and.rejectWith(new Error('offline'));
        const failing = withOffers(false);
        await run([HEADING], failing.context);
        expect(failing.screen.join('\n')).toContain('Could not load the output renderer: offline.');
        expect(failing.hides.length).toBeGreaterThan(0);
        expect(failing.exits).toEqual([1]);
    });

    it('an error the renderer itself throws on a block still gets the friendly line, the spinner hidden and exit code 1', async () => {
        const { ServerOutputRenderer } = await import('../lib/output/live');
        spyOn(ServerOutputRenderer.prototype, 'write').and.throwError('renderer bug');
        const failing = withOffers(false);
        await run([HEADING], failing.context);

        expect(failing.screen.join('\n')).toContain("Error communicating with server 'node': renderer bug");
        expect(failing.hides.length).toBeGreaterThan(0);
        expect(failing.exits).toEqual([1]);
    });

    it('Ctrl+C while the renderer is still loading returns to the prompt without waiting for the chunk', async () => {
        let release!: () => void;
        const gate = new Promise<void>((resolve) => (release = resolve));
        const real = await import('../lib/output/live');
        spyOn(lazyChunks, 'live').and.callFake(async () => {
            await gate;
            return real;
        });
        const controller = new AbortController();
        const { context, screen, exits } = withOffers(false);
        context.signal = controller.signal;

        let done = false;
        const running = run([HEADING], context).then(() => (done = true));
        await new Promise((r) => setTimeout(r, 20));
        expect(done).toBeFalse();

        controller.abort();
        await Promise.race([running, new Promise((r) => setTimeout(r, 500))]);
        expect(done).toBeTrue();
        expect(exits).toEqual([]);
        expect(screen.join('\n')).not.toContain('Could not load');

        release();
        await new Promise((r) => setTimeout(r, 20));
        // What was still queued is not drawn after the abort
        expect(screen.filter((l) => l.trim())).toEqual([]);
    });

    describe('a chunk that arrives after Ctrl+C is dropped', () => {
        /** Ctrl+C while the chunk loads, then the chunk resolves. */
        async function abortThenResolve(chunk: jasmine.Spy, resolveWith: unknown, outputs: CliServerOutput[]) {
            let release!: () => void;
            const gate = new Promise<void>((resolve) => (release = resolve));
            chunk.and.callFake(async () => {
                await gate;
                return resolveWith;
            });
            const controller = new AbortController();
            const ctx = withOffers(true);
            ctx.context.signal = controller.signal;
            const fullScreen = jasmine.createSpy('enterFullScreenMode');
            ctx.context.enterFullScreenMode = fullScreen;
            const running = run(outputs, ctx.context);
            await new Promise((r) => setTimeout(r, 20));
            controller.abort();
            await Promise.race([running, new Promise((r) => setTimeout(r, 500))]);
            const before = [...ctx.screen];
            release();
            await new Promise((r) => setTimeout(r, 30));
            return { ...ctx, fullScreen, before };
        }

        it('the pager never enters full-screen mode and nothing is written after the prompt', async () => {
            const openTablePager = jasmine.createSpy('openTablePager').and.resolveTo({ run: undefined });
            const { screen, before, offered } = await abortThenResolve(
                spyOn(lazyChunks, 'pager'),
                { openTablePager },
                [TABLE],
            );
            expect(openTablePager).not.toHaveBeenCalled();
            expect(screen).toEqual(before);
            expect(offered.value).toBeUndefined();
        });

        it('the live renderer draws nothing', async () => {
            const real = await import('../lib/output/live');
            const { screen } = await abortThenResolve(spyOn(lazyChunks, 'live'), real, [HEADING]);
            expect(screen.filter((l) => l.trim())).toEqual([]);
        });

        it('the shell session does not open', async () => {
            const runShellSession = jasmine.createSpy('runShellSession').and.resolveTo(undefined);
            const { screen } = await abortThenResolve(
                spyOn(lazyChunks, 'shell'),
                { SESSION_BASE_PROCESSOR: {}, blockSessionTexts: () => ({}), runShellSession },
                [{ type: 'session', path: '/ws/v1/qd/shell' } as any],
            );
            expect(runShellSession).not.toHaveBeenCalled();
            expect(screen).toEqual([]);
        });
    });
});
