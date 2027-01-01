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

/** A cell as plain text, for the writer methods that take strings. */
function plain(cell: CliViewCell): string {
    if (cell === null || cell === undefined || cell === '') return '–';
    return typeof cell === 'object' ? cell.text : String(cell);
}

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

    async table(columns: (CliViewColumn | string)[], rows: CliViewCell[][], options?: CliViewTableOptions): Promise<void> {
        const renderer = await loadRenderer();
        if (renderer) return this.lines(renderer.renderTable(columns, rows, options, this.env()));
        const headers = columns.map((c) => (typeof c === 'string' ? c : c.header));
        if (options?.title) this.lines(['', options.title]);
        if (rows.length === 0) this.lines([options?.empty ?? 'Nothing to show']);
        else this.writer.writeTable(headers, rows.map((row) => headers.map((_h, i) => plain(row[i]))));
        if (options?.footer && rows.length > 0) this.lines([options.footer]);
    }

    async keyValue(entries: [string, CliViewCell][] | Record<string, CliViewCell>, options?: { title?: string }): Promise<void> {
        await loadRenderer();
        const pairs = (Array.isArray(entries) ? entries : Object.entries(entries)).map(([k, v]) => [k, plain(v)] as [string, string]);
        if (options?.title) this.lines(['', options.title]);
        this.writer.writeKeyValue(pairs);
    }

    async tree(nodes: CliViewTreeNode[], options?: { title?: string }): Promise<void> {
        await loadRenderer();
        if (options?.title) this.lines(['', options.title]);
        const walk = (list: CliViewTreeNode[], depth: number) => {
            for (const node of list) {
                this.lines([`${'  '.repeat(depth)}${plain(node.label)}${node.detail ? `  ${node.detail}` : ''}`]);
                if (node.children) walk(node.children, depth + 1);
            }
        };
        walk(nodes, 0);
    }

    async list(items: CliViewCell[], options?: { ordered?: boolean; title?: string }): Promise<void> {
        await loadRenderer();
        if (options?.title) this.lines(['', options.title]);
        this.writer.writeList(items.map(plain), { ordered: options?.ordered });
    }

    async section(title: string): Promise<void> {
        await loadRenderer();
        this.lines(['', title]);
    }

    async error(message: string, options?: { detail?: string | string[]; hint?: string }): Promise<void> {
        await loadRenderer();
        this.writer.writeError(message);
        const detail = options?.detail === undefined ? [] : Array.isArray(options.detail) ? options.detail : [options.detail];
        this.lines(detail.map((d) => `  ${d}`));
        if (options?.hint) this.lines([`  → ${options.hint}`]);
    }

    async hint(text: string): Promise<void> {
        await loadRenderer();
        this.lines([`→ ${text}`]);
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
