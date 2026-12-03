import {
    CliForegroundColor,
    CliServerColumn,
    CliServerOutput,
    CliServerTablePage,
    ICliTranslationService,
} from '@qodalis/cli-core';
import { CellOptions, columnAlign, renderCell } from './cells';
import { bold, dim, displayWidth, escapeControl, pad, toneText } from './text';

export type TableBlock = Extract<CliServerOutput, { type: 'table' }>;

/** Terminals narrower than this get cards instead of tables. */
export const CARDS_BELOW_COLUMNS = 60;

/** Rows are numbered for `rowCommands` (without the pager) up to this many rows. */
export const MAX_NUMBERED_ROWS = 20;

/** The columns of a table: its typed columns, or text columns from the headers (v1). */
export function tableColumns(table: TableBlock): CliServerColumn[] {
    if (Array.isArray(table.columns) && table.columns.length) return table.columns;
    return (table.headers ?? []).map((title) => ({ title: String(title ?? ''), type: 'text' as const }));
}

/** The raw value of a cell: rows are arrays, or objects read by column key. */
export function cellValue(row: unknown, column: CliServerColumn, index: number): unknown {
    if (Array.isArray(row)) return row[index];
    if (row && typeof row === 'object' && column.key) return (row as Record<string, unknown>)[column.key];
    return undefined;
}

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

export interface TableRenderOptions {
    cell: CellOptions;
    cols: number;
    t: ICliTranslationService;
    rawCommand?: string;
    /** Commands offered by number so far in this response; row commands are added */
    numbered?: string[];
    /** Don't number rows (the pager, a table being redrawn) */
    noNumbers?: boolean;
}

/** Rendered cells of each row, plus the number shown before it (or ''). */
function renderRows(table: TableBlock, columns: CliServerColumn[], options: TableRenderOptions) {
    const rows = Array.isArray(table.rows) ? table.rows : [];
    const commands = Array.isArray(table.rowCommands) ? table.rowCommands : [];
    const numbered =
        !options.noNumbers && !!options.numbered && commands.some((c) => typeof c === 'string' && c) &&
        rows.length <= MAX_NUMBERED_ROWS;
    return rows.map((row, r) => {
        let number = '';
        const command = commands[r];
        if (numbered && typeof command === 'string' && command) {
            options.numbered!.push(command);
            number = String(options.numbered!.length);
        }
        return {
            number,
            cells: columns.map((column, c) => renderCell(column.type, cellValue(row, column, c), options.cell, column.tones)),
        };
    });
}

/** A table as lines: aligned columns, or cards on a narrow terminal; then the page footer. */
export function renderTable(table: TableBlock, options: TableRenderOptions): string[] {
    const columns = tableColumns(table);
    const titles = columns.map((c) => escapeControl(c.title));
    const rows = renderRows(table, columns, options);
    const hasNumbers = rows.some((r) => r.number);
    const numberWidth = hasNumbers ? Math.max(...rows.map((r) => r.number.length)) : 0;

    const widths = titles.map((title, i) =>
        Math.max(displayWidth(title), ...rows.map((r) => displayWidth(r.cells[i] ?? ''))),
    );
    const total =
        widths.reduce((s, w) => s + w, 0) + Math.max(0, widths.length - 1) * 3 + (hasNumbers ? numberWidth + 1 : 0);

    const lines =
        options.cols < CARDS_BELOW_COLUMNS || total > options.cols
            ? renderCards(titles, rows, columns)
            : renderGrid(titles, rows, columns, widths, hasNumbers ? numberWidth : 0);

    if (table.page) {
        const footer = pageFooter(table.page, rows.length, options.t, options.rawCommand);
        lines.push(footer.warning ? toneText(footer.text, 'warning') : dim(footer.text));
    }
    return lines;
}

function renderGrid(
    titles: string[],
    rows: { number: string; cells: string[] }[],
    columns: CliServerColumn[],
    widths: number[],
    numberWidth: number,
): string[] {
    const prefix = (n: string) => (numberWidth ? `${pad(n ? bold(n) : '', numberWidth, 'right')} ` : '');
    const lines = [
        prefix('') +
            titles
                .map((title, i) => `${CliForegroundColor.Yellow}${pad(title, widths[i], columnAlign(columns[i]))}${CliForegroundColor.Reset}`)
                .join(' | '),
        '-'.repeat(widths.reduce((s, w) => s + w + 3, -3) + (numberWidth ? numberWidth + 1 : 0)),
    ];
    for (const row of rows) {
        lines.push(
            (prefix(row.number) + row.cells.map((cell, i) => pad(cell, widths[i], columnAlign(columns[i]))).join(' | ')).trimEnd(),
        );
    }
    return lines;
}

/** One card per row: the first column as the title, then `title: value` lines. */
function renderCards(titles: string[], rows: { number: string; cells: string[] }[], columns: CliServerColumn[]): string[] {
    const keyWidth = Math.max(0, ...titles.slice(1).map((t) => displayWidth(t)));
    const lines: string[] = [];
    rows.forEach((row, index) => {
        if (index > 0) lines.push('');
        const head = row.cells[0] || titles[0] || '';
        lines.push(`${row.number ? `${bold(row.number)} ` : ''}${bold(head)}`);
        for (let i = 1; i < columns.length; i++) {
            const value = row.cells[i] ?? '';
            if (!value) continue;
            lines.push(`  ${CliForegroundColor.Yellow}${pad(titles[i], keyWidth)}${CliForegroundColor.Reset} : ${value}`);
        }
    });
    return lines;
}
