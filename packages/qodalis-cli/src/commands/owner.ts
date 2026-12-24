import { CommandSpec } from '../command';
import { QdError } from '../errors';
import { dateOf, renderTable } from '../format';
import { claimPackage } from '../publish/claim';
import { claimSnippet } from '../publish/manifest';
import { StoreClient } from '../store/client';
import { requirePackageName } from '../store/names';

/** Prints the account's claim code and the package.json line. */
async function showCode(ctx: Parameters<CommandSpec['run']>[0], open: boolean): Promise<void> {
    const { claimCode } = await new StoreClient(ctx).claims();
    const snippet = claimSnippet(claimCode);
    ctx.emit({ claimCode, snippet: { qodalis: { publisher: claimCode } } }, [
        `Your claim code: ${claimCode}`,
        `Add it to package.json (inside an existing "qodalis" block if there is one):`,
        `  ${snippet}`,
        '',
        `${ctx.prog} publish adds it for you and claims the package; ${ctx.prog} owner claim <package> claims one that already carries it.`,
    ]);
    if (open) await openPage(ctx, `${ctx.registry}/account`);
}

const claim: CommandSpec = {
    name: 'claim',
    group: 'Publish',
    summary: 'Claim a scope or package for your account',
    usage: 'claim [package]',
    description:
        'A claim links a scope (@acme) or an unscoped package to your account, so only you can submit it to the store.\n' +
        'The store proves it by reading the package\'s latest version on npm: it must carry your claim code in package.json\n' +
        '("qodalis": { "publisher": "<code>" }). Publish a version with the code, then run this; claiming again just refreshes the claim.\n' +
        'Without a package it prints your claim code and the line to add (same as "owner code"). "publish" does all of this in one step.',
    flags: [],
    args: [{ name: 'package', description: 'npm package name, e.g. @acme/cli-kanban (omit to print your claim code)' }],
    examples: ['{prog} owner claim @acme/cli-kanban', '{prog} owner claim cli-kanban --json', '{prog} owner claim'],
    npmEquivalent: 'npm owner add',
    docs: 'qd/claiming',
    async run(ctx, { args }) {
        if (args[0] === undefined) return showCode(ctx, false);
        const pkg = requirePackageName(ctx.prog, args[0]);
        const claimed = await claimPackage(ctx, new StoreClient(ctx), pkg, { afterPublish: false });
        ctx.emit({ claim: claimed }, `Claimed. ${claimed.ownerKey} is yours, proven by ${claimed.package}@${claimed.version}`);
    },
};

const code: CommandSpec = {
    name: 'code',
    group: 'Publish',
    summary: 'Show your claim code and the package.json line',
    usage: 'code [--open]',
    description: 'Prints the account\'s claim code and the exact "qodalis": { "publisher": "<code>" } line that proves you own a package.',
    flags: [{ name: 'open', type: 'boolean', description: 'Open the store\'s account page in the browser' }],
    examples: ['{prog} owner code', '{prog} owner code --json'],
    npmEquivalent: 'npm owner ls',
    docs: 'qd/claiming',
    async run(ctx, { flags }) {
        await showCode(ctx, flags.open === true);
    },
};

async function openPage(ctx: Parameters<CommandSpec['run']>[0], url: string): Promise<void> {
    try {
        await ctx.deps.openBrowser(url);
        ctx.notice(`opened ${url}`);
    } catch {
        ctx.warn(`could not open the browser; visit ${url}`);
    }
}

const ls: CommandSpec = {
    name: 'ls',
    group: 'Publish',
    summary: 'List the owner keys you have claimed',
    usage: 'ls',
    description: 'Lists what your account has claimed: owner key (scope or package), the package that carried the claim code, its version and the date.',
    flags: [],
    examples: ['{prog} owner ls', '{prog} owner ls --json'],
    npmEquivalent: 'npm owner ls',
    docs: 'qd/claiming',
    async run(ctx) {
        const { claims } = await new StoreClient(ctx).claims();
        if (claims.length === 0) {
            ctx.emit(claims, `No claims yet. Claim a package: ${ctx.prog} owner claim <package>, or just ${ctx.prog} publish`);
            return;
        }
        ctx.emit(
            claims,
            renderTable(
                [{ header: 'OWNER KEY' }, { header: 'PACKAGE' }, { header: 'VERSION' }, { header: 'SINCE' }],
                claims.map((c) => [c.ownerKey, c.package, c.version, dateOf(c.claimedAt)]),
                ctx.c.dim,
            ),
        );
    },
};

export const ownerCommand: CommandSpec = {
    name: 'owner',
    group: 'Publish',
    summary: 'Claim packages, show your claim code, list your claims',
    usage: 'owner <claim|code|ls>',
    description: 'Links npm packages to your store account so only you can submit them to the store. Releasing a claim is done on the store\'s account page.',
    flags: [],
    examples: ['{prog} owner claim @acme/cli-kanban', '{prog} owner code', '{prog} owner ls'],
    npmEquivalent: 'npm owner',
    docs: 'qd/claiming',
    subcommands: [claim, code, ls],
    async run(ctx) {
        throw new QdError('EUSAGE', 'owner needs a subcommand: claim, code or ls', { hint: `Run: ${ctx.prog} help owner` });
    },
};
