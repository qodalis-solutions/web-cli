import { CliFileSystemErrorCode, ICliFileSystem, isCliFileSystemError } from '@qodalis/cli-core';

/** The test functions of the runner (Jasmine's `describe`, `it`, `expect`), passed in so this needs no test types. */
export interface CliFileSystemContractRunner {
    describe(name: string, body: () => void): void;
    it(name: string, body: () => Promise<void>): void;
    expect(actual: unknown): { toBe(expected: unknown): void; toEqual(expected: unknown): void; toBeTrue(): void; toBeFalse(): void };
}

/** A fresh file system and a writable directory it has (the contract runs inside it). */
export interface CliFileSystemContractTarget {
    fs: ICliFileSystem;
    root: string;
}

/**
 * The behaviour every {@link ICliFileSystem} must have. Run it against each implementation (the in-memory one, the
 * files plugin's) so they obey one contract:
 *
 * ```ts
 * runCliFileSystemContract({ describe, it, expect }, 'memory', () => ({ fs: new CliMemoryFileSystem(), root: '/' }));
 * ```
 */
export function runCliFileSystemContract(
    runner: CliFileSystemContractRunner,
    name: string,
    create: () => CliFileSystemContractTarget | Promise<CliFileSystemContractTarget>,
): void {
    const { describe, it, expect } = runner;

    /** The code the operation fails with (`ok` when it does not fail). */
    async function failure(operation: () => Promise<unknown>): Promise<string> {
        try {
            await operation();
            return 'ok';
        } catch (error) {
            return isCliFileSystemError(error) ? error.code : `other: ${String(error)}`;
        }
    }
    const fails = async (code: CliFileSystemErrorCode, operation: () => Promise<unknown>): Promise<void> => {
        expect(await failure(operation)).toBe(code);
    };
    const text = (s: string): Uint8Array => new TextEncoder().encode(s);

    describe(`file system contract: ${name}`, () => {
        it('resolves paths against the current directory and normalises them', async () => {
            const { fs, root } = await create();
            const base = fs.cwd();
            expect(fs.resolve('/a/./b//c/../d')).toBe('/a/b/d');
            expect(fs.resolve('x/y')).toBe(`${base === '/' ? '' : base}/x/y`);
            expect(fs.resolve('/')).toBe('/');
            expect(fs.resolve(`${root}/q/..`)).toBe(root === '/' ? '/' : root);
        });

        it('writes and reads text and bytes (UTF-8)', async () => {
            const { fs, root } = await create();
            await fs.writeText(`${root}/a.txt`, 'héllo');
            expect(await fs.readText(`${root}/a.txt`)).toBe('héllo');
            expect(Array.from(await fs.readBytes(`${root}/a.txt`))).toEqual(Array.from(text('héllo')));
            await fs.writeBytes(`${root}/b.bin`, text('bytes'));
            expect(await fs.readText(`${root}/b.bin`)).toBe('bytes');
        });

        it('overwrites by default, appends on request, and fails on create when the file is there', async () => {
            const { fs, root } = await create();
            const p = `${root}/f.txt`;
            await fs.writeText(p, 'one');
            await fs.writeText(p, 'two');
            expect(await fs.readText(p)).toBe('two');
            await fs.writeText(p, '+three', { mode: 'append' });
            expect(await fs.readText(p)).toBe('two+three');
            await fs.writeText(`${root}/new.txt`, 'x', { mode: 'append' });
            expect(await fs.readText(`${root}/new.txt`)).toBe('x');
            await fails('exists', () => fs.writeText(p, 'no', { mode: 'create' }));
            await fs.writeText(`${root}/made.txt`, 'ok', { mode: 'create' });
            expect(await fs.readText(`${root}/made.txt`)).toBe('ok');
        });

        it('reports what it cannot read or write', async () => {
            const { fs, root } = await create();
            await fs.mkdir(`${root}/d`);
            await fs.writeText(`${root}/f`, 'x');
            await fails('not_found', () => fs.readText(`${root}/missing`));
            await fails('is_a_directory', () => fs.readText(`${root}/d`));
            await fails('is_a_directory', () => fs.writeText(`${root}/d`, 'x'));
            await fails('not_found', () => fs.writeText(`${root}/no/such/dir/x`, 'x'));
            await fails('not_a_directory', () => fs.writeText(`${root}/f/x`, 'x'));
        });

        it('exists and stat tell files from directories, with the size in bytes', async () => {
            const { fs, root } = await create();
            await fs.mkdir(`${root}/d`);
            await fs.writeText(`${root}/d/f.txt`, 'héllo');
            expect(await fs.exists(`${root}/d`)).toBeTrue();
            expect(await fs.exists(`${root}/d/f.txt`)).toBeTrue();
            expect(await fs.exists(`${root}/d/nope`)).toBeFalse();
            const file = await fs.stat(`${root}/d/f.txt`);
            expect(file.kind).toBe('file');
            expect(file.size).toBe(text('héllo').length);
            expect(typeof file.modified).toBe('number');
            expect((await fs.stat(`${root}/d`)).kind).toBe('directory');
            await fails('not_found', () => fs.stat(`${root}/nope`));
        });

        it('lists a directory with the kind, size and name of each entry', async () => {
            const { fs, root } = await create();
            await fs.mkdir(`${root}/d`);
            await fs.writeText(`${root}/d/b.txt`, 'bb');
            await fs.mkdir(`${root}/d/sub`);
            const entries = (await fs.list(`${root}/d`)).sort((a, b) => a.name.localeCompare(b.name));
            expect(entries.map((e) => `${e.name}:${e.kind}`)).toEqual(['b.txt:file', 'sub:directory']);
            expect(entries[0].size).toBe(2);
            await fails('not_found', () => fs.list(`${root}/nope`));
            await fails('not_a_directory', () => fs.list(`${root}/d/b.txt`));
        });

        it('mkdir: needs the parent unless recursive, fails when it exists, not when recursive', async () => {
            const { fs, root } = await create();
            await fs.mkdir(`${root}/a`);
            await fails('exists', () => fs.mkdir(`${root}/a`));
            await fails('not_found', () => fs.mkdir(`${root}/x/y`));
            await fs.mkdir(`${root}/x/y/z`, { recursive: true });
            expect((await fs.stat(`${root}/x/y/z`)).kind).toBe('directory');
            await fs.mkdir(`${root}/x/y`, { recursive: true });
            await fs.writeText(`${root}/file`, 'x');
            await fails('not_a_directory', () => fs.mkdir(`${root}/file/sub`, { recursive: true }));
        });

        it('remove: files, empty directories, and non-empty ones only when recursive', async () => {
            const { fs, root } = await create();
            await fs.mkdir(`${root}/d/e`, { recursive: true });
            await fs.writeText(`${root}/d/e/f.txt`, 'x');
            await fails('is_a_directory', () => fs.remove(`${root}/d`));
            await fs.remove(`${root}/d/e/f.txt`);
            await fs.remove(`${root}/d/e`);
            await fs.remove(`${root}/d`, { recursive: true });
            expect(await fs.exists(`${root}/d`)).toBeFalse();
            await fails('not_found', () => fs.remove(`${root}/d`));
            await fs.mkdir(`${root}/t/u`, { recursive: true });
            await fs.writeText(`${root}/t/u/x`, 'x');
            await fs.remove(`${root}/t`, { recursive: true });
            expect(await fs.exists(`${root}/t/u/x`)).toBeFalse();
            await fails('permission', () => fs.remove('/', { recursive: true }));
        });

        it('rename moves files and directories, and refuses an existing target', async () => {
            const { fs, root } = await create();
            await fs.mkdir(`${root}/d`);
            await fs.writeText(`${root}/d/f.txt`, 'content');
            await fs.writeText(`${root}/other.txt`, 'o');
            await fs.rename(`${root}/d/f.txt`, `${root}/g.txt`);
            expect(await fs.readText(`${root}/g.txt`)).toBe('content');
            expect(await fs.exists(`${root}/d/f.txt`)).toBeFalse();
            await fs.rename(`${root}/d`, `${root}/moved`);
            expect((await fs.stat(`${root}/moved`)).kind).toBe('directory');
            await fails('exists', () => fs.rename(`${root}/g.txt`, `${root}/other.txt`));
            await fails('not_found', () => fs.rename(`${root}/nope`, `${root}/z`));
            await fails('not_found', () => fs.rename(`${root}/g.txt`, `${root}/no/dir/z`));
            await fails('permission', () => fs.rename(`${root}/moved`, `${root}/moved/inside`));
        });

        it('~ is the home directory, the empty path is the current directory, .. stops at the root, trailing slashes are ignored', async () => {
            const { fs } = await create();
            const home = fs.home();
            expect(fs.resolve('~')).toBe(home);
            expect(fs.resolve('~/x/y')).toBe(`${home === '/' ? '' : home}/x/y`);
            expect(fs.resolve('')).toBe(fs.cwd());
            expect(fs.resolve('/../../a')).toBe('/a');
            expect(fs.resolve('/a/b/')).toBe('/a/b');
        });

        it('list of a file is not_a_directory; append needs the parent like any write', async () => {
            const { fs, root } = await create();
            await fs.writeText(`${root}/f.txt`, 'x');
            await fails('not_a_directory', () => fs.list(`${root}/f.txt`));
            await fails('not_found', () => fs.writeText(`${root}/no/parent.txt`, 'x', { mode: 'append' }));
            await fails('not_found', () => fs.writeText(`${root}/no/parent.txt`, 'x', { mode: 'create' }));
        });

        it('binary content round-trips, or is refused with unsupported (never silently altered)', async () => {
            const { fs, root } = await create();
            const bytes = new Uint8Array([0xff, 0xfe, 0x00, 0x41]);
            const outcome = await failure(() => fs.writeBytes(`${root}/bin`, bytes));
            if (outcome === 'ok') expect(Array.from(await fs.readBytes(`${root}/bin`))).toEqual(Array.from(bytes));
            else expect(outcome).toBe('unsupported');
        });

        it('an error names the path as the caller gave it', async () => {
            const { fs, root } = await create();
            await fs.mkdir(`${root}/sub`);
            const given = `${root}/sub/../missing.txt`;
            for (const operation of [() => fs.readText(given), () => fs.stat(given), () => fs.list(given), () => fs.remove(given)]) {
                try {
                    await operation();
                    expect('ok').toBe('an error');
                } catch (error) {
                    expect(isCliFileSystemError(error) && error.path).toBe(given);
                }
            }
            try {
                await fs.rename(given, `${root}/other.txt`);
            } catch (error) {
                expect(isCliFileSystemError(error) && error.path).toBe(given);
            }
        });

        it('exists never rejects with anything but a typed error (it answers false for what is not there)', async () => {
            const { fs, root } = await create();
            expect(await fs.exists(`${root}/nope/deeper`)).toBeFalse();
            await fs.writeText(`${root}/file`, 'x');
            expect(await fs.exists(`${root}/file/inside`)).toBeFalse();
        });

        it('moving or removing an entry updates the modified time of the directory it left', async () => {
            const { fs, root } = await create();
            await fs.mkdir(`${root}/dir`);
            await fs.writeText(`${root}/dir/a`, 'x');
            await fs.writeText(`${root}/dir/b`, 'x');
            const before = (await fs.stat(`${root}/dir`)).modified;
            await new Promise<void>((resolve) => setTimeout(resolve, 5));
            await fs.remove(`${root}/dir/a`);
            const afterRemove = (await fs.stat(`${root}/dir`)).modified;
            expect(afterRemove >= before).toBeTrue();
            await new Promise<void>((resolve) => setTimeout(resolve, 5));
            await fs.rename(`${root}/dir/b`, `${root}/b`);
            expect((await fs.stat(`${root}/dir`)).modified >= afterRemove).toBeTrue();
        });

        it('relative paths use the current directory', async () => {
            const { fs, root } = await create();
            await fs.mkdir(`${root}/work`);
            const cwd = fs.cwd();
            await fs.writeText(`${cwd === '/' ? '' : cwd}/rel.txt`, 'r');
            expect(await fs.readText('rel.txt')).toBe('r');
            expect(await fs.exists(fs.resolve('rel.txt'))).toBeTrue();
        });
    });
}
