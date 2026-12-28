import { CliForegroundColor, CliServerTablePage, ICliTranslationService, escapeControl } from '@qodalis/cli-core';

// Kept out of `table.ts` (a lazy renderer chunk): the proxy processor needs the
// footer under a paged table and the next-rows command without loading it.

/**
 * The command line for the next rows: `rawCommand` with its `--skip` replaced
 * (`accounts list --take 20 --skip 20` -> `... --take 20 --skip 40`).
 */
export function nextRowsCommand(rawCommand: string, skip: number): string {
    const withoutSkip = rawCommand.replace(/\s--skip(?:=|\s+)\S+/g, '').trim();
    return `${withoutSkip} --skip ${skip}`;
}

/**
 * The line under a paged server table: `Rows 51–100 of 1987 · next: <cmd> --skip 100`,
 * or, for a table the server cut (`warning`), how many rows were left out.
 */
export function pageFooter(
    page: CliServerTablePage,
    rowCount: number,
    t: ICliTranslationService,
    rawCommand?: string,
): { text: string; warning: boolean } {
    if (page.truncated) {
        return {
            warning: true,
            text: t.t(
                'cli.server.page.truncated',
                'Showing the first {shown} of {total} rows: this command does not page. Narrow it down to see the rest.',
                { shown: String(rowCount), total: String(page.total ?? '?') },
            ),
        };
    }
    const total = page.total !== undefined ? String(page.total) : undefined;
    const parts = [
        rowCount === 0
            ? total !== undefined
                ? t.t('cli.server.page.none_of', 'No rows after {skip} of {total}', { skip: String(page.skip), total })
                : t.t('cli.server.page.none', 'No rows after {skip}', { skip: String(page.skip) })
            : total !== undefined
              ? t.t('cli.server.page.rows_of', 'Rows {from}–{to} of {total}', {
                    from: String(page.skip + 1),
                    to: String(page.skip + rowCount),
                    total,
                })
              : t.t('cli.server.page.rows', 'Rows {from}–{to}', {
                    from: String(page.skip + 1),
                    to: String(page.skip + rowCount),
                }),
    ];
    if (page.hasMore && rawCommand) {
        parts.push(
            `${t.t('cli.server.page.next', 'next:')} ${CliForegroundColor.Cyan}${escapeControl(nextRowsCommand(rawCommand, page.skip + rowCount))}${CliForegroundColor.Reset}`,
        );
    }
    return { warning: false, text: parts.join(' · ') };
}
