import {
    CliViewCell,
    CliViewColumn,
    CliViewStatus,
    CliViewTableOptions,
    CliViewTreeNode,
    ICliExecutionContext,
    ICliOutputView,
    ICliTerminalWriter,
} from '@qodalis/cli-core';
import { CapturingTerminalWriter } from '../services/capturing-terminal-writer';
import type { ViewEnv } from './view-style';

type Renderer = typeof import('./view-renderer');

/** Where the rendering of `context.view` loads from (replaceable for specs). */
export const viewChunks = {
    renderer: () => import('./view-renderer'),
};

let loaded: { from: unknown; renderer: Renderer } | undefined;
let loading: { from: unknown; promise: Promise<Renderer | undefined> } | undefined;

/**
 * The renderer of the current `viewChunks.renderer` (a spec that replaces it gets a fresh load). A failed load answers
 * `undefined` and is not remembered: the next call tries again.
 */
function loadRenderer(): Promise<Renderer | undefined> {
    const from = viewChunks.renderer;
    if (loaded?.from === from) return Promise.resolve(loaded.renderer);
    if (loading?.from === from) return loading.promise;
    const promise: Promise<Renderer | undefined> = Promise.resolve()
        .then(from)
        .then(
            (renderer) => {
                loaded = { from, renderer };
                return renderer;
            },
            () => {
                if (loading?.promise === promise) loading = undefined;
                return undefined;
            },
        );
    loading = { from, promise };
    return promise;
}

const loadedRenderer = (): Renderer | undefined => (loaded?.from === viewChunks.renderer ? loaded.renderer : undefined);

/** Text of a cell for the writer's own methods. */
const plain = (cell: CliViewCell): string => (cell === null || cell === undefined || cell === '' ? '–' : typeof cell === 'object' ? cell.text : String(cell));

type ViewKind = 'table' | 'keyValue' | 'tree' | 'list' | 'section' | 'error' | 'hint';

const head = (w: ICliTerminalWriter, o?: { title?: string }) => o?.title && (w.writeln(''), w.writeln(o.title));

/** When the chunk cannot load: the same data through the writer's own methods (`a` are the method's arguments). */
const FALLBACK: Record<ViewKind, (w: ICliTerminalWriter, a: any[]) => void> = {
    table: (w, [columns, rows, o]) => {
        const headers: string[] = columns.map((c: CliViewColumn | string) => (typeof c === 'string' ? c : c.header));
        head(w, o);
        if (rows[0]) w.writeTable(headers, rows.map((row: CliViewCell[]) => headers.map((_h, i) => plain(row[i]))));
        else w.writeln(o?.empty ?? 'Nothing to show');
        if (rows[0] && o?.footer) w.writeln(o.footer);
    },
    keyValue: (w, [entries, o]) => (head(w, o), w.writeKeyValue((Array.isArray(entries) ? entries : Object.entries(entries)).map(([k, v]: [string, CliViewCell]) => [k, plain(v)] as [string, string]))),
    tree: (w, [nodes, o]) => {
        head(w, o);
        const walk = (list: CliViewTreeNode[], depth: number) =>
            list.forEach((n) => (w.writeln(`${'  '.repeat(depth)}${plain(n.label)} ${n.detail ?? ''}`.trimEnd()), n.children && walk(n.children, depth + 1)));
        walk(nodes, 0);
    },
    list: (w, [items, o]) => (head(w, o), w.writeList(items.map(plain), { ordered: o?.ordered })),
    section: (w, [title]) => head(w, { title }),
    error: (w, [message, o]) => {
        w.writeError(message);
        [o?.detail ?? [], o?.hint ? `→ ${o.hint}` : []].flat().forEach((d) => w.writeln(`  ${d}`));
    },
    hint: (w, [text]) => w.writeln(`→ ${text}`),
};

/**
 * `context.view`: writes through the context's current writer (a run scope has its own) at the terminal's current
 * width. The renderer is a lazy chunk; when it cannot load, the same data goes out through the writer's own methods.
 */
export class CliOutputView implements ICliOutputView {
    constructor(private readonly context: ICliExecutionContext) {}

    private get writer(): ICliTerminalWriter {
        return this.context.writer;
    }

    private env(): ViewEnv {
        const captured = this.writer instanceof CapturingTerminalWriter;
        const cols = this.context.terminal?.cols;
        return {
            cols: captured ? Infinity : cols > 0 ? cols : 80,
            color: !captured,
            t: (key, fallback) => this.context.translator?.t(key, fallback) ?? fallback,
        };
    }

    private lines(lines: string[]): void {
        for (const line of lines) this.writer.writeln(line);
    }

    private async show(kind: ViewKind, args: unknown[]): Promise<void> {
        const renderer = await loadRenderer();
        if (renderer) this.lines(renderer.render(kind, args, this.env()));
        else FALLBACK[kind](this.writer, args as any[]);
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

    badge(status: CliViewStatus, label?: string): string {
        const renderer = loadedRenderer();
        return renderer ? renderer.renderBadge(status, label, this.env()) : label ?? status;
    }

    async ready(): Promise<void> {
        await loadRenderer();
    }

    /** Starts the chunk's load without waiting for it (the engine does this in idle time after the first prompt). */
    static prefetch(): Promise<void> {
        return loadRenderer().then(() => undefined);
    }
}

const views = new WeakMap<object, CliOutputView>();

/** One view per context object: a run scope (a prototype-linked copy with its own writer) gets its own. */
export function viewFor(context: ICliExecutionContext): CliOutputView {
    let view = views.get(context);
    if (!view) views.set(context, (view = new CliOutputView(context)));
    return view;
}
