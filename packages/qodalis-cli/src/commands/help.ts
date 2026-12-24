import { CommandSpec, resolveWords } from '../command';
import { globalFlags, envVars } from '../globals';
import { QdError, closest } from '../errors';
import { renderCommandHelp, renderOverview } from '../help';
import { LIBRARY_VERSION } from '../lib/version';

export const helpCommand: CommandSpec = {
    name: 'help',
    group: 'Tools',
    summary: 'Show help for the tool or one command',
    usage: 'help [command] [subcommand]',
    flags: [],
    args: [{ name: 'command', variadic: true, description: 'Command (and sub-command) to describe' }],
    examples: ['{prog} help', '{prog} help publish', '{prog} help owner claim'],
    npmEquivalent: 'npm help <command>',
    docs: 'qd',
    async run(ctx, { args }) {
        const env = { prog: ctx.prog, version: LIBRARY_VERSION, table: ctx.commands, globalFlags, envVars, c: ctx.c };
        if (args.length === 0) {
            ctx.emit({ commands: ctx.commands.map((command) => command.name) }, renderOverview(env));
            return;
        }
        const { path, rest } = resolveWords(ctx.commands, args);
        if (path.length === 0 || rest.length > 0) {
            const level = path.length ? path[path.length - 1].subcommands ?? [] : ctx.commands;
            const candidates = level.flatMap((command) => [command.name, ...(command.aliases ?? [])]);
            const near = closest(rest[0] ?? args[0], candidates);
            throw new QdError('EUSAGE', `unknown command "${path.length ? [...path.map((p) => p.name), rest[0]].join(' ') : args[0]}"${near ? `. Did you mean "${near}"?` : ''}`, {
                hint: `Run: ${ctx.prog} help`,
            });
        }
        const last = path[path.length - 1];
        ctx.emit({ command: path.map((p) => p.name).join(' '), usage: last.usage }, renderCommandHelp(env, path));
    },
};
