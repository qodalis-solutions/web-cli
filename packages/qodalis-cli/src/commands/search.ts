import { CommandSpec } from '../command';
import { QdError } from '../errors';
import { renderTable, terminalWidth, truncate } from '../format';
import { StoreClient } from '../store/client';

export const CATEGORIES = ['tools', 'data', 'games', 'language', 'server', 'other'];

function intFlag(prog: string, name: string, value: string | boolean | undefined, min: number, max: number): number | undefined {
    if (typeof value !== 'string') return undefined;
    const n = Number(value);
    if (!/^\d+$/.test(value) || n < min || n > max) {
        throw new QdError('EUSAGE', `--${name} must be a whole number from ${min} to ${max} (got "${value}")`, { hint: `Run: ${prog} help search` });
    }
    return n;
}

export const searchCommand: CommandSpec = {
    name: 'search',
    group: 'Start',
    summary: 'Search the plugin store',
    usage: 'search <text> [--category <c>] [--kind <k>] [--page <n>] [--limit <n>]',
    description: 'Lists the store\'s plugins matching the text (web, Console and server plugins). No account needed.',
    flags: [
        { name: 'category', type: 'string', valueName: 'category', description: `Only this category (${CATEGORIES.join(', ')})`, choices: CATEGORIES },
        { name: 'kind', type: 'string', valueName: 'kind', description: 'Only this kind of plugin (default: web, console and server; site themes only with --kind site-theme)', choices: ['web', 'console', 'server', 'site-theme'] },
        { name: 'page', type: 'string', valueName: 'n', description: 'Page of the results (default 1)' },
        { name: 'limit', type: 'string', valueName: 'n', description: 'Results per page, 1 to 100 (default 20)' },
    ],
    args: [{ name: 'text', required: true, variadic: true, description: 'Words to search for' }],
    examples: ['{prog} search kanban', '{prog} search weather --kind server --json', '{prog} search harbor --kind site-theme'],
    npmEquivalent: 'npm search <text>',
    docs: 'qd/reference',
    async run(ctx, { args, flags }) {
        const page = intFlag(ctx.prog, 'page', flags.page, 1, 1_000_000) ?? 1;
        const pageSize = intFlag(ctx.prog, 'limit', flags.limit, 1, 100) ?? 20;
        const query = args.join(' ');
        const result = await new StoreClient(ctx).search(query, {
            category: typeof flags.category === 'string' ? flags.category : undefined,
            kind: typeof flags.kind === 'string' ? flags.kind : undefined,
            page,
            pageSize,
        });
        if (result.items.length === 0) {
            ctx.emit(result, `No plugins found for "${query}".`);
            return;
        }
        const width = terminalWidth(ctx);
        const rows = result.items.map((p) => [
            p.name,
            p.latest ?? '',
            p.kind === 'dashboard' ? 'console' : p.kind,
            p.downloads?.weekly ? String(p.downloads.weekly) : '0',
            p.official ? 'official' : p.publisher?.verified ? 'verified' : '',
            p.description,
        ]);
        // the description gets what the other columns leave of the terminal width
        const used = [0, 1, 2, 3, 4].reduce((sum, i) => sum + Math.max(['NAME', 'VERSION', 'KIND', 'WEEKLY', ''][i].length, ...rows.map((r) => r[i].length)), 0);
        const room = Math.max(10, width - used - 5 * 2);
        const table = renderTable(
            [{ header: 'NAME' }, { header: 'VERSION' }, { header: 'KIND' }, { header: 'WEEKLY', align: 'right' }, { header: '' }, { header: 'DESCRIPTION' }],
            rows.map((r) => [...r.slice(0, 5), truncate(r[5], room)]),
            ctx.c.dim,
        );
        const shown = (page - 1) * pageSize + result.items.length;
        const more = shown < result.total ? ` Next page: ${ctx.prog} search ${query} --page ${page + 1}` : '';
        ctx.emit(result, [...table, '', `${shown} of ${result.total}.${more}`]);
    },
};
