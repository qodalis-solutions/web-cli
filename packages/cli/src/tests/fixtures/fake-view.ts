import { CliViewCell, ICliOutputView } from '@qodalis/cli-core';

/** One recorded call of a fake view, as in the harness: `args` are the arguments the command passed. */
export interface FakeViewCall {
    kind: 'table' | 'keyValue' | 'tree' | 'list' | 'section' | 'error' | 'hint' | 'tasks';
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
            record('tasks', options);
            if (options?.title) writeln(options.title);
            const mark = { done: '✓', failed: '✕', skipped: '–' };
            const list: Record<string, string>[] = [];
            const end = (label: string, state: keyof typeof mark, note?: string) => writeln(`${mark[state]} ${label}${note ? `  ${note}` : ''}`);
            return {
                add: (label) => ({
                    start() {},
                    progress() {},
                    succeed: (note) => end(label, 'done', note),
                    fail: (note) => end(label, 'failed', note),
                    skip: (note) => end(label, 'skipped', note),
                }),
                done: async () => (list.length, { succeeded: 0, failed: 0, skipped: 0 }),
            };
        },
        badge: (status, label) => label ?? status,
        ready: async () => {},
    };
}
