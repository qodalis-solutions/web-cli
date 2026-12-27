import { ApiResult } from '../api';
import { Invocation } from './runtime';

/** Most items or rows `--all` collects when `--max-rows` is not given. */
export const DEFAULT_ALL_CAP = 10000;
/** The largest `--max-rows` a caller may ask for. */
export const MAX_ALL_CAP = 1000000;
/** Pages `--all` reads at most, whatever the cap (a server that never ends cannot hold the command). */
const MAX_PAGES = 5000;

export interface PageRead {
    page: number;
    size?: number;
    cursor?: string;
}

/** What `--all` needs to know of a fetched page. */
export interface PageInfo {
    count: number;
    total?: number;
    nextCursor?: string;
}

export interface FollowResult<R> {
    pages: R[];
    /** Collection stopped at the cap while the server had more. */
    capped: boolean;
    /** The page that failed, which ended the walk. */
    failure?: ApiResult<R>;
}

/** The cap of `--all` (`--max-rows`, default 10,000). */
export function capOf(inv: Invocation): number {
    return inv.opts.int('max-rows', 1, MAX_ALL_CAP) ?? DEFAULT_ALL_CAP;
}

/**
 * Follows pages (or cursors) from the first page until the server has no more or `cap` items are read.
 * `cursorMode` sources follow `nextCursor`; the others count pages. A failed page ends the walk with its failure.
 */
export async function followPages<R>(
    first: PageRead,
    cursorMode: boolean,
    cap: number,
    size: number,
    fetchPage: (read: PageRead) => Promise<ApiResult<R>>,
    info: (data: R) => PageInfo,
): Promise<FollowResult<R>> {
    const pages: R[] = [];
    let read: PageRead = first;
    let collected = 0;
    for (let n = 0; n < MAX_PAGES; n++) {
        const result = await fetchPage(read);
        if (result.kind !== 'ok') return { failure: result, pages, capped: false };
        const page = info(result.data);
        pages.push(result.data);
        collected += page.count;
        const more = cursorMode
            ? page.nextCursor !== undefined && page.nextCursor !== null && page.nextCursor !== ''
            : page.count > 0 && (page.total !== undefined ? read.page * size < page.total : page.count >= size);
        if (!more) return { pages, capped: false };
        if (collected >= cap) return { pages, capped: true };
        read = cursorMode ? { page: read.page + 1, size, cursor: page.nextCursor } : { page: read.page + 1, size };
    }
    return { pages, capped: true };
}
