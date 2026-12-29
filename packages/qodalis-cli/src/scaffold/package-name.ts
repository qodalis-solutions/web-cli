import { QdError } from '../errors';
import { isValidNpmName } from '../store/names';

/** The names the store keeps for the Qodalis team (metadata.ts: `@qodalis/`, `qodalis`, `qodalis-server*`). */
const RESERVED_NAME = /^(@qodalis\/|qodalis$|qodalis-cli)/;
const SCOPE = /^@[a-z0-9-~][a-z0-9-._~]*$/;

export const OFFICIAL_SCOPE = '@qodalis';

/** True for a package name only the Qodalis team can publish. */
export const isReservedPackageName = (name: string): boolean => RESERVED_NAME.test(name);

/** Normalises `acme` or `@acme` to `@acme`; throws EUSAGE for a bad scope or the reserved `@qodalis`. */
export function normalizeScope(prog: string, input: string): string {
    const scope = (input.startsWith('@') ? input : `@${input}`).toLowerCase();
    if (!SCOPE.test(scope) || scope.length > 214 - 2) {
        throw new QdError('EUSAGE', `invalid npm scope "${input}": use lower-case letters, digits, "-", "." or "_" (e.g. @acme)`, { hint: `Example: ${prog} init weather --scope acme` });
    }
    if (scope === OFFICIAL_SCOPE) {
        throw new QdError('EUSAGE', `the scope ${OFFICIAL_SCOPE} is reserved for the official Qodalis plugins`, { hint: `Pick your own scope, e.g. ${prog} init weather --scope @yourname` });
    }
    return scope;
}

/** Validates a full npm name given with `--package`; throws EUSAGE when invalid or reserved. */
export function validateFullPackageName(prog: string, input: string): string {
    if (!isValidNpmName(input)) {
        throw new QdError('EUSAGE', `"${input}" is not a valid npm package name (lower case, optional @scope/)`, { hint: `Example: ${prog} init weather --package @acme/cli-weather` });
    }
    if (isReservedPackageName(input)) {
        throw new QdError('EUSAGE', `"${input}" is a reserved name: the store only lists it for the Qodalis team`, { hint: `Use your own scope, e.g. ${prog} init weather --scope @yourname` });
    }
    return input;
}

/** `@scope/cli-<name>`, or `<name>-qodalis-plugin` without a scope. Throws EUSAGE when the result is not a usable name. */
export function derivePackageName(prog: string, name: string, scope: string | undefined): string {
    const full = scope ? `${scope}/cli-${name}` : `${name}-qodalis-plugin`;
    return validateFullPackageName(prog, full);
}

/** The npm user from `npm whoami` as a scope (`@user`), or undefined when it does not answer within `timeoutMs` (the child is killed then). */
export async function npmUserScope(
    spawn: (command: string, args: string[], options?: { timeoutMs?: number }) => Promise<{ code: number; stdout: string }>,
    timeoutMs = 5000,
): Promise<string | undefined> {
    let timer: NodeJS.Timeout | undefined;
    // the spawn kills the child at `timeoutMs`; the race is the guard for a spawn that does not
    const guard = new Promise<undefined>((resolve) => {
        timer = setTimeout(() => resolve(undefined), timeoutMs + 500);
    });
    const result = await Promise.race([spawn('npm', ['whoami'], { timeoutMs }).catch(() => undefined), guard]).finally(() => clearTimeout(timer));
    if (!result || result.code !== 0) return undefined;
    const user = result.stdout.trim().toLowerCase();
    const scope = `@${user}`;
    return SCOPE.test(scope) && scope !== OFFICIAL_SCOPE ? scope : undefined;
}
