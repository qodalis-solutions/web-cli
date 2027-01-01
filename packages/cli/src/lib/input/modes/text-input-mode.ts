import { CliTextOptions, truncateToWidth, visibleLength } from '@qodalis/cli-core';
import { InputModeHost } from '../input-mode';
import { InputModeBase } from './input-mode-base';
import { oneLine } from '../one-line';
import { applyEditingKey, CliKillRing, CliLineBuffer } from '../cli-line-buffer';

const codePoints = (text: string): string[] => Array.from(text);
const UP = ['\x1b[A', '\x1bOA'];
const DOWN = ['\x1b[B', '\x1bOB'];
const LEFT = ['\x1b[D', '\x1bOD'];
const RIGHT = ['\x1b[C', '\x1bOC'];
const DELETE = '\x1b[3~';
const NEWLINE_KEYS = ['\x1b\r', '\n'];
const PREFIX_WIDTH = 4;
const MAX_PASTE_LINES = 10000;
const MAX_PASTE_CHARS = 1024 * 1024;

/**
 * Input mode for multi-line text. The text is drawn as rows under the question
 * (`❯` on the first, a dim `│` on the others) with a drawn cursor; the terminal
 * cursor stays hidden. Rows beyond `maxLines` scroll with `↑ n more` / `↓ n more`.
 */
export class TextInputMode extends InputModeBase<string> {
    private lines: string[];
    private line = 0;
    /** Cursor column as a string index into the current line. */
    private col = 0;
    /** The column (in cells) that ↑/↓ try to keep. */
    private goal = 0;
    private scroll = 0;
    private readonly killRing: CliKillRing = { text: '' };
    private hasError = false;
    private readonly ctrlEnter: boolean;
    /**
     * A chord handled on keydown that the browser still reports as a keypress:
     * xterm turns Shift+Enter's keypress into a plain `\r` even after the key
     * handler returned false, so that one `\r` must not act a second time.
     */
    private swallowEnter = false;

    constructor(
        host: InputModeHost,
        resolve: (value: string | null) => void,
        private readonly promptText: string,
        private readonly options?: CliTextOptions,
    ) {
        super(host, resolve, promptText);
        this.deferFooter = true;
        this.ctrlEnter = options?.submit === 'ctrl-enter';
        this.lines = (options?.default ?? '').replace(/\r\n?/g, '\n').split('\n');
        this.line = this.lines.length - 1;
        this.col = this.lines[this.line].length;
        this.goal = this.cellsBefore();
    }

    activate(): void {
        this.host.terminal.write('\x1b[?25l');
        this.hint(this.hints());
        this.renderAll();
    }

    private hints(): string[] {
        return this.ctrlEnter
            ? ['ctrl+enter submit', 'enter new line', 'esc cancel']
            : ['enter submit', 'shift+enter new line', 'esc cancel'];
    }

    override handleKeyEvent(event: KeyboardEvent): boolean {
        // Each keydown starts clean: a swallowed `\r` that never came must not eat a later Enter
        this.swallowEnter = false;
        if (event.key === 'Enter' || event.code === 'Enter' || event.code === 'NumpadEnter') {
            if (event.ctrlKey && this.ctrlEnter) {
                this.submit();
                return false;
            }
            if (event.shiftKey && !this.ctrlEnter) {
                // Acts here, once: cancel the keypress and drop a `\r` that still arrives
                event.preventDefault?.();
                this.swallowEnter = true;
                this.newLine();
                return false;
            }
        }
        return super.handleKeyEvent(event);
    }

    async handleInput(data: string): Promise<void> {
        if (this.hasError) {
            this.hasError = false;
            this.error(null);
        }
        const swallow = this.swallowEnter && data === '\r';
        // Only the very next data can be the chord's own keypress
        this.swallowEnter = false;
        if (swallow) {
            // the chord already acted on keydown
        } else if (data === '\r') {
            if (this.ctrlEnter) this.newLine();
            else this.submit();
        } else if (NEWLINE_KEYS.includes(data)) {
            this.newLine();
        } else if (data === '\x04' && this.ctrlEnter) {
            this.submit();
        } else if (data === '\u007F') {
            this.backspace();
        } else if (data === DELETE) {
            this.deleteForward();
        } else if (UP.includes(data)) {
            this.moveVertical(-1);
        } else if (DOWN.includes(data)) {
            this.moveVertical(1);
        } else if (LEFT.includes(data)) {
            this.moveHorizontal(-1);
        } else if (RIGHT.includes(data)) {
            this.moveHorizontal(1);
        } else if (this.editingKey(data)) {
            // Home/End, Ctrl+A/E/U/K/W/Y within the line
        } else if (data.startsWith('\x1b') && data.length <= 8 && !data.startsWith('\x1b[200~')) {
            // Other key sequences are ignored
        } else {
            this.insert(data);
        }
    }

    onResize(): void {
        this.clearFromFirstRow();
        this.renderAll();
    }

    // ── Editing ──────────────────────────────────────────────────────

    private get current(): string {
        return this.lines[this.line];
    }

    private cellsBefore(): number {
        return visibleLength(this.current.slice(0, this.col));
    }

    private value(): string {
        return this.lines.join('\n');
    }

    private submit(): void {
        const text = this.value();
        const error = this.options?.validate?.(text) ?? null;
        if (error) {
            this.hasError = true;
            this.error(oneLine(error));
            this.renderAll();
            return;
        }
        const count = this.lines.length - 1;
        const suffix = count > 0 ? ` (+${count} ${count === 1 ? 'line' : 'lines'})` : '';
        const head = 2 + visibleLength(this.label(this.promptText).trim());
        const room = Math.max(1, this.host.getTerminalCols() - 1 - head - 2 - visibleLength(suffix));
        const first = this.lines[0].replace(/[\u0000-\u001f\u007f]+/g, ' ');
        this.finish(text, truncateToWidth(first, room).replace(/\x1b\[[0-9;]*m/g, '') + suffix);
    }

    private newLine(): void {
        const rest = this.current.slice(this.col);
        this.lines[this.line] = this.current.slice(0, this.col);
        this.lines.splice(this.line + 1, 0, rest);
        this.line++;
        this.col = 0;
        this.goal = 0;
        this.renderAll();
    }

    private backspace(): void {
        if (this.col > 0) {
            const before = codePoints(this.current.slice(0, this.col));
            const removed = before.pop()!;
            this.lines[this.line] = before.join('') + this.current.slice(this.col);
            this.col -= removed.length;
        } else if (this.line > 0) {
            const previous = this.lines[this.line - 1];
            this.lines.splice(this.line - 1, 2, previous + this.current);
            this.line--;
            this.col = previous.length;
        } else {
            return;
        }
        this.goal = this.cellsBefore();
        this.renderAll();
    }

    private deleteForward(): void {
        if (this.col < this.current.length) {
            const [char] = codePoints(this.current.slice(this.col));
            this.lines[this.line] = this.current.slice(0, this.col) + this.current.slice(this.col + char.length);
        } else if (this.line < this.lines.length - 1) {
            this.lines.splice(this.line, 2, this.current + this.lines[this.line + 1]);
        } else {
            return;
        }
        this.renderAll();
    }

    private editingKey(data: string): boolean {
        const buffer = new CliLineBuffer();
        buffer.setText(this.current);
        buffer.cursorPosition = this.col;
        if (!applyEditingKey(buffer, data, this.killRing)) return false;
        this.lines[this.line] = buffer.text;
        this.col = buffer.cursorPosition;
        this.goal = this.cellsBefore();
        this.renderAll();
        return true;
    }

    private moveHorizontal(direction: 1 | -1): void {
        if (direction < 0) {
            if (this.col > 0) {
                this.col -= codePoints(this.current.slice(0, this.col)).pop()!.length;
            } else if (this.line > 0) {
                this.line--;
                this.col = this.current.length;
            }
        } else if (this.col < this.current.length) {
            this.col += codePoints(this.current.slice(this.col))[0].length;
        } else if (this.line < this.lines.length - 1) {
            this.line++;
            this.col = 0;
        }
        this.goal = this.cellsBefore();
        this.renderAll();
    }

    /** ↑/↓: to the same cell column (or the end of a shorter line). */
    private moveVertical(direction: 1 | -1): void {
        const target = this.line + direction;
        if (target < 0 || target >= this.lines.length) return;
        this.line = target;
        let col = 0;
        let width = 0;
        for (const char of codePoints(this.current)) {
            const next = width + visibleLength(char);
            if (next > this.goal) break;
            width = next;
            col += char.length;
        }
        this.col = col;
        this.renderAll();
    }

    /** Typed or pasted text: newlines kept, other control characters and key sequences dropped. */
    private insert(data: string): void {
        let text = data
            .replace(/\x1b\[20[01]~/g, '')
            .replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '')
            .replace(/\r\n?/g, '\n')
            .replace(/\t/g, '    ')
            .replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, '');
        if (!text) return;
        let cut: string | null = null;
        if (text.length > MAX_PASTE_CHARS) {
            text = text.slice(0, MAX_PASTE_CHARS);
            cut = 'Pasted text was cut to 1 MB';
        }
        let parts = text.split('\n');
        if (parts.length > MAX_PASTE_LINES) {
            parts = parts.slice(0, MAX_PASTE_LINES);
            cut = 'Pasted text was cut to 10,000 lines';
        }
        const after = this.current.slice(this.col);
        const before = this.current.slice(0, this.col);
        if (parts.length === 1) {
            this.lines[this.line] = before + parts[0] + after;
            this.col += parts[0].length;
        } else {
            const last = parts[parts.length - 1];
            // Array spread, not call arguments: a long paste must not overflow the argument limit
            this.lines = [
                ...this.lines.slice(0, this.line),
                before + parts[0],
                ...parts.slice(1, -1),
                last + after,
                ...this.lines.slice(this.line + 1),
            ];
            this.line += parts.length - 1;
            this.col = last.length;
        }
        if (cut) {
            this.hasError = true;
            this.error(cut);
        }
        this.goal = this.cellsBefore();
        this.renderAll();
    }

    // ── Drawing ──────────────────────────────────────────────────────

    /** How many text rows show at once. */
    private windowSize(): number {
        const byRows = Math.max(1, this.host.getTerminalRows() - 6);
        const max = this.options?.maxLines;
        return Math.max(1, Math.min(max && max > 0 ? Math.floor(max) : 10, byRows));
    }

    private renderAll(): void {
        const size = this.windowSize();
        if (this.line < this.scroll) this.scroll = this.line;
        if (this.line >= this.scroll + size) this.scroll = this.line - size + 1;
        this.scroll = Math.max(0, Math.min(this.scroll, Math.max(0, this.lines.length - size)));

        this.clearExtraLines();
        this.host.terminal.write('\x1b[2K\r' + this.question(this.label(this.promptText)));
        const above = this.scroll;
        const below = Math.max(0, this.lines.length - (this.scroll + size));
        if (above > 0) this.rowOf(`\x1b[2m  \u2191 ${above} more\x1b[0m`);
        const end = Math.min(this.lines.length, this.scroll + size);
        for (let i = this.scroll; i < end; i++) {
            this.rowOf(this.textRow(i));
        }
        if (below > 0) this.rowOf(`\x1b[2m  \u2193 ${below} more\x1b[0m`);
        this.writeFooterRows();
        if (this.rows > 0) this.host.terminal.write(`\x1b[${this.rows}A`);
    }

    private rowOf(text: string): void {
        this.writeRow(text);
        this.rows++;
    }

    private textRow(index: number): string {
        const lead = index === 0 ? '  \x1b[36m\u276F\x1b[0m ' : '  \x1b[2m\u2502\x1b[0m ';
        const room = Math.max(1, this.host.getTerminalCols() - 1 - PREFIX_WIDTH);
        const line = this.lines[index];
        if (index !== this.line) {
            return lead + truncateToWidth(line, room);
        }
        if (this.value() === '' && this.options?.placeholder) {
            const hint = truncateToWidth(oneLine(this.options.placeholder), Math.max(0, room - 1), '');
            return `${lead}\x1b[7m \x1b[0m\x1b[2m${hint}\x1b[0m`;
        }
        // Slide the window along the line so the cursor cell stays inside it
        const chars = codePoints(line);
        const index0 = codePoints(line.slice(0, this.col)).length;
        let start = 0;
        let used = visibleLength(chars.slice(0, index0).join(''));
        while (used + visibleLength(chars[index0] ?? ' ') > room && start < index0) {
            used -= visibleLength(chars[start]);
            start++;
        }
        const before = chars.slice(start, index0).join('');
        const at = chars[index0] ?? ' ';
        const after = truncateToWidth(chars.slice(index0 + 1).join(''), Math.max(0, room - used - visibleLength(at)), '');
        return `${lead}${before}\x1b[7m${at}\x1b[0m${after}`;
    }
}
