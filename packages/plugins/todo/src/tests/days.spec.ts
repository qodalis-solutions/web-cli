import {
    addDays,
    parseServerToday,
    clock,
    dayOf,
    formatDay,
    relativeDue,
} from '../lib/server/days';

/** Put "now" at a local date and time. */
function setNow(y: number, m: number, d: number, h = 12, min = 0): void {
    clock.now = () => new Date(y, m - 1, d, h, min, 0);
}

describe('server mode days', () => {
    afterEach(() => {
        clock.now = () => new Date();
    });

    describe('relativeDue', () => {
        beforeEach(() => setNow(2026, 12, 28));
        const at = (day: string) => `${day}T00:00:00.000Z`;

        it('shows today, tomorrow and days ahead', () => {
            expect(relativeDue(at('2026-12-28'), false).text).toBe('today');
            expect(relativeDue(at('2026-12-29'), false).text).toBe('tomorrow');
            expect(relativeDue(at('2026-12-31'), false).text).toBe('in 3 days');
        });

        it('marks a past day overdue unless the task is done', () => {
            expect(relativeDue(at('2026-12-27'), false)).toEqual({ text: 'yesterday (overdue)', overdue: true });
            expect(relativeDue(at('2026-12-25'), false).text).toBe('3 days ago (overdue)');
            expect(relativeDue(at('2026-12-27'), true)).toEqual({ text: 'yesterday', overdue: false });
        });

        it('a task due today is not overdue', () => {
            expect(relativeDue(at('2026-12-28'), false).overdue).toBe(false);
        });

        it('shows the date for far days', () => {
            expect(relativeDue(at('2027-03-01'), false).text).toBe('2027-03-01');
        });

        it('keeps the day around midnight, whatever the time zone', () => {
            // the stored day is a calendar day, so it is the same 28th at 00:05 and at 23:55
            setNow(2026, 12, 28, 0, 5);
            expect(relativeDue(at('2026-12-28'), false).text).toBe('today');
            setNow(2026, 12, 28, 23, 55);
            expect(relativeDue(at('2026-12-28'), false).text).toBe('today');
            setNow(2026, 12, 29, 0, 1);
            expect(relativeDue(at('2026-12-28'), false).text).toBe('yesterday (overdue)');
        });

        it('counts from the server\'s today when it is given, not from the terminal\'s day', () => {
            // the terminal is on the 28th, the server's day is already the 29th
            const today = parseServerToday('2026-12-29');
            expect(relativeDue(at('2026-12-29'), false, today!).text).toBe('today');
            expect(relativeDue(at('2026-12-28'), false, today!).text).toBe('yesterday (overdue)');
            expect(relativeDue(at('2026-12-28'), false).text).toBe('today');
        });

        it('reads the server day only when it is a real YYYY-MM-DD', () => {
            expect(parseServerToday('2026-12-29')).toEqual({ y: 2026, m: 12, d: 29 });
            expect(parseServerToday(undefined)).toBeUndefined();
            expect(parseServerToday('soon')).toBeUndefined();
        });

        it('shows nothing for no date', () => {
            expect(relativeDue(null, false)).toEqual({ text: '', overdue: false });
        });
    });

    it('addDays and formatDay cross month and year ends', () => {
        expect(formatDay(addDays({ y: 2026, m: 12, d: 31 }, 1))).toBe('2027-01-01');
        expect(dayOf('2026-12-30T00:00:00.000Z')).toEqual({ y: 2026, m: 12, d: 30 });
        expect(dayOf(null)).toBeNull();
    });
});
