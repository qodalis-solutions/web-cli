import { CliViewCell } from '@qodalis/cli-core';
import { sanitize, sanitizeLine } from '../sanitize';

/** A binary value as the servers send it: the first bytes as base64 and the full size. */
export function isBinaryValue(value: unknown): value is { $binary: string; size: number } {
    return (
        typeof value === 'object' &&
        value !== null &&
        typeof (value as { $binary?: unknown }).$binary === 'string' &&
        typeof (value as { size?: unknown }).size === 'number'
    );
}

export function formatSize(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
    return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}

/** The text of a value on one line: nulls empty, bytes as `<binary 4.2 KB>`, nested values as compact JSON. */
export function cellText(value: unknown): string {
    if (value === null || value === undefined) return '';
    if (isBinaryValue(value)) return `<binary ${formatSize(value.size)}>`;
    if (typeof value === 'object') {
        try {
            return sanitizeLine(JSON.stringify(value));
        } catch {
            return sanitizeLine(String(value));
        }
    }
    return sanitizeLine(value);
}

/** A table cell: the text cut to `width` characters. */
export function tableCell(value: unknown, width = 50): string {
    const text = cellText(value);
    if (text.length <= width) return text;
    return text.slice(0, Math.max(0, width - 3)) + '...';
}

/** A cell of the console's table: only nested values are cut (to the column width); the terminal fits the rest. */
export function gridCell(value: unknown): string {
    return typeof value === 'object' && value !== null && !isBinaryValue(value) ? tableCell(value) : cellText(value);
}

/** A value of a result in the view: a null is the muted word NULL, an empty string an empty cell, the rest as in {@link gridCell}. */
export function resultCell(value: unknown): CliViewCell {
    if (value === null || value === undefined) return { text: 'NULL', style: 'muted', plain: '' };
    const text = gridCell(value);
    return text === '' ? { text: '' } : text;
}

/**
 * Text that a spreadsheet would run as a formula (it starts with `=`, `+`, `-`, `@`, a tab or a carriage return) gets a
 * leading `'`, as the server's export does. A plain number (`-5`, `+1.5`, `2e3`) is not a formula and stays.
 */
export function neutralizeFormula(text: string): string {
    if (!/^[=+\-@\t\r]/.test(text)) return text;
    if (/^[+-]?\d+(\.\d+)?([eE][+-]?\d+)?$/.test(text)) return text;
    return `'${text}`;
}

/**
 * A CSV cell: nested values as JSON, bytes as `<binary ...>`, control characters removed, RFC 4180 quoting. Text that
 * a spreadsheet would run as a formula is neutralised (see {@link neutralizeFormula}) unless `raw`; a number or a
 * boolean is never touched.
 */
export function csvCell(value: unknown, raw = false): string {
    let text: string;
    if (value === null || value === undefined) text = '';
    else if (isBinaryValue(value)) text = `<binary ${formatSize(value.size)}>`;
    else if (typeof value === 'object') text = sanitize(JSON.stringify(value));
    else text = sanitize(value);
    const plain = typeof value === 'number' || typeof value === 'bigint' || typeof value === 'boolean';
    return csvQuote(raw || plain ? text : neutralizeFormula(text));
}

export function csvQuote(text: string): string {
    if (text.includes(',') || text.includes('"') || text.includes('\n') || text.includes('\r')) {
        return '"' + text.replace(/"/g, '""') + '"';
    }
    return text;
}

/** Column types the table aligns to the right (the servers send big integers and decimals as strings). */
export function isNumericType(type: string | null | undefined): boolean {
    return !!type && /^(u?int|tinyint|smallint|mediumint|bigint|integer|serial|bigserial|number|numeric|decimal|float|double|real|money|long)/i.test(type);
}

/** Whether two columns share a name: object rows cannot hold them, so JSON output uses `columns` + `rows`. */
export function hasDuplicateColumns(columns: string[]): boolean {
    return new Set(columns).size !== columns.length;
}
