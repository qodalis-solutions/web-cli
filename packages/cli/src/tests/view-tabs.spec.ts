import { Terminal } from '@xterm/xterm';
import { Subject } from 'rxjs';
import { CliViewTab, ICliExecutionContext, ICliOutputView, ICliTerminalWriter } from '@qodalis/cli-core';
import { CliInputReader } from '../lib/services/cli-input-reader';
import { CapturingTerminalWriter } from '../lib/services/capturing-terminal-writer';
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
    get open(): boolean {
        return this.stack.length > 1;
    }
    async key(chord: string | { key: string; shift?: boolean; ctrl?: boolean }): Promise<void> {
        await pressKey(this.top, chord);
    }
    async flush(): Promise<void> {
        await new Promise<void>((r) => this.terminal.write('', r));
    }
    /** Every non-empty row of the buffer, scrollback included, right-trimmed. */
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
        this.top.onResize?.(cols, rows);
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
    let reader: CliInputReader;
    let context: ICliExecutionContext;
    let view: ICliOutputView;
    let out: string[];

    const setup = (cols = 80, rows = 24, captured = false) => {
        host = new ScreenHost(cols, rows);
        reader = new CliInputReader(host);
        out = [];
        const inner = { writeln: (t = '') => out.push(t), write: (t: string) => out.push(t), writeError: (t: string) => out.push(t) } as unknown as ICliTerminalWriter;
        context = {
            terminal: host.terminal,
            reader,
            onAbort: host.onAbort,
            translator: { t: (_k: string, f: string) => f },
            writer: captured ? new CapturingTerminalWriter(inner, { muted: true }) : inner,
        } as unknown as ICliExecutionContext;
        view = viewFor(context);
    };

    const overview: CliViewTab = {
        title: 'Overview',
        render: (v) => v.keyValue([['Status', '◐ running'], ['Mode', 'worker']]),
    };
    const logs = (n = 40, badge = '12'): CliViewTab => ({ title: 'Logs', badge, render: byLines(lines(n)) });
    const settings: CliViewTab = { title: 'Settings', render: byLines(['theme  dark']) };

    /** Opens the view and waits until its frame is on the terminal. */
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
    });

    it('draws the current tab bold and underlined (1;4) and the others dim', async () => {
        setup();
        await open([overview, logs(), settings]);
        const raw = host.written.join('');
        expect(raw).toContain('\x1b[1;4mOverview');
        expect(raw).toMatch(/\x1b\[2mLogs/);
        // only the SGR codes the design allows
        const codes = [...raw.matchAll(/\x1b\[([0-9;]*)m/g)].flatMap((m) => m[1].split(';'));
        for (const c of codes) expect(['', '0', '1', '2', '3', '4', '7', '22', '39', '24', '23', '27'].includes(c) || /^(3[0-7]|9[0-7])$/.test(c)).withContext(`SGR ${c}`).toBeTrue();
        await host.key('q');
    });

    it('←/→ and Tab/Shift+Tab switch tabs and wrap; q resolves the index shown', async () => {
        setup();
        const changes: number[] = [];
        let { result } = await open([overview, logs(), settings], { onChange: (i: number) => changes.push(i) });
        await host.key('ArrowLeft'); // wraps to the last
        await host.key('q');
        expect(await result).toBe(2);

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
    });

    it('renders a tab once, on first show, and again at the new width after a resize', async () => {
        setup();
        let renders = 0;
        const counted: CliViewTab = { title: 'Counted', render: (v) => ((renders += 1), v.keyValue([['a', 'b']])) };
        const other: CliViewTab = { title: 'Other', render: byLines(['x']) };
        const { result } = await open([counted, other]);
        expect(renders).toBe(1);
        await host.key('ArrowRight');
        await host.key('ArrowLeft');
        await host.key('ArrowRight');
        await host.key('ArrowLeft');
        expect(renders).toBe(1);
        await host.resize(60, 24);
        await until(() => renders === 2);
        expect(renders).toBe(2);
        await host.key('q');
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
    });

    it('a render that never resolves still leaves with Esc', async () => {
        setup();
        const never: CliViewTab = { title: 'Never', render: () => new Promise<void>(() => undefined) };
        const { result } = await open([never, settings]);
        await host.key('Escape');
        expect(await result).toBe(0);
        expect(host.open).toBeFalse();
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
    });

    it('q leaves the title, the tab and all its lines in the scrollback and resolves its index', async () => {
        setup();
        const { result } = await open([overview, logs(), settings], { title: 'services · ticker' });
        await host.key('ArrowRight');
        await host.key('q');
        expect(await result).toBe(1);
        const screen = await host.screen();
        expect(screen).toEqual(['services · ticker · Logs', ...lines(40)]);
        expect(host.open).toBeFalse();
        expect(host.written.join('')).toContain('\x1b[1mservices · ticker · Logs');
    });

    it('without a title the scrollback starts with the tab title', async () => {
        setup();
        const { result } = await open([overview, settings]);
        await host.key('q');
        expect((await host.screen())[0]).toBe('Overview');
    });

    it('Ctrl+C resolves null and leaves no frame', async () => {
        setup();
        const { result } = await open([overview, logs(), settings]);
        await host.key({ key: 'c', ctrl: true });
        expect(await result).toBeNull();
        const screen = await host.screen();
        expect(screen.some((l) => l.includes('Overview') || l.includes('q close'))).toBeFalse();
        expect(host.open).toBeFalse();
    });

    it('the command\'s abort resolves null too', async () => {
        setup();
        const { result } = await open([overview, logs()]);
        host.onAbort.next();
        expect(await result).toBeNull();
        expect(host.open).toBeFalse();
    });

    it('captured output prints every tab under its title, with no frame, and resolves 0', async () => {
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
    });

    it('one tab is printed directly, without a frame or a section', async () => {
        setup();
        expect(await view.tabs([overview])).toBe(0);
        expect(host.open).toBeFalse();
        expect(out.map((l) => l.replace(/\x1b\[[0-9;]*m/g, ''))).toEqual(['Status  ◐ running', 'Mode    worker']);
    });

    it('no tabs: nothing, null', async () => {
        setup();
        expect(await view.tabs([])).toBeNull();
        expect(out).toEqual([]);
    });

    it('scrolls the tab row with ‹ and › when the titles do not fit, never wrapping', async () => {
        setup(40, 24);
        const wide = ['Overview of everything', 'Logs of the service', 'Settings and options', 'Metrics'].map((title) => ({ title, render: byLines([title]) }));
        const { result } = await open(wide);
        let row = (await host.viewport()).find((l) => l.includes('Overview'))!;
        expect(row).toContain('›');
        expect(row).not.toContain('‹');
        expect(row.length).toBeLessThanOrEqual(39);
        await host.key('End'); // scroll only
        await host.key('ArrowLeft'); // wrap to the last tab
        row = (await host.viewport()).find((l) => l.includes('Metrics'))!;
        expect(row).toContain('‹');
        expect(row).not.toContain('›');
        expect(row.length).toBeLessThanOrEqual(39);
        for (const l of await host.viewport()) expect(l.length).toBeLessThanOrEqual(39);
        await host.key('q');
    });

    it('a resize to 40×10 while open leaves one frame and no stray rows', async () => {
        setup();
        const { result } = await open([overview, logs(8), settings], { title: 'services · ticker' });
        await host.resize(40, 10);
        await until(async () => (await host.viewport()).some((l) => l.includes('q close') || l.includes('scroll')));
        const screen = await host.screen();
        expect(screen.filter((l) => l.includes('services · ticker')).length).toBe(1);
        expect(screen.filter((l) => l.includes('Overview')).length).toBe(1);
        expect(screen.filter((l) => l.includes('─'.repeat(10))).length).toBe(1);
        const rows = await host.viewport();
        expect(rows.length).toBeLessThanOrEqual(10);
        for (const l of rows) expect(l.length).toBeLessThanOrEqual(39);
        await host.key('q');
    });

    it('a tall tab resized to 40×10 is redrawn within the terminal, and leaving prints it whole', async () => {
        setup();
        const { result } = await open([overview, logs()], { initial: 1 });
        await host.resize(40, 10);
        await until(async () => (await host.viewport()).some((l) => l.includes('more')));
        const rows = await host.viewport();
        expect(rows.length).toBeLessThanOrEqual(10);
        expect(rows.filter((l) => l.includes('close')).length).toBe(1);
        await host.key('q');
        expect(await result).toBe(1);
        const screen = await host.screen();
        expect(screen.slice(-40)).toEqual(lines(40));
    });
});
