import { ICliStateStore } from '@qodalis/cli-core';

/** The Web Locks API of the page, when there is one; tests and old browsers have none. */
export const pushLocks: { api: () => any } = { api: () => (typeof navigator !== 'undefined' ? (navigator as any).locks : undefined) };

/** A "push in progress" mark older than this is stale (the tab that set it was closed). */
export const STALE_MS = 2 * 60_000;

export const BUSY = Symbol('busy');

/**
 * Runs `work` as the only push of this server and account: under a Web Lock when the browser has them (across tabs), and with a mark and its
 * time in the state otherwise (and as well, for the browsers that share the state across tabs). Returns {@link BUSY} when another push runs.
 */
export async function withPushLock<T>(state: ICliStateStore, key: string, work: () => Promise<T>): Promise<T | typeof BUSY> {
    const guarded = async (): Promise<T | typeof BUSY> => {
        let took = false;
        await state.update((s) => {
            const marks = (s['pushing'] as Record<string, string> | undefined) ?? {};
            const at = Date.parse(marks[key] ?? '');
            if (Number.isFinite(at) && Date.now() - at < STALE_MS) return {};
            took = true;
            return { pushing: { ...marks, [key]: new Date().toISOString() } };
        });
        if (!took) return BUSY;
        try {
            return await work();
        } finally {
            await state.update((s) => {
                const { [key]: _gone, ...rest } = (s['pushing'] as Record<string, string> | undefined) ?? {};
                return { pushing: rest };
            });
        }
    };
    const locks = pushLocks.api();
    if (!locks?.request) return guarded();
    return locks.request(`qodalis-todo-push:${key}`, { ifAvailable: true }, async (lock: unknown) => (lock ? guarded() : BUSY));
}
