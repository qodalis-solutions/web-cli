import { CliProcessCommand, splitShellWords } from '@qodalis/cli-core';

/**
 * The words of a `todo` command line, read the way the server's `todo` commands read them: shell
 * words, flags by long name or short form, flags that hold a list (`-l bug -l ui`, `-l bug,ui`,
 * `-l +ui -bug`) and flags the command does not know (an error, never ignored).
 */
export interface LineSpec {
    /** Flags that take one value, by long name. */
    values: readonly string[];
    /** Flags that hold a list. */
    lists: readonly string[];
    /** Flags without a value. */
    bools: readonly string[];
    /** Short forms: `{ l: 'label' }`. */
    short: Readonly<Record<string, string>>;
}

export interface ParsedLine {
    positionals: string[];
    values: Record<string, string>;
    lists: Record<string, string[]>;
    bools: Set<string>;
    /** Flags the line had that the command does not know. */
    unknown: string[];
}

export interface Signed {
    add: string[];
    remove: string[];
}

const LONG = /^--([A-Za-z][\w-]*)(?:=([\s\S]*))?$/;
const SHORT = /^-([A-Za-z])(?:=([\s\S]*))?$/;
/** A word that is a signed list value (`+ui`, `-bug`, `-@ann`), as opposed to a flag. */
const SIGNED = /^[+-][^\s-]/;

/** The words after the sub-command in the raw line: after the first word that is one of `names`, past the command word. */
export function wordsAfter(rawCommand: string | undefined, names: readonly string[]): string[] {
    const words = splitShellWords(rawCommand ?? '');
    const at = words.findIndex((w, i) => i > 0 && names.some((n) => n.toLowerCase() === w.toLowerCase()));
    return at < 0 ? [] : words.slice(at + 1);
}

export function parseLine(words: readonly string[], spec: LineSpec): ParsedLine {
    const out: ParsedLine = { positionals: [], values: {}, lists: {}, bools: new Set(), unknown: [] };
    const isShortFlag = (w: string): boolean => {
        const m = SHORT.exec(w);
        return !!m && m[1] in spec.short;
    };
    // `-p=DEMO` is `--project=DEMO`
    const stops = (w: string): boolean => w === '--' || LONG.test(w) || isShortFlag(w);
    const flagOf = (word: string): { name: string; inline?: string } | undefined => {
        const l = LONG.exec(word);
        if (l) return { name: l[1].toLowerCase(), inline: l[2] };
        const s = SHORT.exec(word);
        return s && s[1] in spec.short ? { name: spec.short[s[1]], inline: s[2] } : undefined;
    };
    for (let i = 0; i < words.length; i++) {
        const word = words[i];
        if (word === '--') {
            out.positionals.push(...words.slice(i + 1));
            break;
        }
        const flag = flagOf(word);
        if (!flag) {
            // A word, or a short flag that is not ours (`-x`: a title may start with a dash)
            out.positionals.push(word);
            continue;
        }
        const { name, inline } = flag;
        if (spec.bools.includes(name)) {
            out.bools.add(name);
        } else if (spec.lists.includes(name)) {
            const list = (out.lists[name] ??= []);
            if (inline !== undefined) {
                list.push(inline);
            } else if (i + 1 < words.length && !stops(words[i + 1])) {
                list.push(words[++i]);
                // More values only when they are signed: `-l +ui -bug`
                while (i + 1 < words.length && SIGNED.test(words[i + 1]) && !stops(words[i + 1])) list.push(words[++i]);
            }
        } else if (spec.values.includes(name)) {
            if (inline !== undefined) out.values[name] = inline;
            else if (i + 1 < words.length && !stops(words[i + 1])) out.values[name] = words[++i];
            else out.values[name] = '';
        } else {
            out.unknown.push(`--${name}`);
        }
    }
    return out;
}

/** The values of a list flag split at commas and cleaned. */
export function splitList(list: readonly string[] | undefined): string[] {
    return (list ?? []).flatMap((v) => v.split(',')).map((v) => v.trim()).filter(Boolean);
}

/** Splits signed values into what to add and what to remove: `['+ui', '-bug', 'x']` is add `ui`, `x`; remove `bug`. The `@` of a person is dropped. */
export function signed(list: readonly string[] | undefined, person = false): Signed {
    const out: Signed = { add: [], remove: [] };
    for (const raw of splitList(list)) {
        const sign = raw[0] === '-' ? '-' : '+';
        let name = raw[0] === '+' || raw[0] === '-' ? raw.slice(1) : raw;
        if (person) name = name.replace(/^@/, '');
        if (!name) continue;
        (sign === '-' ? out.remove : out.add).push(name);
    }
    return out;
}

const truthy = (v: unknown): boolean => v === true || v === 'true';

/** The long name of an option key as the engine hands it over (`p` is `project`, `--Due` is `due`). */
const nameOf = (key: string, spec: LineSpec): string => spec.short[key] ?? key.toLowerCase();

/** Reads the options of a command that was called from code: `run({ command, args, options })` puts them in `command.args`. */
function fromArgs(command: CliProcessCommand, spec: LineSpec): ParsedLine {
    const parsed: ParsedLine = { positionals: [...(command.positionals ?? [])], values: {}, lists: {}, bools: new Set(), unknown: [] };
    for (const [key, raw] of Object.entries(command.args ?? {})) {
        if (raw === undefined || raw === null) continue;
        const name = nameOf(key, spec);
        if (spec.bools.includes(name)) {
            if (truthy(raw)) parsed.bools.add(name);
        } else if (spec.lists.includes(name)) {
            parsed.lists[name] = (Array.isArray(raw) ? raw : [raw]).map(String);
        } else if (spec.values.includes(name)) {
            if (raw !== true && raw !== false) parsed.values[name] = String(raw);
        } else {
            parsed.unknown.push(`--${key}`);
        }
    }
    return parsed;
}

/**
 * What the line says. A typed line is parsed from the raw line (repeated and signed values survive, as
 * the person wrote them). A call from code (`run({ command, args, options })`, a script, another plugin)
 * has no flags in the raw line, only the words and positionals: its options are in `args`, so when
 * `args` holds an option the raw line does not, the options and positionals are read from the structured
 * call instead.
 */
export function readLine(command: CliProcessCommand, names: readonly string[], spec: LineSpec): ParsedLine {
    const words = wordsAfter(command.rawCommand, names);
    const parsed = parseLine(words, spec);
    const seen = new Set<string>([...Object.keys(parsed.values), ...Object.keys(parsed.lists), ...parsed.bools, ...parsed.unknown.map((u) => u.slice(2).toLowerCase())]);
    // The engine also makes options of a typed `-bug` (the letters b, u and g): a key the words explain is not a sign of a call from code
    const explained = (key: string): boolean =>
        words.some((w) => {
            if (w.startsWith('--')) return w.slice(2).split('=')[0].toLowerCase() === key.toLowerCase();
            const letters = w.slice(1).split('=')[0];
            return w.startsWith('-') && (letters === key || (key.length === 1 && letters.includes(key)));
        });
    const structured = Object.entries(command.args ?? {}).some(([key, v]) => v !== undefined && v !== null && !seen.has(nameOf(key, spec)) && !explained(key));
    return structured ? fromArgs(command, spec) : parsed;
}
