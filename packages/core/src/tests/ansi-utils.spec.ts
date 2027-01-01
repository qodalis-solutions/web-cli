import { stripControlChars, truncateToWidth, visibleLength } from '../lib/utils/ansi-utils';

describe('truncateToWidth', () => {
    it('returns text that already fits unchanged', () => {
        expect(truncateToWidth('hello', 5)).toBe('hello');
        expect(truncateToWidth('\x1b[31mhi\x1b[0m', 2)).toBe('\x1b[31mhi\x1b[0m');
    });

    it('cuts to the width with an ellipsis and a reset', () => {
        const out = truncateToWidth('abcdefghij', 6);
        expect(out).toBe('abcde…\x1b[0m');
        expect(visibleLength(out)).toBe(6);
    });

    it('keeps ANSI codes without counting them', () => {
        const out = truncateToWidth('\x1b[36m?\x1b[0m Groups: \x1b[2mlong help text here\x1b[0m', 12);
        expect(out.startsWith('\x1b[36m?\x1b[0m Groups:')).toBeTrue();
        expect(visibleLength(out)).toBe(12);
        expect(out.endsWith('\x1b[0m')).toBeTrue();
    });

    it('counts wide characters as two columns', () => {
        const out = truncateToWidth('日本語のテキスト', 7);
        expect(visibleLength(out)).toBeLessThanOrEqual(7);
        expect(out.startsWith('日本語')).toBeTrue();
    });

    it('returns an empty string for a width below 1', () => {
        expect(truncateToWidth('abc', 0)).toBe('');
    });
});

describe('stripControlChars', () => {
    it('keeps plain text, including accents and emoji', () => {
        expect(stripControlChars('Mașină ✓ 日本語')).toBe('Mașină ✓ 日本語');
    });

    it('removes colours, cursor moves, screen clears and title changes', () => {
        expect(stripControlChars('\x1b[31mred\x1b[0m')).toBe('red');
        expect(stripControlChars('a\x1b[2J\x1b[Hb')).toBe('ab');
        expect(stripControlChars('x\x1b]0;a title\x07y')).toBe('xy');
        expect(stripControlChars('x\x1b]8;;http://evil\x1b\\link\x1b]8;;\x1b\\')).toBe('xlink');
    });

    it('removes newlines, carriage returns, tabs, backspaces, bells and DEL', () => {
        expect(stripControlChars('one\r\ntwo\tthree\bfour\x07five\x7f')).toBe('onetwothreefourfive');
    });

    it('removes the 8-bit control characters', () => {
        expect(stripControlChars('a\x9b31mb\x85c')).toBe('abc');
    });

    it('turns null, undefined and numbers into text', () => {
        expect(stripControlChars(null)).toBe('');
        expect(stripControlChars(undefined)).toBe('');
        expect(stripControlChars(42)).toBe('42');
    });
});

describe('visibleLength of symbols', () => {
    it('counts text symbols as one cell and emoji presentation as two', () => {
        for (const ch of ['✕', '✔', '❯', '●', '○', '▲', '→']) expect(visibleLength(ch)).withContext(ch).toBe(1);
        for (const ch of ['✅', '⚡', '⌚', '❌', '〈', '〉', '◽', '◾']) expect(visibleLength(ch)).withContext(ch).toBe(2);
        expect(visibleLength('日本')).toBe(4);
    });
});
