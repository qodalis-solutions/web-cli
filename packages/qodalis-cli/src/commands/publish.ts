import * as path from 'path';
import { assertSafeNpmArg } from '../args';
import { CommandSpec } from '../command';
import type { Context } from '../context';
import { QdError } from '../errors';
import { hostOf } from '../format';
import { claimPackage, sameCode, writeClaimCode } from '../publish/claim';
import { ManifestReport, Problem, checkPackageDir, claimSnippet, errorsOf, readPackageJson, warningsOf } from '../publish/manifest';
import { MeAnswer, StoreClient, SubmitAnswer } from '../store/client';
import { ownerKeyOf } from '../store/names';
import { enforceTheme, gateTheme } from '../site-theme/gate';
import { packAndGateTheme } from '../site-theme/pack';

/** Prints the warnings (stderr) and throws EMANIFEST listing every error. */
export function enforceManifest(ctx: Context, report: ManifestReport): void {
    for (const problem of warningsOf(report)) ctx.warn(`${problem.field}: ${problem.message}`);
    const errors = errorsOf(report);
    if (errors.length) throw manifestError(ctx, errors);
}

function manifestError(ctx: Context, errors: Problem[]): QdError {
    const list = errors.map((problem) => `  - ${problem.field}: ${problem.message}`).join('\n');
    return new QdError('EMANIFEST', `package.json has ${errors.length} ${errors.length === 1 ? 'problem' : 'problems'}:\n${list}`, {
        hint: `Fix package.json, then run: ${ctx.prog} publish --dry-run`,
    });
}

/** Reads and checks `<dir>/package.json`; throws EMANIFEST when it cannot be read. */
export function loadPackage(ctx: Context, dir: string): { manifest: Record<string, unknown>; report: ManifestReport } {
    const read = readPackageJson(dir);
    if ('error' in read) throw new QdError('EMANIFEST', read.error, { hint: `Run it in the plugin's folder, or pass the folder: ${ctx.prog} publish <dir>` });
    return { manifest: read.manifest, report: checkPackageDir(read.manifest, dir) };
}

type CodeState = 'ok' | 'missing' | 'different';

type ClaimState =
    | { state: 'claimed'; me: MeAnswer }
    | { state: 'unclaimed'; me: MeAnswer; code: CodeState }
    | { state: 'unknown'; reason: string };

/** Asks the store who we are and whether the package's owner key is claimed. Never throws when `lenient`. */
async function claimState(ctx: Context, client: StoreClient, report: ManifestReport, lenient: boolean): Promise<ClaimState> {
    if (!ctx.getToken()) {
        if (lenient) return { state: 'unknown', reason: 'not signed in' };
        ctx.requireToken();
    }
    let me: MeAnswer;
    try {
        me = await client.me();
    } catch (error) {
        if (lenient) return { state: 'unknown', reason: error instanceof QdError ? error.message : String(error) };
        throw error;
    }
    const ownerKey = ownerKeyOf(report.name ?? '');
    if (me.claims.some((claim) => claim.ownerKey === ownerKey)) return { state: 'claimed', me };
    const code: CodeState = report.claimCode === undefined ? 'missing' : sameCode(report.claimCode, me.claimCode) ? 'ok' : 'different';
    return { state: 'unclaimed', me, code };
}

function codeWhat(code: CodeState): string {
    return code === 'missing' ? 'has no qodalis.publisher claim code' : 'has a qodalis.publisher that is not your account\'s claim code';
}

/**
 * Makes package.json carry the account's claim code before publishing. Writes it after a "y" (interactive) or with --yes;
 * otherwise fails with exactly what to add. Returns whether the file was written.
 */
async function ensureClaimCode(ctx: Context, dir: string, report: ManifestReport, claim: Extract<ClaimState, { state: 'unclaimed' }>, skipNpm: boolean): Promise<boolean> {
    if (claim.code === 'ok') return false;
    const code = claim.me.claimCode;
    const ownerKey = ownerKeyOf(report.name ?? '');
    const add = `${claimSnippet(code)} in package.json`;
    if (skipNpm) {
        throw new QdError('ECLAIM', `${ownerKey} is not claimed and package.json ${codeWhat(claim.code)}`, {
            hint: `--skip-npm does not touch package.json. Add ${add}, publish a version with it (${ctx.prog} publish), then claim: ${ctx.prog} owner claim ${report.name}`,
        });
    }
    if (!ctx.yes) {
        if (!ctx.interactive) {
            throw new QdError('ECLAIM', `${ownerKey} is not claimed and package.json ${codeWhat(claim.code)}`, {
                hint: `Add ${add}, or run: ${ctx.prog} publish --yes to add it`,
            });
        }
        const answer = await ctx.deps.prompt.confirm({ message: `Add qodalis.publisher ${code} to package.json?`, default: false });
        if (!answer) {
            throw new QdError('ECLAIM', `${ownerKey} is not claimed and package.json was left without your claim code`, {
                hint: `Add ${add}, then run: ${ctx.prog} publish`,
            });
        }
    }
    writeClaimCode(dir, code);
    ctx.info(`added qodalis.publisher to package.json`);
    return true;
}

/** For a server plugin: says that only the npm package is published here, and which PyPI/NuGet packages the store will look for. */
export function platformNotes(manifest: Record<string, unknown>, report: ManifestReport): string[] {
    if (report.kind !== 'server') return [];
    const block = manifest.qodalis && typeof manifest.qodalis === 'object' ? (manifest.qodalis as Record<string, unknown>) : {};
    const platforms = block.platforms && typeof block.platforms === 'object' && !Array.isArray(block.platforms) ? (block.platforms as Record<string, unknown>) : {};
    const names = Object.entries(platforms).filter(([, value]) => typeof value === 'string');
    const lines = ['Server plugin: this publishes the npm package (the node platform); the store lists the plugin through it.'];
    if (names.length === 0) lines.push('No other platforms declared (qodalis.platforms): the plugin is listed for Node.js only.');
    else {
        lines.push(`PyPI and NuGet packages are published with their own tools (python -m build + twine upload, dotnet pack + dotnet nuget push), not by qd; the store finds them through qodalis.platforms: ${names.map(([k, v]) => `${k}=${String(v)}`).join(', ')}.`);
    }
    return lines;
}

/** `npm pack --dry-run --json`: the files npm would publish; undefined when npm cannot say. */
async function packFiles(ctx: Context, dir: string): Promise<string[] | undefined> {
    const result = await ctx.deps.spawn('npm', ['pack', '--dry-run', '--json'], { cwd: dir });
    if (result.code !== 0) return undefined;
    try {
        const parsed = JSON.parse(result.stdout);
        const files = Array.isArray(parsed) ? parsed[0]?.files : undefined;
        return Array.isArray(files) ? files.map((f: { path: string }) => f.path).filter((p) => typeof p === 'string') : undefined;
    } catch {
        return undefined;
    }
}

function submitLine(ctx: Context, answer: SubmitAnswer): string {
    const verdict = answer.review === 'listed' ? 'listed' : 'pending review';
    return `submitted to ${hostOf(ctx.registry)}: ${answer.status === 'known' ? `${verdict} (already known, a new version is being indexed)` : verdict}`;
}

export const publishCommand: CommandSpec = {
    name: 'publish',
    group: 'Publish',
    summary: 'Publish the plugin to npm and submit it to the store',
    usage: 'publish [dir] [--dry-run] [--skip-npm] [--yes] [--tag <t>] [--access <a>] [--otp <code>]',
    description:
        'Checks package.json (keywords, qodalis block, built bundle; for a Console page the dist/extension.js and its qodalis block, for a server plugin the runtime entry, platforms and dependencies), runs "npm publish", then submits the package to the plugin store and\n' +
        'prints the review status and the plugin\'s page. The store only accepts a package whose scope (or name) you have claimed. The first\n' +
        'time, publish does that too, in one step: it adds your claim code to package.json ("qodalis.publisher"; asks first, or --yes), runs\n' +
        'npm publish, claims the scope or name (the store reads the code from the published version), then submits.\n' +
        'Web plugins, Console pages (--kind console) and server plugins (--kind server) are all npm packages published this way. A server plugin\'s Python and .NET packages are not: publish them with twine and dotnet nuget push; the store finds them through qodalis.platforms.',
    flags: [
        { name: 'dry-run', type: 'boolean', description: 'Run the checks and print what would happen; publish nothing' },
        { name: 'skip-npm', type: 'boolean', description: 'Do not run npm publish (the version is already on npm); only claim (if needed) and submit to the store' },
        { name: 'tag', type: 'string', valueName: 'tag', description: "npm dist-tag to publish under (npm publish --tag). The store claims from npm's `latest` tag, so a package published only under another tag cannot prove a claim" },
        { name: 'access', type: 'string', valueName: 'access', description: 'npm access level (default public)', choices: ['public', 'restricted'], default: 'public' },
        { name: 'otp', type: 'string', valueName: 'code', description: 'npm one-time password (npm publish --otp)' },
    ],
    args: [{ name: 'dir', description: 'The plugin\'s folder (default: the current folder)' }],
    examples: ['{prog} publish --dry-run', '{prog} publish', '{prog} publish --yes', '{prog} publish --skip-npm'],
    npmEquivalent: 'npm publish',
    docs: 'qd/publish',
    async run(ctx, { args, flags }) {
        const dir = path.resolve(ctx.cwd, args[0] ?? '.');
        const dryRun = flags['dry-run'] === true;
        const skipNpm = flags['skip-npm'] === true;
        if (typeof flags.tag === 'string') assertSafeNpmArg('tag', flags.tag); // before anything is written or published
        if (typeof flags.otp === 'string') assertSafeNpmArg('otp', flags.otp);
        const { manifest, report } = loadPackage(ctx, dir);
        const notes = platformNotes(manifest, report);
        const label = `${report.name ?? '?'}@${report.version ?? '?'}`;
        const client = new StoreClient(ctx);
        const page = `${ctx.registry}/plugins/${report.name}`;

        if (dryRun) {
            if (!ctx.json && errorsOf(report).length) throw manifestError(ctx, errorsOf(report)); // errors end as "qd error EMANIFEST"; with --json they stay in the document
            if (report.kind === 'site-theme') report.problems.push(...(await gateTheme(ctx, manifest, dir)).problems);
            return dryRunReport(ctx, client, report, dir, label, skipNpm, notes);
        }

        enforceManifest(ctx, report);
        if (report.kind === 'site-theme') enforceTheme(ctx, await gateTheme(ctx, manifest, dir)); // before anything is claimed or published
        for (const note of notes) ctx.info(note);
        const claim = await claimState(ctx, client, report, false);
        const ownerKey = ownerKeyOf(report.name ?? '');
        let claimWritten = false;
        if (claim.state === 'unclaimed') claimWritten = await ensureClaimCode(ctx, dir, report, claim, skipNpm);

        let npmPublished = false;
        if (!skipNpm) {
            // A theme is packed first (npm runs prepack/prepare then), the packed files are checked again and that same tarball is published:
            // what is checked is what is published, whatever a lifecycle script did to the folder.
            const packed = report.kind === 'site-theme' ? await packAndGateTheme(ctx, dir, { name: report.name, version: report.version }) : undefined;
            let result: Awaited<ReturnType<typeof ctx.deps.spawn>>;
            try {
                if (packed) enforceTheme(ctx, packed.gate, { warnings: false }); // the folder's warnings were printed already
                const npmArgs = ['publish', ...(packed ? [packed.tarball] : []), '--access', typeof flags.access === 'string' ? flags.access : 'public'];
                if (typeof flags.tag === 'string') npmArgs.push('--tag', assertSafeNpmArg('tag', flags.tag));
                if (typeof flags.otp === 'string') npmArgs.push('--otp', assertSafeNpmArg('otp', flags.otp));
                result = await ctx.deps.spawn('npm', npmArgs, { cwd: dir, inherit: !ctx.json });
            } finally {
                packed?.cleanup();
            }
            if (result.code !== 0) {
                const tail = ctx.json ? result.stderr.trim().split('\n').slice(-5).join('\n') : '';
                throw new QdError('ENPM', result.code === 127 ? 'npm was not found' : `npm publish failed (exit ${result.code})${tail ? `:\n${tail}` : ''}`, {
                    hint: result.code === 127 ? 'Install Node.js with npm, then retry' : `See npm's output above. If this version is already on npm, run: ${ctx.prog} publish --skip-npm`,
                });
            }
            npmPublished = true;
            ctx.out(`+ ${label}`);
        }

        let claimed: boolean | 'already' = 'already';
        let answer: SubmitAnswer;
        try {
            if (claim.state === 'unclaimed') {
                const made = await claimPackage(ctx, client, report.name as string, { afterPublish: npmPublished, me: claim.me });
                ctx.out(`claimed ${ownerKey} (proven by ${made.package}@${made.version})`);
                claimed = true;
            }
            answer = await client.submit(report.name as string);
        } catch (error) {
            // npm already has the version, so a rerun of "publish" would fail at npm: say how to go on.
            if (npmPublished && error instanceof QdError) {
                const next = `The version is already on npm; run: ${ctx.prog} publish --skip-npm`;
                throw new QdError(error.code, error.message, {
                    hint: error.hint?.includes('--skip-npm') ? error.hint : `${error.hint ?? ''} ${next}`.trim(),
                    storeCode: error.storeCode,
                });
            }
            throw error;
        }

        ctx.emit(
            { name: report.name, version: report.version, kind: report.kind, npmPublished, claimed, claimWritten, status: answer.status, review: answer.review, page },
            [submitLine(ctx, answer), page, ...(answer.review === 'pending' ? [`Check the review with: ${ctx.prog} ls`] : [])],
        );
        return 0;
    },
};

async function dryRunReport(ctx: Context, client: StoreClient, report: ManifestReport, dir: string, label: string, skipNpm: boolean, notes: string[] = []): Promise<number> {
    const errors = errorsOf(report);
    const claim = await claimState(ctx, client, report, true);
    const problems = [...report.problems];
    const ownerKey = ownerKeyOf(report.name ?? '');
    const unclaimed = claim.state === 'unclaimed' ? claim : undefined;
    const wouldAddPublisher = unclaimed !== undefined && unclaimed.code !== 'ok' && !skipNpm;
    const wouldClaim = unclaimed !== undefined;
    if (unclaimed && unclaimed.code !== 'ok' && skipNpm) {
        problems.push({
            level: 'warn',
            code: 'EMANIFEST',
            field: 'qodalis.publisher',
            message: `${ownerKey} is not claimed and package.json ${codeWhat(unclaimed.code)}: --skip-npm would fail (add ${claimSnippet(unclaimed.me.claimCode)} and publish a version first)`,
        });
    }
    const files = skipNpm ? undefined : await packFiles(ctx, dir);
    if (!skipNpm && !files) problems.push({ level: 'warn', code: 'EMANIFEST', field: 'npm pack', message: 'could not list the files npm would publish (is npm installed?)' });

    const doc = {
        name: report.name,
        version: report.version,
        kind: report.kind,
        ok: errors.length === 0,
        problems,
        ...(notes.length ? { notes } : {}),
        ...(files ? { files } : {}),
        claim: claim.state === 'unknown' ? { state: 'unknown', reason: claim.reason } : { state: claim.state, account: claim.me.user.name },
        claimed: claim.state === 'claimed' ? 'already' : false,
        claimWritten: false,
        wouldAddPublisher,
        wouldClaim,
        dryRun: true,
    };
    const human: string[] = [`Checking ${label} (${report.kind === 'site-theme' ? 'site theme' : `${report.kind} plugin`})`];
    for (const problem of problems) human.push(`  ${problem.level === 'error' ? ctx.c.red('error') : ctx.c.yellow('warn ')} ${problem.field}: ${problem.message}`);
    if (problems.length === 0) human.push('  ok: no problems found');
    if (report.entry && report.kind !== 'web') human.push(`  ${report.kind === 'console' ? 'extension' : 'runtime entry'}: ${report.entry}`);
    for (const note of notes) human.push(`  ${note}`);
    if (files) human.push('', `npm would publish ${files.length} files:`, ...files.slice(0, 30).map((f) => `  ${f}`), ...(files.length > 30 ? [`  ... and ${files.length - 30} more`] : []));
    if (errors.length === 0) {
        human.push('');
        if (unclaimed && wouldAddPublisher) human.push(`Would add qodalis.publisher ${unclaimed.me.claimCode} to package.json (asks first, or with --yes)`);
        human.push(`Would run: npm publish --access public${skipNpm ? ' (skipped: --skip-npm)' : ''}`);
        if (wouldClaim) human.push(`Would claim ${ownerKey} (proven by the published ${report.name})`);
        human.push(`Would submit ${report.name} to ${hostOf(ctx.registry)}`, `+ ${label} (dry run)`);
    } else {
        human.push('', `${errors.length} ${errors.length === 1 ? 'error' : 'errors'}: nothing would be published`);
    }
    ctx.emit(doc, human);
    return errors.length === 0 ? 0 : 1;
}
