import { InputModeHost } from '../input-mode';
import { InputModeBase } from './input-mode-base';

/**
 * Input mode for reading a yes/no confirmation, drawn as `? Question  ❯ Yes   No`.
 *
 * - `y` / `n` (any case) answer at once
 * - Left/Right arrows and Tab move the choice, Enter takes the current one
 * - `defaultValue` is the choice the prompt starts on
 */
export class ConfirmInputMode extends InputModeBase<boolean> {
    private current: boolean;

    constructor(
        host: InputModeHost,
        resolve: (value: boolean | null) => void,
        private readonly promptText: string,
        private readonly defaultValue: boolean = false,
    ) {
        super(host, resolve, promptText);
        this.current = defaultValue;
    }

    activate(): void {
        this.host.terminal.write('\x1b[?25l');
        this.renderLine();
        this.hint(['\u2190/\u2192 navigate', 'y/n', 'enter to select', 'esc to cancel']);
    }

    private choice(value: boolean): string {
        const text = value ? 'Yes' : 'No';
        return value === this.current ? `\x1b[36m\u276F\x1b[0m \x1b[1m${text}\x1b[0m` : text;
    }

    async handleInput(data: string): Promise<void> {
        if (data === '\r') {
            this.answer(this.current);
        } else if (data === '\x1b[D') {
            this.select(true);
        } else if (data === '\x1b[C') {
            this.select(false);
        } else if (data === '\t' || data === '\x1b[Z') {
            this.select(!this.current);
        } else if (data === 'y' || data === 'Y') {
            this.answer(true);
        } else if (data === 'n' || data === 'N') {
            this.answer(false);
        }
        // Everything else is ignored
    }

    onResize(): void {
        // The terminal re-wrapped the old row: go back to where it began, clear it and what follows
        const up = this.firstRowUp();
        this.host.terminal.write((up > 0 ? `\x1b[${up}A` : '') + '\r\x1b[J');
        this.renderLine();
        this.refit();
    }

    /** How many rows above the cursor the question's first row is, read from the terminal's buffer. */
    private firstRowUp(): number {
        const buffer = (this.host.terminal as { buffer?: { active?: any } } | undefined)?.buffer?.active;
        if (!buffer) return 0;
        const key = `? ${this.label(this.promptText)}`.slice(0, 12);
        for (let up = 0; up <= Math.min(buffer.cursorY, 200); up++) {
            const line = buffer.getLine(buffer.baseY + buffer.cursorY - up);
            if (!line) break;
            if (!line.isWrapped && line.translateToString(true).startsWith(key)) return up;
        }
        return 0;
    }

    private answer(value: boolean): void {
        this.finish(value, value ? 'Yes' : 'No');
    }

    private select(value: boolean): void {
        if (value === this.current) return;
        this.current = value;
        this.renderLine();
    }

    private renderLine(): void {
        const text = `${this.label(this.promptText)}  ${this.choice(true)}   ${this.choice(false)}`;
        this.host.terminal.write('\x1b[2K\r' + this.question(text));
    }
}
