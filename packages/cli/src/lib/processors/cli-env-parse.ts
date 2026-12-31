/** Permission to change shared variables, when an auth module is loaded. */
export const CLI_ENV_GLOBAL_PERMISSION = 'system:env:global';

/** `NAME=value` pairs; values may be quoted to hold spaces. */
const ASSIGNMENT = /([A-Za-z_][A-Za-z0-9_]*)=("[^"]*"|'[^']*'|\S*)/y;
const NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** Parse `A=1 B="two words" C` into assignments; bare names have no value. */
export function parseAssignments(raw: string): { name: string; value?: string }[] | null {
    const result: { name: string; value?: string }[] = [];
    for (const token of raw.match(/(?:[^\s"']+|"[^"]*"|'[^']*')+/g) ?? []) {
        ASSIGNMENT.lastIndex = 0;
        const match = ASSIGNMENT.exec(token);
        if (match && ASSIGNMENT.lastIndex === token.length) {
            const quoted = /^(["']).*\1$/.test(match[2]);
            result.push({ name: match[1], value: quoted ? match[2].slice(1, -1) : match[2] });
        } else if (NAME.test(token)) {
            result.push({ name: token });
        } else {
            return null;
        }
    }
    return result;
}
