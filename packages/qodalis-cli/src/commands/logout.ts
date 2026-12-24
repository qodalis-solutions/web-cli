import { CommandSpec } from '../command';

export const logoutCommand: CommandSpec = {
    name: 'logout',
    group: 'Account',
    summary: 'Forget the saved token',
    usage: 'logout',
    description:
        'Removes the token saved for the registry from ~/.qodalisrc. The token itself stays valid on the store until it expires\n' +
        'or you revoke it on the store\'s site (Account > Tokens): the command-line tool cannot revoke it.',
    flags: [],
    examples: ['{prog} logout', '{prog} logout --registry https://plugins.example.com'],
    npmEquivalent: 'npm logout',
    docs: 'qd/quick-start',
    async run(ctx) {
        const removed = ctx.config.removeToken(ctx.registry);
        const envSet = Boolean(ctx.env.QODALIS_TOKEN);
        if (removed) {
            ctx.emit({ registry: ctx.registry, loggedOut: true }, [
                `Logged out of ${ctx.registry}.`,
                `The token stays valid until it expires or you revoke it at ${ctx.registry}/account/tokens.`,
            ]);
        } else {
            ctx.emit({ registry: ctx.registry, loggedOut: false }, 'Not signed in.');
        }
        if (envSet) ctx.warn('QODALIS_TOKEN is set in the environment and still applies; unset it to be signed out');
    },
};
