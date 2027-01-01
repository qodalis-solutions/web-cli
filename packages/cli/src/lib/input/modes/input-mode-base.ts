import { truncateToWidth, visibleLength } from '@qodalis/cli-core';
import { IInputMode, InputModeHost } from '../input-mode';

/**
 * Abstract base class for all interactive input modes.
 * Provides shared abort handling, resolve/cleanup, line redraw, and help bar rendering.
 *
 * @typeParam T The type of value this mode resolves with.
 */
export abstract class InputModeBase<T> implements IInputMode {
    private _resolved = false;
    /** Whether this mode has already resolved (prevents double-resolve from async operations) */
    protected get isResolved(): boolean { return this._resolved; }
    /**
     * Rows the control drew below its first row (its own rows, the error row, the
     * hint row). The cursor rests on the first row, so `finish`, `cancel` and a
     * redraw can erase exactly what was drawn.
     */
    protected rows = 0;
    /** Rows of the control's own content below the first row (the footer comes after them). */
    protected bodyRows = 0;
    /** A mode that draws all its rows itself sets this: `hint` and `error` then only store their text. */
    protected deferFooter = false;
    private hintItems: string[] | null = null;
    private errorMessage: string | null = null;
    private footerRows = 0;

    constructor(
        protected readonly host: InputModeHost,
        protected readonly resolve: (value: T | null) => void,
        /** The question, as the answered and the cancelled line show it. */
        protected readonly questionText: string = '',
    ) {}

    abstract handleInput(data: string): Promise<void>;

    /**
     * Default key event handler. Aborts on Ctrl+C or Escape.
     * Subclasses may override for custom behavior (e.g., search-enabled modes
     * clear the filter first, abort on second press).
     */
    handleKeyEvent(event: KeyboardEvent): boolean {
        if (
            (event.code === 'KeyC' && event.ctrlKey) ||
            event.code === 'Escape'
        ) {
            this.abort();
            return false;
        }
        return true;
    }

    /**
     * Resolve the input promise with a value and pop this mode from the stack.
     */
    resolveAndPop(value: T): void {
        if (this._resolved) return;
        this._resolved = true;
        this.host.terminal.write('\r\n');
        this.host.popMode();
        this.resolve(value);
    }

    /**
     * Abort the input — resolve with null and pop.
     */
    protected abort(): void {
        this.cancel();
    }

    /** The question without a trailing colon, cut so the answered line stays one row. */
    private questionLabel(): string {
        return this.label(this.questionText).trim();
    }

    /**
     * Erase the control's rows, write the one-line answer `✔ <question>  <shown>`
     * (`shown` in cyan, cut to the width) and resolve with `value`.
     */
    protected finish(value: T, shown: string): void {
        if (this._resolved) return;
        const question = this.questionLabel();
        const head = `\x1b[32m\u2714\x1b[0m ${question}`;
        const room = this.host.getTerminalCols() - 1 - visibleLength(head) - 2;
        const answer = shown.replace(/[\u0000-\u001f\u007f]+/g, ' ');
        const tail = room >= 1 && answer ? `  \x1b[36m${truncateToWidth(answer, room)}\x1b[0m` : '';
        this.settle(this.fitLine(head + tail));
        this.resolveAndPop(value);
    }

    /** Erase the control's rows, write `✕ <question>  cancelled` (dim) and resolve `null`. */
    protected cancel(): void {
        if (this._resolved) return;
        const question = this.questionLabel();
        const line = `\x1b[2m\u2715\x1b[0m ${question}${question ? '  ' : ''}\x1b[2mcancelled\x1b[0m`;
        this.settle(this.fitLine(line));
        this._resolved = true;
        this.host.terminal.write('\r\n');
        this.host.popMode();
        this.resolve(null);
    }

    /** Clear every row below the first, rewrite the first as `line`, show the cursor again. */
    private settle(line: string): void {
        this.clearExtraLines();
        // An input line that wrapped took more than one row: go up to where it began
        const wrapped = this.wrappedRows();
        const up = wrapped > 0 ? `\x1b[${wrapped}A\x1b[J` : '';
        this.host.terminal.write(`\x1b[?25h\r${up}\x1b[2K${line}`);
    }

    /** How many rows above the cursor's row the first row began, when the input line wrapped. */
    private wrappedRows(): number {
        const column = this.cursorColumn();
        const cols = Math.max(1, this.host.getTerminalCols());
        return column > 0 ? Math.floor((column - 1) / cols) : 0;
    }

    /** `? <text>`, cut to the terminal width. */
    protected question(text: string): string {
        return this.fitLine(`\x1b[36m?\x1b[0m ${text}`);
    }

    /** Set the hint (the last row of the control, dim, items joined by ` · `). */
    protected hint(items: string[]): void {
        this.hintItems = items;
        if (!this.deferFooter) this.renderFooter();
    }

    /** Set or clear the single error row (`✕` red) that sits directly above the hint. */
    protected error(message: string | null): void {
        this.errorMessage = message;
        if (!this.deferFooter) this.renderFooter();
    }

    /** Where the cursor rests on the first row; a mode with an input line overrides it. */
    protected cursorColumn(): number {
        return 0;
    }

    /** The error and hint rows, as they are drawn, in order. */
    protected footerLines(): string[] {
        const lines: string[] = [];
        if (this.errorMessage) {
            lines.push(this.fitLine(`  \x1b[31m\u2715 ${this.errorMessage}\x1b[0m`));
        }
        if (this.hintItems?.length) {
            lines.push(this.fitLine(`  \x1b[2m${this.hintItems.join(' \u00B7 ')}\x1b[0m`));
        }
        return lines;
    }

    /**
     * For a mode that draws its rows in one go (the cursor sits on its last row): append
     * the footer rows there. Counts them in `rows`.
     */
    protected writeFooterRows(): void {
        const lines = this.footerLines();
        for (const line of lines) {
            this.host.terminal.write('\r\n\x1b[2K' + line);
        }
        this.rows += lines.length;
        this.footerRows = lines.length;
    }

    /** For a mode whose cursor rests on its first row: redraw the footer below its own rows. */
    private renderFooter(): void {
        const lines = this.footerLines();
        const depth = this.bodyRows + Math.max(lines.length, this.footerRows);
        let buf = this.bodyRows > 0 ? `\x1b[${this.bodyRows}B` : '';
        for (let i = 0; i < depth - this.bodyRows; i++) {
            buf += '\r\n\x1b[2K' + (lines[i] ?? '');
        }
        if (depth > 0) buf += `\x1b[${depth}A`;
        const column = this.cursorColumn();
        const cols = Math.max(1, this.host.getTerminalCols());
        const inRow = column > 0 ? ((column - 1) % cols) + 1 : 0;
        buf += '\r' + (inRow > 0 ? `\x1b[${inRow}C` : '');
        this.host.terminal.write(buf);
        this.footerRows = lines.length;
        this.rows = this.bodyRows + lines.length;
    }

    /**
     * Clear the current line and redraw prompt + display text, positioning
     * the cursor at the given position.
     *
     * All writes are batched into a single `terminal.write()` call to
     * eliminate visible flicker between clear and redraw.
     */
    redrawLine(promptText: string, displayText: string, cursorPosition: number): void {
        let buf = '';

        // Rows below (error, hint) stay: they are redrawn by the mode when they change

        // Clear current line + redraw prompt and text
        buf += '\x1b[2K\r' + promptText + displayText;

        // Position cursor
        const cursorOffset = displayText.length - cursorPosition;
        if (cursorOffset > 0) {
            buf += `\x1b[${cursorOffset}D`;
        }

        this.host.terminal.write(buf);
    }

    /** A prompt label without a trailing colon, for modes that append their own ": ". */
    protected label(promptText: string): string {
        return promptText.replace(/:\s*$/, '');
    }

    /**
     * The prompt followed by a colon, unless it ends with a question mark:
     * `Groups:`, but `How do you want to link it?`.
     */
    protected heading(promptText: string): string {
        const label = this.label(promptText);
        return /\?\s*$/.test(label) ? label : `${label}:`;
    }

    /**
     * Cut a line to the terminal width. Lines redrawn in place must stay on one row:
     * a wrapped line takes two rows and breaks the cursor-up arithmetic of the redraw.
     */
    protected fitLine(text: string): string {
        return truncateToWidth(text, Math.max(1, this.host.getTerminalCols() - 1));
    }

    /** Start a new row and write `text` cut to the terminal width. */
    protected writeRow(text: string): void {
        this.host.terminal.write('\r\n' + this.fitLine(text));
    }

    /**
     * Render a dimmed help bar below the current line.
     */
    writeHelp(text: string): void {
        this.rows++;
        this.host.terminal.write(
            `\r\n${this.fitLine(`  \x1b[2m${text}\x1b[0m`)}\x1b[${this.rows}A`,
        );
    }

    /** Clear every row below the first (the control's own rows, error and hint). */
    protected clearExtraLines(): void {
        if (this.rows > 0) {
            let buf = '\x1b[s'; // save
            for (let i = 0; i < this.rows; i++) {
                buf += '\x1b[B\x1b[2K'; // down + clear
            }
            buf += '\x1b[u'; // restore
            this.host.terminal.write(buf);
        }
        this.rows = 0;
        this.bodyRows = 0;
        this.footerRows = 0;
    }
}
