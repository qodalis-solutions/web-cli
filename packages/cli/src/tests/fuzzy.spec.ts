import { fuzzyFilter, fuzzyScore } from '../lib/overlays/fuzzy';

const same = (s: string) => s;

describe('fuzzy', () => {
    it('scores a match and rejects a missing character', () => {
        expect(typeof fuzzyScore('srv', 'server health')).toBe('number');
        expect(fuzzyScore('xyz', 'server')).toBeNull();
        expect(fuzzyScore('sv', 'vs')).toBeNull();
    });

    it('is case-insensitive', () => {
        expect(fuzzyScore('SRV', 'Server')).toBe(fuzzyScore('srv', 'server'));
    });

    it('ranks two word starts first and drops non-matches', () => {
        const found = fuzzyFilter(
            'sh',
            ['history search', 'server health', 'sleep 1'],
            same,
        );
        expect(found[0]).toBe('server health');
        expect(found).not.toContain('sleep 1');
    });

    it('returns an empty query unchanged', () => {
        const items = ['b', 'a', 'c'];
        expect(fuzzyFilter('', items, same)).toEqual(['b', 'a', 'c']);
    });

    it('keeps the input order for ties', () => {
        expect(fuzzyFilter('a', ['ba', 'ca'], same)).toEqual(['ba', 'ca']);
    });

    it('ranks a prefix match above a later match', () => {
        expect(fuzzyFilter('pk', ['apk tool', 'pkg add'], same)[0]).toBe(
            'pkg add',
        );
    });

    it('ranks consecutive characters above scattered ones', () => {
        expect(
            fuzzyFilter('serv', ['some extra rather verbose', 'server'], same),
        ).toEqual(['server', 'some extra rather verbose']);
    });

    it('honours the limit', () => {
        const items = Array.from({ length: 500 }, (_, i) => `item ${i}`);
        expect(fuzzyFilter('item', items, same).length).toBe(200);
        expect(fuzzyFilter('item', items, same, 5).length).toBe(5);
        expect(fuzzyFilter('', items, same).length).toBe(200);
    });
});
