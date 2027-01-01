/** The tabbed view (`context.view.tabs`): a lazy chunk, reached only through `import()`. */
import {
    CliViewTab,
    CliViewTabsOptions,
    ICliCommandProcessor,
    ICliExecutionContext,
    ICliOutputView,
    ICliTerminalWriter,
    stripAnsi,
    visibleLength,
} from '@qodalis/cli-core';
import { render, renderBadge } from './view-renderer';
import { fitRow, TitleItem, titleRow } from './view-rows';
import type { ViewEnv } from './view-style';

const NOT_IN_A_TAB = 'Not available inside a tab';
export const TABS_OPEN = 'Not available while a tabbed view is open';
const INDENT = '  ';
/** The help row, the longest text that fits the width first. */
const HELP = ['←/→ tab · 1–9 jump · ↑/↓ scroll · q close', '←/→ tab · ↑/↓ scroll · q close', '←/→ tab · q close', 'q close'];

const dim = (text: string) => `\x1b[2m${text}\x1b[0m`;
const bold = (text: string) => `\x1b[1m${text}\x1b[0m`;
const red = (text: string) => `\x1b[31m${text}\x1b[0m`;
/** Text that becomes one row: controls gone. */
const oneRow = (text: string) => text.replace(/[\u0000-\u001f\u007f]+/g, ' ');

/** What the eager side hands in: a terminal writer over a fake terminal that collects (the real writer class lives in the core). */
export type MakeWriter = (terminal: { cols: number; write(text: string): void; writeln(text?: string): void }) => ICliTerminalWriter;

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

/** What a tab draws, as lines at the env's width: the writer is the terminal's own, writing into the capture. */
export async function collectTab(tab: CliViewTab, env: ViewEnv, makeWriter: MakeWriter): Promise<string[]> {
    const out: string[] = [];
    let pending = '';
    const split = (text: string) => text.split(/\r?\n/);
    const terminal = {
        cols: Number.isFinite(env.cols) ? env.cols : 120,
        write(text: string) {
            const parts = split(pending + text);
            pending = parts.pop() ?? '';
            out.push(...parts);
        },
        writeln(text = '') {
            out.push(...split(pending + text));
            pending = '';
        },
    };
    const writer = makeWriter(terminal);
    // What cannot be shown as collected lines
    for (const name of ['writeImage', 'writeToFile'] as const) {
        (writer as any)[name] = () => {
            throw new Error(NOT_IN_A_TAB);
        };
    }
    await tab.render(collectingView(out, env), writer);
    if (pending) out.push(pending);
    return env.color ? out : out.map((l) => stripAnsi(l));
}

/** Captured output and a single tab: the same collected lines, printed in order, each tab under its title when there are several. */
export async function printTabs(
    view: ICliOutputView,
    writer: ICliTerminalWriter,
    env: ViewEnv,
    tabs: CliViewTab[],
    makeWriter: MakeWriter,
): Promise<number> {
    for (const tab of tabs) {
        if (tabs.length > 1) await view.section(tab.title);
        try {
            (await collectTab(tab, env, makeWriter)).forEach((line) => writer.writeln(line));
        } catch (e) {
            await view.error(e instanceof Error ? e.message : String(e));
        }
    }
    return 0;
}

interface TabState {
    /** `idle`: not shown yet; `loading`: first render running; `ready` / `failed`: there are lines to show. */
    status: 'idle' | 'loading' | 'ready' | 'failed';
    /** The last good lines (or the error row): they stay shown while a render at a new width runs. */
    lines: string[];
    running: boolean;
    /** The width changed since the lines were made. */
    stale: boolean;
    offset: number;
}

/**
 * The tabbed view: a full-screen program (the alternate screen, like a pager). It draws the whole screen each time,
 * so a resize only redraws, and when it closes the shown tab is printed on the normal screen.
 */
class TabsScreen implements ICliCommandProcessor {
    command = 'tabs';
    description = 'Tabs';

    private readonly states: TabState[];
    private current: number;
    private closed = false;
    private unlock?: () => void;
    private abort?: { unsubscribe(): void };
    /** The terminal width the lines were rendered for. */
    private renderedCols = 0;

    constructor(
        private readonly context: ICliExecutionContext,
        private readonly tabs: CliViewTab[],
        private readonly options: CliViewTabsOptions | undefined,
        private readonly envFor: (cols: number) => ViewEnv,
        private readonly makeWriter: MakeWriter,
        private readonly done: (value: number | null) => void,
    ) {
        this.states = tabs.map(() => ({ status: 'idle', lines: [], running: false, stale: false, offset: 0 }));
        const initial = options?.initial ?? 0;
        this.current = Number.isInteger(initial) ? Math.min(Math.max(initial, 0), tabs.length - 1) : 0;
    }

    async processCommand(): Promise<void> {
        // Opened by the view, never run as a command
    }

    open(): void {
        this.unlock = (this.context.reader as { lockInput?: (m: string) => () => void } | undefined)?.lockInput?.(TABS_OPEN);
        this.abort = this.context.onAbort?.subscribe(() => this.cancel());
        this.renderedCols = this.cols;
        this.context.enterFullScreenMode(this);
        this.ensure(this.current);
        this.draw();
    }

    async onData(data: string): Promise<void> {
        if (this.closed) return;
        if (data === '\x03') return this.cancel();
        const window = this.layout().window;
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
            case '\x1b':
                return this.close();
        }
        if (/^[1-9]$/.test(data) && Number(data) <= this.tabs.length) this.go(Number(data) - 1, false);
    }

    onResize(): void {
        if (this.closed) return;
        // The lines are made again only when the width changed; the old ones stay until the new ones are ready
        if (this.cols !== this.renderedCols) {
            this.renderedCols = this.cols;
            this.states.forEach((s) => (s.stale = s.status !== 'idle'));
            this.ensure(this.current);
        }
        this.draw();
    }

    private get cols(): number {
        return Math.max(1, this.context.terminal?.cols || 80);
    }

    private get rows(): number {
        return Math.max(1, this.context.terminal?.rows || 24);
    }

    /** The screen's rows: the fixed ones (title, tab row, rule, help) and what is left for the tab. */
    private layout(): { small: boolean; bodyRows: number; window: number; marks: boolean } {
        const length = this.states[this.current].lines.length || 1;
        if (this.rows < 5) return { small: true, bodyRows: Math.max(1, this.rows - 1), window: Math.max(1, this.rows - 1), marks: false };
        const bodyRows = Math.max(1, this.rows - (this.options?.title ? 4 : 3));
        const marks = length > bodyRows && bodyRows >= 3;
        return { small: false, bodyRows, window: marks ? bodyRows - 2 : bodyRows, marks };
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
        const max = Math.max(0, state.lines.length - this.layout().window);
        const offset = Math.min(max, Math.max(0, state.offset + by));
        if (offset === state.offset) return;
        state.offset = offset;
        this.draw();
    }

    /**
     * Renders a tab the first time it is shown, and again when the width changed since: never two renders of one tab at
     * once (a tab that went stale meanwhile renders once more when the running one settles), and the old lines stay.
     */
    private ensure(index: number): void {
        const state = this.states[index];
        if (state.running || (state.status !== 'idle' && !state.stale)) return;
        state.running = true;
        state.stale = false;
        if (state.status === 'idle') state.status = 'loading';
        const settle = (status: 'ready' | 'failed', lines: string[]) => {
            state.running = false;
            if (this.closed) return;
            state.status = status;
            state.lines = lines;
            state.offset = Math.min(state.offset, Math.max(0, lines.length - this.layout().window));
            if (state.stale && index === this.current) this.ensure(index);
            if (index === this.current) this.draw();
        };
        const env = this.envFor(Math.max(1, this.cols - 1 - INDENT.length));
        let run: Promise<string[]>;
        try {
            run = collectTab(this.tabs[index], env, this.makeWriter);
        } catch (e) {
            run = Promise.reject(e);
        }
        run.then(
            (lines) => settle('ready', lines),
            (e) => settle('failed', [red(`✕ ${oneRow(e instanceof Error ? e.message : String(e))}`)]),
        );
    }

    /** The tab row: the current tab bold and underlined, the others dim; scrolled to keep the current visible. */
    private tabRow(width: number): string {
        const items: TitleItem[] = this.tabs.map((tab, i) => {
            const title = oneRow(tab.title);
            const badge = tab.badge ? oneRow(tab.badge) : '';
            const text = i === this.current ? `\x1b[1;4m${title}\x1b[0m${badge ? ` ${dim(badge)}` : ''}` : dim(badge ? `${title} ${badge}` : title);
            return { text, width: visibleLength(title) + (badge ? 1 + visibleLength(badge) : 0) };
        });
        return titleRow(items, this.current, width);
    }

    private frame(): string[] {
        const width = Math.max(1, this.cols - 1);
        const state = this.states[this.current];
        const lines = state.status === 'ready' || state.status === 'failed' ? state.lines : [dim('◐ Loading…')];
        const { small, bodyRows, window, marks } = this.layout();
        const offset = Math.min(state.offset, Math.max(0, lines.length - window));
        const shown = lines.slice(offset, offset + window).map((l) => INDENT + l.replace(/\t/g, '    '));
        if (small) return [this.tabRow(width), ...shown];
        const rows: string[] = [];
        if (this.options?.title) rows.push(INDENT + bold(oneRow(this.options.title)));
        rows.push(this.tabRow(width), INDENT + '─'.repeat(Math.max(1, width - INDENT.length)));
        const body: string[] = [];
        if (marks) body.push(offset > 0 ? INDENT + dim(`↑ ${offset} more`) : '');
        body.push(...shown);
        while (body.length < bodyRows - (marks ? 1 : 0)) body.push('');
        if (marks) body.push(lines.length - offset - window > 0 ? INDENT + dim(`↓ ${lines.length - offset - window} more`) : '');
        rows.push(...body);
        const refreshing = state.running && state.status !== 'loading';
        const help = HELP.find((h) => visibleLength(h) <= width - INDENT.length) ?? HELP[HELP.length - 1];
        rows.push(INDENT + dim(refreshing ? `◐ Loading…  ${help}` : help));
        return rows;
    }

    private draw(): void {
        if (this.closed) return;
        const width = Math.max(1, this.cols - 1);
        const rows = this.frame().map((r) => fitRow(r, width) + '\x1b[K');
        this.context.terminal?.write('\x1b[H' + rows.join('\r\n') + '\x1b[J');
    }

    /** Leaves the alternate screen. Leaving full screen shows a prompt: what the view prints goes in its place. */
    private leave(): void {
        this.closed = true;
        this.unlock?.();
        this.abort?.unsubscribe();
        this.context.exitFullScreenMode();
        this.context.writer.write('\r\x1b[2K');
    }

    /** The shown tab goes to the normal screen as if the command had printed it, and its index resolves. */
    private close(): void {
        if (this.closed) return;
        const tab = this.tabs[this.current];
        const body = this.states[this.current].status === 'loading' ? [] : this.states[this.current].lines;
        const title = this.options?.title ? `${this.options.title} · ${tab.title}` : tab.title;
        const index = this.current;
        this.leave();
        this.states.forEach((s) => ((s.lines = []), (s.running = false)));
        this.context.writer.writeln(bold(oneRow(title)));
        body.forEach((line) => this.context.writer.writeln(line));
        this.done(index);
    }

    /** Ctrl+C and the command's abort: nothing of the tabs stays, a dim line says so. */
    private cancel(): void {
        if (this.closed) return;
        const title = this.options?.title ?? this.tabs[this.current].title;
        this.leave();
        this.states.forEach((s) => ((s.lines = []), (s.running = false)));
        this.context.writer.writeln(dim(`✕ ${oneRow(title)}  cancelled`));
        this.done(null);
    }
}

/** Opens the tabbed view on the alternate screen; resolves with the index shown when it closed, `null` when cancelled. */
export function runTabs(
    context: ICliExecutionContext,
    tabs: CliViewTab[],
    options: CliViewTabsOptions | undefined,
    envFor: (cols: number) => ViewEnv,
    makeWriter: MakeWriter,
): Promise<number | null> {
    return new Promise((resolve) => new TabsScreen(context, tabs, options, envFor, makeWriter, resolve).open());
}
