import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { Context } from '../context';
import { QdError } from '../errors';
import { ThemeGate, gateTheme } from './gate';

export interface PackedTheme {
    /** The tarball npm made (`npm pack`): the exact file that is published. */
    tarball: string;
    gate: ThemeGate;
    /** Removes the temporary folder holding the tarball and its unpacked copy. */
    cleanup: () => void;
}

/** The array `npm pack --json` prints, whatever a lifecycle script printed before it. */
function parsePackJson(stdout: string): Array<Record<string, unknown>> | undefined {
    const starts = [...stdout.matchAll(/^\[/gm)].map((m) => m.index as number).reverse();
    for (const at of starts) {
        try {
            const parsed = JSON.parse(stdout.slice(at)) as unknown;
            if (Array.isArray(parsed)) return parsed as Array<Record<string, unknown>>;
        } catch {
            /* an earlier "[" of a script's own output */
        }
    }
    return undefined;
}

/**
 * Packs the theme the way `npm publish` would (npm runs prepack/prepare there, so the files may differ from the folder), unpacks
 * that very tarball and runs the theme gate on the unpacked files. The caller publishes the returned tarball itself
 * (`npm publish <tarball>`), so what was checked is, byte for byte, what is published.
 */
export async function packAndGateTheme(ctx: Context, dir: string, expected: { name?: string; version?: string }): Promise<PackedTheme> {
    const work = fs.mkdtempSync(path.join(os.tmpdir(), 'qd-theme-'));
    const cleanup = () => fs.rmSync(work, { recursive: true, force: true });
    try {
        const packed = await ctx.deps.spawn('npm', ['pack', '--json', '--pack-destination', work], { cwd: dir });
        if (packed.code !== 0) {
            const tail = packed.stderr.trim().split('\n').slice(-5).join('\n');
            throw new QdError('ENPM', packed.code === 127 ? 'npm was not found' : `npm pack failed (exit ${packed.code})${tail ? `:\n${tail}` : ''}`, {
                hint: packed.code === 127 ? 'Install Node.js with npm, then retry' : 'qd packs the theme first, checks the packed files and publishes that tarball; fix what npm printed, then retry',
            });
        }
        const entry = parsePackJson(packed.stdout)?.[0];
        const filename = typeof entry?.filename === 'string' ? path.basename(entry.filename) : undefined;
        const tarball = filename ? path.join(work, filename) : undefined;
        if (!entry || !tarball || !fs.existsSync(tarball)) throw new QdError('ENPM', 'npm pack did not report the tarball it made', { hint: 'Run "npm pack --json" in the theme folder to see what it prints' });
        if ((expected.name && entry.name !== expected.name) || (expected.version && entry.version !== expected.version)) {
            throw new QdError('ETHEME', `the packed tarball is ${String(entry.name)}@${String(entry.version)}, not ${expected.name}@${expected.version}: a prepack or prepare script changed package.json, nothing was published`, {
                hint: 'Remove the script that rewrites the name or version, then retry',
            });
        }
        const unpacked = path.join(work, 'unpacked');
        fs.mkdirSync(unpacked);
        const untar = await ctx.deps.spawn('tar', ['-xzf', tarball, '-C', unpacked, '--strip-components=1'], { cwd: work });
        if (untar.code !== 0) throw new QdError('ENPM', `could not unpack the tarball to check it (tar exit ${untar.code})`, { hint: 'Install tar, or check the files with: qd publish --dry-run' });
        let manifest: Record<string, unknown>;
        try {
            manifest = JSON.parse(fs.readFileSync(path.join(unpacked, 'package.json'), 'utf-8')) as Record<string, unknown>;
        } catch {
            throw new QdError('ETHEME', 'the packed tarball has no readable package.json, nothing was published');
        }
        const gate = await gateTheme(ctx, manifest, unpacked, dir);
        return { tarball, gate, cleanup };
    } catch (error) {
        cleanup();
        throw error;
    }
}
