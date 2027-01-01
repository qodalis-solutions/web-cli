/** The tabbed view (`context.view.tabs`): a lazy chunk, reached only through `import()`. */
import { CliViewTab, CliViewTabsOptions, ICliOutputView, ICliTerminalWriter, stripAnsi, truncateToWidth, visibleLength } from '@qodalis/cli-core';
import { InputModeHost } from '../input/input-mode';
import { InputModeBase } from '../input/modes/input-mode-base';
import { render, renderBadge } from './view-renderer';
import type { ViewEnv } from './view-style';

const NOT_IN_A_TAB = 'Not available inside a tab';
/** Rows of the frame besides the tab's own lines: title, tab row, rule, the two scroll rows and the help row. */
const CHROME_ROWS = 6;
const INDENT = '  ';
/** The help row, the longest text that fits the width first. */
const HELP = ['←/→ tab · 1–9 jump · ↑/↓ scroll · q close', '←/→ tab · ↑/↓ scroll · q close', '←/→ tab · q close', 'q close'];

const dim = (text: string) => `\x1b[2m${text}\x1b[0m`;
const bold = (text: string) => `\x1b[1m${text}\x1b[0m`;
const red = (text: string) => `\x1b[31m${text}\x1b[0m`;
/** Text that becomes one row: controls gone. */
const oneRow = (text: string) => text.replace(/[\u0000-\u001f\u007f]+/g, ' ');

/** A writer that collects styled lines instead of writing them; what a tab cannot do (prompts, progress, full screen) throws. */
function collectingWriter(out: string[]): ICliTerminalWriter {
    let pending = '';
    const line = (text: string) => text.split(/\r?\n/).forEach((l) => out.push(l));
    const styled = (color: number, icon: string) => (message: string) => line(`\x1b[${color}m${icon} ${message}\x1b[0m`.replace(/\r?\n/g, `\x1b[0m\n\x1b[${color}m`));
    const base: Partial<ICliTerminalWriter> & { flush(): void } = {
        write(text: string) {
            const parts = (pending + text).split(/\r?\n/);
            pending = parts.pop() ?? '';
            parts.forEach((l) => out.push(l));
        },
        writeln(text = '') {
            line(pending + text);
            pending = '';
        },
        writeSuccess: styled(32, '✔'),
        writeInfo: styled(36, 'ℹ'),
        writeWarning: styled(33, '▲'),
        writeError: styled(31, '✕'),
        flush() {
            if (pending) out.push(pending);
            pending = '';
        },
    };
    return new Proxy(base, {
        get: (target, key) =>
            key in target ? (target as any)[key] : typeof key === 'symbol' || key === 'then' ? undefined : () => {
                throw new Error(NOT_IN_A_TAB);
            },
    }) as unknown as ICliTerminalWriter;
}

/** A view that collects the lines its methods render, at the env's width. */
function collectingView(out: string[], env: ViewEnv): ICliOutputView {
    const add = (kind: string, ...args: unknown[]) => void out.push(...render(kind, args, env));
    return {
        table: async (...a) => add('table', ...a),
        keyValue: async (...a) => add('keyValue', ...a),
        tree: async (...a) => add('tree', ...a),
        list: async (...a) => add('list', ...a),
        section: async (...a) => add('section', ...a),
        error: async (...a) => add('error', ...a),
        hint: async (...a) => add('hint', ...a),
        tasks: async () => {
            throw new Error(NOT_IN_A_TAB);
        },
        tabs: async () => {
            throw new Error(NOT_IN_A_TAB);
        },
        badge: (status, label) => renderBadge(status, label, env),
        ready: async () => undefined,
    };
}

/** What a tab draws, as lines at the env's width. */
export async function collectTab(tab: CliViewTab, env: ViewEnv): Promise<string[]> {
    const out: string[] = [];
    const writer = collectingWriter(out);
    await tab.render(collectingView(out, env), writer);
    (writer as unknown as { flush(): void }).flush();
    return out;
}

/** Captured output, a single tab, a terminal without a reader: every tab in order, each under its title when there are several. */
export async function printTabs(view: ICliOutputView, writer: ICliTerminalWriter, tabs: CliViewTab[]): Promise<number> {
    for (const tab of tabs) {
        if (tabs.length > 1) await view.section(tab.title);
        try {
            await tab.render(view, writer);
        } catch (e) {
            await view.error(e instanceof Error ? e.message : String(e));
        }
    }
    return 0;
}

interface TabState {
    status: 'idle' | 'loading' | 'ready' | 'failed';
    lines: string[];
    /** Bumped by every render start: an answer of an older one is dropped. */
    gen: number;
    offset: number;
}

/** The tabbed view as an input mode: draws its whole frame itself and erases it when it closes. */
export class ViewTabsMode extends InputModeBase<number> {
    private readonly states: TabState[];
    private current: number;
    /** Rows the frame took when drawn, and the start of its first row (to find it again after a resize). */
    private drawn = 0;
    private firstRowKey = '';

    constructor(
        host: InputModeHost,
        resolve: (value: number | null) => void,
        private readonly tabs: CliViewTab[],
        private readonly options: CliViewTabsOptions | undefined,
        /** The env to render a tab with, for a width in cells. */
        private readonly envFor: (cols: number) => ViewEnv,
    ) {
        super(host, resolve, '');
        this.deferFooter = true;
        this.states = tabs.map(() => ({ status: 'idle', lines: [], gen: 0, offset: 0 }));
        const initial = options?.initial ?? 0;
        this.current = Number.isInteger(initial) ? Math.min(Math.max(initial, 0), tabs.length - 1) : 0;
    }

    activate(): void {
        this.ensure(this.current);
        this.draw();
    }

    override handleKeyEvent(event: KeyboardEvent): boolean {
        if (event.code === 'KeyC' && event.ctrlKey) {
            this.cancel();
            return false;
        }
        if (event.code === 'Escape') {
            this.close();
            return false;
        }
        return true;
    }

    async handleInput(data: string): Promise<void> {
        if (this.isResolved) return;
        if (data === '\x03') return this.cancel();
        const window = this.windowSize();
        switch (data) {
            case '\x1b[C':
            case '\x1bOC':
            case '\t':
                return this.go(this.current + 1);
            case '\x1b[D':
            case '\x1bOD':
            case '\x1b[Z':
                return this.go(this.current - 1);
            case '\x1b[A':
            case '\x1bOA':
                return this.scroll(-1);
            case '\x1b[B':
            case '\x1bOB':
                return this.scroll(1);
            case '\x1b[5~':
                return this.scroll(-window);
            case '\x1b[6~':
                return this.scroll(window);
            case '\x1b[H':
            case '\x1b[1~':
            case '\x1bOH':
                return this.scroll(-Infinity);
            case '\x1b[F':
            case '\x1b[4~':
            case '\x1bOF':
                return this.scroll(Infinity);
            case 'q':
            case 'Q':
            case '\r':
                return this.close();
        }
        if (/^[1-9]$/.test(data) && Number(data) <= this.tabs.length) this.go(Number(data) - 1, false);
    }

    onResize(): void {
        if (this.isResolved) return;
        this.erase(true);
        // Every tab is drawn again at the new width, the one showing now first
        this.states.forEach((s) => Object.assign(s, { status: 'idle', gen: s.gen + 1 }));
        this.ensure(this.current);
        this.draw();
    }

    /** The command's abort and Ctrl+C: the frame goes, nothing of the tabs stays. */
    protected override cancel(): void {
        if (this.isResolved) return;
        this.erase();
        this.host.terminal.write(`\x1b[?25h${dim('✕ cancelled')}`);
        this.resolveAndPop(null as unknown as number);
    }

    /** Erases the frame, leaves the shown tab in the scrollback as if it had been printed, and resolves its index. */
    private close(): void {
        if (this.isResolved) return;
        const tab = this.tabs[this.current];
        const state = this.states[this.current];
        const title = this.options?.title ? `${this.options.title} · ${tab.title}` : tab.title;
        const body = state.status === 'ready' || state.status === 'failed' ? state.lines : [];
        this.erase();
        this.host.terminal.write('\x1b[?25h' + [bold(oneRow(title)), ...body].join('\r\n'));
        this.resolveAndPop(this.current);
    }

    private windowSize(): number {
        return Math.max(1, this.host.getTerminalRows() - CHROME_ROWS);
    }

    private go(index: number, wrap = true): void {
        const count = this.tabs.length;
        const next = wrap ? (index + count) % count : index;
        if (next === this.current) return;
        this.current = next;
        this.ensure(next);
        this.draw();
        try {
            this.options?.onChange?.(next);
        } catch {
            // a callback of the command must not break the view
        }
    }

    private scroll(by: number): void {
        const state = this.states[this.current];
        const max = Math.max(0, state.lines.length - this.windowSize());
        const offset = Math.min(max, Math.max(0, state.offset + by));
        if (offset === state.offset) return;
        state.offset = offset;
        this.draw();
    }

    /** Renders a tab the first time it is shown (and again after a resize); its frame is redrawn when the lines arrive. */
    private ensure(index: number): void {
        const state = this.states[index];
        if (state.status !== 'idle') return;
        state.status = 'loading';
        state.lines = [];
        const gen = ++state.gen;
        const done = (status: 'ready' | 'failed', lines: string[]) => {
            if (gen !== state.gen || this.isResolved) return;
            state.status = status;
            state.lines = lines;
            state.offset = Math.min(state.offset, Math.max(0, lines.length - this.windowSize()));
            if (index === this.current) this.draw();
        };
        const env = this.envFor(Math.max(1, this.host.getTerminalCols() - INDENT.length));
        let run: Promise<string[]>;
        try {
            run = collectTab(this.tabs[index], env);
        } catch (e) {
            run = Promise.reject(e);
        }
        run.then(
            (lines) => done('ready', lines),
            (e) => done('failed', [red(`✕ ${oneRow(e instanceof Error ? e.message : String(e))}`)]),
        );
    }

    /** The tab row: the current tab bold and underlined, the others dim; cut to the width, scrolled to keep the current visible. */
    private tabRow(): string {
        const room = Math.max(1, this.host.getTerminalCols() - 1 - INDENT.length);
        const items = this.tabs.map((tab, i) => {
            const title = oneRow(tab.title);
            const badge = tab.badge ? oneRow(tab.badge) : '';
            const width = visibleLength(title) + (badge ? 1 + visibleLength(badge) : 0);
            const text = i === this.current ? `\x1b[1;4m${title}\x1b[0m${badge ? ` ${dim(badge)}` : ''}` : dim(badge ? `${title} ${badge}` : title);
            return { text, width };
        });
        const fits = (a: number, b: number) => {
            const span = items.slice(a, b + 1).reduce((sum, it) => sum + it.width, 0) + 3 * (b - a);
            return span + (a > 0 ? 2 : 0) + (b < items.length - 1 ? 2 : 0) <= room;
        };
        let a = this.current;
        let b = this.current;
        for (;;) {
            if (b + 1 < items.length && fits(a, b + 1)) b++;
            else if (a > 0 && fits(a - 1, b)) a--;
            else break;
        }
        const row = (a > 0 ? `${dim('‹')} ` : INDENT) + items.slice(a, b + 1).map((it) => it.text).join('   ') + (b < items.length - 1 ? ` ${dim('›')}` : '');
        return row;
    }

    private frame(): string[] {
        const cols = this.host.getTerminalCols();
        const rows: string[] = [];
        if (this.options?.title) rows.push(INDENT + bold(oneRow(this.options.title)));
        rows.push(this.tabRow());
        rows.push(INDENT + '─'.repeat(Math.max(1, cols - 1 - INDENT.length)));
        const state = this.states[this.current];
        const size = this.windowSize();
        const body = state.status === 'ready' || state.status === 'failed' ? state.lines : [dim('◐ Loading…')];
        const offset = Math.min(state.offset, Math.max(0, body.length - size));
        if (offset > 0) rows.push(INDENT + dim(`↑ ${offset} more`));
        body.slice(offset, offset + size).forEach((line) => rows.push(INDENT + line.replace(/\t/g, '    ')));
        const below = body.length - offset - size;
        if (below > 0) rows.push(INDENT + dim(`↓ ${below} more`));
        const room = cols - 1 - INDENT.length;
        rows.push(INDENT + dim(HELP.find((h) => visibleLength(h) <= room) ?? HELP[HELP.length - 1]));
        // Every row stays one row: the redraw counts rows by the frame's own rows
        return rows.map((r) => truncateToWidth(r.replace(/[\r\n]/g, ' '), Math.max(1, cols - 1)) + '\x1b[0m');
    }

    private draw(): void {
        if (this.isResolved) return;
        const rows = this.frame();
        this.firstRowKey = stripAnsi(rows[0]).trimEnd().slice(0, 12);
        const up = this.drawn > 1 ? `\x1b[${this.drawn - 1}A` : '';
        this.host.terminal.write(`\x1b[?25l${up}\r\x1b[J${rows.join('\r\n')}`);
        this.drawn = rows.length;
    }

    /** Takes the frame off the terminal; the cursor rests where its first row began. */
    private erase(reflowed = false): void {
        if (this.drawn === 0) return;
        // Only after a resize are the frame's rows not the ones drawn: the terminal re-wrapped them
        const up = reflowed ? this.findTop() : this.drawn - 1;
        this.host.terminal.write((up > 0 ? `\x1b[${up}A` : '') + '\r\x1b[J');
        this.drawn = 0;
    }

    /** How many rows above the cursor the frame's first row is: read from the terminal's buffer (the terminal re-wrapped it after a resize). */
    private findTop(): number {
        const buffer = (this.host.terminal as { buffer?: { active?: any } } | undefined)?.buffer?.active;
        if (buffer && this.firstRowKey) {
            for (let up = 0; up <= Math.min(buffer.cursorY, 200); up++) {
                const line = buffer.getLine(buffer.baseY + buffer.cursorY - up);
                if (!line) break;
                if (!line.isWrapped && line.translateToString(true).startsWith(this.firstRowKey)) return up;
            }
        }
        return Math.max(0, this.drawn - 1);
    }
}
