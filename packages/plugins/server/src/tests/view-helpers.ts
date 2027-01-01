import { CliTestHarness } from '@qodalis/cli-testing';

/** The tables drawn through `context.view`: headers, rows as plain text, the cells as the command passed them (`raw`), the options. */
export function tablesOf(harness: CliTestHarness): { headers: string[]; rows: string[][]; raw: any[][]; columns: any[]; options: any }[] {
    const text = (cell: any): string => (cell === null || cell === undefined ? '' : typeof cell === 'object' ? cell.text : String(cell));
    return harness.views
        .filter((v) => v.kind === 'table')
        .map((v) => {
            const [columns, rows, options] = v.args as [any[], any[][], any];
            return {
                headers: columns.map((c) => (typeof c === 'string' ? c : c.header)),
                rows: rows.map((row) => row.map(text)),
                raw: rows,
                columns: columns.map((c) => (typeof c === 'string' ? { header: c } : c)),
                options,
            };
        });
}
