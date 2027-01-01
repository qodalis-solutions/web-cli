/** The look of the CLI: `'modern'` is the refreshed one, `'legacy'` the 3.6 one. */
export type CliLook = 'modern' | 'legacy';

export const DEFAULT_LOOK: CliLook = 'modern';

const KEY = 'qodalis-cli:look';

/**
 * The look the user chose with `configure`, kept in `localStorage` (the state store is not available before the terminal exists).
 * The key is shared by every terminal of the origin, as the theme cache is.
 */
export function readLookCache(): CliLook | undefined {
    try {
        const v = localStorage.getItem(KEY);
        return v === 'modern' || v === 'legacy' ? v : undefined;
    } catch {
        return undefined;
    }
}

/** Without a value the key is removed. Never throws. */
export function writeLookCache(look?: CliLook): void {
    try {
        if (look) localStorage.setItem(KEY, look);
        else localStorage.removeItem(KEY);
    } catch {
        // localStorage unavailable
    }
}

/** The look the user stored wins over the host's option; `'modern'` by default. */
export function resolveLook(
    hostLook: CliLook | undefined,
    stored: CliLook | undefined,
): CliLook {
    return stored ?? hostLook ?? DEFAULT_LOOK;
}
