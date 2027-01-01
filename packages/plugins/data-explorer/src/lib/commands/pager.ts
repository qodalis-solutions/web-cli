import { ConsoleHost, dim } from './support';

/** Where a page is: the page number, and the cursor that leads to it for cursor sources. */
export interface PagerPosition {
    page: number;
    cursor?: string;
}

/** One fetched page: how to print it and what leads on from it. */
export interface PagerPage {
    render(): void | Promise<void>;
    hasNext: boolean;
    /** Cursor sources: the cursor of the next page. */
    nextCursor?: string;
    /** Page sources: the number of pages when the total is known. */
    pageCount?: number;
}

const PROMPT = 'n next, p previous, q stop';

/**
 * Paging mode: prints a page, then reads single keys until the user stops. While it runs the console's
 * keys go here (`n`, space or Right: next; `p` or Left: previous; `q`, Escape, Enter or Ctrl+C: stop).
 * `fetchPage` returns undefined when the page could not be fetched (the failure is already printed) or
 * the user cancelled; paging then ends.
 */
export async function runPager(
    host: ConsoleHost,
    fetchPage: (position: PagerPosition) => Promise<PagerPage | undefined>,
): Promise<void> {
    const trail: PagerPosition[] = [{ page: 1 }];
    for (;;) {
        const position = trail[trail.length - 1];
        const page = await fetchPage(position);
        if (!page) return;
        await page.render();

        const hasPrevious = trail.length > 1;
        if (!page.hasNext && !hasPrevious) return;

        const where = page.pageCount ? `page ${position.page} of ${page.pageCount}` : `page ${position.page}`;
        host.context.writer.writeln(dim(`[${where}] ${PROMPT}`));

        let moved = false;
        while (!moved) {
            const key = await host.readKey();
            if (key === 'n' || key === 'N' || key === ' ' || key === '\x1b[C') {
                if (page.hasNext) {
                    trail.push({ page: position.page + 1, cursor: page.nextCursor });
                    moved = true;
                }
            } else if (key === 'p' || key === 'P' || key === '\x1b[D') {
                if (hasPrevious) {
                    trail.pop();
                    moved = true;
                }
            } else if (key === 'q' || key === 'Q' || key === '\x1b' || key === '\x03' || key === '\r' || key === '\n') {
                return;
            }
        }
    }
}
