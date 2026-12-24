import type { Context } from './context';

export type CommandGroup = 'Start' | 'Publish' | 'Account' | 'Tools';

export interface FlagSpec {
    /** Long name without the dashes: `dry-run` for `--dry-run`. */
    name: string;
    /** One letter: `n` for `-n`. */
    short?: string;
    type: 'boolean' | 'string';
    /** Shown in usage: `--name <name>`. */
    valueName?: string;
    description: string;
    default?: string | boolean;
    /** Allowed values of a string flag (checked before `run`, used by completion). */
    choices?: string[];
    /** A string flag that may be given several times (and as a comma list); `run` receives the values joined with ",". */
    repeatable?: boolean;
}

export interface ArgSpec {
    name: string;
    required?: boolean;
    /** Takes every remaining argument (`qd search kanban board`). */
    variadic?: boolean;
    description: string;
    /** Allowed values (checked before `run`, used by completion). */
    choices?: string[];
}

/** What a command's `run` receives: its flags (global ones included) and positional arguments. */
export interface Parsed {
    flags: Record<string, string | boolean | undefined>;
    args: string[];
}

/**
 * One command of the tool. Metadata and `run` live together in `src/commands/<name>.ts`;
 * `command-table.ts` only lists them. Help, completion, validation and the generated
 * reference all read this one shape.
 */
export interface CommandSpec {
    name: string;
    aliases?: string[];
    group: CommandGroup;
    /** One line, for the overview. */
    summary: string;
    /** What follows the program name: `publish [--dry-run] [--skip-npm]`. */
    usage: string;
    description?: string;
    flags: FlagSpec[];
    args?: ArgSpec[];
    /** At least two lines such as `{prog} search kanban`; `{prog}` becomes the program name when rendered. */
    examples: string[];
    /** The npm command that does the same, when there is one. */
    npmEquivalent?: string;
    /** Path of the command's page on the docs site, after `https://cli.qodalis.com/docs/`. */
    docs?: string;
    /** For `owner`, `token`, `config`, `ci`: the parent only routes to them. */
    subcommands?: CommandSpec[];
    /** Resolves to an exit code, or nothing (0). Throw `QdError` to fail. */
    run(ctx: Context, parsed: Parsed): Promise<number | void>;
}

/** The docs site root of the tool's pages. */
export const DOCS_ROOT = 'https://cli.qodalis.com/docs';
export const DOCS_URL = `${DOCS_ROOT}/qd`;

export function docsUrl(spec: CommandSpec): string {
    return spec.docs ? `${DOCS_ROOT}/${spec.docs}` : DOCS_URL;
}

/** Finds a command or sub-command by name or alias. */
export function findCommand(table: CommandSpec[], name: string): CommandSpec | undefined {
    return table.find((command) => command.name === name || command.aliases?.includes(name));
}

/** Resolves `['owner', 'claim']` to the sub-command; stops at the deepest match and returns the unused words. */
export function resolveWords(table: CommandSpec[], words: string[]): { command?: CommandSpec; rest: string[]; path: CommandSpec[] } {
    const path: CommandSpec[] = [];
    let level = table;
    let index = 0;
    while (index < words.length) {
        const found = findCommand(level, words[index]);
        if (!found) break;
        path.push(found);
        index++;
        if (!found.subcommands) break;
        level = found.subcommands;
    }
    return { command: path[path.length - 1], rest: words.slice(index), path };
}

export function fill(text: string, prog: string): string {
    return text.split('{prog}').join(prog);
}
