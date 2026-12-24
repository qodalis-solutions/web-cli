import { CommandSpec } from '../command';
import { StoreClient } from '../store/client';

export const whoamiCommand: CommandSpec = {
    name: 'whoami',
    group: 'Account',
    summary: 'Show the signed-in account',
    usage: 'whoami',
    description: 'Asks the store which account the current token belongs to and how many owner keys (scopes or packages) it has claimed.',
    flags: [],
    examples: ['{prog} whoami', '{prog} whoami --json'],
    npmEquivalent: 'npm whoami',
    docs: 'qd/quick-start',
    async run(ctx) {
        const me = await new StoreClient(ctx).me();
        const name = me.user.displayName ? `${me.user.name} (${me.user.displayName})` : me.user.name;
        const claims = me.claims.length ? ` (${me.claims.map((claim) => claim.ownerKey).join(', ')})` : '';
        ctx.emit(me, [`${name} on ${ctx.registry}`, `claims: ${me.claims.length}${claims}`]);
    },
};
