export type ParsedArg = {
    name: string;
    value: any;
    /** The value as typed (quotes removed), before it was turned into a number or boolean; absent for a bare flag. */
    raw?: string;
};

export type ParsedToken =
    | {
          kind: 'flag';
          name: string;
          value: string | number | boolean;
          hasEquals: boolean;
          /** The value as typed, before coercion (absent for a bare flag). */
          raw?: string;
          /** Written with one dash (`-rf`), so it may be several short flags */
          short?: boolean;
      }
    | { kind: 'word'; value: string };

export type CommandParserOutput = {
    commandName: string;
    args: ParsedArg[];
    tokens: ParsedToken[];
};

export type CommandPart = {
    /** 'command' for a command to execute, or the operator string */
    type: 'command' | '&&' | '||' | '2>>' | '2>' | '>>' | '>' | '|' | ';';
    value: string;
};

/**
 * Flags (`--name`, `-n`, `--name=value`), then words. A word may contain quoted parts with spaces (`"hello world"`),
 * kept as one word with its quotes; a lone quote is an ordinary character. Groups: 1 the dashes, 2 the flag name,
 * 3 its value after `=`.
 */
export const COMMAND_TOKEN_REGEX =
    /(?:(--?)([a-zA-Z0-9-_][^\s="'\\]*)(?:=("(?:[^"\\]|\\.)*"|'[^']*'|[^\s]+))?)|(?:(?:\\.|"(?:[^"\\]|\\.)*"|'[^']*'|[^\s"'\\]|["'\\](?![^"']*["']))+)/g;

/**
 * A utility class for parsing command strings into command names and arguments.
 */
export class CommandParser {
    /** Operators recognized during command-line splitting. */
    private static readonly OPERATORS = ['&&', '||', '2>>', '2>', '>>', '>', '|', ';'] as const;

    /**
     * Split a raw command line into commands and operators.
     * Respects single and double quotes — operators inside quoted strings
     * are treated as literal text, not as operators.
     * @param input - The full raw input string.
     * @returns An array of command parts with their types.
     */
    static splitByOperators(input: string): CommandPart[] {
        const result: CommandPart[] = [];
        let current = '';
        let inSingleQuote = false;
        let inDoubleQuote = false;

        for (let i = 0; i < input.length; i++) {
            const ch = input[i];

            // A backslash keeps the next character literal (`a\|b`, `\"`)
            if (ch === '\\' && !inSingleQuote && i + 1 < input.length) {
                current += ch + input[++i];
                continue;
            }

            // `$(...)` and backtick substitutions are one piece, operators included
            if (!inSingleQuote && ((ch === '$' && input[i + 1] === '(') || ch === '`')) {
                const end = substitutionEnd(input, i);
                if (end !== -1) {
                    current += input.slice(i, end + 1);
                    i = end;
                    continue;
                }
            }

            // Toggle quote state
            if (ch === "'" && !inDoubleQuote) {
                inSingleQuote = !inSingleQuote;
                current += ch;
                continue;
            }
            if (ch === '"' && !inSingleQuote) {
                inDoubleQuote = !inDoubleQuote;
                current += ch;
                continue;
            }

            // Inside quotes — everything is literal
            if (inSingleQuote || inDoubleQuote) {
                current += ch;
                continue;
            }

            // Check for two-character operators at this position
            const twoChar = input.slice(i, i + 2);

            // Check for 2>> stderr append redirect (current ends with '2' and next two chars are '>>')
            if (twoChar === '>>' && current.endsWith('2')) {
                const prefix = current.slice(0, -1).trim();
                if (prefix) {
                    result.push({ type: 'command', value: prefix });
                }
                current = '';
                result.push({ type: '2>>', value: '2>>' });
                i++; // skip the second >
                continue;
            }

            if (twoChar === '&&' || twoChar === '||' || twoChar === '>>') {
                const trimmed = current.trim();
                if (trimmed) {
                    result.push({ type: 'command', value: trimmed });
                }
                current = '';
                result.push({
                    type: twoChar as CommandPart['type'],
                    value: twoChar,
                });
                i++; // skip the second character of the operator
                continue;
            }

            // Check for 2> stderr overwrite redirect (current ends with '2' and next char is '>')
            if (ch === '>' && current.endsWith('2')) {
                const prefix = current.slice(0, -1).trim();
                if (prefix) {
                    result.push({ type: 'command', value: prefix });
                }
                current = '';
                result.push({ type: '2>', value: '2>' });
                continue;
            }

            // Check for single-character pipe operator (after || is ruled out)
            if (ch === '|') {
                const trimmed = current.trim();
                if (trimmed) {
                    result.push({ type: 'command', value: trimmed });
                }
                current = '';
                result.push({ type: '|', value: '|' });
                continue;
            }

            // Check for single-character > redirect (after >> is ruled out)
            if (ch === '>') {
                const trimmed = current.trim();
                if (trimmed) {
                    result.push({ type: 'command', value: trimmed });
                }
                current = '';
                result.push({ type: '>', value: '>' });
                continue;
            }

            // Check for ; sequential separator
            if (ch === ';') {
                const trimmed = current.trim();
                if (trimmed) {
                    result.push({ type: 'command', value: trimmed });
                }
                current = '';
                result.push({ type: ';', value: ';' });
                continue;
            }

            current += ch;
        }

        const trimmed = current.trim();
        if (trimmed) {
            result.push({ type: 'command', value: trimmed });
        }

        return result;
    }

    /**
     * Parse a command string into a full command name and arguments.
     * @param command - The full command string.
     * @returns An object containing the full command name and arguments.
     */
    parse(command: string): CommandParserOutput {
        const matches = Array.from(command.matchAll(COMMAND_TOKEN_REGEX));

        if (matches.length === 0) {
            return { commandName: '', args: [], tokens: [] };
        }

        const commandParts: string[] = [];
        const args: ParsedArg[] = [];
        const tokens: ParsedToken[] = [];

        for (const match of matches) {
            if (match[2]) {
                const key = match[2];
                const hasEquals = match[3] !== undefined;
                let value: any = match[3];
                if (value) {
                    // Remove surrounding quotes
                    value = value.replace(/^['"]|['"]$/g, '');
                } else if (!hasEquals) {
                    // Flag without a value
                    value = true;
                }
                const parsedValue = this.parseValue(value);
                const raw = typeof value === 'string' ? value : undefined;
                args.push(withRaw({ name: key, value: parsedValue }, raw));
                tokens.push(
                    withRaw(
                        {
                            kind: 'flag',
                            name: key,
                            value: parsedValue,
                            hasEquals,
                            ...(match[1] === '-' ? { short: true } : {}),
                        } as ParsedToken,
                        raw,
                    ),
                );
            } else if (match[0] === '-' || !match[0].startsWith('-')) {
                // A lone `-` is an operand (stdin), not a flag
                commandParts.push(match[0]);
                tokens.push({ kind: 'word', value: match[0] });
            }
        }

        return {
            commandName: commandParts.join(' '),
            args,
            tokens,
        };
    }

    /**
     * Parse individual values to their appropriate type.
     * @param value - The value to parse.
     * @returns The parsed value.
     */
    private parseValue(value: any): any {
        return parseOptionValue(value);
    }
}

/**
 * Attaches the text of a value as a non-enumerable `raw`, so the shape of the parsed arguments (what `toEqual`,
 * spreads and JSON see) is unchanged for everything that predates it.
 */
export function withRaw<T extends object>(target: T, raw: string | undefined): T {
    if (raw !== undefined) Object.defineProperty(target, 'raw', { value: raw, enumerable: false });
    return target;
}

/**
 * Turns the text of an option value into a number or boolean when it looks like one, exactly as it always did
 * (an option that is not declared `string` is converted); the text as typed is available as the argument's `raw`
 * (and `rawArgs`).
 */
export function parseOptionValue(value: any): any {
    if (typeof value !== 'string') return value;
    if (value.length > 0 && !isNaN(Number(value))) return Number(value);
    if (value === 'true' || value === 'false') return value === 'true';
    return value;
}

/**
 * Index of the character closing a `$(...)` or `...` substitution that
 * starts at `start`, or -1 when it is not closed. Nested `$(...)` and
 * quotes inside are skipped.
 */
export function substitutionEnd(input: string, start: number): number {
    if (input[start] === '`') {
        for (let i = start + 1; i < input.length; i++) {
            if (input[i] === '\\') i++;
            else if (input[i] === '`') return i;
        }
        return -1;
    }
    let depth = 0;
    let quote: string | null = null;
    for (let i = start + 1; i < input.length; i++) {
        const ch = input[i];
        if (ch === '\\' && quote !== "'") {
            i++;
        } else if (quote) {
            if (ch === quote) quote = null;
        } else if (ch === '"' || ch === "'") {
            quote = ch;
        } else if (ch === '(') {
            depth++;
        } else if (ch === ')') {
            depth--;
            if (depth === 0) return i;
        }
    }
    return -1;
}
