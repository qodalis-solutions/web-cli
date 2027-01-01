import { readLookCache, resetLookCacheForSpecs, resolveLook, writeLookCache } from '../lib/utils/look';

describe('look', () => {
    beforeEach(() => {
        localStorage.removeItem('qodalis-cli:look');
        resetLookCacheForSpecs();
    });
    afterEach(() => {
        localStorage.removeItem('qodalis-cli:look');
        resetLookCacheForSpecs();
    });

    describe('resolveLook', () => {
        it('defaults to modern', () => {
            expect(resolveLook(undefined, undefined)).toBe('modern');
        });

        it('uses the host look when nothing is stored', () => {
            expect(resolveLook('legacy', undefined)).toBe('legacy');
        });

        it('lets the stored look win over the host look', () => {
            expect(resolveLook('legacy', 'modern')).toBe('modern');
        });
    });

    describe('cache', () => {
        it('reads undefined for a missing key', () => {
            expect(readLookCache()).toBeUndefined();
        });

        it('reads undefined for an invalid value', () => {
            localStorage.setItem('qodalis-cli:look', 'fancy');
            expect(readLookCache()).toBeUndefined();
        });

        it('reads back what was written, once the memo is cleared', () => {
            writeLookCache('legacy');
            expect(readLookCache()).toBe('legacy');
        });

        it('keeps the value of its first read for the page load, whatever is written later', () => {
            expect(readLookCache()).toBeUndefined();
            writeLookCache('legacy');
            expect(localStorage.getItem('qodalis-cli:look')).toBe('legacy');
            expect(readLookCache()).toBeUndefined();
            resetLookCacheForSpecs();
            expect(readLookCache()).toBe('legacy');
            writeLookCache('modern');
            expect(readLookCache()).toBe('legacy');
        });

        it('removes the key when written without a value', () => {
            writeLookCache('legacy');
            writeLookCache();
            expect(localStorage.getItem('qodalis-cli:look')).toBeNull();
        });

        it('reads undefined when storage is unavailable', () => {
            spyOn(Storage.prototype, 'getItem').and.throwError('denied');
            expect(readLookCache()).toBeUndefined();
        });

        it('does not throw when storage is unavailable for writing', () => {
            spyOn(Storage.prototype, 'setItem').and.throwError('denied');
            expect(() => writeLookCache('legacy')).not.toThrow();
        });
    });
});
