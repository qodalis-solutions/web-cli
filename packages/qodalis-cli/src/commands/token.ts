import { CommandSpec } from '../command';
import type { Context } from '../context';
import { QdError } from '../errors';

const OPEN: CommandSpec['flags'] = [{ name: 'open', type: 'boolean', description: 'Open the store\'s tokens page in the browser' }];

/**
 * The store lets only a browser sign-in create, list and revoke tokens (a token cannot manage tokens), so these commands
 * point to the site and print the exact way to use the result. They make no request.
 */
async function pointToSite(ctx: Context, action: string, flags: Record<string, string | boolean | undefined>, extra: Record<string, unknown>, human: string[]): Promise<void> {
    const url = `${ctx.registry}/account/tokens`;
    const reason = 'The store creates, lists and revokes API tokens only for a browser sign-in with GitHub; a token cannot manage tokens.';
    ctx.emit({ action: 'open-in-browser', url, reason, ...extra }, [reason, `Open ${url} (signed in with GitHub) to ${action}.`, '', ...human]);
    if (flags.open === true) {
        try {
            await ctx.deps.openBrowser(url);
            ctx.notice(`opened ${url}`);
        } catch {
            ctx.warn(`could not open the browser; visit ${url}`);
        }
    }
}

const ciLines = (prog: string) => [
    'Using the token in CI:',
    '  QODALIS_TOKEN=<token> ' + prog + ' publish          (any shell)',
    '  GitHub: add it as the repository secret QODALIS_TOKEN; "' + prog + ' ci github" writes the workflow that uses it',
];

const create: CommandSpec = {
    name: 'create',
    group: 'Account',
    summary: 'Create a token for CI (on the store\'s site)',
    usage: 'create [--name <name>] [--expires <days>] [--open]',
    description:
        'Tokens are created on the store\'s site, signed in with GitHub; the secret is shown once there. This command prints where to go and how to\n' +
        'use the token. --name and --expires are only shown in the instructions: you set them on the page (the page does not read them from the link).',
    flags: [
        ...OPEN,
        { name: 'name', type: 'string', valueName: 'name', description: 'The label to type on the page (1-64 characters: letters, digits, . _ - space)' },
        { name: 'expires', type: 'string', valueName: 'days', description: 'The expiry to choose on the page (1-365 days; the page defaults to 90)' },
    ],
    examples: ['{prog} token create --name github-actions --open', '{prog} token create --name ci --expires 90 --json'],
    npmEquivalent: 'npm token create',
    docs: 'qd/tokens',
    async run(ctx, { flags }) {
        const name = typeof flags.name === 'string' ? flags.name : undefined;
        if (name !== undefined && !/^[A-Za-z0-9._ -]{1,64}$/.test(name)) {
            throw new QdError('EUSAGE', 'a token name is 1 to 64 characters of letters, digits, ".", "_", "-" and spaces', { hint: `Run: ${ctx.prog} help token create` });
        }
        const expires = typeof flags.expires === 'string' ? flags.expires : undefined;
        if (expires !== undefined && !(/^\d+$/.test(expires) && Number(expires) >= 1 && Number(expires) <= 365)) {
            throw new QdError('EUSAGE', '--expires is a number of days from 1 to 365', { hint: `Run: ${ctx.prog} help token create` });
        }
        const form = [name ? `name: ${name}` : undefined, expires ? `expires: ${expires} days` : undefined].filter(Boolean);
        await pointToSite(
            ctx,
            'create a token',
            flags,
            { ...(name ? { name } : {}), ...(expires ? { expiresInDays: Number(expires) } : {}) },
            [...(form.length ? [`On the page, enter ${form.join(', ')}.`, ''] : []), ...ciLines(ctx.prog)],
        );
    },
};

const ls: CommandSpec = {
    name: 'ls',
    aliases: ['list'],
    group: 'Account',
    summary: 'List your API tokens (on the store\'s site)',
    usage: 'ls [--open]',
    description: 'Your tokens (name, last use, expiry) are listed on the store\'s site; secrets are never shown again.',
    flags: OPEN,
    examples: ['{prog} token ls --open', '{prog} token ls --json'],
    npmEquivalent: 'npm token list',
    docs: 'qd/tokens',
    async run(ctx, { flags }) {
        await pointToSite(ctx, 'see your tokens', flags, {}, []);
    },
};

const revoke: CommandSpec = {
    name: 'revoke',
    group: 'Account',
    summary: 'Revoke an API token (on the store\'s site)',
    usage: 'revoke <id> [--open]',
    description: 'Revoking is done on the store\'s tokens page; anything still using the token then gets ENEEDAUTH.',
    flags: OPEN,
    args: [{ name: 'id', required: true, description: 'Token id (or name) from the tokens page' }],
    examples: ['{prog} token revoke 42 --open', '{prog} token revoke ci-token --json'],
    npmEquivalent: 'npm token revoke <id>',
    docs: 'qd/tokens',
    async run(ctx, { args, flags }) {
        await pointToSite(ctx, `revoke ${args[0]}`, flags, { id: args[0] }, []);
    },
};

export const tokenCommand: CommandSpec = {
    name: 'token',
    group: 'Account',
    summary: 'Create, list and revoke API tokens (on the store\'s site)',
    usage: 'token <create|ls|revoke>',
    description:
        'API tokens let CI publish without a browser sign-in: store one as the secret QODALIS_TOKEN. They are managed on the store\'s site,\n' +
        'signed in with GitHub; these commands print where to go (--open opens it) and how to use the token.',
    flags: [],
    examples: ['{prog} token create --name github-actions --open', '{prog} token ls'],
    npmEquivalent: 'npm token',
    docs: 'qd/tokens',
    subcommands: [create, ls, revoke],
    async run(ctx) {
        throw new QdError('EUSAGE', 'token needs a subcommand: create, ls or revoke', { hint: `Run: ${ctx.prog} help token` });
    },
};
