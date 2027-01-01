import { CliViewCell, CliViewTaskList, ICliOutputView, ICliTerminalWriter } from '@qodalis/cli-core';

/** One recorded call of a fake view, as in the harness: `args` are the arguments the command passed. */
export interface FakeViewCall {
    kind: 'table' | 'keyValue' | 'tree' | 'list' | 'section' | 'error' | 'hint' | 'tasks' | 'tabs';
    args: unknown[];
}

const text = (cell: CliViewCell): string =>
    cell === null || cell === undefined || cell === '' ? '–' : typeof cell === 'object' ? cell.text : String(cell);

/**
 * A view for specs that build their own context: it records the calls in `views` and writes plain lines through
 * `writeln` (tab separated table rows, a section as an indented heading), so assertions on the text still see the data.
 */
export function createFakeView(writeln: (line: string) => void, views: FakeViewCall[] = []): ICliOutputView & { views: FakeViewCall[] } {
    const record = (kind: FakeViewCall['kind'], ...args: unknown[]) => views.push({ kind, args });
    let open: CliViewTaskList | undefined;
    return {
        views,
        async table(columns, rows, options) {
            record('table', columns, rows, options);
            if (options?.title) writeln(options.title);
            if (rows.length === 0) return writeln(options?.empty ?? 'Nothing to show');
            writeln(columns.map((c) => (typeof c === 'string' ? c : c.header)).join('\t'));
            for (const row of rows) writeln(columns.map((_c, i) => text(row[i])).join('\t'));
            if (options?.footer) writeln(options.footer);
        },
        async keyValue(entries, options) {
            record('keyValue', entries, options);
            if (options?.title) writeln(options.title);
            for (const [k, v] of Array.isArray(entries) ? entries : Object.entries(entries)) writeln(`${k}: ${text(v)}`);
        },
        async tree(nodes, options) {
            record('tree', nodes, options);
            if (options?.title) writeln(options.title);
            const walk = (list: any[], depth: number) =>
                list.forEach((n) => {
                    writeln(`${'  '.repeat(depth)}${text(n.label)}${n.detail ? `  ${n.detail}` : ''}`);
                    if (n.children) walk(n.children, depth + 1);
                });
            walk(nodes, 0);
        },
        async list(items, options) {
            record('list', items, options);
            if (options?.title) writeln(options.title);
            items.forEach((item, i) => writeln(options?.ordered ? `${i + 1}. ${text(item)}` : `- ${text(item)}`));
        },
        async section(title) {
            record('section', title);
            writeln(`  ${title}`);
        },
        async error(message, options) {
            record('error', message, options);
            writeln(message);
            const detail = options?.detail === undefined ? [] : Array.isArray(options.detail) ? options.detail : [options.detail];
            detail.forEach(writeln);
            if (options?.hint) writeln(options.hint);
        },
        async hint(t) {
            record('hint', t);
            writeln(t);
        },
        async tasks(options) {
            if (open) return open;
            record('tasks', options);
            if (options?.title) writeln(options.title);
            const mark = { done: '✓', failed: '✕', skipped: '–' };
            const states: Record<string, number> = { done: 0, failed: 0, skipped: 0 };
            const pending: { label: string; end(state: keyof typeof mark): void }[] = [];
            let closed = false;
            open = {
                add: (label) => {
                    let ended = false;
                    const end = (state: keyof typeof mark, note?: string) => {
                        if (closed || ended) return;
                        ended = true;
                        states[state]++;
                        writeln(`${mark[state]} ${label}${note ? `  ${note}` : ''}`);
                    };
                    pending.push({ label, end });
                    return { start() {}, progress() {}, succeed: (note) => end('done', note), fail: (note) => end('failed', note), skip: (note) => end('skipped', note) };
                },
                done: async () => {
                    pending.forEach((p) => p.end('skipped'));
                    closed = true;
                    open = undefined;
                    return { succeeded: states['done'], failed: states['failed'], skipped: states['skipped'] };
                },
            };
            return open;
        },
        async tabs(tabs, options) {
            record('tabs', tabs, options);
            if (!tabs.length) return null;
            const writer = { writeln: (t = '') => writeln(t), write: (t: string) => writeln(t) } as unknown as ICliTerminalWriter;
            for (const tab of tabs) {
                if (tabs.length > 1) writeln(`  ${tab.title}`);
                await tab.render(this, writer);
            }
            return 0;
        },
        badge: (status, label) => label ?? status,
        ready: async () => {},
    };
}
