import * as fs from 'fs';
import * as path from 'path';
import type { Context } from '../context';
import { QdError } from '../errors';
import { ENGINE_RANGE } from '../scaffold/site-theme/templates';

export const ENGINE_PACKAGE = '@qodalis/site-engine';
/** Points qd at an engine checkout (the folder with dist/bin.js, or the bin.js itself) instead of looking for the package. */
export const ENGINE_ENV = 'QD_SITE_ENGINE';

export interface ThemeIssue {
    level: 'error' | 'warning';
    /** The file, `(package)` for a problem of the package as a whole. */
    file: string;
    line?: number;
    /** The manifest field the engine names, when it does. */
    field?: string;
    code: string;
    message: string;
}

export interface ThemeCheck {
    ok: boolean;
    issues: ThemeIssue[];
    errors: number;
    warnings: number;
    /** The engine's own last line (`harbor 1.0.0: 11 files, 0 warnings, no errors`, or `2 errors, 0 warnings`). */
    summary: string;
    /** How the engine was found: an environment path, the folder's node_modules, or npx. */
    engine: string;
}

interface Runner {
    command: string;
    args: string[];
    engine: string;
}

const binOf = (candidate: string): string | undefined => {
    for (const file of [candidate, path.join(candidate, 'dist', 'bin.js')]) {
        try {
            if (fs.statSync(file).isFile()) return file;
        } catch {
            /* not here */
        }
    }
    return undefined;
};

const SAFE_RANGE = /^[A-Za-z0-9^~<>=*|. +-]{1,40}$/;

/**
 * The version range of the engine the theme asks for: `engine` in its theme.json, else the `@qodalis/site-engine` entry of its
 * package.json (dependencies, devDependencies, peerDependencies), else the range qd's scaffold writes. A range that is not plain
 * semver characters is ignored.
 */
export function engineRangeOf(dir: string): string {
    const read = (file: string): Record<string, unknown> => {
        try {
            const parsed = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf-8')) as unknown;
            return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
        } catch {
            return {};
        }
    };
    const usable = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '' && !v.trim().startsWith('-') && SAFE_RANGE.test(v.trim());
    const fromTheme = read('theme.json').engine;
    if (usable(fromTheme)) return fromTheme.trim();
    const pkg = read('package.json');
    for (const field of ['devDependencies', 'dependencies', 'peerDependencies']) {
        const block = pkg[field];
        const v = block && typeof block === 'object' ? (block as Record<string, unknown>)[ENGINE_PACKAGE] : undefined;
        if (usable(v)) return v.trim();
    }
    return ENGINE_RANGE;
}

/** The engine to run: `QD_SITE_ENGINE`, else the package in the folder's (or a parent's) node_modules, else `npx` with the range the theme asks for (`engineRangeOf`); the range that ran is in `engine`. */
export function resolveEngine(ctx: Context, dir: string): Runner {
    const fromEnv = ctx.env[ENGINE_ENV]?.trim();
    if (fromEnv) {
        const bin = binOf(path.resolve(ctx.cwd, fromEnv));
        if (!bin) throw new QdError('EENGINE', `${ENGINE_ENV}=${fromEnv} is not a site engine (no dist/bin.js there)`, { hint: `Point it at a checkout of ${ENGINE_PACKAGE} that is built, or unset it` });
        return { command: 'node', args: [bin], engine: `${ENGINE_ENV} (${bin})` };
    }
    for (let at = path.resolve(dir); ; at = path.dirname(at)) {
        const bin = binOf(path.join(at, 'node_modules', ...ENGINE_PACKAGE.split('/')));
        if (bin) return { command: 'node', args: [bin], engine: `${path.relative(ctx.cwd, bin) || bin}` };
        if (path.dirname(at) === at) break;
    }
    // no local engine: the version the theme asks for, never whatever is latest on npm
    const spec = `${ENGINE_PACKAGE}@${engineRangeOf(dir)}`;
    return { command: 'npx', args: ['--yes', spec], engine: `npx ${spec}` };
}

const ISSUE = /^(error|warning) (\S+?)(?::(\d+))?(?: \[(.+?)\])? ([A-Za-z0-9_.-]+): (.*)$/;
const SUMMARY = /(\d+ errors?, \d+ warnings?|, \d+ warnings?, no errors)$/;

/** Reads the engine's lines (`error blocks/x.html:2 [field] code: message`). */
export function parseEngineOutput(text: string): { issues: ThemeIssue[]; summary: string } {
    const issues: ThemeIssue[] = [];
    let summary = '';
    for (const raw of text.split(/\r?\n/)) {
        const line = raw.trim();
        const m = ISSUE.exec(line);
        if (m) {
            issues.push({ level: m[1] as 'error' | 'warning', file: m[2], ...(m[3] ? { line: Number(m[3]) } : {}), ...(m[4] ? { field: m[4] } : {}), code: m[5], message: m[6] });
        } else if (SUMMARY.test(line)) {
            summary = line;
        }
    }
    return { issues, summary };
}

/** `blocks/x.html:2 [field]` as the engine prints it. */
export const where = (issue: ThemeIssue): string => `${issue.file}${issue.line ? `:${issue.line}` : ''}${issue.field ? ` [${issue.field}]` : ''}`;

/**
 * Runs the engine's `theme check` on a folder. Throws EENGINE when the engine cannot run or says something qd cannot read;
 * errors in the theme are a result (`ok: false`), not an exception.
 */
export async function runThemeCheck(ctx: Context, dir: string, engineDir: string = dir): Promise<ThemeCheck> {
    // engineDir: where the engine is looked up (the theme's own folder, when `dir` is a copy of its packed files)
    const runner = resolveEngine(ctx, engineDir);
    const result = await ctx.deps.spawn(runner.command, [...runner.args, 'theme', 'check', dir], { cwd: dir, timeoutMs: 120_000 });
    const text = `${result.stdout}\n${result.stderr}`;
    const { issues, summary } = parseEngineOutput(text);
    // the engine ends every run with a summary line; without one it did not get to check the theme (npx offline, wrong version, a crash)
    if (!summary && !/^error \(package\)/m.test(text)) {
        const tail = text.trim().split('\n').slice(-6).join('\n');
        throw new QdError('EENGINE', `the site engine could not check the theme (${runner.engine}, exit ${result.code})${tail ? `:\n${tail}` : ''}`, {
            hint: `Install it in the theme folder: npm install --save-dev ${ENGINE_PACKAGE}`,
        });
    }
    const packageLevel = /^error \(package\) (\S+?): (.*)$/m.exec(text);
    if (packageLevel && !issues.some((i) => i.level === 'error')) issues.push({ level: 'error', file: '(package)', code: packageLevel[1], message: packageLevel[2] });
    const errors = issues.filter((i) => i.level === 'error').length;
    const warnings = issues.filter((i) => i.level === 'warning').length;
    return { ok: result.code === 0 && errors === 0, issues, errors, warnings, summary: summary || `${errors} errors, ${warnings} warnings`, engine: runner.engine };
}

/** Is `<dir>/package.json` a site theme (`qodalis.kind` or the keyword)? */
export function isSiteThemeManifest(manifest: Record<string, unknown>): boolean {
    const block = manifest.qodalis;
    if (block && typeof block === 'object' && (block as Record<string, unknown>).kind === 'site-theme') return true;
    return Array.isArray(manifest.keywords) && manifest.keywords.includes('qodalis-site-theme');
}
