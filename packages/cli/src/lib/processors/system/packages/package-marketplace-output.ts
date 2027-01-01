import { CliViewCell, ICliExecutionContext } from '@qodalis/cli-core';
import {
    incompatibilityReason,
    MarketplacePlugin,
    MarketplacePluginSummary,
    newestWorkingVersion,
    versionFits,
} from './marketplace';
import { PackageListRow, packageDisplayName } from './package-list';
import { isNewerVersion } from './package-utils';
import { packageArg } from './package-installer';

/** Install state of a package, shared by the marketplace and npm listings. */
export function installStatus(
    version: string | null | undefined,
    installedVersion: string | undefined,
    bundled: boolean,
): CliViewCell {
    if (bundled) return { text: 'built in', status: 'success' };
    if (!installedVersion) return { text: 'not installed', status: 'pending' };
    if (version && isNewerVersion(version, installedVersion)) {
        return { text: `${installedVersion} → ${version}`, status: 'warning' };
    }
    return { text: 'installed', status: 'success' };
}

/**
 * Rows for marketplace plugins: name (with ✓ for a verified publisher),
 * the newest version that fits, the category, and the install state or
 * why the plugin does not fit this CLI.
 */
export function marketplaceRows(
    context: ICliExecutionContext,
    plugins: readonly MarketplacePluginSummary[],
    prefix: string,
    installed: Map<string, string>,
    isBundled: (name: string) => boolean,
): PackageListRow[] {
    return plugins.map((plugin) => {
        const version = plugin.version ?? plugin.latest;
        const status = plugin.compatible
            ? installStatus(
                  plugin.version,
                  installed.get(plugin.name),
                  isBundled(plugin.name),
              )
            : {
                  text: plugin.reason ?? 'does not fit this CLI',
                  status: 'error' as const,
              };
        return {
            name: `${packageDisplayName(plugin.name, prefix)}${plugin.publisher.verified ? ' ✓' : ''}`,
            version: version ? `v${version}` : '',
            detail: `[${plugin.category}]`,
            status,
            description: plugin.description,
            publisher: `${plugin.publisher.name}${plugin.publisher.verified ? ' ✓' : ''}`,
        };
    });
}

/** `pkg info` from the marketplace. */
export async function writeMarketplaceInfo(
    context: ICliExecutionContext,
    plugin: MarketplacePlugin,
    prefix: string,
    installedVersion: string | undefined,
): Promise<void> {
    const newest = await newestWorkingVersion(plugin);

    const entries: [string, CliViewCell][] = [];
    if (plugin.description) entries.push(['Description', plugin.description]);
    entries.push([
        'Publisher',
        {
            text: `${plugin.publisher.name}${plugin.publisher.verified ? ' ✓ verified' : ' (not verified)'}`,
            style: plugin.publisher.verified ? 'accent' : 'default',
        },
    ]);
    entries.push(['Category', plugin.category]);
    if (plugin.tags?.length) entries.push(['Tags', plugin.tags.join(', ')]);
    if (plugin.license) entries.push(['License', plugin.license]);
    entries.push([
        'Downloads',
        `${plugin.downloads.weekly.toLocaleString()} a week`,
    ]);
    if (installedVersion) entries.push(['Installed', installedVersion]);
    if (!newest) {
        entries.push([
            'Fits',
            {
                text: `no: ${plugin.reason ?? 'no listed version fits this CLI'}`,
                status: 'error',
            },
        ]);
    }
    for (const [name, url] of [
        ['Homepage', plugin.homepage],
        ['Repository', plugin.repository],
        ['npm', `https://www.npmjs.com/package/${plugin.name}`],
    ] as [string, string | undefined][]) {
        if (url) entries.push([name, { text: url, link: url }]);
    }
    await context.view.keyValue(entries, {
        title: `📦 ${plugin.name}${newest ? ` v${newest.version}` : ''}`,
    });

    const versions = plugin.versions.slice(0, 10);
    if (versions.length > 0) {
        const rows: CliViewCell[][] = [];
        for (const v of versions) {
            const fits = await versionFits(v);
            const state: CliViewCell =
                v.status === 'flagged'
                    ? {
                          text: `flagged${v.note ? `: ${v.note}` : ''}`,
                          status: 'error',
                      }
                    : fits
                      ? { text: 'fits', status: 'success' }
                      : {
                            text: await incompatibilityReason(v),
                            status: 'error',
                        };
            rows.push([
                `v${v.version}`,
                `API ${v.apiVersion}${v.coreRange ? `, core ${v.coreRange}` : ''}`,
                state,
                [
                    v.version === installedVersion ? 'installed' : '',
                    v.deprecated ? 'deprecated' : '',
                ]
                    .filter(Boolean)
                    .join(', '),
            ]);
        }
        await context.view.table(
            [
                'Version',
                'Requires',
                { header: 'Fits', truncate: 'end' },
                'Notes',
            ],
            rows,
            {
                title: `Versions (${plugin.versions.length}):`,
                footer:
                    plugin.versions.length > versions.length
                        ? `… ${plugin.versions.length - versions.length} more`
                        : undefined,
            },
        );
    }

    if (plugin.serverPackages?.length) {
        await context.view.table(
            ['Ecosystem', { header: 'Install', truncate: 'end' }],
            plugin.serverPackages.map((server) => [
                server.ecosystem,
                { text: server.install, style: 'accent' },
            ]),
            { title: 'Server packages:' },
        );
    }

    if (newest && !installedVersion) {
        await context.view.hint(
            `Install: pkg add ${packageArg(plugin, prefix)}`,
        );
    }
}
