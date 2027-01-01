import {
    CliViewCell,
    CliViewColumn,
    CliViewStatus,
    CliViewTab,
    CliViewTabsOptions,
    CliViewTaskList,
    CliViewTableOptions,
    CliViewTreeNode,
    ICliExecutionContext,
    ICliOutputView,
    ICliTerminalWriter,
} from '@qodalis/cli-core';
import { CapturingTerminalWriter } from '../services/capturing-terminal-writer';
import { CliTerminalWriter } from '../services/cli-terminal-writer';
import type { MakeWriter } from './view-tabs';
import type { ViewEnv } from './view-style';

type Renderer = typeof import('./view-renderer');
type TabsModule = typeof import('./view-tabs');

/** Where the rendering of `context.view` loads from (replaceable for specs). */
export const viewChunks = {
    renderer: () => import('./view-renderer'),
    tabs: () => import('./view-tabs'),
};

/** The load of the current `viewChunks.renderer` (a spec that replaces it gets a fresh one); `mod` is set once loaded. */
let cache: { from: unknown; promise: Promise<Renderer | undefined>; mod?: Renderer } | undefined;

/** A failed load answers `undefined` and is not kept: the next call tries again. */
function loadRenderer(): Promise<Renderer | undefined> {
    const from = viewChunks.renderer;
    if (cache?.from === from) return cache.promise;
    const entry: NonNullable<typeof cache> = {
        from,
        promise: Promise.resolve()
            .then(from)
            .then(
                (mod) => (entry.mod = mod),
                () => (cache === entry && (cache = undefined), undefined),
            ),
    };
    return (cache = entry).promise;
}

type ViewKind = 'table' | 'keyValue' | 'tree' | 'list' | 'section' | 'error' | 'hint';

/** Text of a cell for the writer's own methods (`captured`: what a program gets, empty cells stay empty). */
const plain = (cell: CliViewCell, captured: boolean): string =>
    cell === null || cell === undefined || cell === '' ? (captured ? '' : '–') : typeof cell === 'object' ? (captured && cell.plain !== undefined ? cell.plain : cell.text) : String(cell);

/** The message, then each detail line, then the hint: what an error block is as plain text. */
const errorLines = ([message, o]: any[]): string[] => [message, ...[o?.detail ?? []].flat(), ...(o?.hint ? [o.hint] : [])];

/** When the chunk cannot load: the same data through the writer's own methods (`a` are the method's arguments). */
const FALLBACK: Record<ViewKind, (w: ICliTerminalWriter, a: any[], empty: string, captured: boolean) => void> = {
    table: (w, [columns, rows, o], empty, c) => {
        const headers: string[] = columns.map((h: CliViewColumn | string) => (typeof h === 'string' ? h : h.header));
        say(w, o?.title);
        if (rows[0]) w.writeTable(headers, rows.map((row: CliViewCell[]) => headers.map((_h, i) => plain(row[i], c))));
        else w.writeln(o?.empty ?? empty);
        if (rows[0] && o?.footer) w.writeln(o.footer);
    },
    keyValue: (w, [entries, o], _e, c) => (say(w, o?.title), w.writeKeyValue((Array.isArray(entries) ? entries : Object.entries(entries)).map(([k, v]: [string, CliViewCell]) => [k, plain(v, c)] as [string, string]))),
    tree: (w, [nodes, o], _e, c) => {
        say(w, o?.title);
        const walk = (list: CliViewTreeNode[], depth: number) =>
            list.forEach((n) => (w.writeln(`${'  '.repeat(depth)}${plain(n.label, c)} ${n.detail ?? ''}`.trimEnd()), n.children && walk(n.children, depth + 1)));
        walk(nodes, 0);
    },
    list: (w, [items, o], _e, c) => (say(w, o?.title), w.writeList(items.map((i: CliViewCell) => plain(i, c)), { ordered: o?.ordered })),
    section: (w, [title]) => say(w, title),
    // One call, so the terminal shows one error mark
    error: (w, a) => w.writeError(errorLines(a).join('\n')),
    hint: (w, [text], _e, c) => !c && w.writeln(`→ ${text}`),
};

/** A blank line and a title line, when there is a title. */
const say = (w: ICliTerminalWriter, title?: string) => title && (w.writeln(''), w.writeln(title));

/**
 * `context.view`: writes through the context's current writer (a command's own, a run scope's) at the terminal's
 * current width. The renderer is a lazy chunk; when it cannot load, the same data goes out through the writer's own methods.
 */
export class CliOutputView implements ICliOutputView {
    constructor(private readonly context: ICliExecutionContext) {}

    /** `terminal`: for the error block, which the terminal shows even when normal output is captured. */
    private env(terminal = false): ViewEnv {
        const w = this.context.writer;
        // Output that no person sees (a pipe, a file, `$(...)`, `run()`): no colour, no truncation, no folding
        const hidden = !terminal && w instanceof CapturingTerminalWriter && w.muted;
        const cols = this.context.terminal?.cols;
        return {
            cols: hidden ? Infinity : cols > 0 ? cols : 80,
            color: !hidden,
            captured: hidden,
            t: (key, fallback) => this.context.translator?.t(key, fallback) ?? fallback,
        };
    }

    private async show(kind: ViewKind, args: unknown[]): Promise<void> {
        const renderer = await loadRenderer();
        const env = this.env(kind === 'error');
        const w = this.context.writer;
        if (!renderer) return FALLBACK[kind](w, args as any[], env.t('cli.view.empty', 'Nothing to show'), !!env.captured);
        const lines = renderer.render(kind, args, env);
        // The error block goes where `writeError` goes: never into the captured output, counted as an error
        if (kind === 'error' && w instanceof CapturingTerminalWriter) w.writeErrorBlock(lines, errorLines(args));
        else lines.forEach((line) => w.writeln(line));
    }

    table(columns: (CliViewColumn | string)[], rows: CliViewCell[][], options?: CliViewTableOptions): Promise<void> {
        return this.show('table', [columns, rows, options]);
    }

    keyValue(entries: [string, CliViewCell][] | Record<string, CliViewCell>, options?: { title?: string }): Promise<void> {
        return this.show('keyValue', [entries, options]);
    }

    tree(nodes: CliViewTreeNode[], options?: { title?: string }): Promise<void> {
        return this.show('tree', [nodes, options]);
    }

    list(items: CliViewCell[], options?: { ordered?: boolean; title?: string }): Promise<void> {
        return this.show('list', [items, options]);
    }

    section(title: string): Promise<void> {
        return this.show('section', [title]);
    }

    error(message: string, options?: { detail?: string | string[]; hint?: string }): Promise<void> {
        return this.show('error', [message, options]);
    }

    hint(text: string): Promise<void> {
        return this.show('hint', [text]);
    }

    tasks(options?: { title?: string }): Promise<CliViewTaskList> {
        return loadRenderer().then((r) => {
            if (!r) throw new Error('Could not load the output helpers. Run the command again.');
            return r.taskList(this.context, this.env(), options);
        });
    }

    /** A tabbed view is open: what runs meanwhile (a tab's `render`) may not open another. */
    private tabsOpen = false;

    async tabs(tabs: CliViewTab[], options?: CliViewTabsOptions): Promise<number | null> {
        if (this.tabsOpen) throw new Error('Not available while a tabbed view is open');
        if (!tabs.length) return null;
        const m = await viewChunks.tabs().catch(() => {
            throw new Error('Could not load the tabs view. Run the command again.');
        });
        const context = this.context;
        const env = this.env();
        const makeWriter: MakeWriter = (terminal) => new CliTerminalWriter(terminal as never);
        this.tabsOpen = true;
        try {
            // A terminal with a person at it shows the tabs on the alternate screen; anything else prints them
            if (tabs.length > 1 && !env.captured && context.terminal && typeof context.enterFullScreenMode === 'function') {
                return await m.runTabs(context, tabs, options, (cols) => ({ ...env, cols }), makeWriter);
            }
            return await m.printTabs(this, context.writer, env, tabs, makeWriter);
        } finally {
            this.tabsOpen = false;
        }
    }

    badge(status: CliViewStatus, label?: string): string {
        const renderer = cache?.from === viewChunks.renderer ? cache.mod : undefined;
        return renderer ? renderer.renderBadge(status, label, this.env()) : label ?? status;
    }

    /** Loads the renderer; never rejects (a failed load leaves the fallback in place). */
    async ready(): Promise<void> {
        await loadRenderer();
    }
}

const views = new WeakMap<object, CliOutputView>();

/** One view per context object: a run scope (a prototype-linked copy with its own writer) gets its own. */
export function viewFor(context: ICliExecutionContext): CliOutputView {
    let view = views.get(context);
    if (!view) views.set(context, (view = new CliOutputView(context)));
    return view;
}
