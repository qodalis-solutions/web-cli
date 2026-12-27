import { Day, clock, parseServerToday } from './days';
import { TasksClient } from './tasks-client';

/** How long the server's day is kept: short, so it is never yesterday's after midnight. */
const KEEP_MS = 10_000;

const cache = new Map<string, { at: number; today: Day | undefined }>();

export function resetServerToday(): void {
    cache.clear();
}

/**
 * The day the server counts from (its tasks time zone), read with `GET /my-work/count` and kept for a few seconds. Undefined when the server
 * does not say (an older one) or cannot be asked: the caller then counts from the terminal's own day.
 */
export async function serverToday(client: TasksClient): Promise<Day | undefined> {
    const now = clock.now().getTime();
    const hit = cache.get(client.serverName);
    if (hit && now - hit.at < KEEP_MS) return hit.today;
    let today: Day | undefined;
    try {
        today = parseServerToday((await client.myWorkCount()).today);
    } catch {
        today = undefined;
    }
    cache.set(client.serverName, { at: now, today });
    return today;
}
