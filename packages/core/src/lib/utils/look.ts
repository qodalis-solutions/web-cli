/** The look of the CLI: `'modern'` is the refreshed one, `'legacy'` the 3.6 one. */
export type CliLook = 'modern' | 'legacy';

export const DEFAULT_LOOK: CliLook = 'modern';

const KEY = 'qodalis-cli:look';

/** What the page load first read from the cache (the object tells "read, nothing stored" from "not read yet"). */
let loaded: { look: CliLook | undefined } | undefined;

/**
 * The look the user chose with `configure`, kept in `localStorage` (the state store is not available before the terminal exists).
 * The key is shared by every terminal of the origin, as the theme cache is. The value is read once per page load and kept:
 * `writeLookCache` changes the storage for the next load, so every engine and panel of one page shows the same look.
 */
export function readLookCache(): CliLook | undefined {
    if (!loaded) {
        let look: CliLook | undefined;
        try {
            const v = localStorage.getItem(KEY);
            look = v === 'modern' || v === 'legacy' ? v : undefined;
        } catch {
            // storage unavailable
        }
        loaded = { look };
    }
    return loaded.look;
}

/** Without a value the key is removed. Writes the storage only (read by the next page load); never throws. */
export function writeLookCache(look?: CliLook): void {
    try {
        if (look) localStorage.setItem(KEY, look);
        else localStorage.removeItem(KEY);
    } catch {
        // localStorage unavailable
    }
}

/** @internal For tests only: forgets the value `readLookCache` kept, so the next read goes to the storage again. */
export function resetLookCacheForSpecs(): void {
    loaded = undefined;
}

/** The look the user stored wins over the host's option; `'modern'` by default. */
export function resolveLook(
    hostLook: CliLook | undefined,
    stored: CliLook | undefined,
): CliLook {
    return stored ?? hostLook ?? DEFAULT_LOOK;
}
