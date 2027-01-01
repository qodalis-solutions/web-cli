import { CliDateOptions, visibleLength } from '@qodalis/cli-core';
import { InputModeHost } from '../input-mode';
import { InputModeBase } from './input-mode-base';

const UP = '\u001B[A';
const DOWN = '\u001B[B';
const RIGHT = '\u001B[C';
const LEFT = '\u001B[D';
const PAGE_UP = '\u001B[5~';
const PAGE_DOWN = '\u001B[6~';
const MONTHS = [
    'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December',
];

/**
 * Input mode for reading a date string with format validation.
 * Supports YYYY, MM, DD tokens with configurable separators.
 * Validates calendar correctness (including leap years) and optional min/max range.
 * A month grid sits under the input (when the terminal is at least 24 x 12): ←/→ one day,
 * ↑/↓ one week, PageUp/PageDown one month, `t` today; typed digits edit the text and the grid follows.
 */
export class DateInputMode extends InputModeBase<string> {
    private buffer: string;
    private cursorPosition: number;
    private hasError = false;
    private readonly format: string;
    private readonly separator: string;
    /** The month the grid shows. */
    private view: { year: number; month: number };
    /** The last valid date the text held (or the default): the arrows start from it while the text is not a date. */
    private lastValid: Date | null = null;

    constructor(
        host: InputModeHost,
        resolve: (value: string | null) => void,
        private readonly promptText: string,
        private readonly options?: CliDateOptions,
    ) {
        super(host, resolve, promptText);
        this.format = options?.format ?? 'YYYY-MM-DD';
        this.separator = this.extractSeparator(this.format);
        this.buffer = options?.default ?? '';
        this.cursorPosition = this.buffer.length;
        this.lastValid = this.parseValid();
        const start = this.lastValid ?? this.today();
        this.view = { year: start.getFullYear(), month: start.getMonth() };
    }

    activate(): void {
        this.renderLine();
        this.hint(['\u2190/\u2192 day', '\u2191/\u2193 week', 'enter to submit', 'esc to cancel']);
    }

    protected override cursorColumn(): number {
        return visibleLength(this.buildPrompt()) + visibleLength(this.buffer.slice(0, this.cursorPosition));
    }

    async handleInput(data: string): Promise<void> {
        if (this.hasError) {
            this.hasError = false;
            this.error(null);
        }

        if (data === '\r') {
            const error = this.validateBuffer();
            if (error) {
                this.hasError = true;
                this.error(error);
                return;
            }
            this.finish(this.buffer, this.buffer);
        } else if (data === '\u007F') {
            // Backspace
            if (this.cursorPosition > 0) {
                this.buffer =
                    this.buffer.slice(0, this.cursorPosition - 1) +
                    this.buffer.slice(this.cursorPosition);
                this.cursorPosition--;
                this.changed();
            }
        } else if (data === LEFT) {
            this.moveDays(-1);
        } else if (data === RIGHT) {
            this.moveDays(1);
        } else if (data === UP) {
            this.moveDays(-7);
        } else if (data === DOWN) {
            this.moveDays(7);
        } else if (data === PAGE_UP) {
            this.moveMonths(-1);
        } else if (data === PAGE_DOWN) {
            this.moveMonths(1);
        } else if (data === 't') {
            this.select(this.today());
        } else if (data.startsWith('\u001B')) {
            // Ignore other escape sequences
        } else {
            for (const ch of data) {
                if ((ch >= '0' && ch <= '9') || ch === this.separator) {
                    this.buffer =
                        this.buffer.slice(0, this.cursorPosition) +
                        ch +
                        this.buffer.slice(this.cursorPosition);
                    this.cursorPosition++;
                }
                // Ignore all other characters
            }
            this.changed();
        }
    }

    onResize(): void {
        this.renderLine();
        this.refit();
    }

    /** Whether the terminal has room for the grid under the input: 24 x 12. */
    private gridFits(): boolean {
        return this.host.getTerminalCols() >= 24 && (this.host.getTerminalRows?.() ?? 24) >= 12;
    }

    protected override bodyLines(): string[] {
        return this.gridFits() ? this.gridLines() : [];
    }

    /** After the text changed: the grid follows a valid date. */
    private changed(): void {
        const date = this.parseValid();
        if (date) {
            this.lastValid = date;
            this.view = { year: date.getFullYear(), month: date.getMonth() };
        }
        this.renderLine();
    }

    private today(): Date {
        const now = new Date();
        return new Date(now.getFullYear(), now.getMonth(), now.getDate());
    }

    /** The date in the buffer, or null when it is not a real calendar date. */
    private parseValid(): Date | null {
        const parsed = this.parseBuffer();
        if (!parsed) return null;
        const { year, month, day } = parsed;
        if (month < 1 || month > 12 || day < 1 || day > this.daysInMonth(year, month)) return null;
        const date = new Date(2000, 0, 1);
        date.setFullYear(year, month - 1, day);
        return date;
    }

    /** Where the arrows start: the date in the text, else the last valid one, else today kept inside min/max (`fresh`). */
    private anchor(): { date: Date; fresh: boolean } {
        const valid = this.parseValid() ?? this.lastValid;
        if (valid) return { date: valid, fresh: false };
        let date = this.today();
        const min = this.options?.min ? this.parseDate(this.options.min) : null;
        const max = this.options?.max ? this.parseDate(this.options.max) : null;
        if (min && date < min) date = min;
        if (max && date > max) date = max;
        return { date, fresh: true };
    }

    private moveDays(days: number): void {
        const { date, fresh } = this.anchor();
        if (fresh) return this.select(date);
        const next = new Date(date);
        next.setDate(next.getDate() + days);
        this.select(next);
    }

    /** One month on: the same day, or the last day of a shorter month (31 Jan -> 28/29 Feb). */
    private moveMonths(months: number): void {
        const { date: base, fresh } = this.anchor();
        if (fresh) return this.select(base);
        const first = new Date(base);
        first.setDate(1);
        first.setMonth(first.getMonth() + months);
        first.setDate(Math.min(base.getDate(), this.daysInMonth(first.getFullYear(), first.getMonth() + 1)));
        this.select(first);
    }

    /** Make `date` the value, unless it is outside min/max: then the error row says so. */
    private select(date: Date): void {
        const refusal = this.rangeError(date);
        if (refusal) {
            this.hasError = true;
            this.error(refusal);
            return;
        }
        this.buffer = this.format_(date);
        this.cursorPosition = this.buffer.length;
        this.changed();
    }

    /** The date written in the format, e.g. `2024-02-29`. */
    private format_(date: Date): string {
        const parts = this.format.split(this.separator).map((token) => {
            const t = token.toUpperCase();
            if (t === 'YYYY') return String(date.getFullYear()).padStart(4, '0');
            if (t === 'MM') return String(date.getMonth() + 1).padStart(2, '0');
            if (t === 'DD') return String(date.getDate()).padStart(2, '0');
            return token;
        });
        return parts.join(this.separator);
    }

    /** `Date must not be before ...` when `date` is outside min/max, else null. */
    private rangeError(date: Date): string | null {
        if (this.options?.min) {
            const min = this.parseDate(this.options.min);
            if (min && date < min) return `Date must not be before ${this.options.min}`;
        }
        if (this.options?.max) {
            const max = this.parseDate(this.options.max);
            if (max && date > max) return `Date must not be after ${this.options.max}`;
        }
        return null;
    }

    /** The month grid: title, weekday header and six week rows (Monday first). */
    private gridLines(): string[] {
        const { year, month } = this.view;
        const selected = this.parseValid();
        const today = this.today();
        const lines = [`  \x1b[1m${MONTHS[month]} ${year}\x1b[0m`, '  \x1b[2mMo Tu We Th Fr Sa Su\x1b[0m'];
        const first = new Date(2000, 0, 1);
        first.setFullYear(year, month, 1);
        const offset = (first.getDay() + 6) % 7;
        const days = this.daysInMonth(year, month + 1);
        for (let week = 0; week < 6; week++) {
            const cells: string[] = [];
            for (let column = 0; column < 7; column++) {
                const day = week * 7 + column - offset + 1;
                if (day < 1 || day > days) {
                    cells.push('  ');
                    continue;
                }
                const date = new Date(2000, 0, 1);
                date.setFullYear(year, month, day);
                let style = '';
                if (this.rangeError(date)) style += '\x1b[2m';
                if (date.getTime() === today.getTime()) style += '\x1b[4m';
                if (selected && date.getTime() === selected.getTime()) style += '\x1b[7m';
                const text = String(day).padStart(2, ' ');
                cells.push(style ? `${style}${text}\x1b[0m` : text);
            }
            lines.push(`  ${cells.join(' ')}`);
        }
        return lines;
    }

    private buildPrompt(): string {
        return this.question(`${this.promptText} \x1b[2m(${this.format})\x1b[0m`);
    }

    private renderLine(): void {
        const prompt = this.buildPrompt();
        this.redrawLine(prompt, this.buffer, this.cursorPosition);
    }

    /**
     * Extract the separator character from a format string.
     * Returns the first non-alphabetic character found (e.g., '-' from 'YYYY-MM-DD').
     * Defaults to '-' if none is found.
     */
    private extractSeparator(format: string): string {
        for (const ch of format) {
            if (ch < 'A' || ch > 'z' || (ch > 'Z' && ch < 'a')) {
                return ch;
            }
        }
        return '-';
    }

    /**
     * Parse the buffer according to the current format string.
     * Returns { year, month, day } or null if parsing fails.
     */
    private parseBuffer(): { year: number; month: number; day: number } | null {
        const parts = this.buffer.split(this.separator);
        const formatParts = this.format.split(this.separator);

        if (parts.length !== formatParts.length) return null;

        let year = 0, month = 0, day = 0;

        for (let i = 0; i < formatParts.length; i++) {
            const token = formatParts[i].toUpperCase();
            const value = parseInt(parts[i], 10);
            if (isNaN(value)) return null;

            if (token === 'YYYY') year = value;
            else if (token === 'MM') month = value;
            else if (token === 'DD') day = value;
        }

        return { year, month, day };
    }

    /**
     * Validate the buffer as a real calendar date.
     * Returns an error message string or null if valid.
     */
    private validateBuffer(): string | null {
        if (!this.buffer) {
            return `Please enter a date in ${this.format} format`;
        }

        const parsed = this.parseBuffer();
        if (!parsed) {
            return `Invalid date format, expected ${this.format}`;
        }

        const { year, month, day } = parsed;

        if (month < 1 || month > 12) {
            return 'Month must be between 1 and 12';
        }

        const maxDay = this.daysInMonth(year, month);
        if (day < 1 || day > maxDay) {
            return `Day must be between 1 and ${maxDay} for the given month`;
        }

        // Min/max validation
        const current = new Date(2000, 0, 1);
        current.setFullYear(year, month - 1, day);
        const refusal = this.rangeError(current);
        if (refusal) return refusal;

        return null;
    }

    /**
     * Returns the number of days in a given month (accounting for leap years).
     */
    private daysInMonth(year: number, month: number): number {
        // Day 0 of the next month = last day of the current month
        return new Date(year, month, 0).getDate();
    }

    /**
     * Parse a date string (in the same format as this mode) into a Date object.
     */
    private parseDate(dateStr: string): Date | null {
        const parts = dateStr.split(this.separator);
        const formatParts = this.format.split(this.separator);

        if (parts.length !== formatParts.length) return null;

        let year = 0, month = 0, day = 0;

        for (let i = 0; i < formatParts.length; i++) {
            const token = formatParts[i].toUpperCase();
            const value = parseInt(parts[i], 10);
            if (isNaN(value)) return null;

            if (token === 'YYYY') year = value;
            else if (token === 'MM') month = value;
            else if (token === 'DD') day = value;
        }

        return new Date(year, month - 1, day);
    }
}
