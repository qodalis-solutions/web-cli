import {
    CliViewCell,
    CliViewColumn,
    ICliExecutionContext,
} from '@qodalis/cli-core';

/** One package in a `pkg` listing. */
export interface PackageListRow {
    /** Name to show: the short name for the CLI's own packages */
    name: string;
    version?: string;
    /** The state (`installed`, `1.0.0 → 1.1.0`, ...), drawn as a badge when it has a status */
    status?: CliViewCell;
    /** Plain extra detail, such as the source (`[jsdelivr]`) */
    detail?: string;
    description?: string;
    /** The publisher of a store plugin (`acme`, `qodalis ✓`) */
    publisher?: string;
}

/** `guid` for `@qodalis/cli-guid`; other packages keep their full name. */
export function packageDisplayName(name: string, prefix: string): string {
    return name.startsWith(prefix) ? name.slice(prefix.length) : name;
}

/**
 * Write packages as a table of the view: package, version, status, source and description; the view
 * drops the source and shortens the description when the terminal is narrow, or folds the rows into records.
 * Columns no row fills are left out.
 */
export async function writePackageList(
    context: ICliExecutionContext,
    rows: readonly PackageListRow[],
    options?: { title?: string; footer?: string },
): Promise<void> {
    const has = (pick: (row: PackageListRow) => unknown) =>
        rows.some((row) => !!pick(row));
    const columns: CliViewColumn[] = [
        { header: 'Package', truncate: 'middle' },
    ];
    const cells: ((row: PackageListRow) => CliViewCell)[] = [
        (row) => ({ text: row.name, style: 'accent' }),
    ];
    const add = (
        column: CliViewColumn,
        cell: (row: PackageListRow) => CliViewCell,
        used: boolean,
    ) => {
        if (!used) return;
        columns.push(column);
        cells.push(cell);
    };
    add({ header: 'Version' }, (row) => row.version, has((r) => r.version));
    add({ header: 'Status' }, (row) => row.status, has((r) => r.status));
    add(
        { header: 'Details', optional: true, truncate: 'end' },
        (row) => row.detail,
        has((r) => r.detail),
    );
    add(
        { header: 'Description', truncate: 'end' },
        (row) => row.description,
        has((r) => r.description),
    );
    add(
        { header: 'Publisher', optional: true, truncate: 'end' },
        (row) => row.publisher,
        has((r) => r.publisher),
    );
    await context.view.table(
        columns,
        rows.map((row) => cells.map((cell) => cell(row))),
        options,
    );
}
