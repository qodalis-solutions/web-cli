import { formatJson } from '../lib/utils';

const plain = (text: string): string => text.replace(/\x1b\[[0-9;]*m/g, '').replace(/\r\n/g, '\n');

describe('formatJson control characters', () => {
    const evil = 'a\u009b2Jb\u009d0;pwned\u0007c\u007fd\u0085e f g\u001b[31mh\r\bi\u0000j';

    it('writes no control character of the C0, DEL and C1 ranges (nor U+2028/2029) in the output', () => {
        const out = plain(formatJson({ [evil]: evil, list: [evil], n: 1 }));
        expect(new RegExp('[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029]').test(out)).toBe(false);
    });

    it('is still valid JSON and parses back to the same value', () => {
        const value = { [evil]: [evil, { x: evil }], n: 1, ok: true, none: null };
        expect(JSON.parse(plain(formatJson(value)))).toEqual(value);
    });

    it('escapes them as \\uXXXX', () => {
        const out = plain(formatJson('\u009b\u007f '));
        expect(out).toBe('"\\u009b\\u007f\\u2028"');
    });

    it('leaves ordinary text, accents and emoji as they are', () => {
        expect(plain(formatJson({ t: 'Ștefan 李 😀 "q"' }))).toContain('Ștefan 李 😀 \\"q\\"');
    });
});
