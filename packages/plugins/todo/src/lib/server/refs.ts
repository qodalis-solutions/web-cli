import { StatusCategory, StatusView } from './models';

/** `rb-42` as `RB-42`; an id and anything else are left as they are. */
export function normalizeRef(text: string): string {
    const t = String(text ?? '').trim();
    return /^[A-Za-z][A-Za-z0-9]{1,9}-\d+$/.test(t) ? t.toUpperCase() : t;
}

/** The project key of a ref (`RB-42`), or undefined for an id. */
export function keyOfRef(ref: string): string | undefined {
    return /^([A-Z][A-Z0-9]{1,9})-\d+$/.exec(ref)?.[1];
}

export const normalizeKey = (text: string): string => String(text ?? '').trim().toUpperCase();

/** A person as typed: `@ann` and `ann` are `ann`. */
export const personName = (text: string): string => String(text ?? '').trim().replace(/^@/, '');

/** A name compared loosely: case, and spaces, `-` and `_` count alike (`in-progress` is `In progress`). */
export const looseName = (text: string): string => String(text ?? '').trim().toLowerCase().replace(/[\s_-]+/g, ' ');

const byPosition = <T extends { position?: number }>(list: readonly T[]): T[] => [...list].sort((a, b) => (a.position ?? 0) - (b.position ?? 0));

/** A status by id or by name (loosely): the one matcher of every command. */
export function pickStatus<T extends StatusView>(statuses: readonly T[], text: string): T | undefined {
    const t = String(text ?? '').trim();
    return statuses.find((s) => s.id === t) ?? byPosition(statuses).find((s) => looseName(s.name) === looseName(t));
}

/** The first status of a category, in the order of the workflow. */
export function firstOfCategory<T extends StatusView>(statuses: readonly T[], category: StatusCategory): T | undefined {
    return byPosition(statuses).find((s) => s.category === category);
}

/** Where `toggle` sends a task: a done task goes back to the first `todo` status, any other one to the first `done` status. */
export function toggleTarget<T extends StatusView>(statuses: readonly T[], current: StatusCategory): T | undefined {
    return firstOfCategory(statuses, current === 'done' ? 'todo' : 'done');
}

export const PRIORITIES = ['none', 'low', 'medium', 'high', 'urgent'] as const;

/** A priority as typed (`high`, `p2`, `3`), or undefined when it is none of them. */
export function parsePriority(text: string): (typeof PRIORITIES)[number] | undefined {
    const t = String(text ?? '').trim().toLowerCase();
    const alias: Record<string, (typeof PRIORITIES)[number]> = {
        med: 'medium', normal: 'medium', crit: 'urgent', critical: 'urgent',
        p1: 'urgent', p2: 'high', p3: 'medium', p4: 'low',
        '0': 'none', '1': 'low', '2': 'medium', '3': 'high', '4': 'urgent',
    };
    return (PRIORITIES as readonly string[]).includes(t) ? (t as (typeof PRIORITIES)[number]) : alias[t];
}
