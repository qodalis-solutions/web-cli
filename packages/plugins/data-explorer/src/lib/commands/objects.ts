import { listObjects } from '../api';
import { runPager } from './pager';
import { ConsoleHost, formatCount, reportFailure, requireCapability, termsOf } from './support';
import { sanitizeLine } from '../sanitize';

const PAGE_SIZE = 50;

/** `\objects [filter]`: the tables, collections, keys or indices of the source, one page at a time. */
export async function objectsCommand(host: ConsoleHost, filter: string, command = '\\objects'): Promise<void> {
    if (!requireCapability(host, 'objects', command)) return;
    const terms = termsOf(host.source);
    const cursorSource = host.source.capabilities?.browse === 'cursor';
    const writer = host.context.writer;

    await runPager(host, async (position) => {
        const result = await host.call(`Listing ${terms.objects}...`, ({ signal }) =>
            listObjects(
                host.env(),
                {
                    source: host.source.name,
                    q: filter || undefined,
                    size: PAGE_SIZE,
                    ...(cursorSource ? { cursor: position.cursor } : { page: position.page }),
                },
                signal,
            ),
        );
        if (!result) return undefined;
        if (result.kind !== 'ok') {
            reportFailure(host, result, command);
            return undefined;
        }
        const data = result.data;
        const items = data.items ?? [];
        const withRows = items.some((o) => o.rows !== undefined && o.rows !== null);
        const pageCount = data.total !== undefined ? Math.max(1, Math.ceil(data.total / PAGE_SIZE)) : undefined;
        const hasNext =
            data.nextCursor !== undefined && data.nextCursor !== null
                ? true
                : pageCount !== undefined
                  ? position.page < pageCount
                  : false;

        return {
            hasNext,
            nextCursor: data.nextCursor ?? undefined,
            pageCount,
            render: async () => {
                if (items.length === 0) {
                    writer.writeInfo(
                        filter
                            ? `No ${terms.objects} match "${sanitizeLine(filter)}".`
                            : `No ${terms.objects} found.`,
                    );
                    return;
                }
                const count =
                    data.total !== undefined
                        ? `${formatCount(data.total)} ${data.total === 1 ? terms.object : terms.objects}`
                        : `${formatCount(items.length)} ${items.length === 1 ? terms.object : terms.objects} on this page`;
                await host.context.view.table(
                    [
                        'name',
                        { header: 'type', optional: true },
                        ...(withRows ? [{ header: 'rows', align: 'right' as const }] : []),
                    ],
                    items.map((o) => [
                        sanitizeLine(o.name),
                        sanitizeLine(o.subtype ?? o.type),
                        ...(withRows ? [o.rows !== undefined && o.rows !== null ? formatCount(o.rows) : ''] : []),
                    ]),
                    { footer: count },
                );
            },
        };
    });
}
