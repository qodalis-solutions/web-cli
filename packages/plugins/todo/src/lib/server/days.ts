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

const WEEKDAYS: Record<string, number> = {
    sun: 0, sunday: 0,
    mon: 1, monday: 1,
    tue: 2, tues: 2, tuesday: 2,
    wed: 3, wednesday: 3,
    thu: 4, thur: 4, thurs: 4, thursday: 4,
    fri: 5, friday: 5,
    sat: 6, saturday: 6,
};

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

const weekdayOf = (day: Day): number => new Date(utcOf(day)).getUTCDay();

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

export type DueInput = { ok: true; value: string | null } | { ok: false; message: string };

/**
 * A due date as typed: `today`, `tomorrow`, `yesterday`, a weekday (`fri`, the next one after today),
 * `next week`, `next month`, an offset (`+3d`, `-2d`, `+2w`), `YYYY-MM-DD` or an ISO date-time. A
 * word becomes `YYYY-MM-DD`; an ISO text is sent as typed (the server keeps its date part).
 * `none`, `clear` and `-` mean no date, only where `allowClear` says so.
 */
export function parseDueInput(text: string, options: { allowClear?: boolean } = {}): DueInput {
    const raw = String(text ?? '').trim();
    const word = raw.toLowerCase().replace(/\s+/g, ' ');
    if (!raw) return { ok: false, message: 'a date is empty' };
    if (['none', 'clear', '-'].includes(word)) {
        return options.allowClear ? { ok: true, value: null } : { ok: false, message: `${raw} is not a date` };
    }
    const today = localToday();
    const day = (d: Day): DueInput => ({ ok: true, value: formatDay(d) });
    if (word === 'today') return day(today);
    if (word === 'tomorrow') return day(addDays(today, 1));
    if (word === 'yesterday') return day(addDays(today, -1));
    if (word === 'next week') return day(addDays(today, 7));
    if (word === 'next month') {
        const next = { y: today.m === 12 ? today.y + 1 : today.y, m: today.m === 12 ? 1 : today.m + 1 };
        const last = new Date(Date.UTC(next.y, next.m, 0)).getUTCDate();
        return day({ ...next, d: Math.min(today.d, last) });
    }
    if (word in WEEKDAYS) {
        const ahead = (WEEKDAYS[word] - weekdayOf(today) + 7) % 7 || 7;
        return day(addDays(today, ahead));
    }
    const offset = /^([+-])(\d{1,4})([dw])$/.exec(word);
    if (offset) {
        const n = Number(offset[2]) * (offset[3] === 'w' ? 7 : 1) * (offset[1] === '-' ? -1 : 1);
        return day(addDays(today, n));
    }
    if (/^\d{4}-\d{2}-\d{2}(?:[T ].*)?$/.test(raw)) {
        const parsed = dayOf(raw)!;
        return isRealDay(parsed) ? { ok: true, value: raw } : { ok: false, message: `${raw} is not a real date` };
    }
    return { ok: false, message: `${raw} is not a date: use 2026-12-30, today, tomorrow, a weekday (fri), next week or +3d` };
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
