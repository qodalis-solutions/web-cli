import {
    CliForegroundColor,
    CliProcessCommand,
    cliAuthorize,
    ICliExecutionContext,
} from '@qodalis/cli-core';
import { CliEnvironmentScope, ICliEnvironment, ICliEnvironment_TOKEN } from '../services/cli-environment';
import type { CLI_ENV_GLOBAL_PERMISSION as Permission, parseAssignments as Parse } from './cli-env-parse';

/** Given by the eager caller: a lazy chunk does not import eager modules as values. */
let parseAssignments: typeof Parse;
let CLI_ENV_GLOBAL_PERMISSION: typeof Permission;
export const share = (parse: typeof Parse, permission: typeof Permission): void => {
    parseAssignments = parse;
    CLI_ENV_GLOBAL_PERMISSION = permission;
};

/** The scope `--global` selects, or undefined (and an error) when not allowed. */
function savedScope(
    command: CliProcessCommand,
    context: ICliExecutionContext,
    name: string,
): CliEnvironmentScope | undefined {
    if (!command.args['global']) return 'user';
    if (!cliAuthorize(context, CLI_ENV_GLOBAL_PERMISSION)) {
        context.writer.writeError(
            `${name}: permission denied: shared variables need the ${CLI_ENV_GLOBAL_PERMISSION} permission`,
        );
        context.process.exit(1, { silent: true });
        return undefined;
    }
    return 'global';
}

const SOURCE_LABEL: Record<string, string> = {
    session: 'this terminal',
    user: 'user',
    global: 'shared',
    builtin: 'built-in',
};

/** The code of `export`, `unset` and `env`: one lazy chunk, loaded on first use. */
export const envBody = {
    async exportCommand(
        command: CliProcessCommand,
        context: ICliExecutionContext,
    ): Promise<void> {
        const env = context.services.getRequired<ICliEnvironment>(
            ICliEnvironment_TOKEN,
        );

        const raw = (command.value || '').trim();
        if (!raw) {
            // `export` with no args — show all variables (like bash)
            const vars = env.getAll();
            const keys = Object.keys(vars)
                .filter((key) => !command.args['global'] || env.scopeOf?.(key) === 'global')
                .sort();
            for (const key of keys) {
                context.writer.writeln(
                    `declare -x ${key}="${vars[key]}"`,
                );
            }
            return;
        }

        const scope = savedScope(command, context, 'export');
        if (!scope) return;

        // Parse VAR=value (possibly multiple); a bare VAR keeps its value or becomes empty
        const assignments = parseAssignments(raw);
        if (!assignments?.length) {
            context.writer.writeError(
                `export: invalid syntax: ${raw}`,
            );
            context.process.exit(1, { silent: true });
            return;
        }

        for (const { name, value } of assignments) {
            if (value !== undefined) {
                env.set(name, value, scope);
            } else if (env.scopeOf?.(name) === 'session' || (scope === 'global' && env.has(name))) {
                // `export NAME` saves the value it has here
                env.set(name, env.get(name)!, scope);
            } else if (!env.has(name)) {
                env.set(name, '', scope);
            }
        }
    },
    writeExportDescription(context: ICliExecutionContext): void {
        const { writer, translator: t } = context;
        writer.writeln(t.t('cli.export.long_description', 'Set or display environment variables'));
        writer.writeln();
        writer.writeln(t.t('cli.common.usage', 'Usage:'));
        writer.writeln(
            `  ${writer.wrapInColor('export', CliForegroundColor.Cyan)}                    ${t.t('cli.export.show_all', 'Show all variables')}`,
        );
        writer.writeln(
            `  ${writer.wrapInColor('export VAR=value', CliForegroundColor.Cyan)}          ${t.t('cli.export.set_var', 'Set a variable')}`,
        );
        writer.writeln(
            `  ${writer.wrapInColor('export VAR="hello world"', CliForegroundColor.Cyan)}  ${t.t('cli.export.set_spaces', 'Set with spaces')}`,
        );
        writer.writeln(
            `  ${writer.wrapInColor('export A=1 B=2', CliForegroundColor.Cyan)}            ${t.t('cli.export.set_many', 'Set several at once')}`,
        );
        writer.writeln(
            `  ${writer.wrapInColor('export --global VAR=value', CliForegroundColor.Cyan)} ${t.t('cli.export.set_global', 'Set for every user')}`,
        );
        writer.writeln(
            `  ${writer.wrapInColor('VAR=value', CliForegroundColor.Cyan)}                 ${t.t('cli.export.set_session', 'This terminal only, not saved')}`,
        );
        writer.writeln();
        writer.writeln(
            t.t(
                'cli.export.scopes',
                'Use variables as $VAR or ${VAR}. A value set in this terminal wins over your own saved one, which wins over a shared one. env shows where each comes from.',
            ),
        );
    },
    async unset(
        command: CliProcessCommand,
        context: ICliExecutionContext,
    ): Promise<void> {
        const env = context.services.getRequired<ICliEnvironment>(
            ICliEnvironment_TOKEN,
        );

        const names = (command.value || '').trim().split(/\s+/).filter(Boolean);
        if (!names.length) {
            context.writer.writeError('unset: missing variable name');
            context.process.exit(1, { silent: true });
            return;
        }

        if (command.args['global']) {
            if (!savedScope(command, context, 'unset')) return;
            for (const name of names) env.unset(name, 'global');
            return;
        }
        for (const name of names) {
            // Unknown names succeed silently, like bash
            if (env.has(name)) env.unset(name);
        }
    },
    writeUnsetDescription(context: ICliExecutionContext): void {
        const { writer, translator: t } = context;
        writer.writeln(t.t('cli.unset.long_description', 'Remove an environment variable'));
        writer.writeln();
        writer.writeln(t.t('cli.common.usage', 'Usage:'));
        writer.writeln(
            `  ${writer.wrapInColor('unset VAR [VAR...]', CliForegroundColor.Cyan)}            ${t.t('cli.unset.own', 'Remove for this terminal and you (a shared value is hidden for you)')}`,
        );
        writer.writeln(
            `  ${writer.wrapInColor('unset --global VAR [VAR...]', CliForegroundColor.Cyan)}   ${t.t('cli.unset.global', 'Remove the shared value')}`,
        );
    },
    async env(
        command: CliProcessCommand,
        context: ICliExecutionContext,
    ): Promise<void> {
        const env = context.services.getRequired<ICliEnvironment>(
            ICliEnvironment_TOKEN,
        );

        const varName = (command.value || '').trim();

        if (varName) {
            // printenv VAR — show single variable
            const val = env.get(varName);
            if (val !== undefined) {
                context.writer.writeln(val);
                context.process.output(val);
            } else {
                context.process.exit(1, { silent: true });
            }
            return;
        }

        // Show all variables, each with where it comes from (dimmed; piped
        // output is plain NAME=value lines)
        const vars = env.getAll();
        const keys = Object.keys(vars).sort();
        const lines: string[] = [];
        for (const key of keys) {
            const line = `${key}=${vars[key]}`;
            lines.push(line);
            const source = env.scopeOf?.(key);
            context.writer.writeln(
                source ? `${line}  \x1b[2m# ${SOURCE_LABEL[source]}\x1b[0m` : line,
            );
        }
        context.process.output(lines.join('\n'));
    },
    writeEnvDescription(context: ICliExecutionContext): void {
        const { writer, translator: t } = context;
        writer.writeln(t.t('cli.env.long_description', 'Display environment variables'));
        writer.writeln();
        writer.writeln(t.t('cli.common.usage', 'Usage:'));
        writer.writeln(
            `  ${writer.wrapInColor('env', CliForegroundColor.Cyan)}           ${t.t('cli.env.show_all', 'Show all variables')}`,
        );
        writer.writeln(
            `  ${writer.wrapInColor('printenv VAR', CliForegroundColor.Cyan)}   ${t.t('cli.env.show_single', 'Show single variable')}`,
        );
    },
};
