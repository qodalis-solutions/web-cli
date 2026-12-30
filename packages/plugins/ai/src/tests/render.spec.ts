import { cleanText, MarkdownStream, withoutModelFields } from '../lib/render';

describe('render', () => {
    it('cleanText removes escape sequences and control characters but keeps new lines', () => {
        expect(cleanText('a\x1b]0;t\x07b\x1b[31mc\x00d\re\nf\tg')).toBe('abcde\nf    g');
    });

    it('MarkdownStream writes a paragraph once it is complete, and the rest at flush', () => {
        const stream = new MarkdownStream();
        expect(stream.push('Hello **wor')).toEqual([]);
        const lines = stream.push('ld**\n\nNext');
        expect(lines.join('')).toContain('world');
        expect(stream.flush().join('')).toContain('Next');
        expect(stream.flush()).toEqual([]);
    });

    it('MarkdownStream keeps a code block together while its fence is open', () => {
        const stream = new MarkdownStream();
        expect(stream.push('```js\nlet a = 1;\n\nlet b = 2;\n')).toEqual([]);
        const lines = stream.push('```\n\nafter');
        expect(lines.join('\n')).toContain('let b = 2;');
        expect(stream.flush().join('')).toContain('after');
    });

    it('withoutModelFields drops provider and model fields at any depth', () => {
        expect(withoutModelFields<any>({ a: 1, model: 'x', items: [{ providerType: 'p', id: 'c', smallModel: 's' }] })).toEqual({ a: 1, items: [{ id: 'c' }] });
    });
});
