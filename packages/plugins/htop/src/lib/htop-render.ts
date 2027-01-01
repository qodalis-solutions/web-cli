import { stripAnsi, truncateToWidth, visibleLength } from '@qodalis/cli-core';

// The htop screen as pure functions: state in, lines out. Only SGR 0, 1, 2, 7, 30-37 and 90-97 are used, so the
// colours come from the terminal theme's 16 slots and both light and dark themes read well.

export type HtopStatus = 'running' | 'done' | 'failed' | 'stopped' | 'killed' | 'pending';
export type HtopSort = 'status' | 'pid' | 'name' | 'time';

export interface HtopLogEntry {
    time: number;
    level: string;
    message: string;
}

export interface HtopRow {
    pid: number;
    name: string;
    type: string;
    status: HtopStatus;
    /** `main` or `worker` */
    mode: string;
    source: 'process' | 'service';
    startedAt?: number;
    /** When a finished row ended */
    endedAt?: number;
    description?: string;
    lastLog?: HtopLogEntry;
    /** The command line of a command */
    command?: string;
    exitCode?: number;
}

export interface HtopState {
    rows: HtopRow[];
    /** Index in the visible rows (`visibleRows(state)`) */
    selected: number;
    /** First visible row; moved when needed to keep the selection in view */
    scroll?: number;
    filter: string;
    /** The one-line filter input at the footer is open */
    editingFilter?: boolean;
    sort: HtopSort;
    /** `false`: only the running rows */
    showAll: boolean;
    now: number;
    /** The uptime shown at the right of the title */
    uptimeMs: number;
    memory?: { usedMb: number; limitMb: number };
    message?: { text: string; error?: boolean; until: number };
    /** The logs overlay */
    logs?: { name: string; entries: HtopLogEntry[] };
}

export interface HtopScreenOptions {
    cols: number;
    rows: number;
    ascii?: boolean;
}

const E = '\x1b[';
const RESET = `${E}0m`;
const sgr = (codes: string, text: string) => `${E}${codes}m${text}${RESET}`;
const muted = (t: string) => sgr('90', t);
const bold = (t: string) => sgr('1', t);
const inverse = (t: string) => sgr('7', t);

const SORTS: HtopSort[] = ['status', 'pid', 'name', 'time'];

/** The next sort field after `sort`. */
export const nextSort = (sort: HtopSort): HtopSort => SORTS[(SORTS.indexOf(sort) + 1) % SORTS.length];

/** `0.4s`, `17s`, `1m 17s`, `2h 05m`. */
export function formatDuration(ms: number): string {
    const total = Math.max(0, ms);
    if (total < 1000) return `${(Math.floor(total / 100) / 10).toFixed(1)}s`;
    const seconds = Math.floor(total / 1000);
    if (seconds < 60) return `${seconds}s`;
    const minutes = Math.floor(seconds / 60);
    if (minutes < 60) return `${minutes}m ${seconds % 60}s`;
    const hours = Math.floor(minutes / 60);
    return `${hours}h ${String(minutes % 60).padStart(2, '0')}m`;
}

/** `HH:MM:SS` */
export function formatClock(time: number): string {
    const d = new Date(time);
    const two = (n: number) => String(n).padStart(2, '0');
    return `${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`;
}

const STATUS_STYLE: Record<HtopStatus, { color: string; glyph: string; ascii: string }> = {
    running: { color: '34', glyph: '\u25D0', ascii: '*' },
    done: { color: '32', glyph: '\u2713', ascii: '+' },
    failed: { color: '31', glyph: '\u2715', ascii: 'x' },
    stopped: { color: '90', glyph: '\u25CB', ascii: 'o' },
    killed: { color: '90', glyph: '\u25CB', ascii: 'o' },
    pending: { color: '90', glyph: '\u25CB', ascii: 'o' },
};

/** How long a row has run: so far when running, its whole run when it ended, none when it never started. */
function durationOf(row: HtopRow, now: number): number | undefined {
    if (row.startedAt === undefined) return undefined;
    if (row.status === 'running') return now - row.startedAt;
    return row.endedAt !== undefined ? row.endedAt - row.startedAt : undefined;
}

/** The rows that are shown: filtered by name, the running ones only unless `showAll`, in the order of `sort`. */
export function visibleRows(state: HtopState): HtopRow[] {
    const needle = state.filter.trim().toLowerCase();
    const rows = state.rows.filter(
        (r) => (state.showAll || r.status === 'running') && (!needle || r.name.toLowerCase().includes(needle)),
    );
    const byPidDesc = (a: HtopRow, b: HtopRow) => b.pid - a.pid;
    switch (state.sort) {
        case 'pid':
            return rows.sort((a, b) => a.pid - b.pid);
        case 'name':
            return rows.sort((a, b) => a.name.localeCompare(b.name) || byPidDesc(a, b));
        case 'time':
            return rows.sort(
                (a, b) => (durationOf(b, state.now) ?? -1) - (durationOf(a, state.now) ?? -1) || byPidDesc(a, b),
            );
        default:
            // Running first, then by PID, newest first
            return rows.sort((a, b) => (a.status === 'running' ? 0 : 1) - (b.status === 'running' ? 0 : 1) || byPidDesc(a, b));
    }
}

const MIN_COLS = 20;
const MIN_ROWS = 6;

/** Lines above and below the table rows for a terminal of `rows` lines. */
function frame(rows: number): { top: number; bottom: number; meters: boolean } {
    // Below 10 lines the meters and the lower rule go, so the table keeps room
    return rows >= 10 ? { top: 4, bottom: 3, meters: true } : { top: 3, bottom: 2, meters: false };
}

/** How many table rows fit in a terminal of `rows` lines. */
export function bodyHeight(rows: number): number {
    const f = frame(rows);
    return Math.max(1, rows - f.top - f.bottom);
}

const fit = (line: string, cols: number): string => (visibleLength(line) > cols ? truncateToWidth(line, cols) : line);

const padEnd = (text: string, width: number): string => text + ' '.repeat(Math.max(0, width - visibleLength(text)));
const padStart = (text: string, width: number): string => ' '.repeat(Math.max(0, width - visibleLength(text))) + text;

/** Text cut to `width` cells with a trailing `…`. */
const cut = (text: string, width: number): string => truncateToWidth(text, width);

/** Control characters (a newline, an escape sequence) of a text from a process or a log become spaces. */
const clean = (text: string | undefined): string => (text ?? '').replace(/[\x00-\x1f\x7f-\x9f]/g, ' ');

function glyphOf(status: HtopStatus, ascii: boolean): string {
    const s = STATUS_STYLE[status];
    return sgr(s.color, ascii ? s.ascii : s.glyph);
}

function bar(ratio: number, cells: number, ascii: boolean): string {
    const filled = Math.max(0, Math.min(cells, Math.round(ratio * cells)));
    const on = ascii ? '#' : '\u2588';
    const off = ascii ? '-' : '\u2591';
    return `[${on.repeat(filled)}${off.repeat(cells - filled)}]`;
}

const rule = (cols: number, ascii: boolean) => muted((ascii ? '-' : '\u2500').repeat(cols));

function titleLine(state: HtopState, cols: number, ascii: boolean): string {
    const counts = (status: HtopStatus) => state.rows.filter((r) => r.status === status).length;
    const parts: string[] = [];
    const add = (status: HtopStatus, word: string, always = false) => {
        const n = counts(status);
        if (n > 0 || always) parts.push(`${glyphOf(status, ascii)} ${n} ${word}`);
    };
    add('running', 'running', true);
    add('done', 'done');
    add('failed', 'failed');
    add('stopped', 'stopped');
    const right = muted(`up ${formatDuration(state.uptimeMs)}`);
    const filter = state.filter ? `  ${muted(`filter: ${state.filter}`)}` : '';
    // Drop counts from the right until the title and the uptime fit
    while (parts.length > 1 && visibleLength(` htop   ${parts.join('   ')}${filter}`) + 1 + visibleLength(right) > cols) parts.pop();
    const left = ` ${bold('htop')}   ${parts.join('   ')}${filter}`;
    const gap = cols - visibleLength(left) - visibleLength(right);
    return fit(gap >= 0 ? `${left}${' '.repeat(gap)}${right}` : left, cols);
}

function meterLine(state: HtopState, cols: number, ascii: boolean): string {
    const cells = cols < 70 ? 10 : 20;
    const total = state.rows.length;
    const running = state.rows.filter((r) => r.status === 'running').length;
    let line = ` Running ${bar(total ? running / total : 0, cells, ascii)} ${running}/${total}`;
    if (state.memory && cols >= 50) {
        const { usedMb, limitMb } = state.memory;
        line += `   Memory ${bar(limitMb ? usedMb / limitMb : 0, cells, ascii)} ${Math.round(usedMb)}/${Math.round(limitMb)} MB`;
    }
    return fit(line, cols);
}

interface Column {
    key: 'pid' | 'name' | 'type' | 'status' | 'mode' | 'time';
    header: string;
    width: number;
    align: 'left' | 'right';
}

/** The widest the Name column gets on a very wide terminal. */
const MAX_NAME = 48;

/** The columns that fit: Mode goes under 70 columns, Type under 55; Name takes the room that is left. */
function columnsFor(cols: number): Column[] {
    const all: Column[] = [
        { key: 'pid', header: 'PID', width: 4, align: 'right' },
        { key: 'name', header: 'Name', width: 0, align: 'left' },
        { key: 'type', header: 'Type', width: 7, align: 'left' },
        { key: 'status', header: 'Status', width: 11, align: 'left' },
        { key: 'mode', header: 'Mode', width: 7, align: 'left' },
        { key: 'time', header: 'Time', width: 7, align: 'right' },
    ];
    const chosen = all.filter((c) => !(c.key === 'mode' && cols < 70) && !(c.key === 'type' && cols < 55));
    const used = 1 + chosen.reduce((n, c) => n + c.width, 0) + 2 * (chosen.length - 1);
    const name = chosen.find((c) => c.key === 'name')!;
    name.width = Math.max(12, Math.min(MAX_NAME, cols - used - 2));
    return chosen;
}

function cellText(row: HtopRow, key: Column['key'], now: number, ascii: boolean): string {
    switch (key) {
        case 'pid':
            return String(row.pid);
        case 'name':
            return clean(row.name);
        case 'type':
            return row.type;
        case 'mode':
            return row.mode;
        case 'time': {
            const d = durationOf(row, now);
            return d === undefined ? '\u2013' : formatDuration(d);
        }
        default: {
            const s = STATUS_STYLE[row.status];
            return `${ascii ? s.ascii : s.glyph} ${row.status}`;
        }
    }
}

function tableHeader(columns: Column[]): string {
    const cells = columns.map((c) => (c.align === 'right' ? padStart(c.header, c.width) : padEnd(c.header, c.width)));
    return bold(' ' + cells.join('  ')).replace(/\s+(\x1b\[0m)$/, '$1');
}

function tableRow(row: HtopRow, columns: Column[], state: HtopState, selected: boolean, ascii: boolean): string {
    const cells = columns.map((c) => {
        let text = cellText(row, c.key, state.now, ascii);
        if (c.key === 'name' || c.key === 'type' || c.key === 'mode') text = cut(text, c.width);
        const padded = c.align === 'right' ? padStart(text, c.width) : padEnd(text, c.width);
        // Bold is set per cell: a reset inside a cell would end a bold set for the whole row
        const bolden = (cell: string) => (selected ? `${E}1m${cell}` : cell);
        if (c.key === 'status') {
            const style = STATUS_STYLE[row.status];
            return bolden(sgr(style.color, padded));
        }
        if (c.key === 'name' && selected) {
            // Inverse on the name cell only: readable on light and dark themes
            const trimmed = padded.replace(/ +$/, '');
            return bolden(inverse(trimmed)) + ' '.repeat(visibleLength(padded) - visibleLength(trimmed));
        }
        if (c.key === 'time') return bolden(muted(padded));
        return bolden(padded) + (selected ? RESET : '');
    });
    const mark = selected ? sgr('34', ascii ? '>' : '\u258C') : ' ';
    return mark + cells.join('  ');
}

function detailsLine(state: HtopState, selected: HtopRow | undefined, cols: number, ascii: boolean): string {
    const msg = state.message && state.now < state.message.until ? state.message : undefined;
    if (msg) {
        const text = ` ${cut(clean(msg.text), cols - 2)}`;
        return msg.error ? sgr('31', text) : sgr('32', text);
    }
    if (!selected) return '';
    const parts: string[] = [clean(selected.name)];
    if (selected.source === 'service') {
        if (selected.description) parts.push(clean(selected.description));
        if (selected.startedAt !== undefined) parts.push(`started ${formatClock(selected.startedAt)}`);
        if (selected.lastLog) parts.push(`last log: ${clean(selected.lastLog.message)}`);
    } else {
        if (selected.command && selected.command !== selected.name) parts.push(clean(selected.command));
        if (selected.exitCode !== undefined) parts.push(`exit ${selected.exitCode}`);
    }
    return muted(` ${cut(parts.join(ascii ? ' | ' : ' \u00B7 '), cols - 2)}`);
}

interface FooterItem {
    key: string;
    label: string;
    enabled: boolean;
}

function footerLine(state: HtopState, selected: HtopRow | undefined, cols: number): string {
    if (state.editingFilter) {
        const prefix = ` ${inverse('/')} `;
        const hint = '   Enter keeps  Esc clears';
        // The caret must stay visible: a long filter is cut from the left, and the hint goes first when there is no room
        const room = (withHint: boolean) => cols - visibleLength(prefix) - 1 - (withHint ? hint.length : 0);
        const withHint = room(true) >= 8;
        const space = Math.max(1, room(withHint));
        let text = clean(state.filter);
        while (visibleLength(text) > space) text = [...text].slice(1).join('');
        return fit(`${prefix}${text}_${withHint ? muted(hint) : ''}`, cols);
    }
    const service = selected?.source === 'service';
    const items: FooterItem[] = [
        { key: 'k', label: 'Kill', enabled: selected?.status === 'running' },
        { key: 't', label: 'Stop', enabled: service && selected?.status === 'running' },
        { key: 's', label: 'Start', enabled: service && ['stopped', 'pending', 'failed'].includes(selected!.status) },
        { key: 'r', label: 'Restart', enabled: service },
        { key: 'l', label: 'Logs', enabled: service },
        { key: '/', label: 'Filter', enabled: true },
        { key: 'o', label: `Sort: ${state.sort}`, enabled: true },
        { key: 'a', label: state.showAll ? 'All' : 'Running', enabled: true },
    ];
    const quit = `${inverse('q')} Quit`;
    const render = (item: FooterItem) => {
        // A key that does not apply is dim, its inverse key cell too
        return item.enabled
            ? `${inverse(item.key)} ${item.label}`
            : `${E}2m${E}7m${item.key}${RESET}${E}2m ${item.label}${RESET}`;
    };
    const kept = [...items];
    // Two spaces between the items; one when that lets another item stay; then items go from the right
    const compose = (gap: string) => ' ' + [...kept.map(render), quit].join(gap);
    while (kept.length > 0 && visibleLength(compose(' ')) > cols) kept.pop();
    const wide = compose('  ');
    return fit(visibleLength(wide) <= cols ? wide : compose(' '), cols);
}

function logsScreen(state: HtopState, options: HtopScreenOptions): string[] {
    const { cols, rows, ascii } = options;
    const logs = state.logs!;
    const lines: string[] = [];
    lines.push(fit(` ${bold(`Logs ${ascii ? '|' : '\u00B7'} ${clean(logs.name)}`)}`, cols));
    lines.push(rule(cols, !!ascii));
    const room = Math.max(1, rows - 3);
    if (logs.entries.length === 0) {
        lines.push(muted(' No log entries'));
    } else {
        for (const entry of logs.entries.slice(-room)) {
            const color = entry.level === 'error' ? '31' : entry.level === 'warn' ? '33' : undefined;
            const level = entry.level.padEnd(5);
            const head = ` ${muted(formatClock(entry.time))}  ${color ? sgr(color, level) : level}  `;
            lines.push(fit(head + cut(clean(entry.message), Math.max(1, cols - visibleLength(head))), cols));
        }
    }
    while (lines.length < rows - 1) lines.push('');
    lines.length = Math.min(lines.length, rows - 1);
    lines.push(fit(` ${inverse('q')} Back`, cols));
    return lines;
}

/** The first visible row: the old one, moved only when the selection would leave the window. */
export function windowStart(scroll: number, selected: number, count: number, height: number): number {
    let start = Math.max(0, Math.min(scroll, Math.max(0, count - height)));
    if (selected < start) start = selected;
    else if (selected >= start + height) start = selected - height + 1;
    return start;
}

/** The whole screen: exactly `rows` lines, none wider than `cols` cells. */
export function renderScreen(state: HtopState, options: HtopScreenOptions): string[] {
    const { cols, rows } = options;
    const ascii = !!options.ascii;

    if (cols < MIN_COLS || rows < MIN_ROWS) {
        const lines = Array.from({ length: rows }, () => '');
        if (rows > 0) lines[0] = cut('htop needs a larger terminal', cols);
        return lines;
    }
    if (state.logs) return logsScreen(state, options);

    const visible = visibleRows(state);
    const selectedIndex = Math.max(0, Math.min(state.selected, visible.length - 1));
    const selected = visible[selectedIndex];
    const f = frame(rows);
    const height = bodyHeight(rows);

    const start = windowStart(state.scroll ?? 0, selectedIndex, visible.length, height);

    const columns = columnsFor(cols);
    const lines: string[] = [titleLine(state, cols, ascii)];
    if (f.meters) lines.push(meterLine(state, cols, ascii));
    lines.push(rule(cols, ascii), fit(tableHeader(columns), cols));

    for (let i = 0; i < height; i++) {
        const row = visible[start + i];
        if (row) {
            lines.push(fit(tableRow(row, columns, state, start + i === selectedIndex && state.selected >= 0, ascii), cols));
        } else if (visible.length === 0 && i === 0) {
            lines.push(muted(' No processes'));
        } else {
            lines.push('');
        }
    }

    if (f.meters) lines.push(rule(cols, ascii));
    lines.push(fit(detailsLine(state, selected, cols, ascii), cols), footerLine(state, selected, cols));
    return lines.slice(0, rows);
}

/** Strip the colour: the text of a screen line. */
export const plainLine = (line: string): string => stripAnsi(line);
