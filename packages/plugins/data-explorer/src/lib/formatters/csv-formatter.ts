import { DataExplorerResultSet } from '../models/data-explorer-types';
import { csvCell } from './cell';

/**
 * Format a DataExplorerResult as CSV with proper escaping.
 */
export function formatCsv(result: Pick<DataExplorerResultSet, 'columns' | 'rows'>): string {
    const columns = result.columns ?? [];
    const rows = normalizeRows(result.rows, columns);

    const lines: string[] = [];

    // Header
    lines.push(columns.map((c) => csvCell(c)).join(','));

    // Data rows
    for (const row of rows) {
        lines.push(row.map((v) => csvCell(v)).join(','));
    }

    return lines.join('\n');
}

function normalizeRows(
    rows: unknown[][] | Record<string, unknown>[],
    columns: string[],
): unknown[][] {
    if (rows.length === 0) return [];
    if (Array.isArray(rows[0])) return rows as unknown[][];

    return (rows as Record<string, unknown>[]).map((row) =>
        columns.map((col) => row[col]),
    );
}
