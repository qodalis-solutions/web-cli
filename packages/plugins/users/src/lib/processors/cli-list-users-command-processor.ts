import { CliProcessCommand, ICliExecutionContext } from '@qodalis/cli-core';
import { firstValueFrom } from 'rxjs';
import { CliUsersCommand, formatTime, usersServices, USERS_METADATA } from './base';
import { CliProcessorMetadata } from '@qodalis/cli-core';

export class CliListUsersCommandProcessor extends CliUsersCommand {
    override command = 'listusers';
    override aliases = ['users'];
    override description = 'List users';
    override metadata: CliProcessorMetadata = { ...USERS_METADATA, requiredPermissions: ['users:read'] };
    override parameters = [
        { name: 'query', aliases: ['q'], description: 'Filter by name or email', type: 'string' as const, required: false },
        { name: 'skip', description: 'Skip N users', type: 'number' as const, required: false },
        { name: 'take', description: 'Show at most N users', type: 'number' as const, required: false },
    ];
    protected override usage: Array<[string, string]> = [
        ['listusers', 'All users'],
        ['listusers --query=jo --skip=0 --take=10', 'Filter and page'],
    ];

    override async processCommand(command: CliProcessCommand, context: ICliExecutionContext): Promise<void> {
        const { users } = usersServices(context);
        const a = command.args;
        const list = await firstValueFrom(
            users.getUsers({
                query: a['query'] ?? a['q'],
                skip: a['skip'] !== undefined ? Number(a['skip']) : undefined,
                take: a['take'] !== undefined ? Number(a['take']) : undefined,
            }),
        );
        if (!list.length) {
            context.writer.writeInfo('No users found');
            return;
        }
        // The FULL NAME column only appears when some user has one.
        const withFullName = list.some((u) => u.data?.['fullName']);
        await context.view.table(
            [
                'Name',
                ...(withFullName ? [{ header: 'Full name', truncate: 'end' as const, optional: true }] : []),
                { header: 'Email', truncate: 'end' },
                { header: 'Groups', truncate: 'end' },
                'Status',
                { header: 'Last login', optional: true },
            ],
            list.map((u) => [
                u.name,
                ...(withFullName ? [String(u.data?.['fullName'] ?? '-')] : []),
                u.email,
                u.groups.join(',') || '-',
                u.disabled ? { text: 'disabled', status: 'off' as const } : { text: 'active', status: 'success' as const },
                formatTime(u.lastLoginAt),
            ]),
        );
    }
}
