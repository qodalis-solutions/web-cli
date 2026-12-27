/**
 * Calendar days for server mode. A task's due date is a calendar day (it has no time of day): the
 * server stores and answers `YYYY-MM-DDT00:00:00.000Z` and everyone sees the same day. Words such as
 * `today` are counted from the person's own calendar day, in this terminal's time zone.
 */

/** The clock of server mode; tests move it. */
export const clock = { now: (): Date => new Date() };

export interface Day {
    y: number;
    /** 1-12 */
    m: number;
    d: number;
}

const DAY_MS = 86_400_000;

/** Today in this terminal's time zone. */
export function localToday(): Day {
    const now = clock.now();
    return { y: now.getFullYear(), m: now.getMonth() + 1, d: now.getDate() };
}

const utcOf = (day: Day): number => Date.UTC(day.y, day.m - 1, day.d);

export function addDays(day: Day, n: number): Day {
    const date = new Date(utcOf(day) + n * DAY_MS);
    return { y: date.getUTCFullYear(), m: date.getUTCMonth() + 1, d: date.getUTCDate() };
}

/** Whole days from `a` to `b` (positive: `b` is later). */
export function daysBetween(a: Day, b: Day): number {
    return Math.round((utcOf(b) - utcOf(a)) / DAY_MS);
}

export const formatDay = (day: Day): string =>
    `${String(day.y).padStart(4, '0')}-${String(day.m).padStart(2, '0')}-${String(day.d).padStart(2, '0')}`;

/** Whether the day exists (31 February does not). */
function isRealDay(day: Day): boolean {
    const date = new Date(utcOf(day));
    return date.getUTCFullYear() === day.y && date.getUTCMonth() === day.m - 1 && date.getUTCDate() === day.d;
}

/** The day a stored due date names: its date part, exactly as written. */
export function dayOf(dueAt: string | null | undefined): Day | null {
    const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(dueAt ?? '');
    return match ? { y: Number(match[1]), m: Number(match[2]), d: Number(match[3]) } : null;
}

/** The server's `today` (`YYYY-MM-DD`, answered by `GET /my-work/count`), or undefined when it is missing or not a real day. */
export function parseServerToday(text: unknown): Day | undefined {
    const day = typeof text === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(text) ? dayOf(text) : null;
    return day && isRealDay(day) ? day : undefined;
}

/**
 * A due date for a person: `today`, `tomorrow`, `in 3 days`, `yesterday (overdue)`, `3 days ago
 * (overdue)`, or the date when it is far away. A day before today is overdue unless the task is done;
 * a task due today is not.
 */
export function relativeDue(dueAt: string | null | undefined, done: boolean, today: Day = localToday()): { text: string; overdue: boolean } {
    const due = dayOf(dueAt);
    if (!due) return { text: '', overdue: false };
    const diff = daysBetween(today, due);
    const overdue = diff < 0 && !done;
    const mark = overdue ? ' (overdue)' : '';
    if (diff === 0) return { text: 'today', overdue };
    if (diff === 1) return { text: 'tomorrow', overdue };
    if (diff === -1) return { text: `yesterday${mark}`, overdue };
    if (diff > 1 && diff <= 14) return { text: `in ${diff} days`, overdue };
    if (diff < -1 && diff >= -14) return { text: `${-diff} days ago${mark}`, overdue };
    return { text: `${formatDay(due)}${mark}`, overdue };
}

/** The local calendar day of a local item's stored due instant (the local list keeps midnight as an ISO instant). */
export function localDayOfInstant(iso: string | undefined): string | null {
    if (!iso) return null;
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return null;
    return formatDay({ y: date.getFullYear(), m: date.getMonth() + 1, d: date.getDate() });
}
