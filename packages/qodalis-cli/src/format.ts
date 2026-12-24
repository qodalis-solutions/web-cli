import type { Context } from './context';
import { sanitize } from './sanitize';

/** Terminal width for truncating: COLUMNS, else 100 (never below 60). */
export function terminalWidth(ctx: Context): number {
    const columns = Number(ctx.env.COLUMNS);
    return Math.max(60, Number.isFinite(columns) && columns > 0 ? Math.floor(columns) : 100);
}

export function truncate(text: string, max: number): string {
    const flat = sanitize(text.replace(/\s+/g, ' ')).trim();
    if (max <= 1) return flat.slice(0, Math.max(0, max));
    return flat.length <= max ? flat : flat.slice(0, max - 1).trimEnd() + '…';
}

export interface Column {
    header: string;
    /** Colours the padded cell (padding is applied first so ANSI codes do not break alignment). */
    paint?: (text: string, row: number) => string;
    align?: 'left' | 'right';
}

/** Plain-text table: header row, two-space gutters, no trailing spaces. */
export function renderTable(columns: Column[], rawRows: string[][], dim: (s: string) => string = (s) => s): string[] {
    // cells often come from the store: no control character may reach the terminal
    const rows = rawRows.map((row) => row.map((cell) => sanitize((cell ?? '').replace(/[\r\n\t]+/g, ' '))));
    const widths = columns.map((column, i) => Math.max(column.header.length, ...rows.map((row) => (row[i] ?? '').length)));
    const cell = (column: Column, text: string, i: number, painted: boolean, row: number) => {
        const padded = column.align === 'right' ? text.padStart(widths[i]) : text.padEnd(widths[i]);
        return painted && column.paint ? column.paint(padded, row) : padded;
    };
    const lines = [dim(columns.map((column, i) => cell(column, column.header, i, false, -1)).join('  ').trimEnd())];
    rows.forEach((row, r) => lines.push(columns.map((column, i) => cell(column, row[i] ?? '', i, true, r)).join('  ').trimEnd()));
    return lines;
}

/** `https://plugins.qodalis.com` -> `plugins.qodalis.com`. */
export function hostOf(registry: string): string {
    try {
        return new URL(registry).host;
    } catch {
        return registry;
    }
}

/** `2026-12-24T10:00:00Z` -> `2026-12-24`. */
export function dateOf(value?: string): string {
    return value ? value.slice(0, 10) : '';
}

export function pluralize(count: number, one: string, many = one + 's'): string {
    return `${count} ${count === 1 ? one : many}`;
}
