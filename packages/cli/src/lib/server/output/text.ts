import {
    CliForegroundColor,
    CliServerIconName,
    CliServerSpan,
    CliServerTone,
    ICliExecutionContext,
    visibleLength,
} from '@qodalis/cli-core';

/**
 * Rich text for server output v2: tones, icons, spans. Every string from the
 * server goes through {@link escapeControl} first, so escape sequences in it
 * are shown, never interpreted (a server cannot move the cursor, change the
 * title or fake a prompt).
 */

/** Unicode glyph and ASCII fallback of each icon. */
const ICONS: Record<CliServerIconName, [string, string]> = {
    check: ['✓', '+'],
    cross: ['✗', 'x'],
    warn: ['⚠', '!'],
    info: ['ℹ', 'i'],
    dot: ['●', '*'],
    arrow: ['→', '->'],
    folder: ['▸', '>'],
    file: ['·', '-'],
    db: ['◆', '#'],
    user: ['◉', '@'],
    clock: ['◷', '~'],
    lock: ['⚿', '#'],
    key: ['⚷', 'k'],
    plug: ['⏚', '='],
    server: ['▣', '#'],
    star: ['★', '*'],
    play: ['▶', '>'],
    pause: ['‖', '='],
    stop: ['■', '#'],
    refresh: ['↻', '@'],
};

/** Options shared by every renderer of one response. */
export interface OutputStyle {
    /** ASCII icons (`CliOptions.asciiIcons`) */
    ascii: boolean;
}

export function outputStyle(context: ICliExecutionContext): OutputStyle {
    return { ascii: !!context.options?.['asciiIcons'] };
}

/** The glyph of an icon; unknown names draw nothing. */
export function iconGlyph(name: string | undefined, style: OutputStyle): string {
    if (!name) return '';
    const icon = ICONS[name as CliServerIconName];
    if (!icon) return '';
    return style.ascii ? icon[1] : icon[0];
}

/**
 * Show control characters instead of sending them to the terminal: ESC
 * becomes `␛`, other C0/C1 controls (but tab and newline) become `�`.
 * Carriage returns are dropped.
 */
export function escapeControl(value: unknown): string {
    const text = value === null || value === undefined ? '' : String(value);
     
    return text.replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, (ch) =>
        ch === '\x1b' ? '␛' : ch === '\r' ? '' : '�',
    );
}

const TONE_COLORS: Record<string, CliForegroundColor> = {
    success: CliForegroundColor.Green,
    error: CliForegroundColor.Red,
    warning: CliForegroundColor.Yellow,
    info: CliForegroundColor.Cyan,
    accent: CliForegroundColor.Magenta,
};

const DIM = '\x1b[2m';
const UNDIM = '\x1b[22m';
const RESET = '\x1b[0m';

/** Text (already escaped) in the theme color of a tone; `muted` is dim. Unknown tones are plain. */
export function toneText(text: string, tone: CliServerTone | string | undefined): string {
    if (!tone || !text) return text;
    if (tone === 'muted') return `${DIM}${text}${UNDIM}`;
    const color = TONE_COLORS[tone];
    return color ? `${color}${text}${RESET}` : text;
}

export function dim(text: string): string {
    return text ? `${DIM}${text}${UNDIM}` : text;
}

export function bold(text: string): string {
    return text ? `\x1b[1m${text}\x1b[22m` : text;
}

/** Inline code: cyan. */
export function codeText(text: string): string {
    return text ? `${CliForegroundColor.Cyan}${text}${RESET}` : text;
}

/** An OSC 8 hyperlink around (escaped) text; the URL must be http(s) or mailto, else plain text. */
export function hyperlink(text: string, url: string): string {
    if (!/^(https?:|mailto:)/i.test(url)) return text;
    // A URL never holds controls or spaces (they would end the sequence)
    const safeUrl = url.replace(/[\x00-\x20\x7f-\x9f]/g, encodeURIComponent);
    return `\x1b]8;;${safeUrl}\x07${text}\x1b]8;;\x07`;
}

/** One span as terminal text. */
export function renderSpan(span: CliServerSpan, style: OutputStyle): string {
    let text = escapeControl(span?.text);
    if (span.code) text = codeText(text);
    if (span.bold) text = `\x1b[1m${text}\x1b[22m`;
    if (span.dim) text = `${DIM}${text}${UNDIM}`;
    if (span.italic) text = `\x1b[3m${text}\x1b[23m`;
    if (span.underline || span.link) text = `\x1b[4m${text}\x1b[24m`;
    if (!span.code) text = toneText(text, span.tone);
    if (span.command) text = codeText(text);
    if (span.link) text = hyperlink(text, String(span.link));
    const icon = iconGlyph(span.icon, style);
    if (icon) text = `${toneText(icon, span.tone)} ${text}`;
    return text;
}

/** Spans joined; without spans, the escaped plain value. */
export function renderRich(spans: CliServerSpan[] | undefined, value: unknown, style: OutputStyle): string {
    if (Array.isArray(spans) && spans.length) {
        return spans.map((s) => renderSpan(s ?? { text: '' }, style)).join('');
    }
    return escapeControl(value);
}

/** Visible width of rendered text: without SGR colors and OSC 8 links. */
export function displayWidth(text: string): number {
    const clean = text.replace(/\x1b\]8;;[^\x07]*\x07/g, '').replace(/\x1b\[[0-9;]*m/g, '');
    return visibleLength(clean) - (clean.match(NARROW_SYMBOLS)?.length ?? 0);
}

/**
 * Symbols `visibleLength` counts as two columns (its U+2600–U+27BF emoji
 * range) that xterm draws in one: the icons and marks this renderer uses.
 */
const NARROW_SYMBOLS = /[★✓✔✗✘⚠⚷⚿]/g;

/** Pad rendered text to a visible width. */
export function pad(text: string, width: number, align: 'left' | 'right' = 'left'): string {
    const gap = Math.max(0, width - displayWidth(text));
    return align === 'right' ? ' '.repeat(gap) + text : text + ' '.repeat(gap);
}
