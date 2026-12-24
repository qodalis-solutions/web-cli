import { CommandSpec } from '../command';
import { dateOf, renderTable } from '../format';
import { MyPlugin, PluginStatus, StoreClient } from '../store/client';

const STATUSES = ['listed', 'pending', 'rejected', 'unlisted', 'flagged'];
const PAGE_SIZE = 100;
const MAX_ITEMS = 500;

export const lsCommand: CommandSpec = {
    name: 'ls',
    aliases: ['plugins'],
    group: 'Publish',
    summary: 'List your plugins and their status',
    usage: 'ls [--status <s>]',
    description:
        'Lists your plugins: name, latest version and status (listed, pending, rejected, unlisted, flagged). For rejected, flagged and\n' +
        'unlisted ones it prints the moderator\'s note. Needs a token (qd login).',
    flags: [{ name: 'status', type: 'string', valueName: 'status', description: `Only plugins with this status (${STATUSES.join(', ')})`, choices: STATUSES }],
    examples: ['{prog} ls', '{prog} ls --status rejected --json'],
    npmEquivalent: 'npm ls',
    docs: 'qd/publish',
    async run(ctx, { flags }) {
        const client = new StoreClient(ctx);
        let items: MyPlugin[] = [];
        let total = 0;
        for (let page = 1; items.length < MAX_ITEMS; page++) {
            const answer = await client.myPlugins(page, PAGE_SIZE);
            total = answer.total;
            items.push(...answer.items);
            if (answer.items.length === 0 || items.length >= answer.total) break;
        }
        items = items.slice(0, MAX_ITEMS);
        const wanted = typeof flags.status === 'string' ? flags.status : undefined;
        if (wanted) items = items.filter((item) => item.status === wanted);

        if (items.length === 0) {
            ctx.emit(
                { items, total: wanted ? items.length : total },
                wanted ? `No ${wanted} plugins.` : `No plugins yet. Run ${ctx.prog} publish in your plugin's folder: it claims the package and submits it`,
            );
            return;
        }
        const statusText = (item: MyPlugin) => (item.queued ? 'queued (not indexed yet)' : item.status);
        const paint = (text: string, row: number) => {
            const status: PluginStatus | undefined = items[row]?.queued ? 'pending' : items[row]?.status;
            return status === 'listed' ? ctx.c.green(text) : status === 'rejected' ? ctx.c.red(text) : status ? ctx.c.yellow(text) : text;
        };
        const table = renderTable(
            [{ header: 'NAME' }, { header: 'LATEST' }, { header: 'STATUS', paint }, { header: 'UPDATED' }],
            items.map((item) => [item.name, item.latestVersion?.version ?? '', statusText(item), dateOf(item.updatedAt)]),
            ctx.c.dim,
        );
        const notes: string[] = [];
        for (const item of items) {
            if (item.status === 'listed' && !item.latestVersion?.note) continue;
            const texts = [item.note, item.latestVersion?.note].filter((t, i, all): t is string => Boolean(t) && all.indexOf(t) === i);
            for (const text of texts) notes.push(`  ${item.name}: ${text}`);
        }
        const lines = [...table];
        if (notes.length) lines.push('', 'Moderator notes:', ...notes);
        if (items.some((item) => item.status === 'rejected' || item.status === 'flagged')) lines.push('', 'Publish a fixed version; it is reviewed again.');
        ctx.emit({ items, total: wanted ? items.length : total }, lines);
    },
};
