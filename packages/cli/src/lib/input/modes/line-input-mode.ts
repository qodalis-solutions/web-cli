import { CliLineOptions, truncateToWidth, visibleLength } from '@qodalis/cli-core';
import { InputModeHost } from '../input-mode';
import { InputModeBase } from './input-mode-base';
import { applyEditingKey, CliKillRing, CliLineBuffer } from '../cli-line-buffer';

const codePoints = (text: string): string[] => Array.from(text);

/**
 * Input mode for reading a single line of text.
 * Supports default value, placeholder, validation (also while typing), suggestions shown as
 * ghost text (Tab or → accepts), a length limit with a counter, and cursor navigation.
 */
export class LineInputMode extends InputModeBase<string> {
    private buffer: string;
    private cursorPosition: number;
    private hasError = false;
    private readonly killRing: CliKillRing = { text: '' };
    /** The best suggestion so far (whole text); it shows as ghost text while it still starts with the buffer. */
    private suggestion = '';
    /** Counts the asks for suggestions: an answer for an older value is ignored. */
    private suggestionSeq = 0;
    private readonly hints = ['enter to submit', 'esc to cancel'];

    constructor(
        host: InputModeHost,
        resolve: (value: string | null) => void,
        private readonly promptText: string,
        private readonly options?: CliLineOptions,
    ) {
        super(host, resolve, promptText);
        this.buffer = options?.default ?? '';
        this.cursorPosition = this.buffer.length;
    }

    activate(): void {
        this.host.writeToTerminal(this.question(this.promptText));
        if (this.buffer) {
            this.host.writeToTerminal(this.buffer);
        } else if (this.options?.placeholder) {
            const placeholder = this.placeholder();
            this.host.writeToTerminal(`\x1b[2m${placeholder}\x1b[0m`);
            this.host.terminal.write(`\x1b[${visibleLength(placeholder)}D`);
        }
        this.hint(this.hints);
        void this.updateSuggestion();
    }

    protected override cursorColumn(): number {
        return visibleLength(this.question(this.promptText)) + visibleLength(this.buffer.slice(0, this.cursorPosition));
    }

    /** The error and hint rows; with `maxLength` the count `3/12` (dim) sits at the right end of the hint row. */
    protected override footerLines(): string[] {
        const lines = super.footerLines();
        const max = this.options?.maxLength;
        if (max == null || lines.length === 0) return lines;
        const count = `${codePoints(this.buffer).length}/${max}`;
        const room = this.host.getTerminalCols() - 1 - visibleLength(lines[lines.length - 1]) - count.length;
        if (room >= 1) {
            lines[lines.length - 1] += `${' '.repeat(room)}\x1b[2m${count}\x1b[0m`;
        }
        return lines;
    }

    async handleInput(data: string): Promise<void> {
        const validateOnType = !!this.options?.validateOnType;
        if (this.hasError && !validateOnType) {
            this.hasError = false;
            this.error(null);
        }

        if (data === '\r') {
            if (this.options?.validate) {
                const error = this.options.validate(this.buffer);
                if (error) {
                    this.hasError = !validateOnType;
                    this.error(error);
                    return;
                }
            }
            this.finish(this.buffer, this.buffer);
        } else if (data === '\u007F') {
            // Backspace: one character (a surrogate pair counts as one)
            if (this.cursorPosition > 0) {
                const before = codePoints(this.buffer.slice(0, this.cursorPosition));
                const removed = before.pop()!;
                this.buffer = before.join('') + this.buffer.slice(this.cursorPosition);
                this.cursorPosition -= removed.length;
                this.changed();
            }
        } else if (data === '\u001B[D') {
            // Left arrow
            if (this.cursorPosition > 0) {
                const before = codePoints(this.buffer.slice(0, this.cursorPosition));
                this.cursorPosition -= before.pop()!.length;
                this.renderLine();
            }
        } else if (data === '\u001B[C' || data === '\t') {
            if (this.acceptSuggestion()) {
                this.changed();
            } else if (data === '\u001B[C') {
                // Right arrow
                if (this.cursorPosition < this.buffer.length) {
                    this.cursorPosition += codePoints(this.buffer.slice(this.cursorPosition))[0].length;
                    this.renderLine();
                }
            }
            // a Tab without a suggestion is ignored: it never goes into the text
        } else if (this.applyEditingKey(data)) {
            // Home/End, Ctrl+A/E/U/K/W/Y, Delete
        } else if (data.startsWith('\u001B')) {
            // Ignore other escape sequences
        } else {
            this.insert(data);
        }
    }

    onResize(): void {
        this.renderLine();
        this.refit();
    }

    /** Insert typed or pasted text at the cursor: one line, control characters dropped, cut to `maxLength`. */
    private insert(data: string): void {
        let text = data.replace(/[\u0000-\u001f\u007f]+/g, '');
        const max = this.options?.maxLength;
        if (max != null) {
            text = codePoints(text).slice(0, Math.max(0, max - codePoints(this.buffer).length)).join('');
        }
        if (!text) return;
        this.buffer =
            this.buffer.slice(0, this.cursorPosition) +
            text +
            this.buffer.slice(this.cursorPosition);
        this.cursorPosition += text.length;

        this.changed();
    }

    private applyEditingKey(data: string): boolean {
        const line = new CliLineBuffer();
        line.setText(this.buffer);
        line.cursorPosition = this.cursorPosition;
        if (!applyEditingKey(line, data, this.killRing)) return false;
        this.buffer = line.text;
        this.cursorPosition = line.cursorPosition;
        const max = this.options?.maxLength;
        if (max != null && codePoints(this.buffer).length > max) {
            this.buffer = codePoints(this.buffer).slice(0, max).join('');
            this.cursorPosition = Math.min(this.cursorPosition, this.buffer.length);
        }
        this.changed();
        return true;
    }

    /** After the text changed: validate while typing, update the counter, redraw, ask for suggestions. */
    private changed(): void {
        this.renderLine();
        if (this.options?.validateOnType) {
            this.error(this.options.validate?.(this.buffer) ?? null);
        }
        void this.updateSuggestion();
    }

    /** The rest of the suggestion after the typed text, while the cursor is at the end. */
    private ghost(): string {
        const typed = this.buffer;
        if (!this.suggestion || !typed || this.cursorPosition !== typed.length) return '';
        if (this.suggestion.length <= typed.length || !this.suggestion.toLowerCase().startsWith(typed.toLowerCase())) {
            return '';
        }
        return this.suggestion.slice(typed.length);
    }

    /** Take the ghost text into the buffer (Tab, →). False when there is none. */
    private acceptSuggestion(): boolean {
        if (!this.ghost()) return false;
        this.buffer = this.suggestion;
        this.cursorPosition = this.buffer.length;
        return true;
    }

    /** Ask the `suggestions` option for the typed text; an answer that arrives for an older value is dropped. */
    private async updateSuggestion(): Promise<void> {
        const source = this.options?.suggestions;
        if (!source) return;
        const seq = ++this.suggestionSeq;
        const value = this.buffer;
        let list: string[];
        if (!value) {
            list = [];
        } else if (Array.isArray(source)) {
            list = source;
        } else {
            try {
                list = await source(value);
            } catch {
                // suggestions are a convenience: a failing source leaves the line as it is
                list = [];
            }
        }
        if (seq !== this.suggestionSeq || this.isResolved) return;
        const lower = value.toLowerCase();
        const best = list.find((s) => s.length > value.length && s.toLowerCase().startsWith(lower)) ?? '';
        if (best === this.suggestion) return;
        this.suggestion = best;
        this.renderLine();
    }

    /** The placeholder, cut to the room left on the row so the hint below never overwrites it. */
    private placeholder(): string {
        const room = this.host.getTerminalCols() - 1 - visibleLength(this.question(this.promptText));
        return room >= 1 ? truncateToWidth(this.options!.placeholder!, room) : '';
    }

    private renderLine(): void {
        const prompt = this.question(this.promptText);
        if (this.buffer.length === 0 && this.options?.placeholder) {
            // redrawLine positions cursor at end; we need it at start of placeholder
            this.redrawLine(prompt, `\x1b[2m${this.placeholder()}\x1b[0m`, 0);
            return;
        }
        let display = this.buffer;
        const ghost = this.ghost();
        if (ghost) {
            const room = this.host.getTerminalCols() - 1 - visibleLength(prompt) - visibleLength(this.buffer);
            if (room >= 1) display += `\x1b[2m${truncateToWidth(ghost, room, '')}\x1b[0m`;
        }
        this.redrawLine(prompt, display, this.cursorPosition);
    }
}
