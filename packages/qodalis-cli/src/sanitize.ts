// C0 controls, DEL, C1 controls, and the bidi overrides/isolates that can reorder what a person reads.
const ALL = /[\u0000-\u001f\u007f\u0080-\u009f\ue000‪-‮⁦-⁩]/g;
const KEEP_NEWLINES = /[\u0000-\u0008\u000b-\u001f\u007f\u0080-\u009f\ue000‪-‮⁦-⁩]/g;

/**
 * Removes terminal control characters from text that came from outside (the store, npm, a package.json) before it
 * is printed: C0 (including ESC, so escape sequences lose their introducer), DEL, C1 and bidi overrides.
 * With `keepNewlines`, \n and \t stay. Never apply it to JSON output.
 */
export function sanitize(text: string, options: { keepNewlines?: boolean } = {}): string {
    return String(text).replace(options.keepNewlines ? KEEP_NEWLINES : ALL, '');
}

// The only sequences qd itself writes (src/colors.ts), as marker + code: bold, dim, the four colours and resets.
const OWN_SGR = /\ue000\[(?:1|2|22|31|32|33|36|39)m/g;

/**
 * `sanitize` for a finished output line that may hold qd's own colour codes: those stay, every other control
 * character (including any other escape sequence) is stripped.
 */
export function sanitizeLine(text: string): string {
    let result = '';
    let last = 0;
    for (const match of String(text).matchAll(OWN_SGR)) {
        const index = match.index ?? 0;
        result += sanitize(text.slice(last, index), { keepNewlines: true }) + match[0].replace('\ue000', '\u001b');
        last = index + match[0].length;
    }
    return result + sanitize(text.slice(last), { keepNewlines: true });
}

// Characters JSON.stringify leaves raw but a terminal or a reader may act on: DEL, C1, line/paragraph separators, bidi controls.
const JSON_UNSAFE = /[\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g;

/**
 * `JSON.stringify` for the --json output: same document, but every DEL, C1, U+2028/2029 and bidi control is written
 * as a \uXXXX escape, so the bytes are safe to print and `JSON.parse` returns the original strings.
 */
export function safeJson(data: unknown): string {
    return (JSON.stringify(data, null, 2) ?? 'null').replace(JSON_UNSAFE, (ch) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, '0')}`);
}
