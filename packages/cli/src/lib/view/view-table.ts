import { CliViewCell, CliViewColumn, CliViewTableOptions, stripAnsi, visibleLength } from '@qodalis/cli-core';
import { capturedCell, cellView, CellView, clean, ESCAPES, muted, strong, ViewEnv } from './view-style';

const GUTTER = 2;

const pad = (n: number) => ' '.repeat(Math.max(0, n));
const trimEnd = (line: string) => line.replace(/ +$/, '');

/** The leading characters of `text` that fit `width` cells. */
function takeStart(text: string, width: number): string {
    let out = '';
    let used = 0;
    for (const ch of text) {
        const w = visibleLength(ch);
        if (used + w > width) break;
        out += ch;
        used += w;
    }
    return out;
}

function takeEnd(text: string, width: number): string {
    let out = '';
    let used = 0;
    for (const ch of Array.from(text).reverse()) {
        const w = visibleLength(ch);
        if (used + w > width) break;
        out = ch + out;
        used += w;
    }
    return out;
}

/** `plain` cut to `width` cells with an ellipsis (`end`: the end goes, `middle`: the middle goes). */
export function truncate(plain: string, width: number, mode: 'end' | 'middle'): string {
    if (visibleLength(plain) <= width) return plain;
    if (width <= 1) return '…';
    if (mode === 'end') return takeStart(plain, width - 1) + '…';
    return takeStart(plain, Math.ceil((width - 1) / 2)) + '…' + takeEnd(plain, Math.floor((width - 1) / 2));
}

/** Words of `text` on lines of at most `width` cells; a word wider than that stays whole. */
export function wrap(text: string, width: number): string[] {
    const lines: string[] = [];
    let line = '';
    for (const word of text.split(' ')) {
        if (!line) line = word;
        else if (visibleLength(line) + 1 + visibleLength(word) <= width) line += ' ' + word;
        else {
            lines.push(line);
            line = word;
        }
    }
    lines.push(line);
    return lines;
}

const OSC8 = /\x1b\]8;[^\x07\x1b]*(?:\x07|\x1b\\)/g;

/**
 * `wrap`, but a text that fits keeps its colours and links; one that needs several lines loses every escape sequence first
 * (they would run into the indent and the next header, and a link's address is never counted or split).
 */
export function wrapCell(text: string, width: number): string[] {
    if (visibleLength(text.replace(OSC8, '')) <= width) return [text];
    return wrap(text.replace(ESCAPES, ''), width);
}

/** `wrapCell` per line of `text` (a value may hold `\n`). */
export const wrapLines = (text: string, width: number): string[] => text.split('\n').flatMap((line) => wrapCell(line, width));

const tableWidth = (widths: number[]) => widths.reduce((a, b) => a + b, 0) + GUTTER * Math.max(0, widths.length - 1);

/** One drawn cell of `width` cells (cut when it is wider), without padding; `shown` is its text, which is what is measured. */
function drawCell(v: CellView, width: number, mode: 'end' | 'middle' | undefined): { drawn: string; shown: string } {
    const shown = !mode || visibleLength(v.text) <= width ? v.text : truncate(stripAnsi(v.text), width, mode);
    return { drawn: v.paint(shown), shown };
}

function fit(columns: CliViewColumn[], cells: CellView[][], env: ViewEnv): { keep: number[]; widths: number[] } | undefined {
    const natural = columns.map((c, i) => cells.reduce((w, row) => Math.max(w, visibleLength(row[i].text)), visibleLength(c.header)));
    const keep = columns.map((_c, i) => i);
    for (;;) {
        const widths = keep.map((i) => natural[i]);
        if (env.cols === Infinity) return { keep, widths };
        while (tableWidth(widths) > env.cols) {
            let widest = -1;
            keep.forEach((i, k) => {
                const min = Math.max(2, columns[i].minWidth ?? 6);
                if (columns[i].truncate && widths[k] > min && (widest < 0 || widths[k] > widths[widest])) widest = k;
            });
            if (widest < 0) break;
            widths[widest]--;
        }
        if (tableWidth(widths) <= env.cols) return { keep, widths };
        let drop = -1;
        keep.forEach((i, k) => {
            if (columns[i].optional) drop = k;
        });
        if (drop < 0) return undefined;
        keep.splice(drop, 1);
    }
}

function renderRecords(columns: CliViewColumn[], cells: CellView[][], env: ViewEnv): string[] {
    const headerWidth = columns.reduce((w, c) => Math.max(w, visibleLength(c.header)), 0);
    const valueWidth = Math.max(1, env.cols - headerWidth - GUTTER);
    const lines: string[] = [];
    cells.forEach((row, r) => {
        if (r > 0) lines.push('');
        columns.forEach((c, i) => {
            const wrapped = wrapLines(row[i].text, valueWidth);
            wrapped.forEach((part, k) => {
                const head = k === 0 ? muted(c.header, env) + pad(headerWidth - visibleLength(c.header)) : pad(headerWidth);
                lines.push(trimEnd(`${head}${pad(GUTTER)}${row[i].paint(part)}`));
            });
        });
    });
    return lines;
}

export function renderTable(
    columns: (CliViewColumn | string)[],
    rows: CliViewCell[][],
    options: CliViewTableOptions | undefined,
    env: ViewEnv,
): string[] {
    const cols = columns.map((c) => (typeof c === 'string' ? { header: c } : c));
    if (env.captured) {
        // For programs: title, headers, one line per row, footer; two spaces between cells, no padding, no rule
        return [
            ...(options?.title ? [clean(options.title, env)] : []),
            cols.map((c) => clean(c.header, env)).join('  '),
            ...rows.map((row) => cols.map((_c, i) => capturedCell(row[i], env)).join('  ')),
            ...(options?.footer ? [clean(options.footer, env)] : []),
        ];
    }
    const out: string[] = [];
    if (options?.title) out.push('', strong(options.title, env));
    if (rows.length === 0) {
        out.push(muted(options?.empty ?? env.t('cli.view.empty', 'Nothing to show'), env));
        return out;
    }
    const cells = rows.map((row) => cols.map((_c, i) => cellView(row[i], env)));
    // A table row is one line: a line break in a cell is a space (records keep the real ones)
    const flat = cells.map((row) => row.map((v) => ({ ...v, text: v.text.replace(/\s*\r?\n\s*/g, ' ') })));
    const fitted = fit(cols, flat, env);
    if (!fitted) {
        out.push(...renderRecords(cols, cells, env));
    } else {
        const { keep, widths } = fitted;
        const line = (draw: (i: number, width: number) => { text: string; width: number }) =>
            trimEnd(
                keep
                    .map((i, k) => {
                        const { text, width } = draw(i, widths[k]);
                        const fill = pad(widths[k] - width);
                        return cols[i].align === 'right' ? fill + text : text + fill;
                    })
                    .join(pad(GUTTER)),
            );
        out.push(
            line((i, w) => {
                const h = cols[i].header;
                const shown = cols[i].truncate && visibleLength(h) > w ? truncate(h, w, cols[i].truncate!) : h;
                return { text: strong(shown, env), width: visibleLength(shown) };
            }),
            muted('─'.repeat(tableWidth(widths)), env),
        );
        for (const row of flat) {
            out.push(
                line((i, w) => {
                    const { drawn, shown } = drawCell(row[i], w, cols[i].truncate);
                    return { text: drawn, width: visibleLength(shown) };
                }),
            );
        }
    }
    if (options?.footer) out.push(muted(options.footer, env));
    return out;
}
