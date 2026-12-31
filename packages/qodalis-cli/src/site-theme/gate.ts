import type { Context } from '../context';
import { QdError } from '../errors';
import type { Problem } from '../publish/manifest';
import { ThemeCheck, runThemeCheck, where } from './engine';
import { checkThemeFiles } from './files';

export interface ThemeGate {
    check: ThemeCheck;
    /** The engine's issues and the `files` problems as publish problems (`field` is `file:line`). */
    problems: Problem[];
}

/** Runs the engine's theme check and the package-rule check of `files` on a theme folder. */
export async function gateTheme(ctx: Context, manifest: Record<string, unknown>, dir: string, engineDir: string = dir): Promise<ThemeGate> {
    const check = await runThemeCheck(ctx, dir, engineDir);
    const problems: Problem[] = [
        ...check.issues.map((issue): Problem => ({ level: issue.level === 'error' ? 'error' : 'warn', code: 'EMANIFEST', field: where(issue), message: `${issue.code}: ${issue.message}` })),
        ...checkThemeFiles(manifest, dir),
    ];
    // an engine that failed without a line qd could read must still stop a publish
    if (!check.ok && !problems.some((p) => p.level === 'error')) problems.push({ level: 'error', code: 'EMANIFEST', field: 'theme check', message: check.summary });
    return { check, problems };
}

/** Prints the warnings (unless `warnings: false`: the second check of a packed theme) and throws ETHEME listing every error. */
export function enforceTheme(ctx: Context, gate: ThemeGate, opts: { warnings?: boolean } = {}): void {
    if (opts.warnings !== false) for (const problem of gate.problems.filter((p) => p.level === 'warn')) ctx.warn(`${problem.field}: ${problem.message}`);
    const errors = gate.problems.filter((p) => p.level === 'error');
    if (errors.length) {
        const list = errors.map((p) => `  - ${p.field}: ${p.message}`).join('\n');
        throw new QdError('ETHEME', `the theme has ${errors.length} ${errors.length === 1 ? 'error' : 'errors'}, nothing was published:\n${list}`, {
            hint: `Fix them (${ctx.prog} doctor shows the same list), then run: ${ctx.prog} publish --dry-run`,
        });
    }
}
