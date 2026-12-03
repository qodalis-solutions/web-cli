import {
    CliForegroundColor,
    CliProcessCommand,
    CliServerColumn,
    ICliCommandProcessor,
    ICliExecutionContext,
} from '@qodalis/cli-core';
import { truncateAnsi } from '../../editor/syntax/utils';
import { CellOptions, columnAlign, renderCell } from './cells';
import { formatCellPlain } from './format';
import { TableBlock, cellValue, renderTable, tableColumns } from './table';
import { bold, dim, displayWidth, escapeControl, outputStyle, pad } from './text';

const ESC = '\x1b';

/**
 * The rows the pager shows: indexes into `table.rows`, filtered (case
 * insensitive, any cell's plain text) and sorted by a column (raw values:
 * numbers by value, the rest as text; empty cells last).
 */
export function pagerView(table: TableBlock, filter: string, sortColumn: number): number[] {
    const columns = tableColumns(table);
    const rows = Array.isArray(table.rows) ? table.rows : [];
    const needle = filter.trim().toLowerCase();
    let view = rows.map((_, i) => i);
    if (needle) {
        view = view.filter((i) =>
            columns.some((column, c) =>
                formatCellPlain(column.type, cellValue(rows[i], column, c)).toLowerCase().includes(needle),
            ),
        );
    }
    if (sortColumn >= 0 && sortColumn < columns.length) {
        const column = columns[sortColumn];
        const raw = (i: number) => cellValue(rows[i], column, sortColumn);
        view = [...view].sort((a, b) => {
            const x = raw(a);
            const y = raw(b);
            const xEmpty = x === null || x === undefined;
            const yEmpty = y === null || y === undefined;
            if (xEmpty || yEmpty) return xEmpty === yEmpty ? a - b : xEmpty ? 1 : -1;
            if (typeof x === 'number' && typeof y === 'number') return x - y || a - b;
            return (
                formatCellPlain(column.type, x).localeCompare(formatCellPlain(column.type, y), undefined, {
                    numeric: true,
                }) || a - b
            );
        });
    }
    return view;
}

/** Options of {@link openTablePager}. */
export interface TablePagerOptions {
    rawCommand?: string;
    /** Run the command again for the rows from `skip` (`--skip`, not printed); null on failure */
    fetchPage?: (skip: number) => Promise<TableBlock | null>;
    absolute?: boolean;
}

/**
 * Full-screen pager for a table that asks for it (`interactive: true`):
 * arrows and PgUp/PgDn move, `n`/`p` fetch the next or previous page, `/`
 * filters the loaded rows, `s` cycles the sort column, Enter runs the row's
 * command, `q`/Esc leave and print the current page.
 *
 * Resolves when the pager is closed, with the row command to run (Enter).
 */
export function openTablePager(
    context: ICliExecutionContext,
    table: TableBlock,
    options: TablePagerOptions = {},
): Promise<{ run?: string }> {
    return new Promise((resolve) => {
        const pager = new CliServerTablePager(context, table, options, resolve);
        pager.open();
    });
}

class CliServerTablePager implements ICliCommandProcessor {
    command = 'server-table-pager';
    description = 'Server table pager';

    private columns: CliServerColumn[];
    private view: number[] = [];
    private selected = 0;
    private scroll = 0;
    private filter = '';
    private filtering = false;
    private sortColumn = -1;
    private status = '';
    private loading = false;
    private closed = false;

    constructor(
        private readonly context: ICliExecutionContext,
        private table: TableBlock,
        private readonly options: TablePagerOptions,
        private readonly done: (result: { run?: string }) => void,
    ) {
        this.columns = tableColumns(table);
    }

    async processCommand(_command: CliProcessCommand, _context: ICliExecutionContext): Promise<void> {
        // Opened by the server proxy, never run as a command
    }

    private get t() {
        return this.context.translator;
    }

    private get cellOptions(): CellOptions {
        return {
            ...outputStyle(this.context),
            locale: this.context.translator?.getLocale?.() ?? 'en',
            absolute: this.options.absolute,
        };
    }

    open(): void {
        this.refreshView();
        this.context.enterFullScreenMode(this);
        this.render();
    }

    private refreshView(): void {
        this.columns = tableColumns(this.table);
        this.view = pagerView(this.table, this.filter, this.sortColumn);
        this.selected = Math.min(this.selected, Math.max(0, this.view.length - 1));
        this.clampScroll();
    }

    private get bodyRows(): number {
        return Math.max(1, (this.context.terminal?.rows || 24) - 5);
    }

    private clampScroll(): void {
        if (this.selected < this.scroll) this.scroll = this.selected;
        if (this.selected >= this.scroll + this.bodyRows) this.scroll = this.selected - this.bodyRows + 1;
        this.scroll = Math.max(0, this.scroll);
    }

    private move(delta: number): void {
        if (!this.view.length) return;
        this.selected = Math.max(0, Math.min(this.view.length - 1, this.selected + delta));
        this.clampScroll();
        this.render();
    }

    async onData(data: string, _context: ICliExecutionContext): Promise<void> {
        if (this.closed || this.loading) return;
        if (this.filtering) {
            this.onFilterKey(data);
            return;
        }
        switch (data) {
            case `${ESC}[A`:
            case 'k':
                return this.move(-1);
            case `${ESC}[B`:
            case 'j':
                return this.move(1);
            case `${ESC}[5~`:
                return this.move(-this.bodyRows);
            case `${ESC}[6~`:
            case ' ':
                return this.move(this.bodyRows);
            case `${ESC}[H`:
                return this.move(-this.view.length);
            case `${ESC}[F`:
                return this.move(this.view.length);
            case 'n':
                return this.fetch(1);
            case 'p':
                return this.fetch(-1);
            case '/':
                this.filtering = true;
                this.render();
                return;
            case 's':
                this.sortColumn = this.sortColumn + 1 >= this.columns.length ? -1 : this.sortColumn + 1;
                this.refreshView();
                this.render();
                return;
            case '\r': {
                const row = this.view[this.selected];
                const command = row === undefined ? undefined : this.table.rowCommands?.[row];
                if (typeof command === 'string' && command) {
                    this.close(command);
                } else {
                    this.status = this.t.t('cli.server.pager.no_command', 'This row has no command');
                    this.render();
                }
                return;
            }
            case 'q':
            case ESC:
            case '\x03':
                this.close();
                return;
        }
    }

    private onFilterKey(data: string): void {
        if (data === '\r') {
            this.filtering = false;
        } else if (data === ESC || data === '\x03') {
            this.filtering = false;
            this.filter = '';
        } else if (data === '\x7f' || data === '\b') {
            this.filter = this.filter.slice(0, -1);
        } else if (!data.startsWith(ESC)) {
             
            this.filter += data.replace(/[\x00-\x1f\x7f]/g, '');
        }
        this.selected = 0;
        this.scroll = 0;
        this.refreshView();
        this.render();
    }

    private async fetch(direction: 1 | -1): Promise<void> {
        const page = this.table.page;
        const fetchPage = this.options.fetchPage;
        if (!page || !fetchPage) {
            this.status = this.t.t('cli.server.pager.no_pages', 'This table has no other pages');
            this.render();
            return;
        }
        const rowCount = Array.isArray(this.table.rows) ? this.table.rows.length : 0;
        if (direction > 0 && !page.hasMore) {
            this.status = this.t.t('cli.server.pager.last_page', 'This is the last page');
            this.render();
            return;
        }
        if (direction < 0 && page.skip <= 0) {
            this.status = this.t.t('cli.server.pager.first_page', 'This is the first page');
            this.render();
            return;
        }
        const skip = direction > 0 ? page.skip + rowCount : Math.max(0, page.skip - (page.take || rowCount));
        this.loading = true;
        this.status = this.t.t('cli.server.pager.loading', 'Loading…');
        this.render();
        let next: TableBlock | null;
        try {
            next = await fetchPage(skip);
        } catch {
            next = null;
        }
        this.loading = false;
        if (this.closed) return;
        if (next) {
            this.table = next;
            this.selected = 0;
            this.scroll = 0;
            this.status = '';
            this.refreshView();
        } else {
            this.status = this.t.t('cli.server.pager.load_failed', 'Could not load the rows');
        }
        this.render();
    }

    onResize(): void {
        this.clampScroll();
        this.render();
    }

    private render(): void {
        if (this.closed) return;
        const cols = this.context.terminal?.cols || 80;
        const rows = Array.isArray(this.table.rows) ? this.table.rows : [];
        const options = this.cellOptions;
        const titles = this.columns.map((c, i) => `${escapeControl(c.title)}${i === this.sortColumn ? (options.ascii ? ' ^' : ' ↑') : ''}`);
        const cells = this.view.map((r) =>
            this.columns.map((column, c) => renderCell(column.type, cellValue(rows[r], column, c), options, column.tones)),
        );
        const widths = titles.map((title, i) => Math.max(displayWidth(title), ...cells.map((row) => displayWidth(row[i] ?? ''))));
        const line = (values: string[]) =>
            values.map((v, i) => pad(v, widths[i], columnAlign(this.columns[i]))).join('  ');

        const out: string[] = [];
        const page = this.table.page;
        const range = page
            ? this.t.t('cli.server.page.rows_of', 'Rows {from}–{to} of {total}', {
                  from: String(page.skip + 1),
                  to: String(page.skip + rows.length),
                  total: String(page.total ?? '?'),
              })
            : this.t.t('cli.server.pager.rows', '{count} rows', { count: String(rows.length) });
        out.push(truncateAnsi(`${bold(escapeControl(this.options.rawCommand ?? ''))}  ${dim(range)}`, cols));
        out.push(truncateAnsi(`${CliForegroundColor.Yellow}${line(titles)}${CliForegroundColor.Reset}`, cols));
        const body = this.bodyRows;
        for (let i = this.scroll; i < Math.min(this.view.length, this.scroll + body); i++) {
            const text = truncateAnsi(line(cells[i]), cols);
            out.push(i === this.selected ? `\x1b[7m${pad(text, cols).replace(/\x1b\[0m/g, '\x1b[0m\x1b[7m')}\x1b[27m` : text);
        }
        if (!this.view.length) out.push(dim(this.t.t('cli.server.pager.empty', 'No rows match')));
        while (out.length < body + 2) out.push('');

        const filterLine = this.filtering || this.filter
            ? `/${escapeControl(this.filter)}${this.filtering ? '█' : ''}`
            : '';
        out.push(truncateAnsi(this.status ? bold(this.status) : filterLine, cols));
        out.push(
            truncateAnsi(
                dim(
                    this.t.t(
                        'cli.server.pager.help',
                        '↑↓ move · n/p page · / filter · s sort · Enter open · q quit',
                    ),
                ),
                cols,
            ),
        );
        this.status = '';
        this.context.writer.write(`${ESC}[H${ESC}[2J` + out.join('\r\n'));
    }

    private close(run?: string): void {
        if (this.closed) return;
        this.closed = true;
        this.context.exitFullScreenMode();
        // Leaving full screen shows a prompt: the page goes in its place, the
        // command shows its prompt when it ends
        const writer = this.context.writer;
        writer.write(`\r${ESC}[2K`);
        const lines = renderTable(
            { ...this.table, interactive: false },
            {
                cell: this.cellOptions,
                cols: this.context.terminal?.cols || 80,
                t: this.t,
                rawCommand: this.options.rawCommand,
            },
        );
        for (const l of lines) writer.writeln(l);
        this.done({ run });
    }
}
