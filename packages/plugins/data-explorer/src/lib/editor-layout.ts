/**
 * Where text lands on a terminal: columns a character takes and rows a line of the input takes. The console's
 * editor draws the whole input itself, so every move, clear and redraw reads its positions from here.
 */

/** Columns a code point takes: 0 for combining marks, 2 for wide (CJK, emoji), else 1. */
export function charWidth(cp: number): number {
    if ((cp >= 0x300 && cp <= 0x36f) || (cp >= 0x200b && cp <= 0x200f) || (cp >= 0xfe00 && cp <= 0xfe0f)) return 0;
    if (
        (cp >= 0x1100 && cp <= 0x115f) ||
        (cp >= 0x2e80 && cp <= 0xa4cf) ||
        (cp >= 0xac00 && cp <= 0xd7a3) ||
        (cp >= 0xf900 && cp <= 0xfaff) ||
        (cp >= 0xfe30 && cp <= 0xfe6f) ||
        (cp >= 0xff00 && cp <= 0xff60) ||
        (cp >= 0xffe0 && cp <= 0xffe6) ||
        (cp >= 0x1f300 && cp <= 0x1f64f) ||
        (cp >= 0x1f900 && cp <= 0x1f9ff) ||
        (cp >= 0x20000 && cp <= 0x3fffd)
    ) {
        return 2;
    }
    return 1;
}

/** Columns a text takes (it holds no control characters: the console sanitises everything it draws). */
export function visibleWidth(text: string): number {
    let width = 0;
    for (const ch of text) width += charWidth(ch.codePointAt(0)!);
    return width;
}

/**
 * Rows a line of `width` columns takes on a terminal `cols` wide. A line that fills its last row exactly still takes
 * one more, because the console forces the wrap (writes a space) so that the cursor can stand after the last character.
 */
export function rowsOf(width: number, cols: number): number {
    return Math.floor(width / Math.max(1, cols)) + 1;
}
