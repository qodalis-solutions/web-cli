import { Terminal } from '@xterm/xterm';
import { Subject } from 'rxjs';
import { CliForegroundColor, CliViewTab, ICliCommandProcessor, ICliExecutionContext, ICliOutputView, ICliTerminalWriter } from '@qodalis/cli-core';
import { CliInputReader } from '../lib/services/cli-input-reader';
import { CapturingTerminalWriter } from '../lib/services/capturing-terminal-writer';
import { CliTerminalWriter } from '../lib/services/cli-terminal-writer';
import { IInputMode, InputModeHost } from '../lib/input/input-mode';
import { viewFor } from '../lib/view/cli-output-view';
import { pressKey } from './press-key';

/** A host on a real xterm.js terminal, the mode below re-activated after a pop (as the real host does). */
class ScreenHost implements InputModeHost {
    onAbort = new Subject<void>();
    stack: IInputMode[] = [];
    terminal: Terminal;
    written: string[] = [];
    filePickerProvider: any = { isSupported: false, pickFiles: async () => null, pickDirectory: async () => null };

    constructor(private cols = 80, private rows = 24) {
        this.terminal = new Terminal({ cols, rows, allowProposedApi: true });
        const write = this.terminal.write.bind(this.terminal);
        this.terminal.write = ((data: string, cb?: () => void) => (this.written.push(String(data)), write(data, cb))) as any;
        this.stack.push({ handleInput: async () => undefined, handleKeyEvent: () => true });
    }
    writeToTerminal(text: string): void {
        this.terminal.write(text);
    }
    getTerminalRows(): number {
        return this.rows;
    }
    getTerminalCols(): number {
        return this.cols;
    }
    pushMode(mode: IInputMode): void {
        this.stack.push(mode);
        mode.activate?.();
    }
    popMode(): void {
        this.stack.pop();
        this.top?.activate?.();
    }
    get top(): IInputMode {
        return this.stack[this.stack.length - 1];
    }
    /** A full-screen program (or a prompt) is on top. */
    get open(): boolean {
        return this.stack.length > 1;
    }
    async key(chord: string | { key: string; shift?: boolean; ctrl?: boolean }): Promise<void> {
        await pressKey(this.top, chord);
    }
    async flush(): Promise<void> {
        await new Promise<void>((r) => this.terminal.write('', r));
    }
    /** Every non-empty row of the active buffer (scrollback included on the normal screen), right-trimmed. */
    async screen(): Promise<string[]> {
        await this.flush();
        const buffer = this.terminal.buffer.active;
        const lines: string[] = [];
        for (let i = 0; i < buffer.length; i++) {
            const text = (buffer.getLine(i)?.translateToString(true) ?? '').trimEnd();
            if (text.length > 0) lines.push(text);
        }
        return lines;
    }
    /** The rows the terminal shows now, empty ones dropped. */
    async viewport(): Promise<string[]> {
        await this.flush();
        const buffer = this.terminal.buffer.active;
        const lines: string[] = [];
        for (let i = 0; i < this.terminal.rows; i++) {
            lines.push((buffer.getLine(buffer.viewportY + i)?.translateToString(true) ?? '').trimEnd());
        }
        return lines.filter((l) => l.length > 0);
    }
    async resize(cols: number, rows: number): Promise<void> {
        await this.flush();
        this.cols = cols;
        this.rows = rows;
        this.terminal.resize(cols, rows);
    }
}

async function until(test: () => boolean | Promise<boolean>): Promise<void> {
    for (let i = 0; i < 400 && !(await test()); i++) await new Promise((r) => setTimeout(r, 5));
}

const lines = (n: number, prefix = 'line') => Array.from({ length: n }, (_v, i) => `${prefix} ${i + 1}`);
const byLines =
    (texts: string[]): CliViewTab['render'] =>
    (_view, writer) =>
        texts.forEach((t) => writer.writeln(t));

describe('context.view.tabs', () => {
    let host: ScreenHost;
    let context: ICliExecutionContext;
    let view: ICliOutputView;
    let inner: string[];
    let resizeSub: { dispose(): void } | undefined;

    const setup = (cols = 80, rows = 24, captured = false) => {
        host = new ScreenHost(cols, rows);
        inner = [];
        const sink = { writeln: (t = '') => inner.push(t), write: (t: string) => inner.push(t) } as unknown as ICliTerminalWriter;
        const ctx: any = {
            terminal: host.terminal,
            reader: new CliInputReader(host),
            onAbort: host.onAbort,
            translator: { t: (_k: string, f: string) => f },
            writer: captured ? new CapturingTerminalWriter(sink, { muted: true }) : new CliTerminalWriter(host.terminal),
            // The real host's full-screen mode: the alternate screen, the processor gets the keys and the resizes, a prompt comes back on exit
            enterFullScreenMode: (p: ICliCommandProcessor) => {
                host.terminal.write('\x1b[?1049h\x1b[H\x1b[?25l');
                resizeSub = host.terminal.onResize(({ cols: c, rows: r }) => p.onResize?.(c, r, ctx));
                host.pushMode({ handleInput: (d: string) => p.onData!(d, ctx), handleKeyEvent: () => true });
            },
            exitFullScreenMode: () => {
                resizeSub?.dispose();
                host.terminal.write('\x1b[?25h\x1b[?1049l');
                host.popMode();
                host.terminal.write('$ ');
            },
        };
        Object.defineProperty(ctx, 'view', { get: () => viewFor(ctx) });
        context = ctx;
        view = viewFor(context);
    };

    const overview: CliViewTab = {
        title: 'Overview',
        render: (v) => v.keyValue([['Status', '◐ running'], ['Mode', 'worker']]),
    };
    const logs = (n = 40, badge = '12'): CliViewTab => ({ title: 'Logs', badge, render: byLines(lines(n)) });
    const settings: CliViewTab = { title: 'Settings', render: byLines(['theme  dark']) };

    /** Opens the view and waits until its screen is drawn. */
    const open = async (tabs: CliViewTab[], options?: any) => {
        const result = view.tabs(tabs, options);
        await until(async () => host.open && (await host.viewport()).some((l) => l.includes('close')));
        return { result };
    };

    afterEach(() => host.terminal.dispose());

    it('draws the tabs as in the design (golden at 80×24)', async () => {
        setup();
        const { result } = await open([overview, logs(), settings], { title: 'services · ticker' });
        const rule = '─'.repeat(77);
        expect(await host.viewport()).toEqual([
            '  services · ticker',
            '  Overview   Logs 12   Settings',
            `  ${rule}`,
            '  Status  ◐ running',
            '  Mode    worker',
            '  ←/→ tab · 1–9 jump · ↑/↓ scroll · q close',
        ]);
        await host.key('q');
        await result;
    });

    it('draws on the alternate screen and the help row is the last row of the terminal', async () => {
        setup();
        const { result } = await open([overview, settings]);
        expect(host.terminal.buffer.active.type).toBe('alternate');
        const last = host.terminal.buffer.active.getLine(host.terminal.buffer.active.viewportY + 23)?.translateToString(true).trim();
        expect(last).toBe('←/→ tab · 1–9 jump · ↑/↓ scroll · q close');
        await host.key('q');
        await result;
        await host.flush();
        expect(host.terminal.buffer.active.type).toBe('normal');
    });

    it('draws the current tab bold and underlined (1;4) and the others dim, with the allowed SGR codes only', async () => {
        setup();
        const { result } = await open([overview, logs(), settings]);
        const raw = host.written.join('');
        expect(raw).toContain('\x1b[1;4mOverview');
        expect(raw).toMatch(/\x1b\[2mLogs/);
        const codes = [...raw.matchAll(/\x1b\[([0-9;]*)m/g)].flatMap((m) => m[1].split(';'));
        for (const c of codes) expect(['', '0', '1', '2', '3', '4', '7', '22', '39'].includes(c) || /^(3[0-7]|9[0-7])$/.test(c)).withContext(`SGR ${c}`).toBeTrue();
        await host.key('q');
        await result;
    });

    it('←/→ and Tab/Shift+Tab switch tabs and wrap; q resolves the index shown', async () => {
        setup();
        const changes: number[] = [];
        let { result } = await open([overview, logs(), settings], { onChange: (i: number) => changes.push(i) });
        await host.key('ArrowLeft'); // wraps to the last
        await host.key('q');
        expect(await result).toBe(2);

        host.terminal.dispose();
        setup();
        ({ result } = await open([overview, logs(), settings], { onChange: (i: number) => changes.push(i) }));
        await host.key('ArrowRight');
        await host.key('Tab');
        await host.key('Tab'); // 0 → 1 → 2 → 0
        await host.key('Tab');
        await host.key({ key: 'Tab', shift: true });
        await host.key('Enter');
        expect(await result).toBe(0);
        expect(changes).toEqual([2, 1, 2, 0, 1, 0]);
    });

    it('a digit jumps to that tab, one past the last is ignored', async () => {
        setup();
        const { result } = await open([overview, logs(), settings]);
        await host.key('3');
        await host.key('9');
        await host.key('2');
        await host.key('Escape');
        expect(await result).toBe(1);
    });

    it('scrolls a tall tab: 18 lines and "↓ 22 more" at 24 rows, PageDown then "↑ 18 more"', async () => {
        setup();
        const { result } = await open([overview, logs()], { title: 'services · ticker', initial: 1 });
        let rows = await host.viewport();
        expect(rows.filter((l) => /^ {2}line \d+$/.test(l)).length).toBe(18);
        expect(rows).toContain('  ↓ 22 more');
        expect(rows.length).toBeLessThanOrEqual(24);
        await host.key('PageDown');
        rows = await host.viewport();
        expect(rows).toContain('  ↑ 18 more');
        expect(rows).toContain('  line 19');
        await host.key('End');
        rows = await host.viewport();
        expect(rows).toContain('  line 40');
        expect(rows.some((l) => /↓ \d+ more/.test(l))).toBeFalse();
        await host.key('ArrowUp');
        expect(await host.viewport()).toContain('  line 22');
        await host.key('Home');
        expect(await host.viewport()).toContain('  line 1');
        await host.key('q');
        await result;
    });

    it('uses the whole height: without a title a 40-line tab shows 19 lines at 24 rows', async () => {
        setup();
        const { result } = await open([overview, logs()], { initial: 1 });
        const rows = await host.viewport();
        expect(rows.filter((l) => /^ {2}line \d+$/.test(l)).length).toBe(19);
        expect(rows).toContain('  ↓ 21 more');
        await host.key('q');
        await result;
    });

    it('a terminal under 5 rows shows the tab row and as many body rows as fit, no help row', async () => {
        setup(80, 4);
        const result = view.tabs([overview, logs()], { title: 'x', initial: 1 });
        await until(async () => (await host.viewport()).some((l) => l.includes('line 1')));
        const rows = await host.viewport();
        expect(rows.length).toBeLessThanOrEqual(4);
        expect(rows[0]).toContain('Overview');
        expect(rows.some((l) => l.includes('close'))).toBeFalse();
        expect(rows).toContain('  line 1');
        await host.key('q');
        expect(await result).toBe(1);
        await host.flush();
        expect(host.terminal.buffer.active.type).toBe('normal');
    });

    it('renders a tab once, and again only when the width changed', async () => {
        setup();
        let renders = 0;
        const counted: CliViewTab = { title: 'Counted', render: (v) => ((renders += 1), v.keyValue([['a', 'b']])) };
        const other: CliViewTab = { title: 'Other', render: byLines(['x']) };
        const { result } = await open([counted, other]);
        expect(renders).toBe(1);
        await host.key('ArrowRight');
        await host.key('ArrowLeft');
        expect(renders).toBe(1);
        await host.resize(80, 12); // the height only
        await host.flush();
        expect(renders).toBe(1);
        await host.resize(60, 12);
        await until(() => renders === 2);
        expect(renders).toBe(2);
        await host.key('q');
        await result;
    });

    it('never renders one tab twice at once: a resize during a render renders once more when it settles, the old lines stay shown', async () => {
        setup();
        let running = 0;
        let peak = 0;
        let calls = 0;
        const releases: (() => void)[] = [];
        const tab: CliViewTab = {
            title: 'Data',
            render: async (_v, w) => {
                const n = ++calls;
                running++;
                peak = Math.max(peak, running);
                if (n > 1) await new Promise<void>((resolve) => releases.push(resolve));
                w.writeln(`data ${n}`);
                running--;
            },
        };
        const { result } = await open([tab, settings]);
        expect(await host.viewport()).toContain('  data 1');
        await host.resize(70, 24);
        await host.resize(60, 24);
        await host.resize(50, 24);
        await until(() => releases.length === 1);
        expect(calls).toBe(2);
        // the last good lines stay while the new ones are made, with a note
        let rows = await host.viewport();
        expect(rows).toContain('  data 1');
        expect(rows.some((l) => l.includes('Loading…'))).toBeTrue();
        releases[0]();
        await until(() => releases.length === 2);
        expect(calls).toBe(3); // once more for the widths that came meanwhile
        releases[1]();
        await until(async () => (await host.viewport()).includes('  data 3'));
        expect(peak).toBe(1);
        expect(await host.viewport()).toContain('  data 3');
        await host.key('q');
        await result;
        rows = await host.screen();
        expect(rows).toEqual(['Data', 'data 3']);
    });

    it('q while a tab renders again prints its last good lines, not only the title', async () => {
        setup();
        let calls = 0;
        const tab: CliViewTab = {
            title: 'Data',
            render: async (_v, w) => {
                if (++calls > 1) await new Promise<void>(() => undefined);
                w.writeln('first data');
            },
        };
        const { result } = await open([tab, settings]);
        await host.resize(60, 24);
        await until(() => calls === 2);
        await host.key('q');
        expect(await result).toBe(0);
        expect(await host.screen()).toEqual(['Data', 'first data']);
    });

    it('shows ◐ Loading… while a render is pending and keeps the other tab usable', async () => {
        setup();
        let release!: () => void;
        const slow: CliViewTab = {
            title: 'Slow',
            render: (_v, w) =>
                new Promise<void>((resolve) => {
                    release = () => (w.writeln('done loading'), resolve());
                }),
        };
        const { result } = await open([slow, settings]);
        expect(await host.viewport()).toContain('  ◐ Loading…');
        await host.key('ArrowRight');
        expect(await host.viewport()).toContain('  theme  dark');
        await host.key('ArrowLeft');
        expect(await host.viewport()).toContain('  ◐ Loading…');
        release();
        await until(async () => (await host.viewport()).includes('  done loading'));
        expect(await host.viewport()).toContain('  done loading');
        await host.key('q');
        await result;
    });

    it('a render that never resolves still leaves with Esc, and its late lines are ignored after the close', async () => {
        setup();
        let late!: () => void;
        const never: CliViewTab = {
            title: 'Never',
            render: (_v, w) =>
                new Promise<void>((resolve) => {
                    late = () => (w.writeln('too late'), resolve());
                }),
        };
        const { result } = await open([never, settings]);
        await host.key('Escape');
        expect(await result).toBe(0);
        expect(host.open).toBeFalse();
        late();
        await host.flush();
        expect(await host.screen()).toEqual(['Never']);
    });

    it('a render that throws shows ✕ <message> in that tab only', async () => {
        setup();
        const broken: CliViewTab = {
            title: 'Broken',
            render: () => {
                throw new Error('boom');
            },
        };
        const { result } = await open([overview, broken]);
        expect((await host.viewport()).some((l) => l.includes('✕ boom'))).toBeFalse();
        await host.key('ArrowRight');
        await until(async () => (await host.viewport()).some((l) => l.includes('✕ boom')));
        expect(await host.viewport()).toContain('  ✕ boom');
        await host.key('ArrowLeft');
        expect(await host.viewport()).toContain('  Status  ◐ running');
        await host.key('q');
        await result;
    });

    it('a prompt or another tabbed view asked from a render is refused, and nothing opens after the close', async () => {
        setup();
        const asks: CliViewTab = {
            title: 'Asks',
            render: async () => {
                await context.reader.readLine('Filter: ');
            },
        };
        const nests: CliViewTab = {
            title: 'Nests',
            render: async () => {
                await context.view.tabs([overview, settings]);
            },
        };
        const { result } = await open([asks, nests]);
        await until(async () => (await host.viewport()).some((l) => l.includes('Not available while a tabbed view is open')));
        expect(await host.viewport()).toContain('  ✕ Not available while a tabbed view is open');
        await host.key('ArrowRight');
        await until(async () => (await host.viewport()).some((l) => l.includes('Not available while a tabbed view is open')));
        expect(await host.viewport()).toContain('  ✕ Not available while a tabbed view is open');
        await host.key('q');
        await result;
        await new Promise((r) => setTimeout(r, 30));
        expect(host.stack.length).toBe(1);
        // and a prompt is possible again afterwards
        const answer = context.reader.readConfirm('Go on?');
        await until(() => host.open);
        expect(host.open).toBeTrue();
        await host.key('y');
        expect(await answer).toBeTrue();
    });

    it('a tab\'s writer is the terminal\'s own: same glyphs, colours, tables; only images and files are refused', async () => {
        setup();
        const rich: CliViewTab = {
            title: 'Rich',
            render: (_v, w) => {
                w.writeSuccess('saved');
                w.writeError('broke');
                w.writeWarning('careful');
                w.writeInfo('fyi');
                w.writeln(w.wrapInColor('green text', CliForegroundColor.Green));
                w.writeTable(['A', 'B'], [['1', '2']]);
                w.writeKeyValue([['k', 'v']]);
                w.writeList(['one', 'two']);
                w.writeDivider({ length: 10 });
                w.writeLink('site', 'https://example.com');
            },
        };
        const picture: CliViewTab = {
            title: 'Picture',
            render: async (_v, w) => {
                await w.writeImage('x');
            },
        };
        const { result } = await open([rich, picture]);
        const rows = await host.viewport();
        expect(rows.some((l) => l.includes('✔ saved'))).toBeTrue();
        expect(rows.some((l) => l.includes('✘ broke'))).toBeTrue();
        expect(rows.some((l) => l.includes('⚠ careful'))).toBeTrue();
        expect(rows.some((l) => l.includes('ℹ fyi'))).toBeTrue();
        expect(rows).toContain('  green text');
        expect(rows.some((l) => /A \| B/.test(l))).toBeTrue();
        expect(rows.some((l) => l.includes('one'))).toBeTrue();
        expect(rows).toContain('  ----------');
        // the colour reached the screen: the tick of "saved" is green
        const buffer = host.terminal.buffer.active;
        const y = rows.findIndex((l) => l.includes('✔ saved'));
        const cell = buffer.getLine(buffer.viewportY + y + 0)?.getCell(rows[y].indexOf('✔'));
        expect(cell?.isFgPalette() ? cell.getFgColor() : -1).toBe(2);
        await host.key('ArrowRight');
        await until(async () => (await host.viewport()).some((l) => l.includes('Not available inside a tab')));
        expect(await host.viewport()).toContain('  ✕ Not available inside a tab');
        await host.key('q');
        await result;
    });

    it('cuts rows by visible cells: a link cell is not cut by its URL and a cut row closes its link', async () => {
        setup(40, 24);
        const linked: CliViewTab = {
            title: 'Links',
            render: (v) => v.keyValue([['docs', { text: 'the docs', link: 'https://example.com/a/very/long/path/that/goes/on/and/on' }]]),
        };
        const { result } = await open([linked, settings]);
        const rows = await host.viewport();
        expect(rows.find((l) => l.includes('docs'))).toContain('the docs');
        expect(rows.find((l) => l.includes('docs'))).not.toContain('…');
        expect(host.written.join('')).toContain('\x1b]8;;\x07\x1b[0m');
        await host.key('q');
        await result;
    });

    it('renders at the width the rows are cut at: a wrapped value loses no cell', async () => {
        setup(40, 24);
        const wide: CliViewTab = { title: 'Wide', render: (v) => v.keyValue([['key', 'word '.repeat(30)]]) };
        const { result } = await open([wide, settings]);
        const rows = await host.viewport();
        expect(rows.filter((l) => l.includes('…')).length).toBe(0);
        await host.key('q');
        await result;
    });

    it('q leaves the title, the tab and all its lines on the normal screen and resolves its index', async () => {
        setup();
        const { result } = await open([overview, logs(), settings], { title: 'services · ticker' });
        await host.key('ArrowRight');
        await host.key('q');
        expect(await result).toBe(1);
        expect(await host.screen()).toEqual(['services · ticker · Logs', ...lines(40)]);
        expect(host.open).toBeFalse();
    });

    it('without a title the printed output starts with the tab title', async () => {
        setup();
        const { result } = await open([overview, settings]);
        await host.key('q');
        await result;
        expect((await host.screen())[0]).toBe('Overview');
    });

    it('Ctrl+C resolves null and leaves one dim line: ✕ <title> cancelled', async () => {
        setup();
        let { result } = await open([overview, logs(), settings], { title: 'services · ticker' });
        await host.key({ key: 'c', ctrl: true });
        expect(await result).toBeNull();
        expect(await host.screen()).toEqual(['✕ services · ticker  cancelled']);
        expect(host.open).toBeFalse();

        host.terminal.dispose();
        setup();
        ({ result } = await open([overview, logs(), settings]));
        await host.key('ArrowRight');
        await host.key({ key: 'c', ctrl: true });
        expect(await result).toBeNull();
        expect(await host.screen()).toEqual(['✕ Logs  cancelled']);
    });

    it('the command\'s abort resolves null too', async () => {
        setup();
        const { result } = await open([overview, logs()]);
        host.onAbort.next();
        expect(await result).toBeNull();
        expect(host.open).toBeFalse();
        expect(await host.screen()).toEqual(['✕ Overview  cancelled']);
    });

    it('captured output prints every tab under its title, with no screen, and resolves 0', async () => {
        setup(80, 24, true);
        const result = await view.tabs([overview, logs(3), settings]);
        expect(result).toBe(0);
        expect(host.open).toBeFalse();
        const text = (context.writer as CapturingTerminalWriter).getCapturedText();
        expect(text).toContain('Overview');
        expect(text).toContain('Status: ◐ running');
        expect(text.indexOf('Logs')).toBeGreaterThan(text.indexOf('Overview'));
        expect(text).toContain('line 3');
        expect(text.indexOf('Settings')).toBeGreaterThan(text.indexOf('line 3'));
        expect(text).toContain('theme  dark');
        // plain text: no escape codes
        expect(text).not.toContain('\x1b');
    });

    it('captured and single-tab output give render the same kind of writer as the screen does', async () => {
        setup(80, 24, true);
        const rich: CliViewTab = { title: 'Rich', render: (_v, w) => (w.writeSuccess('saved'), w.writeTable(['A'], [['1']])) };
        await view.tabs([rich, settings]);
        const text = (context.writer as CapturingTerminalWriter).getCapturedText();
        expect(text).toContain('✔ saved');
        expect(text).toContain('A');
        host.terminal.dispose();
        setup();
        await view.tabs([rich]);
        expect((await host.screen()).some((l) => l.includes('✔ saved'))).toBeTrue();
        host.terminal.dispose();
        setup();
        await view.tabs([{ title: 'Tasks', render: (v) => v.tasks().then(() => undefined) }]);
        expect((await host.screen()).some((l) => l.includes('Not available inside a tab'))).toBeTrue();
    });

    it('one tab is printed directly, without the screen or a section', async () => {
        setup();
        expect(await view.tabs([overview])).toBe(0);
        expect(host.open).toBeFalse();
        expect(await host.screen()).toEqual(['Status  ◐ running', 'Mode    worker']);
    });

    it('no tabs: nothing, null', async () => {
        setup();
        expect(await view.tabs([])).toBeNull();
        expect(await host.screen()).toEqual([]);
    });

    it('scrolls the tab row with ‹ and › when the titles do not fit, never wrapping', async () => {
        setup(40, 24);
        const wide = ['Overview of everything', 'Logs of the service', 'Settings and options', 'Metrics'].map((title) => ({ title, render: byLines([title]) }));
        const { result } = await open(wide);
        let row = (await host.viewport()).find((l) => l.includes('Overview'))!;
        expect(row).toContain('›');
        expect(row).not.toContain('‹');
        expect(row.length).toBeLessThanOrEqual(39);
        await host.key('ArrowLeft'); // wrap to the last tab
        row = (await host.viewport()).find((l) => l.includes('Metrics'))!;
        expect(row).toContain('‹');
        expect(row).not.toContain('›');
        for (const l of await host.viewport()) expect(l.length).toBeLessThanOrEqual(39);
        await host.key('q');
        await result;
    });

    it('a resize while open only redraws: nothing of the screen reaches the scrollback, at any size', async () => {
        setup();
        const { result } = await open([overview, logs()], { title: 'services · ticker', initial: 1 });
        await host.resize(40, 10);
        await until(async () => (await host.viewport()).some((l) => l.includes('more')));
        expect((await host.viewport()).length).toBeLessThanOrEqual(10);
        await host.resize(30, 6);
        await host.resize(100, 30);
        await host.resize(40, 10);
        await host.flush();
        await host.key('q');
        expect(await result).toBe(1);
        expect(await host.screen()).toEqual(['services · ticker · Logs', ...lines(40)]);
    });
});
