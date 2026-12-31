import { CommandSpec } from '../command';
import { QdError } from '../errors';
import { dateOf } from '../format';
import { PluginView, StoreClient } from '../store/client';

/** How to install a plugin of the store, by kind. */
function installLines(plugin: PluginView, prog: string): string[] {
    if (plugin.kind === 'web') return [`In the Qodalis terminal: pkg add ${plugin.name}`, `In a project: npm install ${plugin.name}`];
    if (plugin.kind === 'site-theme') return ['Qodalis Console → Site → Themes → Store, then Install'];
    if (plugin.kind === 'dashboard') return ['On a server: Console > Plugins > Store, then Install'];
    const lines = Object.values(plugin.platforms ?? {}).map((platform) => platform.install);
    if (lines.length === 0) for (const pkg of plugin.serverPackages ?? []) lines.push(pkg.install);
    return lines.length ? lines : [`See ${prog} view ${plugin.name} --json for the packages`];
}

/** A theme is not in `kind=all`: when the name is not found there, ask for it as a theme. */
async function viewAnyKind(client: StoreClient, name: string): Promise<PluginView> {
    try {
        return await client.view(name);
    } catch (error) {
        if (!(error instanceof QdError) || error.code !== 'ENOTFOUND') throw error;
        return client.view(name, 'site-theme').catch(() => {
            throw error; // the first answer says it best
        });
    }
}

export const viewCommand: CommandSpec = {
    name: 'view',
    aliases: ['info'],
    group: 'Start',
    summary: 'Show a plugin of the store',
    usage: 'view <name>',
    description: 'Prints a listed plugin\'s details: kind, versions, publisher, downloads, links and how to install it. No account needed.',
    flags: [],
    args: [{ name: 'name', required: true, description: 'Plugin name, e.g. @acme/cli-kanban or kanban' }],
    examples: ['{prog} view @qodalis/cli-guid', '{prog} view kanban --json'],
    npmEquivalent: 'npm view <name>',
    docs: 'qd/reference',
    async run(ctx, { args }) {
        const client = new StoreClient(ctx);
        let name = args[0];
        let plugin: PluginView;
        try {
            plugin = await viewAnyKind(client, name);
        } catch (error) {
            if (!(error instanceof QdError) || error.code !== 'ENOTFOUND' || name.includes('/')) throw error;
            // a short name (`guid`): the store's resolver finds the full one
            let exact = (await client.search(name, { pageSize: 5 })).items.find((p) => p.shortName === name.toLowerCase() || p.name === name.toLowerCase());
            exact ??= (await client.search(name, { pageSize: 5, kind: 'site-theme' })).items.find((p) => p.shortName === name.toLowerCase() || p.name === name.toLowerCase());
            if (!exact) throw new QdError('ENOTFOUND', `no plugin named "${name}" in the store`, { hint: `Run: ${ctx.prog} search ${name}` });
            name = exact.name;
            plugin = await viewAnyKind(client, name);
        }
        const kind = plugin.kind === 'dashboard' ? 'console' : plugin.kind;
        const c = ctx.c;
        const label = (text: string) => c.dim(text.padEnd(11));
        const lines: string[] = [
            `${c.bold(plugin.name)}${plugin.latest ? `@${plugin.latest}` : ''}  ${c.dim(`[${kind}]`)}${plugin.official ? ' ' + c.cyan('official') : ''}`,
            plugin.description,
            '',
            `${label('publisher')}${plugin.publisher?.name ?? ''}${plugin.publisher?.verified ? ' (verified)' : ''}`,
            `${label('downloads')}${plugin.downloads?.weekly ?? 0} per week`,
        ];
        if (plugin.title && plugin.title !== plugin.name) lines.splice(1, 0, c.bold(plugin.title));
        if (plugin.theme) {
            const t = plugin.theme;
            lines.push(
                `${label('scripts')}${t.hasScripts ? 'yes (a theme with scripts: a site runs them only if its server allows)' : 'no'}`,
                `${label('contents')}${t.counts.pages} pages, ${t.counts.sections} sections, ${t.counts.blocks} own blocks`,
                `${label('engine')}${t.engine} (site theme API ${t.api})`,
            );
            if (t.schemes?.length) lines.push(`${label('schemes')}${t.schemes.map((x) => x.name).join(', ')}`);
            if (t.demo) lines.push(`${label('demo')}${t.demo}`);
        }
        if (plugin.category) lines.push(`${label('category')}${plugin.category}`);
        if (plugin.license) lines.push(`${label('license')}${plugin.license}`);
        if (plugin.author) lines.push(`${label('author')}${plugin.author}`);
        if (plugin.repository) lines.push(`${label('repository')}${plugin.repository}`);
        if (plugin.homepage) lines.push(`${label('homepage')}${plugin.homepage}`);
        lines.push(`${label('store page')}${ctx.registry}/plugins/${plugin.name}`);
        if (plugin.versions?.length) {
            lines.push('', c.bold(`Versions (${plugin.versions.length})`));
            const recent = plugin.versions.slice(0, 5); // the store sends the newest first
            for (const v of recent) lines.push(`  ${v.version}${v.publishedAt ? '  ' + dateOf(v.publishedAt) : ''}${v.version === plugin.latest ? '  latest' : ''}${v.status && v.status !== 'listed' ? '  ' + v.status : ''}`);
        }
        lines.push('', c.bold('Install'), ...installLines(plugin, ctx.prog).map((line) => `  ${line}`));
        ctx.emit(plugin, lines);
    },
};
