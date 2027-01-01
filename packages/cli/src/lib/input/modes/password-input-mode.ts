import { CliPasswordOptions, visibleLength } from '@qodalis/cli-core';
import { InputModeHost } from '../input-mode';
import { InputModeBase } from './input-mode-base';

/**
 * Input mode for reading a password with masked display.
 * Characters are shown as asterisks; with the `reveal` option Ctrl+R shows or hides the text.
 * The answered line is always masked. The cursor is always at the end.
 */
export class PasswordInputMode extends InputModeBase<string> {
    private buffer = '';
    private revealed = false;
    private hasError = false;

    constructor(
        host: InputModeHost,
        resolve: (value: string | null) => void,
        private readonly promptText: string,
        private readonly options?: CliPasswordOptions,
    ) {
        super(host, resolve, promptText);
    }

    activate(): void {
        this.host.writeToTerminal(this.question(this.promptText));
        this.showHint();
    }

    protected override cursorColumn(): number {
        return visibleLength(this.question(this.promptText)) + visibleLength(this.shown());
    }

    async handleInput(data: string): Promise<void> {
        if (this.hasError) {
            this.hasError = false;
            this.error(null);
        }

        if (data === '\u0012') {
            // Ctrl+R
            if (this.options?.reveal) {
                this.revealed = !this.revealed;
                this.showHint();
                this.renderLine();
            }
        } else if (data === '\r') {
            const error = this.options?.validate?.(this.buffer);
            if (error) {
                this.hasError = true;
                this.error(error);
                return;
            }
            this.revealed = false;
            this.finish(this.buffer, '\u2022\u2022\u2022\u2022');
        } else if (data === '\u007F') {
            // Backspace — remove last character
            if (this.buffer.length > 0) {
                this.buffer = Array.from(this.buffer).slice(0, -1).join('');
                this.renderLine();
            }
        } else if (data.startsWith('\u001B')) {
            // Ignore all escape sequences (including arrow keys)
        } else {
            const text = data.replace(/[\u0000-\u001f\u007f]+/g, '');
            if (!text) return;
            this.buffer += text;
            this.renderLine();
        }
    }

    onResize(): void {
        this.renderLine();
        this.refit();
    }

    private showHint(): void {
        const items = ['enter to submit'];
        if (this.options?.reveal) items.push(this.revealed ? 'ctrl+r hide' : 'ctrl+r show');
        items.push('esc to cancel');
        this.hint(items);
    }

    /** What is on the line after the prompt: the mask, or the text while revealed. */
    private shown(): string {
        return this.revealed ? this.buffer : '*'.repeat(Array.from(this.buffer).length);
    }

    private renderLine(): void {
        const shown = this.shown();
        this.redrawLine(this.question(this.promptText), shown, shown.length);
    }
}
