import { ICliStateStore } from '@qodalis/cli-core';

/** The Web Locks API of the page, when there is one; tests and old browsers have none. */
export const pushLocks: { api: () => any } = { api: () => (typeof navigator !== 'undefined' ? (navigator as any).locks : undefined) };

/** A "push in progress" mark older than this is stale (the tab that set it was closed). */
export const STALE_MS = 2 * 60_000;

export const BUSY = Symbol('busy');

/**
 * Runs `work` as the only push of this server and account. With the Web Locks API (across tabs, released by the browser when a tab closes) the
 * lock is the only guard: a mark in the state could outlive a closed tab and refuse pushes for no reason. Without Web Locks a mark and its time
 * in the state is the guard (stale after 2 minutes; a mark dated in the future is stale too). Returns {@link BUSY} when another push runs.
 */
export async function withPushLock<T>(state: ICliStateStore, key: string, work: () => Promise<T>): Promise<T | typeof BUSY> {
    const locks = pushLocks.api();
    if (locks?.request) {
        return locks.request(`qodalis-todo-push:${key}`, { ifAvailable: true }, async (lock: unknown) => (lock ? work() : BUSY));
    }
    let took = false;
    await state.update((s) => {
        const marks = (s['pushing'] as Record<string, string> | undefined) ?? {};
        const at = Date.parse(marks[key] ?? '');
        const now = Date.now();
        if (Number.isFinite(at) && at <= now && now - at < STALE_MS) return {};
        took = true;
        return { pushing: { ...marks, [key]: new Date(now).toISOString() } };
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
}
