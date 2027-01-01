/**
 * Regex that matches ANSI SGR escape sequences (colors, bold, reset, etc.)
 */
const ANSI_RE = /\x1b\[[0-9;]*m/g;

/**
 * Strip all ANSI escape sequences from a string.
 * @param text The text potentially containing ANSI codes
 * @returns The text with all ANSI codes removed
 */
export function stripAnsi(text: string): string {
    return text.replace(ANSI_RE, '');
}

/**
 * Return the visible (display) width of a string in terminal columns,
 * ignoring ANSI escape codes and accounting for wide characters (emoji,
 * East Asian fullwidth, etc.) that occupy two columns.
 * @param text The text potentially containing ANSI codes
 * @returns The number of terminal columns the text occupies
 */
export function visibleLength(text: string): number {
    const stripped = stripAnsi(text);
    let width = 0;
    for (const ch of stripped) {
        const cp = ch.codePointAt(0)!;
        // Variation selectors (U+FE00–U+FE0F) are zero-width
        if (cp >= 0xfe00 && cp <= 0xfe0f) continue;
        // Zero-width joiners (U+200D) are zero-width
        if (cp === 0x200d) continue;
        // Combining marks (U+0300–U+036F) are zero-width
        if (cp >= 0x0300 && cp <= 0x036f) continue;
        width += isWideCharacter(cp) ? 2 : 1;
    }
    return width;
}

/**
 * Cut a string to at most `width` terminal columns, keeping ANSI escape codes intact.
 * When the text is too wide it ends with `ellipsis` followed by a reset (`\x1b[0m`)
 * so no colour leaks into the rest of the line. Use it for lines that are redrawn in
 * place: a line that wraps takes two rows and breaks cursor-up based redraws.
 * @param text The text potentially containing ANSI codes
 * @param width The maximum number of columns (values below 1 return '')
 * @param ellipsis Appended when the text is cut (default '…')
 */
export function truncateToWidth(text: string, width: number, ellipsis = '\u2026'): string {
    if (width < 1) return '';
    if (visibleLength(text) <= width) return text;
    const room = Math.max(0, width - visibleLength(ellipsis));
    let out = '';
    let used = 0;
    let i = 0;
    while (i < text.length) {
        if (text[i] === '\x1b') {
            const m = /^\x1b\[[0-9;]*m/.exec(text.slice(i));
            if (m) {
                out += m[0];
                i += m[0].length;
                continue;
            }
        }
        const ch = String.fromCodePoint(text.codePointAt(i)!);
        const w = visibleLength(ch);
        if (used + w > room) break;
        out += ch;
        used += w;
        i += ch.length;
    }
    return `${out}${ellipsis}\x1b[0m`;
}

/**
 * Check if a Unicode code point occupies two terminal columns.
 */
function isWideCharacter(cp: number): boolean {
    // Surrogate-based emoji (most emoji above U+FFFF)
    if (cp >= 0x1f000) return true;
    // Misc Technical, Geometric Shapes, Misc Symbols and Dingbats: only the emoji-presentation code points and a few
    // East Asian Wide ones are two cells (✕ ✔ ❯ are one)
    if (cp >= 0x231a && cp <= 0x27bf && EMOJI_PRESENTATION.test(String.fromCharCode(cp))) return true;
    // CJK Unified Ideographs
    if (cp >= 0x4e00 && cp <= 0x9fff) return true;
    // CJK Compatibility Ideographs
    if (cp >= 0xf900 && cp <= 0xfaff) return true;
    // Fullwidth Forms
    if (cp >= 0xff01 && cp <= 0xff60) return true;
    // Halfwidth/Fullwidth Forms (fullwidth part)
    if (cp >= 0xffe0 && cp <= 0xffe6) return true;
    // CJK Radicals Supplement, Kangxi Radicals
    if (cp >= 0x2e80 && cp <= 0x2fdf) return true;
    // CJK Symbols and Punctuation, Hiragana, Katakana
    if (cp >= 0x3000 && cp <= 0x30ff) return true;
    // Enclosed CJK Letters
    if (cp >= 0x3200 && cp <= 0x32ff) return true;
    // CJK Compatibility
    if (cp >= 0x3300 && cp <= 0x33ff) return true;
    // Enclosed Alphanumeric Supplement (circled numbers etc.)
    if (cp >= 0x1f100 && cp <= 0x1f1ff) return true;
    return false;
}

/** Emoji_Presentation code points of U+231A-U+27BF, plus 〈 〉 and ◽ ◾ (East Asian Wide). */
const EMOJI_PRESENTATION =
    /[\u231a\u231b\u2329\u232a\u25fd\u25fe\u23e9-\u23ec\u23f0\u23f3\u2614\u2615\u2648-\u2653\u267f\u2693\u26a1\u26aa\u26ab\u26bd\u26be\u26c4\u26c5\u26ce\u26d4\u26ea\u26f2\u26f3\u26f5\u26fa\u26fd\u2705\u270a\u270b\u2728\u274c\u274e\u2753-\u2755\u2757\u2795-\u2797\u27b0\u27bf]/;

/**
 * Everything that can move the cursor, change the screen or the terminal itself: CSI sequences (`ESC [ ... final`),
 * OSC and other string sequences (`ESC ] ... BEL|ST`, also DCS, SOS, PM, APC), two-character escapes, and every C0/C1 control
 * character (newline and tab included) and DEL.
 */
const CONTROL_SEQUENCES = /\x1b\[[0-?]*[ -/]*[@-~]|\x1b[\]PX^_][^\x07\x1b]*(?:\x07|\x1b\\)?|\x1b[@-Z\\-_]|\x9b[0-?]*[ -/]*[@-~]|[\x00-\x1f\x7f-\x9f]/g;

/**
 * Make text from a server safe to print on one line of the terminal: remove escape sequences (colors included) and control
 * characters, so a server cannot move the cursor, clear the screen, change the title or fake output through the terminal.
 * Use it for every text a server (or anything outside this page) provides, before it goes to the writer.
 * @param text The text, or a value that is turned into text (null and undefined give an empty string)
 */
export function stripControlChars(text: unknown): string {
    if (text === null || text === undefined) return '';
    return String(text).replace(CONTROL_SEQUENCES, '');
}

/**
 * Cut a string to at most `maxCols` visible characters, keeping ANSI escape
 * sequences whole. A cut string that holds a color gets a closing reset.
 * (One column per character; see {@link visibleLength} for wide characters.)
 */
export function truncateAnsi(str: string, maxCols: number): string {
    let visible = 0;
    let i = 0;
    let result = '';
    let hasActiveColor = false;

    while (i < str.length && visible < maxCols) {
        if (str[i] === '\x1b' && i + 1 < str.length && str[i + 1] === '[') {
            let j = i + 2;
            while (j < str.length && !(str.charCodeAt(j) >= 0x40 && str.charCodeAt(j) <= 0x7e)) {
                j++;
            }
            if (j < str.length) {
                const seq = str.slice(i, j + 1);
                result += seq;
                hasActiveColor = seq !== '\x1b[0m';
                i = j + 1;
            } else {
                break;
            }
        } else {
            result += str[i];
            visible++;
            i++;
        }
    }

    if (hasActiveColor) {
        result += '\x1b[0m';
    }

    return result;
}
