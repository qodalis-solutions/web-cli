/** Rows of terminal text for the lazy chunks of the tabbed view and the form: measured by visible cells. */
import { truncateToWidth, visibleLength } from '@qodalis/cli-core';

/** A hyperlink sequence (OSC 8), either terminator. */
const OSC8 = /\x1b\]8;[^\x07\x1b]*(?:\x07|\x1b\\)/g;
/** Ends an open hyperlink and resets the colours: every cut row ends with it, so nothing leaks into the next row. */
export const CLOSE_ROW = '\x1b]8;;\x07\x1b[0m';

const dim = (text: string) => `\x1b[2m${text}\x1b[0m`;
const red = (text: string) => `\x1b[31m${text}\x1b[0m`;

/** One row of at most `width` cells: the link sequences do not count, a cut row loses them and always ends closed. */
export function fitRow(text: string, width: number): string {
    const flat = text.replace(/[\r\n]/g, ' ');
    const plain = flat.replace(OSC8, '');
    return (visibleLength(plain) <= width ? flat : truncateToWidth(plain, Math.max(1, width))) + CLOSE_ROW;
}

/** A title of a row of titles. */
export interface TitleItem {
    /** The title as drawn (its own colours). */
    text: string;
    /** Its width in cells. */
    width: number;
    /** Something to point out when the title is cut off (`!`). */
    flag?: boolean;
}

/**
 * A row of titles with a current one, never wider than `room` cells: the titles that do not fit are left out at the
 * ends, with `‹` and `›` in their place (`‹!` and `!›` when a title left out has its flag), the current one always shown.
 */
export function titleRow(items: TitleItem[], current: number, room: number): string {
    const fits = (a: number, b: number) => {
        const span = items.slice(a, b + 1).reduce((sum, it) => sum + it.width, 0) + 3 * (b - a);
        return 2 + span + (b < items.length - 1 ? 2 : 0) <= room;
    };
    let a = current;
    let b = current;
    for (;;) {
        if (b + 1 < items.length && fits(a, b + 1)) b++;
        else if (a > 0 && fits(a - 1, b)) a--;
        else break;
    }
    const flagged = (from: number, to: number) => items.slice(from, to).some((it) => it.flag);
    const left = a > 0 ? `${dim('‹')}${flagged(0, a) ? red('!') : ' '}` : '  ';
    const right = b < items.length - 1 ? (flagged(b + 1, items.length) ? red('!') : ' ') + dim('›') : '';
    return left + items.slice(a, b + 1).map((it) => it.text).join('   ') + right;
}
