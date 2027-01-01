import { CliViewCell, CliViewStatus, CliViewStyle, stripAnsi } from '@qodalis/cli-core';

/** Every escape sequence (CSI and OSC/string ones), `\n` and `\t` stay. */
export const ESCAPES = /\x1b\[[0-?]*[ -/]*[@-~]|\x1b[\]PX^_][^\x07\x1b]*(?:\x07|\x1b\\)?|\x1b[@-Z\\-_]/g;

/** What the renderers know about where they draw. */
export interface ViewEnv {
    /** Terminal width in cells; `Infinity` for captured output (no truncation, no folding). */
    cols: number;
    /** `false` for captured output: no escape codes at all. */
    color: boolean;
    /** Output for programs (a pipe, a file, `$(...)`, a captured run): plain data lines in the shapes the writer methods captured. */
    captured?: boolean;
    t(key: string, fallback: string): string;
}

/** Text passed to a painter is plain text: without colour every escape sequence in it goes. */
export const clean = (text: string, env: ViewEnv): string => (env.color ? text : text.replace(ESCAPES, ''));

const sgr = (on: number, off: number) => (text: string, env: ViewEnv) => (env.color ? `\x1b[${on}m${text}\x1b[${off}m` : clean(text, env));

export const strong = sgr(1, 22);
export const muted = sgr(90, 39);
export const accent = sgr(36, 39);

export const applyStyle = (text: string, style: CliViewStyle | undefined, env: ViewEnv): string =>
    style === 'strong' ? strong(text, env) : style === 'muted' ? muted(text, env) : style === 'accent' ? accent(text, env) : text;

const STATUS: Record<CliViewStatus, { glyph: string; paint: (text: string, env: ViewEnv) => string; label: string }> = {
    success: { glyph: '●', paint: sgr(32, 39), label: 'ok' },
    running: { glyph: '◐', paint: sgr(34, 39), label: 'running' },
    pending: { glyph: '○', paint: muted, label: 'pending' },
    off: { glyph: '○', paint: muted, label: 'off' },
    warning: { glyph: '▲', paint: sgr(33, 39), label: 'warning' },
    error: { glyph: '✕', paint: sgr(31, 39), label: 'failed' },
};

/** `text` in the colour of `status`. */
export const paintStatus = (status: CliViewStatus, text: string, env: ViewEnv): string => STATUS[status].paint(text, env);

/** The glyph in the status colour, a space, the label in the default colour. */
export function renderBadge(status: CliViewStatus, label: string | undefined, env: ViewEnv): string {
    const s = STATUS[status];
    return `${s.paint(s.glyph, env)} ${label || env.t(`cli.view.status.${status}`, s.label)}`;
}

/** A cell as text (`text`, as wide as it shows) and the way to colour it again after the text was cut (`paint`). */
export interface CellView {
    text: string;
    paint(text: string): string;
}

const identity = (text: string) => text;

export function cellView(cell: CliViewCell, env: ViewEnv): CellView {
    if (cell === null || cell === undefined || cell === '') {
        return { text: '–', paint: (t) => muted(t, env) };
    }
    if (typeof cell !== 'object') {
        const text = String(cell);
        return { text: env.color ? text : text.replace(ESCAPES, ''), paint: identity };
    }
    if (env.captured && cell.plain !== undefined) return { text: cell.plain, paint: identity };
    if (cell.status) {
        const glyph = STATUS[cell.status].glyph;
        const label = cell.text || env.t(`cli.view.status.${cell.status}`, STATUS[cell.status].label);
        // Programs get the label alone
        const text = env.captured ? label : `${glyph} ${label}`;
        return {
            text: stripAnsi(text),
            paint: (t) => (t.startsWith(glyph) ? STATUS[cell.status!].paint(glyph, env) + t.slice(glyph.length) : t),
        };
    }
    const link = cell.link;
    // A hyperlink sequence only for a link that is safe to put into one; any other is shown as text, controls removed
    if (link && (!env.color || !/^(?:https?|mailto):/i.test(link) || /\p{Cc}/u.test(link))) {
        return { text: `${cell.text} (${link.replace(/\p{Cc}/gu, '')})`, paint: identity };
    }
    return {
        text: cell.text,
        paint: (t) => {
            const styled = applyStyle(t, cell.style, env);
            return link ? `\x1b]8;;${link}\x07${styled}\x1b]8;;\x07` : styled;
        },
    };
}

/** A cell as text for programs: empty cells are empty, one line. */
export function capturedCell(cell: CliViewCell, env: ViewEnv): string {
    return cell === null || cell === undefined || cell === '' ? '' : cellView(cell, env).text.replace(/\s*\r?\n\s*/g, ' ');
}

/** A cell as text for programs, its own line breaks kept. */
export function capturedLines(cell: CliViewCell, env: ViewEnv): string[] {
    return cell === null || cell === undefined || cell === '' ? [''] : cellView(cell, env).text.split('\n');
}

/** A cell as one drawn string. */
export function cellText(cell: CliViewCell, env: ViewEnv): string {
    if (cell !== null && typeof cell === 'object' && cell.status) return renderBadge(cell.status, cell.text, env);
    const v = cellView(cell, env);
    return v.paint(v.text);
}
