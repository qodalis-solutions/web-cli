import * as path from 'path';
import { CommandSpec } from '../command';
import type { Context } from '../context';
import { QdError } from '../errors';
import { NODE_MINIMUM, nodeSupported } from '../node-guard';
import { checkPackageDir, errorsOf, readPackageJson, warningsOf } from '../publish/manifest';
import { MeAnswer, StoreClient } from '../store/client';
import { ownerKeyOf } from '../store/names';
import { ThemeCheck, where } from '../site-theme/engine';
import { gateTheme } from '../site-theme/gate';

type Status = 'ok' | 'warn' | 'fail';
interface Check {
    name: string;
    status: Status;
    detail: string;
}

export const doctorCommand: CommandSpec = {
    name: 'doctor',
    group: 'Tools',
    summary: 'Check Node, npm, the store and the package',
    usage: 'doctor',
    description:
        'Checks Node, npm and its sign-in, the store (reachable, signed in, where the token comes from) and, when the current folder has a\n' +
        'package.json, its manifest and whether its scope is claimed. Exits 1 when a check fails; warnings do not fail.',
    flags: [],
    examples: ['{prog} doctor', '{prog} doctor --json'],
    npmEquivalent: 'npm doctor',
    docs: 'qd/troubleshooting',
    async run(ctx) {
        const checks: Check[] = [];
        const add = (name: string, status: Status, detail: string) => checks.push({ name, status, detail });

        const nodeOk = nodeSupported(ctx.deps.nodeVersion);
        add('Node', nodeOk ? 'ok' : 'fail', `${ctx.deps.nodeVersion}${nodeOk ? '' : ` (qd needs >= ${NODE_MINIMUM})`}`);

        const npm = await ctx.deps.spawn('npm', ['--version']);
        if (npm.code !== 0) {
            add('npm', 'fail', 'npm was not found (publishing needs it)');
        } else {
            add('npm', 'ok', npm.stdout.trim() || 'installed');
            const who = await ctx.deps.spawn('npm', ['whoami']);
            if (who.code === 0 && who.stdout.trim()) add('npm sign-in', 'ok', who.stdout.trim());
            else add('npm sign-in', 'warn', 'not signed in to npm (run: npm login, or publish from CI with NPM_TOKEN)');
        }

        const client = new StoreClient(ctx);
        let reachable = false;
        try {
            const stats = await client.stats();
            reachable = true;
            add('Store', 'ok', `${ctx.registry} (${stats.plugins ?? '?'} plugins)`);
        } catch (error) {
            add('Store', 'fail', `${ctx.registry}: ${describe(error)}`);
        }

        const me = await storeSignIn(ctx, client, reachable, add);
        const dir = ctx.cwd;
        let theme: ThemeReport | undefined;
        const read = readPackageJson(dir);
        if ('manifest' in read) {
            const report = checkPackageDir(read.manifest, dir);
            const errors = errorsOf(report);
            const warns = warningsOf(report);
            const where = `${report.name ?? path.basename(dir)}@${report.version ?? '?'} (${report.kind})`;
            if (errors.length) add('Package', 'fail', `${where}: ${errors.map((p) => `${p.field}: ${p.message}`).join('; ')}`);
            else add('Package', warns.length ? 'warn' : 'ok', warns.length ? `${where}: ${warns.map((p) => `${p.field}: ${p.message}`).join('; ')}` : where);
            if (report.kind === 'site-theme') theme = await checkTheme(ctx, read.manifest, dir, add);
            if (me && report.name) {
                const ownerKey = ownerKeyOf(report.name);
                const claimed = me.claims.some((claim) => claim.ownerKey === ownerKey);
                if (claimed) add('Claim', 'ok', `${ownerKey} is claimed by ${me.user.name}`);
                else add('Claim', 'warn', `${ownerKey} is not claimed yet: ${ctx.prog} publish claims it (or run ${ctx.prog} owner claim ${report.name})`);
            }
        }

        const failed = checks.some((check) => check.status === 'fail');
        const mark = (status: Status) => (status === 'ok' ? ctx.c.green('ok  ') : status === 'warn' ? ctx.c.yellow('warn') : ctx.c.red('fail'));
        const width = Math.max(...checks.map((check) => check.name.length));
        const lines = checks.map((check) => `${mark(check.status)}  ${check.name.padEnd(width)}  ${check.detail}`);
        // the engine's errors and warnings, one per line with file and line, as the engine prints them
        for (const issue of theme?.issues ?? []) lines.push(`  ${issue.level === 'error' ? ctx.c.red('error  ') : ctx.c.yellow('warning')} ${where(issue)} ${issue.code}: ${issue.message}`);
        ctx.emit({ ok: !failed, checks, ...(theme ? { theme: { errors: theme.errors, warnings: theme.warnings, engine: theme.engine, issues: theme.issues } } : {}) }, lines);
        return failed ? 1 : 0;
    },
};

type ThemeReport = Pick<ThemeCheck, 'issues' | 'errors' | 'warnings' | 'engine'>;

/** In a site theme folder: the engine's theme check (errors fail, warnings warn) and the package's `files`. */
async function checkTheme(ctx: Context, manifest: Record<string, unknown>, dir: string, add: (name: string, status: Status, detail: string) => void): Promise<ThemeReport | undefined> {
    try {
        const { check, problems } = await gateTheme(ctx, manifest, dir);
        const fileErrors = problems.filter((p) => p.field === 'files');
        add('Theme', check.errors ? 'fail' : check.warnings ? 'warn' : 'ok', `${check.summary} (site engine: ${check.engine})`);
        if (fileErrors.length) add('Theme files', 'fail', fileErrors.map((p) => p.message).join('; '));
        return check;
    } catch (error) {
        add('Theme', 'fail', describe(error).split('\n')[0]);
        return undefined;
    }
}

const describe = (error: unknown) => (error instanceof QdError ? error.message : String(error));

/** The store sign-in and token source checks; returns the account when signed in. */
async function storeSignIn(ctx: Context, client: StoreClient, reachable: boolean, add: (name: string, status: Status, detail: string) => void): Promise<MeAnswer | undefined> {
    const resolved = ctx.getToken();
    const saved = ctx.config.loadToken(ctx.registry);
    if (!resolved) {
        add('Store sign-in', 'warn', `not signed in (run: ${ctx.prog} login)`);
        return undefined;
    }
    const source = resolved.source === 'flag' ? '--token' : resolved.source === 'env' ? 'QODALIS_TOKEN' : `saved in ${ctx.config.file}`;
    add('Token source', resolved.source === 'env' && saved ? 'warn' : 'ok', resolved.source === 'env' && saved ? 'QODALIS_TOKEN is set and wins over the saved token' : source);
    if (!reachable) {
        add('Store sign-in', 'warn', 'skipped: the store is not reachable');
        return undefined;
    }
    try {
        const me = await client.me();
        add('Store sign-in', 'ok', `${me.user.name}${me.claims.length ? `, ${me.claims.length} claimed` : ''}`);
        return me;
    } catch (error) {
        add('Store sign-in', error instanceof QdError && error.code === 'ENEEDAUTH' ? 'fail' : 'warn', describe(error));
        return undefined;
    }
}
