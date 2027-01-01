import { CliFormField, CliProcessCommand, ICliExecutionContext } from '@qodalis/cli-core';
import { firstValueFrom } from 'rxjs';
import { CliUsersCommand, MAX_PROMPT_ATTEMPTS, listArg, readNewPassword, readValidated, usersServices, words, USERS_METADATA } from './base';
import { CliProcessorMetadata } from '@qodalis/cli-core';
import { EMAIL_PATTERN, NAME_PATTERN } from '../backend/validation';

export class CliAddUserCommandProcessor extends CliUsersCommand {
    override command = 'adduser';
    override aliases = ['useradd'];
    override description = 'Create a user';
    override acceptsRawInput = true;
    override metadata: CliProcessorMetadata = { ...USERS_METADATA, requiredPermissions: ['users:create'] };
    override parameters = [
        {
            name: 'email', description: 'Email address (asked for when omitted)', type: 'string' as const, required: false,
            validator: (value: string) => (EMAIL_PATTERN.test(value) ? { valid: true } : { valid: false, message: 'Invalid email format' }),
        },
        { name: 'full-name', description: 'Full name (stored in the user data as fullName)', type: 'string' as const, required: false },
        { name: 'groups', description: 'Groups (roles), comma separated (default: users)', type: 'string' as const, required: false },
        { name: 'home', description: 'Home directory (default: /home/<name>)', type: 'string' as const, required: false },
        { name: 'disabled', description: 'Create the account disabled', type: 'boolean' as const, required: false },
        { name: 'no-password', description: 'Do not set a password now', type: 'boolean' as const, required: false },
    ];
    protected override usage: Array<[string, string]> = [
        ['adduser', 'Create a user step by step (name, email, full name, groups, home, status, password)'],
        ['adduser <name>', 'Same, with the name given'],
        ['adduser <name> --email=<email>', 'Non-interactive: only asks for the password'],
        ['  [--full-name="Jane Doe"] [--groups=dev,ops] [--home=/home/x]', 'Groups must exist; default group is "users"'],
        ['  [--disabled] [--no-password]', 'Create disabled / without a password'],
    ];

    override async processCommand(command: CliProcessCommand, context: ICliExecutionContext): Promise<void> {
        const { users, groups: groupsStore, auth } = usersServices(context);
        const a = command.args;
        // Without --email the command walks through every field, like Linux `adduser`.
        // With --email it stays scriptable: only the password is asked for.
        const interactive = !a['email'];

        // Taken names and emails are reported right away, before the remaining questions
        const taken = (what: string) => async (value: string): Promise<string | null> => {
            const user = await firstValueFrom(users.getUser(value)).catch(() => undefined);
            return user ? `${what} already exists: ${value}` : null;
        };
        const checkNewName = async (value: string) => checkName(value) ?? (await taken('user')(value));
        const checkNewEmail = async (value: string) => checkEmail(value) ?? (await taken('a user with email')(value));

        const given = words(command)[0];
        let name: string | undefined = given;
        let email: string | undefined = a['email'] || undefined;
        let fullName: string | undefined = a['full-name'] ? String(a['full-name']).trim() : undefined;
        let groups = listArg(a['groups']);
        let homeDir: string | undefined = a['home'] || undefined;
        let disabled = !!a['disabled'];

        if (given) {
            const nameError = await checkNewName(given);
            if (nameError) {
                context.writer.writeError(nameError);
                return;
            }
        }
        if (email) {
            // Taken emails fail at once: no question is asked about a command that cannot work
            if (!name) {
                name = await readValidated(context, 'Username: ', checkNewName, checkName) ?? undefined;
                if (!name) return;
            }
            const emailError = await taken('a user with email')(email);
            if (emailError) {
                context.writer.writeError(emailError);
                return;
            }
        }

        if (interactive) {
            // One form for every value the command line did not give
            const availableGroups = groups ? [] : await firstValueFrom(groupsStore.getGroups()).catch(() => []);
            let answers: Record<string, unknown> | undefined;
            for (let attempt = 1; attempt <= MAX_PROMPT_ATTEMPTS; attempt++) {
                const previous = answers ?? {};
                const fields: CliFormField[] = [
                    ...(given ? [] : [{ name: 'name', label: 'Username', kind: 'text' as const, required: true, default: previous['name'], validate: (v: unknown) => checkName(String(v ?? '').trim()) }]),
                    { name: 'email', label: 'Email', kind: 'text', required: true, default: previous['email'], validate: (v) => checkEmail(String(v ?? '').trim()) },
                    ...(fullName !== undefined ? [] : [{ name: 'fullName', label: 'Full name', kind: 'text' as const, placeholder: 'optional', default: previous['fullName'] }]),
                    ...(groups ? [] : [groupsField(availableGroups, previous['groups'])]),
                    ...(a['home'] ? [] : [{ name: 'home', label: 'Home directory', kind: 'text' as const, placeholder: `/home/${given ?? '<name>'}`, default: previous['home'] }]),
                    ...(a['disabled'] ? [] : [{ name: 'enabled', label: 'Enabled', kind: 'confirm' as const, default: previous['enabled'] ?? true }]),
                ];
                answers = (await context.reader.readForm('New user', fields, { submitLabel: 'Create' })) ?? undefined;
                if (!answers) return aborted(context);
                const errors = [
                    given ? null : await checkNewName(String(answers['name'] ?? '').trim()),
                    await checkNewEmail(String(answers['email'] ?? '').trim()),
                ].filter((e): e is string => !!e);
                if (!errors.length) break;
                errors.forEach((e) => context.writer.writeError(e));
                if (attempt === MAX_PROMPT_ATTEMPTS) return;
            }
            if (!answers) return;
            name = given ?? String(answers['name']).trim();
            email = String(answers['email']).trim();
            if (fullName === undefined) fullName = String(answers['fullName'] ?? '').trim() || undefined;
            if (!groups) groups = groupList(answers['groups']);
            if (!a['home']) homeDir = String(answers['home'] ?? '').trim() || undefined;
            if (!a['disabled']) disabled = answers['enabled'] === false;
            if (groups && !groups.length) context.writer.writeInfo('No group picked: the user joins the default group "users"');
        }
        if (!name || !email) return;
        homeDir = homeDir ?? `/home/${name}`;

        let password: string | undefined;
        if (!a['no-password']) {
            const entered = await readNewPassword(context, auth);
            if (entered === null) return;
            password = entered;
        }
        const user = await users.createUser({
            name,
            email,
            groups: groups ?? [],
            homeDir,
            disabled,
            password,
            ...(fullName ? { data: { fullName } } : {}),
        } as any);
        context.writer.writeSuccess(`User '${user.name}' created (groups: ${user.groups.join(', ') || '-'})`);
    }
}

/** The groups field: a multi-select over the existing groups; typed names when the caller may not list groups. */
function groupsField(available: { name: string; description?: string }[], previous: unknown): CliFormField {
    if (!available.length) {
        return { name: 'groups', label: 'Groups', kind: 'text', placeholder: 'comma separated, Enter for "users"', default: Array.isArray(previous) ? previous.join(',') : previous };
    }
    return {
        name: 'groups',
        label: 'Groups',
        kind: 'multiselect',
        options: available.map((g) => ({ label: g.name, value: g.name, description: g.description })),
        default: Array.isArray(previous) ? previous : ['users'].filter((g) => available.some((x) => x.name === g)),
    };
}

/** The picked groups (an array) or the typed ones (comma separated). */
function groupList(value: unknown): string[] {
    return Array.isArray(value) ? value.map(String) : listArg(value) ?? [];
}

function aborted(context: ICliExecutionContext): void {
    context.writer.writeError('Aborted');
}

function checkName(value: string): string | null {
    if (!value) return 'A user name is required';
    return NAME_PATTERN.test(value) ? null : 'Invalid user name (letters, digits, ".", "_", "@", "-"; up to 64 characters)';
}

function checkEmail(value: string): string | null {
    if (!value) return 'An email address is required';
    return EMAIL_PATTERN.test(value) ? null : 'Invalid email format';
}
