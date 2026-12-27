/**
 * Reads a command's options from what the engine parsed. Every option is declared with its type (`string`,
 * `boolean`, `array`), so the engine never turns a value into a number (a Redis cursor `18446744073709551615` or a
 * request id `0042` stay as written), and `command.rawArgs` holds the exact text of every value.
 */
import { CliProcessCommand } from '@qodalis/cli-core';


export type OptionKind = 'string' | 'boolean' | 'list';

export interface OptionSpec {
    name: string;
    aliases?: string[];
    kind: OptionKind;
    description: string;
    /** For help: the placeholder of a value (`<name>`). */
    value?: string;
    /** For help: the values it accepts. */
    choices?: string[];
    /** For help: what it is when absent. */
    defaultValue?: unknown;
}

export class OptionsError extends Error {}

export class ParsedOptions {
    readonly strings = new Map<string, string>();
    readonly lists = new Map<string, string[]>();
    readonly booleans = new Map<string, boolean>();
    readonly positionals: string[] = [];

    has(name: string): boolean {
        return this.strings.has(name) || this.booleans.has(name) || this.lists.has(name);
    }

    str(name: string): string | undefined {
        return this.strings.get(name);
    }

    list(name: string): string[] {
        return this.lists.get(name) ?? [];
    }

    /** `undefined` when the option was not given. */
    bool(name: string): boolean | undefined {
        return this.booleans.get(name);
    }

    /** A whole number from `min` to `max`, or undefined when absent. */
    int(name: string, min: number, max: number): number | undefined {
        const text = this.strings.get(name);
        if (text === undefined) return undefined;
        if (!/^\d+$/.test(text) || Number(text) < min || Number(text) > max) {
            throw new OptionsError(`--${name} must be a whole number from ${min} to ${max}.`);
        }
        return Number(text);
    }
}

/**
 * Options the engine itself handles before a command runs (`--help`, `--version`, `--context`). Hosts may register
 * more global parameters: `engineOptions` adds their names, so a registered global option is not an unknown one.
 */
const ENGINE_OPTIONS = new Set(['help', 'h', 'version', 'v', 'context']);

/**
 * Reads the options of a parsed command against their declarations. Unknown options are an error (a typo must not
 * be silently ignored by a program); `--no-flag` and `--flag=false` turn a boolean off.
 */
export function parseOptions(command: CliProcessCommand, specs: OptionSpec[], engineOptions: Iterable<string> = []): ParsedOptions {
    const out = new ParsedOptions();
    const known = new Set<string>();
    for (const spec of specs) {
        known.add(spec.name);
        for (const alias of spec.aliases ?? []) known.add(alias);
        if (spec.kind === 'boolean') known.add(`no-${spec.name}`);
    }
    const handledByEngine = new Set([...ENGINE_OPTIONS, ...engineOptions]);
    for (const key of Object.keys(command.args ?? {})) {
        if (!known.has(key) && !handledByEngine.has(key)) {
            throw new OptionsError(`Unknown option ${key.length === 1 ? '-' : '--'}${key}.`);
        }
    }
    const raw = command.rawArgs ?? {};
    for (const spec of specs) {
        if (spec.kind === 'boolean') {
            const given = command.args?.[spec.name];
            const text = command.rawArgs?.[spec.name];
            if (typeof text === 'string' && !/^(true|false|yes|no|y|n|1|0)$/i.test(text)) {
                throw new OptionsError(`--${spec.name} is true or false, not "${text}".`);
            }
            if (command.args?.[`no-${spec.name}`] === true) out.booleans.set(spec.name, false);
            else if (given !== undefined) out.booleans.set(spec.name, given === true);
            continue;
        }
        const text = raw[spec.name];
        if (text === undefined) {
            if (command.args?.[spec.name] !== undefined) throw new OptionsError(`--${spec.name} needs a value.`);
            continue;
        }
        if (spec.kind === 'list') out.lists.set(spec.name, Array.isArray(text) ? text : [text]);
        else out.strings.set(spec.name, Array.isArray(text) ? text[text.length - 1] : text);
    }
    out.positionals.push(...(command.positionals ?? []));
    return out;
}

/** The descriptors the engine shows in `help` and completes (parsing is done by {@link parseOptions}). */
export function toDescriptors(specs: OptionSpec[]): {
    name: string;
    aliases?: string[];
    description: string;
    required: boolean;
    type: string;
    defaultValue?: unknown;
    allowedValues?: string[];
    repeatable?: boolean;
}[] {
    return specs.map((s) => ({
        name: s.name,
        ...(s.aliases ? { aliases: s.aliases } : {}),
        description: s.description + (s.kind === 'list' ? ' (repeatable)' : ''),
        ...(s.choices ? { allowedValues: s.choices } : {}),
        required: false,
        type: s.kind === 'boolean' ? 'boolean' : s.kind === 'list' ? 'array' : 'string',
        ...(s.kind === 'list' ? { repeatable: true } : {}),
        ...(s.defaultValue !== undefined ? { defaultValue: s.defaultValue } : {}),
    }));
}
