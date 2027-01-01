import { CliForegroundColor, CliViewColumn, ICliExecutionContext } from '@qodalis/cli-core';
import { DataExplorerResult, DataExplorerResultSet } from '../models/data-explorer-types';
import { csvCell, hasDuplicateColumns, isNumericType, resultCell } from '../formatters/cell';
import { sanitize, sanitizeLine } from '../sanitize';

/** A number as `1,204`. */
export function count(n: number): string {
    return Number(n).toLocaleString('en-US');
}

/** `1 row`, `2 rows`, `1,204 rows`: the one place that words a row count. */
export function rowsText(n: number): string {
    return `${count(n)} ${Number(n) === 1 ? 'row' : 'rows'}`;
}

/**
 * The server's notices of a run. Its `N rows` notice is the total over the sets: with one set drawn it only repeats that
 * set's own footer and is left out; with several it stays, worded in the singular for one row.
 */
export function noticesOf(answer: Pick<DataExplorerResult, 'messages'>, setsDrawn: number): string[] {
    const out: string[] = [];
    for (const message of answer.messages ?? []) {
        const total = /^(\d[\d,]*) rows?$/.exec(message);
        if (total) {
            if (setsDrawn > 1) out.push(rowsText(Number(total[1].replace(/,/g, ''))));
            continue;
        }
        const affected = /^(\d[\d,]*) rows? affected$/.exec(message);
        out.push(affected ? `${rowsText(Number(affected[1].replace(/,/g, '')))} affected` : message);
    }
    return out;
}

/** The line of a set that did not give a result: `✕ Failed: <statement>` for the statement that failed, `✕ Not run: ...` for those after it. */
export function unsuccessfulSetLine(set: Pick<DataExplorerResultSet, 'statement' | 'error'>): string {
    const notRun = /^not run\b/i.test((set.error ?? '').trim());
    return `✕ ${notRun ? 'Not run' : 'Failed'}: ${firstStatementLine(set.statement)}`;
}

/** The result sets of an answer: its `results`, or the answer itself when it is one set. */
export function setsOf(answer: Pick<DataExplorerResult, 'results'> & DataExplorerResultSet): DataExplorerResultSet[] {
    return answer.results && answer.results.length > 0 ? answer.results : [answer];
}

/** The columns of a set: the server's, or the keys of document rows. */
export function columnsOf(set: Pick<DataExplorerResultSet, 'columns' | 'rows'>): string[] {
    if (set.columns && set.columns.length > 0) return set.columns;
    const keys = new Set<string>();
    for (const row of set.rows) {
        if (row && typeof row === 'object' && !Array.isArray(row)) {
            for (const key of Object.keys(row)) keys.add(key);
        }
    }
    return Array.from(keys);
}

function cellsOf(set: DataExplorerResultSet, columns: string[]): unknown[][] {
    return set.rows.map((row) =>
        Array.isArray(row) ? row : columns.map((c) => (row as Record<string, unknown>)[c]),
    );
}

/** `a`, `a_2`, `a_3`: the names the server's exports give to columns that share one. */
export function uniqueNames(columns: string[]): string[] {
    const seen = new Map<string, number>();
    return columns.map((name) => {
        const n = (seen.get(name) ?? 0) + 1;
        seen.set(name, n);
        return n === 1 ? name : `${name}_${n}`;
    });
}

/** The rows of a set as JSON objects (array rows keyed by their column, duplicates made unique); values untouched. */
export function rowObjects(set: DataExplorerResultSet): Record<string, unknown>[] {
    const first = set.rows[0];
    if (first !== undefined && !Array.isArray(first)) return set.rows as Record<string, unknown>[];
    const names = uniqueNames(set.columns ?? []);
    return (set.rows as unknown[][]).map((row) => {
        const object: Record<string, unknown> = {};
        names.forEach((name, i) => {
            object[name] = row[i];
        });
        return object;
    });
}

/** A set as CSV; text a spreadsheet would run as a formula is neutralised unless `raw` (`--raw`). */
export function csvOfSet(set: DataExplorerResultSet, raw = false): string {
    const columns = columnsOf(set);
    const lines = [columns.map((c) => csvCell(c, raw)).join(',')];
    for (const row of cellsOf(set, columns)) lines.push(row.map((v) => csvCell(v, raw)).join(','));
    return lines.join('\n');
}

/** The first non-blank line of a statement, on one line. */
export function firstStatementLine(statement: string | undefined): string {
    return sanitizeLine((statement ?? '').split('\n').find((l) => l.trim()) ?? '').trim();
}

/** One result set for a person: a table, or the affected-rows line, then the summary. */
export async function writeSet(context: ICliExecutionContext, set: DataExplorerResultSet): Promise<void> {
    const writer = context.writer;
    if (set.error) {
        writer.writeln(writer.wrapInColor(unsuccessfulSetLine(set), CliForegroundColor.Red));
        return;
    }
    const columns = columnsOf(set);
    if (columns.length === 0 && set.rows.length === 0) {
        if (set.affectedRows !== undefined && set.affectedRows !== null) {
            const n = set.affectedRows;
            writer.writeln(`${rowsText(n)} affected (${sanitizeLine(set.executionTime)}ms)`);
        } else {
            writer.writeln(`(empty result set) (${sanitizeLine(set.executionTime)}ms)`);
        }
        return;
    }
    const rows = cellsOf(set, columns);
    // Every value of a result is shown: no optional column, no truncation
    await context.view.table(
        columns.map((c, i): CliViewColumn => ({
            header: sanitizeLine(c),
            ...(isNumericType(set.columnTypes?.[i]) ? { align: 'right' as const } : {}),
        })),
        rows.map((row) => columns.map((_, i) => resultCell(row[i]))),
    );
    writer.writeln(`${rowsText(set.rowCount)} (${sanitizeLine(set.executionTime)}ms)`);
    if (set.truncated) writer.writeln('(results truncated)');
}

/** A whole run: every result set (with its statement when there are several), then the messages. */
export async function writeRun(context: ICliExecutionContext, answer: DataExplorerResult): Promise<void> {
    const writer = context.writer;
    if (answer.executedQuery) writer.writeInfo(`Ran as: ${sanitizeLine(answer.executedQuery)}`);
    const sets = setsOf(answer);
    for (const set of sets) {
        if (sets.length > 1 && set.statement && !set.error) {
            writer.writeln(`\x1b[2m${firstStatementLine(set.statement)}\x1b[0m`);
        }
        await writeSet(context, set);
    }
    for (const message of noticesOf(answer, sets.length)) writer.writeln(sanitize(message));
}

export function hasSameNameColumns(set: DataExplorerResultSet): boolean {
    return hasDuplicateColumns(set.columns ?? []);
}

/** A heading of a block of output. */
export async function heading(context: ICliExecutionContext, text: string): Promise<void> {
    await context.view.section(text);
}

/** Label/value facts as a key/value block; an empty value is left out. */
export async function writeFacts(context: ICliExecutionContext, facts: [string, unknown][]): Promise<void> {
    const entries = facts
        .filter(([, value]) => value !== undefined && value !== null && value !== '')
        .map(([label, value]): [string, string] => [label, sanitizeLine(value)]);
    if (entries.length > 0) await context.view.keyValue(entries);
}
