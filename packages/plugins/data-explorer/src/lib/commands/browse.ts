import { browseObject } from '../api';
import { runPager } from './pager';
import { ConsoleHost, formatCount, nameOf, reportFailure, requireCapability, termsOf, tokenize } from './support';
import { DataExplorerBrowseResult } from '../models/data-explorer-types';

const PAGE_SIZE = 50;

/** Splits `users sort name desc` or `"order items" sort total`. */
export function parseBrowseArgs(arg: string): { object: string; sort?: { field: string; descending: boolean } } {
    const tokens = tokenize(arg);
    const at = tokens.findIndex((t, i) => i > 0 && t.toLowerCase() === 'sort');
    if (at < 0 || !tokens[at + 1]) return { object: nameOf(arg) };
    const direction = tokens[at + 2]?.toLowerCase();
    return {
        object: tokens.slice(0, at).join(' '),
        sort: { field: tokens[at + 1], descending: direction === 'desc' },
    };
}

/** `\browse <object> [sort <field> [desc]]`: pages through the object in the current output format. */
export async function browseCommand(host: ConsoleHost, arg: string, command = '\\browse'): Promise<void> {
    if (!requireCapability(host, 'browse', command)) return;
    const terms = termsOf(host.source);
    const writer = host.context.writer;
    const { object, sort } = parseBrowseArgs(arg);
    if (!object) {
        writer.writeError(`Usage: ${command} <${terms.object}> [sort <${terms.field}> [desc]]`);
        return;
    }
    if (sort && !host.source.capabilities?.browseSort) {
        writer.writeInfo(`Sorting is not supported by this source; ${command} pages the ${terms.object} in its own order.`);
    }
    const cursorSource = host.source.capabilities?.browse === 'cursor';

    await runPager(host, async (position) => {
        const result = await host.call(`Reading ${object}...`, ({ signal, requestId }) =>
            browseObject(
                host.env(),
                {
                    source: host.source.name,
                    object,
                    size: PAGE_SIZE,
                    requestId,
                    ...(cursorSource ? { cursor: position.cursor } : { page: position.page }),
                    ...(sort && host.source.capabilities?.browseSort ? { sort } : {}),
                },
                signal,
            ),
        );
        if (!result) return undefined;
        if (result.kind !== 'ok') {
            reportFailure(host, result, command);
            return undefined;
        }
        const data: DataExplorerBrowseResult = result.data;
        const size = data.size || PAGE_SIZE;
        const pageCount = data.total !== undefined ? Math.max(1, Math.ceil(data.total / size)) : undefined;
        const hasNext =
            data.nextCursor !== undefined && data.nextCursor !== null
                ? true
                : pageCount !== undefined
                  ? position.page < pageCount
                  : !cursorSource && data.rows.length >= size;
        return {
            hasNext,
            nextCursor: data.nextCursor ?? undefined,
            pageCount,
            render: async () => {
                await host.writeResultSet(data);
                if (data.total !== undefined) {
                    writer.writeln(`${formatCount(data.total)} ${data.total === 1 ? terms.object : terms.objects} in total`);
                }
            },
        };
    });
}
