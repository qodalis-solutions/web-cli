import { DataExplorerResultSet } from '../models/data-explorer-types';
import { isNumericType, tableCell } from './cell';
import { sanitizeLine } from '../sanitize';

const MAX_COL_WIDTH = 50;

/** Muted rules and borders, strong headers: the colour codes of the shared output style. */
const muted = (text: string): string => `\x1b[90m${text}\x1b[39m`;
const strong = (text: string): string => `\x1b[1m${text}\x1b[22m`;
const BAR = muted('\u2502');

/**
 * Format a DataExplorerResult as an ASCII table with box-drawing characters.
 */
export function formatTable(result: Pick<DataExplorerResultSet, 'columns' | 'columnTypes' | 'rows' | 'rowCount' | 'truncated' | 'executionTime'>): string {
    const columns = result.columns ?? [];
    const rows = normalizeRows(result.rows, columns);

    if (columns.length === 0 && rows.length === 0) {
        return `(empty result set) (${result.executionTime}ms)`;
    }

    // Calculate column widths
    const names = columns.map((col) => sanitizeLine(col));
    const widths = names.map((col) => col.length);
    for (const row of rows) {
        for (let i = 0; i < columns.length; i++) {
            const val = tableCell(row[i], MAX_COL_WIDTH);
            widths[i] = Math.max(widths[i], val.length);
        }
    }

    // Detect numeric columns (right-align)
    const isNumeric = columns.map((_, i) =>
        isNumericType(result.columnTypes?.[i]) ||
        (rows.length > 0 && rows.every((row) => {
            const v = row[i];
            return v === null || v === undefined || (typeof v !== 'object' && !isNaN(Number(v)));
        })),
    );

    const lines: string[] = [];

    // Top border
    lines.push(
        muted(
            '\u250C' +
                widths.map((w) => '\u2500'.repeat(w + 2)).join('\u252C') +
                '\u2510',
        ),
    );

    // Header row (strong)
    lines.push(
        BAR +
            names
                .map((col, i) => {
                    const padded = col.padEnd(widths[i]);
                    return ` ${strong(padded)} `;
                })
                .join(BAR) +
            BAR,
    );

    // Header separator
    lines.push(
        muted(
            '\u251C' +
                widths.map((w) => '\u2500'.repeat(w + 2)).join('\u253C') +
                '\u2524',
        ),
    );

    // Data rows
    for (const row of rows) {
        lines.push(
            BAR +
                columns
                    .map((_, i) => {
                        const raw = tableCell(row[i], MAX_COL_WIDTH);
                        const padded = isNumeric[i]
                            ? raw.padStart(widths[i])
                            : raw.padEnd(widths[i]);
                        return ` ${padded} `;
                    })
                    .join(BAR) +
                BAR,
        );
    }

    // Bottom border
    lines.push(
        muted(
            '\u2514' +
                widths.map((w) => '\u2500'.repeat(w + 2)).join('\u2534') +
                '\u2518',
        ),
    );

    // Summary
    const rowLabel = result.rowCount === 1 ? 'row' : 'rows';
    lines.push(`${result.rowCount} ${rowLabel} (${result.executionTime}ms)`);
    if (result.truncated) {
        lines.push('(results truncated)');
    }

    return lines.join('\n');
}

function normalizeRows(
    rows: unknown[][] | Record<string, unknown>[],
    columns: string[],
): unknown[][] {
    if (rows.length === 0) return [];
    if (Array.isArray(rows[0])) return rows as unknown[][];

    // Convert object rows to array rows using column order
    return (rows as Record<string, unknown>[]).map((row) =>
        columns.map((col) => row[col]),
    );
}
