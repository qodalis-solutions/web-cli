import { createSavedQuery, deleteSavedQuery, listSavedQueries } from '../api';
import { DataExplorerLanguage, DataExplorerSavedQuery } from '../models/data-explorer-types';
import { sanitizeLine } from '../sanitize';
import { runPager } from './pager';
import { ConsoleHost, firstLine, nameOf, reportFailure, requireCapability } from './support';

const PAGE_SIZE = 50;

/** `\saved [filter]`: the saved queries of this source (and those for any source of its language). */
export async function savedCommand(host: ConsoleHost, filter: string, command = '\\saved'): Promise<void> {
    if (!requireCapability(host, 'savedQueries', command)) return;
    const writer = host.context.writer;

    await runPager(host, async (position) => {
        const result = await host.call('Listing saved queries...', ({ signal }) =>
            listSavedQueries(
                host.env(),
                { source: host.source.name, q: filter || undefined, page: position.page, size: PAGE_SIZE },
                signal,
            ),
        );
        if (!result) return undefined;
        if (result.kind !== 'ok') {
            reportFailure(host, result, command);
            return undefined;
        }
        const items = result.data.items ?? [];
        const total = result.data.total;
        const pageCount = total !== undefined ? Math.max(1, Math.ceil(total / PAGE_SIZE)) : undefined;
        return {
            pageCount,
            hasNext: pageCount !== undefined ? position.page < pageCount : items.length >= PAGE_SIZE,
            render: async () => {
                if (items.length === 0) {
                    writer.writeInfo(filter ? `No saved queries match "${sanitizeLine(filter)}".` : 'No saved queries.');
                    return;
                }
                await host.context.view.table(
                    ['name', { header: 'shared', optional: true }, { header: 'owner', optional: true }],
                    items.map((q) => [
                        sanitizeLine(q.name),
                        q.shared ? 'shared' : '',
                        sanitizeLine(q.ownerName ?? ''),
                    ]),
                );
            },
        };
    });
}

/** `\save <name>`: saves the last run query, private to the caller. */
export async function saveCommand(host: ConsoleHost, arg: string, command = '\\save'): Promise<void> {
    if (!requireCapability(host, 'savedQueries', command)) return;
    const writer = host.context.writer;
    const name = nameOf(arg);
    if (!name) {
        writer.writeError(`Usage: ${command} <name>   (quote a name with spaces: ${command} "my query")`);
        return;
    }
    if (!host.lastQuery) {
        writer.writeInfo('No query to save: run one first.');
        return;
    }
    const query = host.lastQuery;
    const result = await host.call('Saving...', ({ signal }) =>
        createSavedQuery(host.env(), { name, source: host.source.name, query, shared: false }, signal),
    );
    if (!result) return;
    if (result.kind !== 'ok') {
        reportFailure(host, result, command);
        return;
    }
    writer.writeSuccess(`Saved "${sanitizeLine(name)}".`);
}

/** `\run <name>`: runs a saved query, or loads it into the prompt when running it blindly would be unsafe. */
export async function runSavedCommand(host: ConsoleHost, arg: string, command = '\\run'): Promise<void> {
    if (!requireCapability(host, 'savedQueries', command)) return;
    const saved = await resolveSaved(host, arg, command);
    if (!saved) return;
    const writer = host.context.writer;
    const hasParameters = !!saved.parameters && Object.keys(saved.parameters).length > 0;
    const writable = host.source.readOnly !== true;
    if (hasParameters || (writable && looksLikeWrite(host.source.language, saved.query))) {
        host.prefill(saved.query);
        writer.writeInfo(
            hasParameters
                ? `"${sanitizeLine(saved.name)}" has parameters: it is in the prompt, edit it and press Enter to run it.`
                : `"${sanitizeLine(saved.name)}" may write: it is in the prompt, press Enter to run it.`,
        );
        return;
    }
    writer.writeInfo(`Running "${sanitizeLine(saved.name)}": ${firstLine(saved.query)}`);
    await host.runQuery(saved.query);
}

/** `\unsave <name>`: deletes a saved query after a question. */
export async function unsaveCommand(host: ConsoleHost, arg: string, command = '\\unsave'): Promise<void> {
    if (!requireCapability(host, 'savedQueries', command)) return;
    const saved = await resolveSaved(host, arg, command);
    if (!saved) return;
    const writer = host.context.writer;
    const yes = await host.confirm(`Delete the saved query "${sanitizeLine(saved.name)}"?`);
    if (!yes) {
        writer.writeInfo('Not deleted.');
        return;
    }
    const result = await host.call('Deleting...', ({ signal }) => deleteSavedQuery(host.env(), saved.id, signal));
    if (!result) return;
    if (result.kind !== 'ok') {
        reportFailure(host, result, command);
        return;
    }
    writer.writeSuccess(`Deleted "${sanitizeLine(saved.name)}".`);
}

/**
 * Finds the saved query a name points to: an exact name (any case) when only one has it, else the only
 * query whose name contains the text. Several matches are listed and nothing is chosen.
 */
async function resolveSaved(host: ConsoleHost, arg: string, command: string): Promise<DataExplorerSavedQuery | undefined> {
    const writer = host.context.writer;
    const name = nameOf(arg);
    if (!name) {
        writer.writeError(`Usage: ${command} <name>`);
        return undefined;
    }
    const result = await host.call('Finding the saved query...', ({ signal }) =>
        listSavedQueries(host.env(), { source: host.source.name, q: name, page: 1, size: 100 }, signal),
    );
    if (!result) return undefined;
    if (result.kind !== 'ok') {
        reportFailure(host, result, command);
        return undefined;
    }
    const items = result.data.items ?? [];
    const wanted = name.toLowerCase();
    const exact = items.filter((q) => q.name.toLowerCase() === wanted);
    const candidates = exact.length > 0 ? exact : items.filter((q) => q.name.toLowerCase().includes(wanted));
    if (candidates.length === 0) {
        writer.writeError(`No saved query named "${sanitizeLine(name)}".`);
        return undefined;
    }
    if (candidates.length > 1) {
        writer.writeError(`"${sanitizeLine(name)}" matches ${candidates.length} saved queries; be more specific:`);
        for (const q of candidates) {
            writer.writeln(`  ${sanitizeLine(q.name)}${q.shared ? ' (shared' + (q.ownerName ? ', ' + sanitizeLine(q.ownerName) : '') + ')' : ''}`);
        }
        return undefined;
    }
    return candidates[0];
}

const SQL_WRITE = /^\s*(insert|update|delete|drop|alter|create|truncate|merge|replace|grant|revoke|rename|call|exec|execute|set|vacuum|reindex|attach|detach|pragma)\b/i;
const MONGO_WRITE = /\.(insert\w*|update\w*|delete\w*|remove|drop\w*|replace\w*|bulkWrite|create\w*|rename\w*|findAndModify|findOneAnd\w+|save)\s*\(/i;
const REDIS_READ = new Set([
    'get', 'mget', 'strlen', 'getrange', 'exists', 'type', 'ttl', 'pttl', 'keys', 'scan', 'dbsize', 'ping', 'info', 'hget', 'hgetall', 'hmget', 'hkeys', 'hvals', 'hlen', 'hexists', 'hscan', 'lrange', 'llen', 'lindex', 'smembers', 'scard', 'sismember', 'sscan', 'zrange', 'zrevrange', 'zrangebyscore', 'zcard', 'zscore', 'zscan', 'xrange', 'xrevrange', 'xlen', 'time', 'object', 'memory',
]);

/** Whether a query may change data, by a deliberately cautious reading (anything unknown counts as a write). */
export function looksLikeWrite(language: DataExplorerLanguage | string | undefined, query: string): boolean {
    switch (language) {
        case DataExplorerLanguage.Sql:
            return SQL_WRITE.test(query);
        case DataExplorerLanguage.Json:
        case DataExplorerLanguage.Shell:
            return MONGO_WRITE.test(query);
        case DataExplorerLanguage.Redis: {
            const command = query.trim().split(/\s+/)[0]?.toLowerCase() ?? '';
            return !REDIS_READ.has(command);
        }
        case DataExplorerLanguage.Elasticsearch: {
            const method = query.trim().split(/\s+/)[0]?.toUpperCase();
            if (method === 'GET' || method === 'HEAD') return false;
            return !/_search|_count|_validate|_mapping|_cat/i.test(query.split('\n')[0]);
        }
        default:
            return true;
    }
}
