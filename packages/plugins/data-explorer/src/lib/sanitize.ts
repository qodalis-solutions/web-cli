/**
 * Everything a server sends goes to a terminal, so a value in a database must never be able to move the
 * cursor, clear the screen, ring the bell or change the title. These functions strip what a terminal
 * would act on. Every output path of the plugin that shows server text goes through one of them.
 */

/**
 * C0 controls except tab and newline (ESC, BEL, CR, backspace, ...), DEL, C1 controls (0x80-0x9f, which
 * include the 8-bit CSI), line and paragraph separators and the bidirectional overrides that make text
 * look different from what it is.
 */
const UNSAFE = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g;

/** The text without control characters; tab and newline stay (for multi-line output). */
export function sanitize(text: unknown): string {
    if (text === null || text === undefined) return '';
    return String(text).replace(UNSAFE, '');
}

/** The text on one line: control characters stripped, tabs and newlines turned into spaces. */
export function sanitizeLine(text: unknown): string {
    return sanitize(text).replace(/[\t\n]+/g, ' ');
}
