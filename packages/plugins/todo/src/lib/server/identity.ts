import { clock } from './days';
import { TasksApiError, TasksClient } from './tasks-client';

/** Who the server says is signed in: the server account, not the terminal's own user. `id` is missing when the server only says the name. */
export interface Identity {
    id?: string;
    name: string;
}

const KEEP_MS = 60_000;
const cache = new Map<string, { at: number; value: Identity | undefined }>();

export function resetIdentity(): void {
    cache.clear();
}

/** The server account of the session this client sends: `GET /sessions/current`, else the name from `GET /auth/me`. Kept for a minute. */
export async function identityOf(client: TasksClient): Promise<Identity | undefined> {
    const key = client.identityKey;
    const now = clock.now().getTime();
    const hit = cache.get(key);
    if (hit && now - hit.at < KEEP_MS) return hit.value;
    let value: Identity | undefined;
    try {
        const session = await client.session();
        if (session?.user?.id && session.user.name) value = { id: String(session.user.id), name: String(session.user.name) };
    } catch (err) {
        if (!(err instanceof TasksApiError)) throw err;
    }
    if (!value) {
        try {
            const me = await client.authMe();
            if (me?.username) value = { name: String(me.username) };
        } catch (err) {
            if (!(err instanceof TasksApiError)) throw err;
        }
    }
    cache.set(key, { at: now, value });
    return value;
}
