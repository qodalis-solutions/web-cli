const MASK = '***';

/**
 * A quoted string (kept as it is) or a secret flag with its value (`--token x`, `--password="a b"`, `--api_key=k`).
 * A quote opens only at a word boundary (start, whitespace or `=` before it): the apostrophe of `Bob's` opens nothing.
 * A value that opens a quote never closed runs to the end of the text.
 */
const SECRET_FLAG_BY_NAME =
    /(?:^|[\s=])(?:"(?:[^"\\]|\\.)*"|'[^']*')|(--(?:token|password|secret|api[-_]?key)(?:=|\s+))(?:"(?:[^"\\]|\\.)*"|'[^']*'|["'][\s\S]*$|(?!--)(?:(?!&&)[^\s;|>])+)/gi;

/**
 * Masks the value of the flags whose name says it is a secret (`--token`, `--password`, `--secret`, `--api-key`),
 * for any command, declared or not. Text inside a closed quote that is not such a flag's value is left alone
 * (`git commit -m "--password is required"`).
 */
export function redactSecretFlagsByName(command: string): string {
    return command.replace(SECRET_FLAG_BY_NAME, (match, flag) => (flag ? `${flag}${MASK}` : match));
}
