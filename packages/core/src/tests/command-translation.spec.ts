import {
    translateChoiceLabel,
    translateCommandDescription,
    translateExample,
    translateLongDescription,
    translateOptionDescription,
    translateOptionExample,
    withLocale,
} from '../lib/utils/command-translation';

/** A translator over fixed texts, like the engine's. */
function translator(texts: Record<string, Record<string, string>>, locale = 'de'): any {
    let current = locale;
    return {
        t: (key: string, fallback: string) => texts[current]?.[key] ?? fallback,
        getLocale: () => current,
        setLocale: (l: string) => (current = l),
    };
}

describe('translating what a command shows', () => {
    const path = ['data', 'query'];

    it('option description: derived key, then a parent command\'s key, then descriptionKey, then the literal', () => {
        const option = { name: 'source', description: 'The source', descriptionKey: 'my.key' };
        expect(translateOptionDescription(translator({}), path, option)).toBe('The source');
        expect(translateOptionDescription(translator({ de: { 'my.key': 'Explizit' } }), path, option)).toBe('Explizit');
        expect(translateOptionDescription(translator({ de: { 'cli.data.options.source.description': 'Eltern' } }), path, option)).toBe('Eltern');
        const both = { de: { 'cli.data.options.source.description': 'Eltern', 'cli.data.query.options.source.description': 'Eigen', 'my.key': 'Explizit' } };
        expect(translateOptionDescription(translator(both), path, option)).toBe('Eigen');
        // the derived key wins over the explicit one
        expect(translateOptionDescription(translator({ de: { 'cli.data.query.options.source.description': 'Abgeleitet', 'my.key': 'Explizit' } }), path, option)).toBe('Abgeleitet');
    });

    it('command description, long description and examples', () => {
        const t = translator({ de: { 'cli.data.query.description': 'Abfrage', 'cli.data.query.long_description': 'Lang', 'cli.data.query.examples.1': 'Beispiel' } });
        expect(translateCommandDescription(t, path, { description: 'Query' })).toBe('Abfrage');
        expect(translateCommandDescription(t, ['x'], { description: 'Query', descriptionKey: 'k' })).toBe('Query');
        expect(translateCommandDescription(t, ['x'], {})).toBe('');
        expect(translateLongDescription(t, path, { longDescription: 'Long' })).toBe('Lang');
        expect(translateLongDescription(t, path, {})).toBeUndefined();
        expect(translateExample(t, path, 0, 'ex0')).toBe('ex0');
        expect(translateExample(t, path, 1, 'ex1')).toBe('Beispiel');
    });

    it('option examples and choice labels', () => {
        const t = translator({ de: { 'cli.data.options.output.choices.table': 'Tabelle', 'cli.data.query.options.size.examples.0': 'zehn' } });
        expect(translateChoiceLabel(t, path, 'output', 'table')).toBe('Tabelle');
        expect(translateChoiceLabel(t, path, 'output', 'json')).toBeUndefined();
        expect(translateOptionExample(t, path, 'size', 0, '10')).toBe('zehn');
        expect(translateOptionExample(t, path, 'size', 1, '20')).toBe('20');
    });

    it('withLocale reads another language and switches back, also when it throws', () => {
        const t = translator({ de: { 'cli.a.description': 'Deutsch' }, en: {} });
        expect(withLocale(t, 'en', () => translateCommandDescription(t, ['a'], { description: 'English' }))).toBe('English');
        expect(t.getLocale()).toBe('de');
        expect(() => withLocale(t, 'fr', () => { throw new Error('x'); })).toThrowError('x');
        expect(t.getLocale()).toBe('de');
        expect(withLocale(t, undefined, () => translateCommandDescription(t, ['a'], { description: 'English' }))).toBe('Deutsch');
    });
});
