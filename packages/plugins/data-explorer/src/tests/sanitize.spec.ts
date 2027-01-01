import { sanitize, sanitizeLine } from '../lib/sanitize';
import { cellText, csvCell, formatSize, gridCell, isBinaryValue, resultCell, tableCell } from '../lib/formatters/cell';
import { formatPlan } from '../lib/formatters/plan-formatter';
import { formatTable } from '../lib/formatters/table-formatter';
import { formatCsv } from '../lib/formatters/csv-formatter';
import { formatJson } from '../lib/formatters/json-formatter';

describe('sanitize', () => {
    it('removes escape sequences introducers, the bell, carriage returns and C1 controls', () => {
        expect(sanitize('a\x1b[2Jb\x07c\rd\x9b31me')).toBe('a[2Jbcd31me');
    });

    it('keeps tab and newline in sanitize and turns them into spaces in sanitizeLine', () => {
        expect(sanitize('a\tb\nc')).toBe('a\tb\nc');
        expect(sanitizeLine('a\tb\nc')).toBe('a b c');
    });

    it('removes bidirectional overrides and line separators', () => {
        expect(sanitize('a‮b c⁦d')).toBe('abcd');
    });

    it('turns null and undefined into an empty string and numbers into text', () => {
        expect(sanitize(null)).toBe('');
        expect(sanitize(undefined)).toBe('');
        expect(sanitizeLine(12)).toBe('12');
    });
});

describe('cell formatting', () => {
    it('shows bytes as <binary size>', () => {
        expect(isBinaryValue({ $binary: 'AAAA', size: 4300 })).toBeTrue();
        expect(cellText({ $binary: 'AAAA', size: 4300 })).toBe('<binary 4.2 KB>');
        expect(formatSize(12)).toBe('12 B');
        expect(formatSize(5 * 1024 * 1024)).toBe('5.0 MB');
    });

    it('shows nested values as compact JSON, cut to the width', () => {
        expect(cellText({ a: [1, 2] })).toBe('{"a":[1,2]}');
        expect(tableCell({ a: 'x'.repeat(80) }, 20).length).toBe(20);
        expect(gridCell('y'.repeat(80)).length).toBe(80);
    });

    it('result cells: null is a muted NULL, an empty string an empty cell, the rest as in the grid', () => {
        expect(resultCell(null)).toEqual({ text: 'NULL', style: 'muted', plain: '' });
        expect(resultCell(undefined)).toEqual({ text: 'NULL', style: 'muted', plain: '' });
        expect(resultCell('')).toEqual({ text: '' });
        expect(resultCell(0)).toBe('0');
        expect(resultCell('abc')).toBe('abc');
        expect(resultCell({ a: 1 })).toBe('{"a":1}');
    });

    it('csv: nested as JSON, bytes as text, quoting and control characters', () => {
        expect(csvCell({ a: 1 })).toBe('"{""a"":1}"');
        expect(csvCell({ $binary: 'AAAA', size: 10 })).toBe('<binary 10 B>');
        expect(csvCell(null)).toBe('');
        expect(csvCell('a\x1b[2J,b')).toBe('"a[2J,b"');
    });
});

describe('formatters with the new values', () => {
    const base = { rowCount: 1, truncated: false, executionTime: 1 };

    it('formatTable keeps two columns of one name and strips control characters', () => {
        const out = formatTable({ ...base, columns: ['id', 'id\x07'], rows: [[1, 'a\x1b[2J']] });
        expect(out).not.toContain('\x07');
        expect(out).not.toContain('\x1b[2J');
        expect((out.match(/id/g) ?? []).length).toBe(2);
    });

    it('formatTable right-aligns a column by its type (decimals travel as strings)', () => {
        const out = formatTable({ ...base, rowCount: 2, columns: ['price'], columnTypes: ['numeric'], rows: [['1.50'], ['123456.75']] });
        const line = out.split('\n').find((l) => l.includes('1.50'))!;
        expect(line).toContain('     1.50');
    });

    it('formatCsv keeps both columns and quotes nested values', () => {
        const out = formatCsv({ columns: ['id', 'id', 'doc'], rows: [[1, 2, { a: 1 }]] });
        expect(out).toBe('id,id,doc\n1,2,"{""a"":1}"');
    });

    it('formatJson uses columns + rows for two columns of one name', () => {
        const out = formatJson({ ...base, columns: ['id', 'id'], rows: [[1, 2]] });
        const parsed = JSON.parse(out.split('\n\n')[0]);
        expect(parsed).toEqual({ columns: ['id', 'id'], rows: [[1, 2]] });
    });
});

describe('formatPlan', () => {
    it('indents two spaces per level and shows the parts that exist', () => {
        const lines = formatPlan({
            source: 's',
            format: 'tree',
            plan: {
                label: 'A',
                cost: 1,
                children: [{ label: 'B', detail: 'd', children: [{ label: 'C', rows: 3, children: [] }] }],
            },
        });
        expect(lines).toEqual(['A  (cost=1)', '  B  d', '    C  (rows=3)']);
    });

    it('prints a text plan as it is', () => {
        expect(formatPlan({ source: 's', format: 'text', text: 'one\n two\n' })).toEqual(['one', ' two']);
    });

    it('says so for an empty plan', () => {
        expect(formatPlan({ source: 's', format: 'text', text: '' })[0]).toContain('empty plan');
    });
});
