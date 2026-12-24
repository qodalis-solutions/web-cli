import { ArgSpec, CommandSpec, DOCS_URL, FlagSpec, docsUrl, fill } from './command';
import { Colors } from './colors';

export interface HelpEnv {
    prog: string;
    version: string;
    table: CommandSpec[];
    globalFlags: FlagSpec[];
    envVars: { name: string; description: string }[];
    c: Colors;
}

export const GROUP_ORDER = ['Start', 'Publish', 'Account', 'Tools'] as const;

function flagLabel(flag: FlagSpec): string {
    const short = flag.short ? `-${flag.short}, ` : '    ';
    const value = flag.type === 'string' ? ` <${flag.valueName ?? 'value'}>` : '';
    return `${short}--${flag.name}${value}`;
}

function columns(rows: [string, string][], indent = '  '): string[] {
    const width = Math.max(0, ...rows.map(([left]) => left.length));
    return rows.map(([left, right]) => `${indent}${left.padEnd(width)}  ${right}`.trimEnd());
}

function argLabel(arg: ArgSpec): string {
    return arg.required ? `<${arg.name}>` : `[${arg.name}]`;
}

/** `qd` alone and `qd help`: commands grouped as npm does, then global flags, environment and the docs link. */
export function renderOverview(env: HelpEnv): string {
    const { prog, c } = env;
    const lines = [`${c.bold(prog)}, the Qodalis command-line tool (v${env.version})`, '', `${c.bold('Usage:')} ${prog} <command> [options]`, ''];
    for (const group of GROUP_ORDER) {
        const commands = env.table.filter((command) => command.group === group);
        if (commands.length === 0) continue;
        lines.push(c.bold(group));
        lines.push(...columns(commands.map((command) => [command.name, command.summary])));
        lines.push('');
    }
    lines.push(c.bold('Global options'));
    lines.push(...columns(env.globalFlags.map((flag) => [flagLabel(flag), flag.description])));
    lines.push('', c.bold('Environment'));
    lines.push(...columns(env.envVars.map((v) => [v.name, v.description])));
    lines.push('', `Run "${prog} help <command>" for the usage and examples of a command.`);
    lines.push(`Docs: ${DOCS_URL}`);
    return lines.join('\n');
}

/** `qd help <command>` and `qd <command> -h`. `path` is the command chain (`owner`, `claim`). */
export function renderCommandHelp(env: HelpEnv, path: CommandSpec[]): string {
    const { prog, c } = env;
    const command = path[path.length - 1];
    const head = path.slice(0, -1).map((p) => p.name);
    const lines = [`${c.bold('Usage:')} ${prog} ${[...head, command.usage].join(' ')}`.replace(/\s+/g, ' ')];
    if (command.aliases?.length) lines[0] += `   (alias: ${command.aliases.join(', ')})`;
    lines.push('', command.description ?? command.summary);

    if (command.subcommands?.length) {
        lines.push('', c.bold('Commands:'));
        lines.push(...columns(command.subcommands.map((sub) => [sub.name, sub.summary])));
    }
    if (command.args?.length) {
        lines.push('', c.bold('Arguments:'));
        lines.push(...columns(command.args.map((arg) => [argLabel(arg), `${arg.description}${arg.choices ? ` (${arg.choices.join(', ')})` : ''}`])));
    }
    if (command.flags.length) {
        lines.push('', c.bold('Options:'));
        lines.push(
            ...columns(
                command.flags.map((flag) => [
                    flagLabel(flag),
                    flag.description + (flag.default !== undefined ? ` (default: ${flag.default})` : '') + (flag.choices ? ` (${flag.choices.join(', ')})` : ''),
                ]),
            ),
        );
    }
    lines.push('', `Global options: ${env.globalFlags.map((flag) => `--${flag.name}`).join(' ')} (run "${prog} help" for what they do)`);
    lines.push('', c.bold('Examples:'));
    for (const example of command.examples) lines.push(`  ${fill(example, prog)}`);
    if (command.npmEquivalent) lines.push('', `npm equivalent: ${command.npmEquivalent}`);
    lines.push(`Docs: ${docsUrl(command)}`);
    return lines.join('\n');
}
