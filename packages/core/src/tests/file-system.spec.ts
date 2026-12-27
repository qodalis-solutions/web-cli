import { ICliFileSystem_TOKEN, CliFileSystemError, isCliFileSystemError } from '../lib/interfaces/file-system';
import { getFileSystem, normalizePath, requireFileSystem } from '../lib/utils/file-system';
import { CliMemoryFileSystem } from '../lib/utils/memory-file-system';

describe('getFileSystem and requireFileSystem', () => {
    const services = (value?: unknown) => ({ get: (token: string) => (token === ICliFileSystem_TOKEN ? value : undefined) }) as any;

    it('the token is the well-known key', () => {
        expect(ICliFileSystem_TOKEN).toBe('cli-file-system');
    });

    it('returns the registered file system, or undefined without one', () => {
        const fs = new CliMemoryFileSystem();
        expect(getFileSystem({ services: services(fs) })).toBe(fs);
        expect(getFileSystem({ services: services() })).toBeUndefined();
        expect(requireFileSystem({ services: services(fs), translator: undefined as any })).toBe(fs);
    });

    it('require fails with a translatable message that names the files plugin', () => {
        const asked: string[] = [];
        const translator: any = { t: (key: string, fallback: string) => (asked.push(key), key === 'cli.files.required' ? 'Dateisystem fehlt' : fallback) };
        expect(() => requireFileSystem({ services: services(), translator })).toThrowError('Dateisystem fehlt');
        expect(asked).toEqual(['cli.files.required']);
        expect(() => requireFileSystem({ services: services(), translator: { t: (_k: string, d: string) => d } as any })).toThrowError(/files plugin/);
    });
});

describe('file system errors and paths', () => {
    it('a CliFileSystemError carries a code and the path', () => {
        const error = new CliFileSystemError('not_found', '/x');
        expect(error.code).toBe('not_found');
        expect(error.message).toContain('/x');
        expect(isCliFileSystemError(error, 'not_found')).toBeTrue();
        expect(isCliFileSystemError(error, 'exists')).toBeFalse();
        expect(isCliFileSystemError(new Error('x'))).toBeFalse();
    });

    it('is recognised by its brand, also when another copy of core made it (no instanceof)', () => {
        // What another bundle's CliFileSystemError looks like: same shape, a different class
        class OtherCopy extends Error {
            readonly cliFileSystemError = true;
            constructor(public readonly code: string, public readonly path: string) {
                super(`${path}: ${code}`);
            }
        }
        const foreign = new OtherCopy('not_found', '/x');
        expect(foreign instanceof CliFileSystemError).toBeFalse();
        expect(isCliFileSystemError(foreign)).toBeTrue();
        expect(isCliFileSystemError(foreign, 'not_found')).toBeTrue();
        expect(isCliFileSystemError(new OtherCopy('weird', '/x'))).toBeFalse();
        expect(isCliFileSystemError({ code: 'not_found' })).toBeFalse();
        expect(isCliFileSystemError(null)).toBeFalse();
    });

    it('normalizePath resolves dots and relative paths', () => {
        expect(normalizePath('../b', '/a/c')).toBe('/a/b');
        expect(normalizePath('/../..', '/')).toBe('/');
        expect(normalizePath('x//y/', '/')).toBe('/x/y');
        expect(normalizePath('~/q.sql', '/a', '/home/u')).toBe('/home/u/q.sql');
        expect(normalizePath('~', '/a', '/home/u')).toBe('/home/u');
    });
});
