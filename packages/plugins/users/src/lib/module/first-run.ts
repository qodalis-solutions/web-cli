import { ICliExecutionContext, ICliUser } from '@qodalis/cli-core';
import { CliUsersRuntime } from './users-runtime';
import { EMAIL_PATTERN, NAME_PATTERN } from '../backend/validation';

/**
 * Local mode, first boot: ask for the owner's administrator account and sign
 * it in. No account with a well-known password is created.
 */
export async function runFirstRunWizard(
    context: ICliExecutionContext,
    runtime: CliUsersRuntime,
): Promise<ICliUser | undefined> {
    const local = runtime.local;
    if (!local) return undefined;

    context.writer.writeln('');
    context.writer.writeInfo("Welcome! Let's create your user account.");
    context.writer.writeln('');

    const cancelled = (): undefined => {
        context.writer.writeWarning("Setup cancelled. Run 'login' once an administrator account exists.");
        return undefined;
    };

    let previous: Record<string, unknown> = {};
    for (;;) {
        // One form; a refused value keeps the person in it. Passwords are never carried over to a reopened form.
        const answers = await context.reader.readForm(
            'Create the first account',
            [
                {
                    name: 'username',
                    label: 'Username',
                    kind: 'text',
                    required: true,
                    default: previous['username'],
                    validate: (v) => {
                        const value = String(v ?? '').trim();
                        return !value ? 'Username is required.' : NAME_PATTERN.test(value) ? null : 'Invalid user name (letters, digits, ".", "_", "@", "-"; up to 64 characters).';
                    },
                },
                {
                    name: 'email',
                    label: 'Email',
                    kind: 'text',
                    required: true,
                    default: previous['email'],
                    validate: (v) => {
                        const value = String(v ?? '').trim();
                        return !value ? 'Email is required.' : EMAIL_PATTERN.test(value) ? null : 'Invalid email format.';
                    },
                },
                { name: 'fullName', label: 'Full name', kind: 'text', placeholder: 'optional', default: previous['fullName'] },
                {
                    name: 'password',
                    label: 'Password',
                    kind: 'password',
                    required: true,
                    validate: (v) => runtime.auth.validatePassword(String(v ?? '')),
                },
                {
                    name: 'confirm',
                    label: 'Confirm password',
                    kind: 'password',
                    required: true,
                    validate: (v, values) => (v === values['password'] ? null : 'Passwords do not match.'),
                },
                {
                    name: 'home',
                    label: 'Home directory',
                    kind: 'text',
                    placeholder: 'defaults to /home/<username>',
                    default: previous['home'],
                },
            ],
            { submitLabel: 'Create' },
        );
        if (answers === null) return cancelled();
        previous = answers;
        const username = String(answers['username']).trim();
        const email = String(answers['email']).trim();
        const fullName = String(answers['fullName'] ?? '').trim();
        const password = String(answers['password']);
        const homeDir = String(answers['home'] ?? '').trim() || `/home/${username}`;
        previous = { username, email, fullName, home: answers['home'] };

        try {
            const user = await local.createUserInternal({
                name: username,
                email,
                groups: ['admin'],
                homeDir,
                password,
                ...(fullName ? { data: { fullName } } : {}),
            });
            await runtime.session.start(await local.startTrustedSession(user.id, 'initial setup'));
            runtime.events.emit({ type: 'user_created', user, timestamp: Date.now(), details: 'Created during initial setup' });
            return user;
        } catch (e: any) {
            context.writer.writeError(e?.message ?? 'Failed to create user.');
        }
    }
}
