import { CliNumberOptions, visibleLength } from '@qodalis/cli-core';
import { InputModeHost } from '../input-mode';
import { InputModeBase } from './input-mode-base';

const UP = '\u001B[A';
const DOWN = '\u001B[B';
const RIGHT = '\u001B[C';
const LEFT = '\u001B[D';
const SHIFT_RIGHT = '\u001B[1;2C';
const SHIFT_LEFT = '\u001B[1;2D';
const PAGE_UP = '\u001B[5~';
const PAGE_DOWN = '\u001B[6~';
const HOME = ['\u001B[H', '\u001B[1~', '\u001BOH'];
const END = ['\u001B[F', '\u001B[4~', '\u001BOF'];

/**
 * Input mode for reading a number.
 * Only accepts digits, a minus sign at position 0 (and a dot when the step is fractional).
 * ↑/↓ step the value within min/max; with `slider` a track under the input follows it
 * and ←/→ (one step), Shift+←/→ or PageUp/PageDown (ten), Home/End (min/max) move it.
 * Supports left/right cursor navigation otherwise. Validates min/max on Enter.
 */
export class NumberInputMode extends InputModeBase<number> {
    private buffer: string;
    private cursorPosition: number;
    private hasError = false;
    private readonly step: number;
    private readonly slider: boolean;

    constructor(
        host: InputModeHost,
        resolve: (value: number | null) => void,
        private readonly promptText: string,
        private readonly options?: CliNumberOptions,
    ) {
        super(host, resolve, promptText);
        const step = Math.abs(options?.step ?? 1);
        this.step = step > 0 && isFinite(step) ? step : 1;
        this.slider =
            !!options?.slider && options.min != null && options.max != null && options.max > options.min;
        const start = options?.default ?? (this.slider ? options?.min : undefined);
        this.buffer = start != null ? String(start) : '';
        this.cursorPosition = this.buffer.length;
    }

    activate(): void {
        this.renderLine();
        this.hint([this.slider ? '\u2190/\u2192 step' : '\u2191/\u2193 step', 'enter to submit', 'esc to cancel']);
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
            if (this.buffer === '' || this.buffer === '-') {
                if (this.options?.default != null) {
                    this.finish(this.options.default, String(this.options.default));
                }
                // Otherwise do nothing — require the user to enter a value
                return;
            }

            const value = this.parse();

            if (value === null) {
                this.fail('Please enter a valid number');
                return;
            }

            if (this.options?.min != null && value < this.options.min) {
                this.fail(`Value must be at least ${this.options.min}`);
                return;
            }

            if (this.options?.max != null && value > this.options.max) {
                this.fail(`Value must be at most ${this.options.max}`);
                return;
            }

            this.finish(value, String(value));
        } else if (data === UP) {
            this.stepBy(1, 1);
        } else if (data === DOWN) {
            this.stepBy(-1, 1);
        } else if (this.slider && this.sliderKey(data)) {
            // handled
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
            if (this.cursorPosition > 0) {
                this.cursorPosition--;
                this.renderLine();
            }
        } else if (data === RIGHT) {
            if (this.cursorPosition < this.buffer.length) {
                this.cursorPosition++;
                this.renderLine();
            }
        } else if (data.startsWith('\u001B')) {
            // Ignore other escape sequences
        } else {
            // Only allow digits, and minus at position 0 (a dot once, for a fractional step)
            for (const ch of data) {
                if (ch >= '0' && ch <= '9') {
                    this.buffer =
                        this.buffer.slice(0, this.cursorPosition) +
                        ch +
                        this.buffer.slice(this.cursorPosition);
                    this.cursorPosition++;
                } else if (ch === '-' && this.cursorPosition === 0 && !this.buffer.startsWith('-')) {
                    this.buffer = '-' + this.buffer;
                    this.cursorPosition++;
                } else if (ch === '.' && this.step % 1 !== 0 && !this.buffer.includes('.')) {
                    this.buffer =
                        this.buffer.slice(0, this.cursorPosition) +
                        ch +
                        this.buffer.slice(this.cursorPosition);
                    this.cursorPosition++;
                }
                // Ignore other characters
            }
            this.changed();
        }
    }

    onResize(): void {
        this.renderLine();
        this.refit();
    }

    /** The slider's keys; true when `data` was one of them. */
    private sliderKey(data: string): boolean {
        if (data === RIGHT) this.stepBy(1, 1);
        else if (data === LEFT) this.stepBy(-1, 1);
        else if (data === SHIFT_RIGHT || data === PAGE_UP) this.stepBy(1, 10);
        else if (data === SHIFT_LEFT || data === PAGE_DOWN) this.stepBy(-1, 10);
        else if (HOME.includes(data)) this.setValue(this.options!.min!);
        else if (END.includes(data)) this.setValue(this.options!.max!);
        else return false;
        return true;
    }

    private fail(message: string): void {
        this.hasError = true;
        this.error(message);
    }

    /** The typed text as a number, or null when it is not one. */
    private parse(): number | null {
        if (this.buffer === '' || this.buffer === '-') return null;
        const value = Number(this.buffer);
        return isNaN(value) ? null : value;
    }

    /**
     * Move the value `times` steps up (1) or down (-1). One step past min/max is refused with the error
     * row; several steps stop at the limit.
     */
    private stepBy(direction: 1 | -1, times: number): void {
        const { min, max } = this.options ?? {};
        const current = this.parse();
        let next: number;
        if (current === null) {
            next = this.options?.default ?? min ?? 0;
        } else {
            next = Number((current + direction * this.step * times).toFixed(10));
            const over = max != null && next > max ? max : null;
            const under = min != null && next < min ? min : null;
            if (over !== null || under !== null) {
                const limit = (over ?? under)!;
                if (times > 1 && current !== limit) {
                    next = limit;
                } else if (over !== null) {
                    this.fail(`Value must be at most ${max}`);
                    return;
                } else {
                    this.fail(`Value must be at least ${min}`);
                    return;
                }
            }
        }
        this.setValue(next);
    }

    private setValue(value: number): void {
        this.buffer = String(value);
        this.cursorPosition = this.buffer.length;
        this.changed();
    }

    private changed(): void {
        this.renderLine();
    }

    private buildPrompt(): string {
        const { min, max } = this.options ?? {};
        let hint = '';
        if (min != null && max != null) {
            hint = ` \x1b[2m(${min}–${max})\x1b[0m`;
        } else if (min != null) {
            hint = ` \x1b[2m(min: ${min})\x1b[0m`;
        } else if (max != null) {
            hint = ` \x1b[2m(max: ${max})\x1b[0m`;
        }
        return this.question(`${this.promptText}${hint}`);
    }

    private renderLine(): void {
        const prompt = this.buildPrompt();
        this.redrawLine(prompt, this.buffer, this.cursorPosition);
    }

    /** `  ━━━━●──────  42`: the knob at round((value - min) / (max - min) x (width - 1)). */
    private track(): string {
        const min = this.options!.min!;
        const max = this.options!.max!;
        const width = Math.max(3, Math.min(40, this.host.getTerminalCols() - 12));
        const value = this.parse();
        const ratio = value === null ? 0 : (Math.min(max, Math.max(min, value)) - min) / (max - min);
        const position = Math.round(ratio * (width - 1));
        return (
            `  \x1b[36m${'\u2501'.repeat(position)}\x1b[0m\u25CF` +
            `\x1b[2m${'\u2500'.repeat(width - 1 - position)}\x1b[0m  ${value ?? ''}`
        );
    }

    protected override bodyLines(): string[] {
        return this.slider ? [this.track()] : [];
    }
}
