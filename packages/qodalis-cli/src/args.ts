import { parseArgs } from 'util';
import { CommandSpec, FlagSpec, Parsed, fill } from './command';
import { QdError, closest } from './errors';

/** Global flags first, then the command's: a command flag with the same name replaces the global one. */
export function mergeFlags(...lists: FlagSpec[][]): FlagSpec[] {
    const byName = new Map<string, FlagSpec>();
    for (const list of lists) for (const flag of list) byName.set(flag.name, flag);
    return [...byName.values()];
}

/**
 * Indices of the words of argv that are not flags (and not the value of a string flag),
 * up to `--`. Used to find the command words before the real parsing.
 */
export function wordIndices(argv: string[], flags: FlagSpec[]): number[] {
    const stringFlags = new Set<string>();
    const stringShorts = new Set<string>();
    for (const flag of flags) {
        if (flag.type !== 'string') continue;
        stringFlags.add(`--${flag.name}`);
        if (flag.short) stringShorts.add(`-${flag.short}`);
    }
    const indices: number[] = [];
    for (let i = 0; i < argv.length; i++) {
        const token = argv[i];
        if (token === '--') break;
        if (token.startsWith('-') && token !== '-') {
            if (!token.includes('=') && (stringFlags.has(token) || stringShorts.has(token))) i++;
            continue;
        }
        indices.push(i);
    }
    return indices;
}

export function usageLine(prog: string, path: CommandSpec[]): string {
    const last = path[path.length - 1];
    const head = path.slice(0, -1).map((c) => c.name);
    return `${prog} ${[...head, last.usage].join(' ')}`.replace(/\s+/g, ' ');
}

/** Strict parse of the words left after the command words are removed. Throws EUSAGE with the usage line. */
export function parseCommandArgs(prog: string, path: CommandSpec[], argv: string[], flags: FlagSpec[]): Parsed {
    const command = path[path.length - 1];
    const options: Record<string, { type: 'boolean' | 'string'; short?: string; multiple?: boolean }> = {};
    for (const flag of flags) options[flag.name] = { type: flag.type, ...(flag.short ? { short: flag.short } : {}), ...(flag.repeatable ? { multiple: true } : {}) };

    let values: Record<string, string | boolean | undefined>;
    let positionals: string[];
    try {
        const result = parseArgs({ args: argv, options, allowPositionals: true, strict: true });
        values = result.values as Record<string, string | boolean | undefined>;
        for (const flag of flags) {
            const value = result.values[flag.name] as unknown;
            if (flag.repeatable && Array.isArray(value)) values[flag.name] = value.join(',');
        }
        positionals = result.positionals;
    } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        const message = (error as Error).message;
        const hint = `Usage: ${usageLine(prog, path)}  (${prog} help ${path.map((c) => c.name).join(' ')} for details)`;
        if (code === 'ERR_PARSE_ARGS_UNKNOWN_OPTION') {
            const flag = /'(-[^']+)'/.exec(message)?.[1] ?? 'flag';
            const near = closest(flag.replace(/^-+/, ''), flags.map((f) => f.name));
            throw new QdError('EUSAGE', `unknown flag "${flag}" for "${path.map((c) => c.name).join(' ')}"${near ? `. Did you mean "--${near}"?` : ''}`, {
                hint,
            });
        }
        if (code === 'ERR_PARSE_ARGS_INVALID_OPTION_VALUE') {
            const flag = /'(-[^']+)'/.exec(message)?.[1] ?? 'flag';
            throw new QdError('EUSAGE', `flag "${flag}" needs a value`, { hint });
        }
        throw new QdError('EUSAGE', message, { hint });
    }

    const hint = `Usage: ${usageLine(prog, path)}`;
    for (const flag of flags) {
        const value = values[flag.name];
        if (flag.choices && typeof value === 'string' && !flag.choices.includes(value)) {
            throw new QdError('EUSAGE', `--${flag.name} must be one of: ${flag.choices.join(', ')} (got "${value}")`, { hint });
        }
    }

    return { flags: values, args: positionals };
}

/** Checks the positional arguments against the command's ArgSpecs (after --help/--version were handled). */
export function validateArgs(prog: string, path: CommandSpec[], positionals: string[]): void {
    const command = path[path.length - 1];
    const hint = `Usage: ${usageLine(prog, path)}`;
    const specs = command.args ?? [];
    const required = specs.filter((a) => a.required).length;
    const variadic = specs.some((a) => a.variadic);
    if (positionals.length < required) {
        const missing = specs.filter((a) => a.required)[positionals.length];
        throw new QdError('EUSAGE', `missing argument <${missing.name}>`, { hint });
    }
    if (!variadic && positionals.length > specs.length) {
        throw new QdError('EUSAGE', `unexpected argument "${positionals[specs.length]}"`, { hint });
    }
    specs.forEach((spec, i) => {
        const value = positionals[i];
        if (value !== undefined && spec.choices && !spec.choices.includes(value)) {
            throw new QdError('EUSAGE', `<${spec.name}> must be one of: ${spec.choices.join(', ')} (got "${value}")`, { hint });
        }
    });

}

/** Values passed on to npm as one argument (`--tag`, `--otp`) must be plain words: letters, digits, `_`, `.`, `-`. */
export function assertSafeNpmArg(name: string, value: string): string {
    if (!/^[\w.-]+$/.test(value)) {
        throw new QdError('EUSAGE', `--${name} must contain only letters, digits, "_", "." and "-" (got "${value}")`, { hint: `Pass a plain value: --${name} <value>` });
    }
    return value;
}
