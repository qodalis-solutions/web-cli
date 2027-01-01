import { CliSearchOptions, CliSearchSource, CliSelectOption, truncateToWidth, visibleLength } from '@qodalis/cli-core';
import { InputModeHost } from '../input-mode';
import { InputModeBase } from './input-mode-base';
import { oneLine } from '../one-line';

const codePoints = (text: string): string[] => Array.from(text);

/**
 * Input mode for a search select: the typed query is sent (debounced) to a source, the
 * options it answers are listed like `readSelect`. A newer query aborts the older call's
 * signal and drops its late answer; a failing call shows its message and keeps the old results.
 * Disabled options and groups are not shown (the list is flat).
 */
export class SearchInputMode extends InputModeBase<string> {
    private query: string;
    private results: CliSelectOption[] = [];
    private selected = 0;
    private scroll = 0;
    /** A call is running or the debounce timer is waiting. */
    private busy = false;
    /** The source has answered at least once for the current query. */
    private answered = false;
    private seq = 0;
    private controller: AbortController | null = null;
    private timer: ReturnType<typeof setTimeout> | null = null;

    constructor(
        host: InputModeHost,
        resolve: (value: string | null) => void,
        private readonly promptText: string,
        private readonly source: CliSearchSource,
        private readonly options?: CliSearchOptions,
    ) {
        super(host, resolve, promptText);
        this.deferFooter = true;
        this.query = options?.default ?? '';
    }

    activate(): void {
        this.host.terminal.write('\x1b[?25l');
        this.updateHint();
        this.run();
    }

    override handleKeyEvent(event: KeyboardEvent): boolean {
        const interrupt = event.code === 'Escape' || (event.code === 'KeyC' && event.ctrlKey);
        if (interrupt && this.query.length > 0) {
            this.setQuery('');
            return false;
        }
        return super.handleKeyEvent(event);
    }

    async handleInput(data: string): Promise<void> {
        if (data === '\x1b[A' || data === '\x1bOA') {
            this.move(-1);
        } else if (data === '\x1b[B' || data === '\x1bOB') {
            this.move(1);
        } else if (data === '\x1b[H' || data === '\x1b[1~' || data === '\x1bOH') {
            this.jump(0);
        } else if (data === '\x1b[F' || data === '\x1b[4~' || data === '\x1bOF') {
            this.jump(this.results.length - 1);
        } else if (data === '\x1b[5~') {
            this.jump(Math.max(0, this.selected - this.windowSize()));
        } else if (data === '\x1b[6~') {
            this.jump(Math.min(this.results.length - 1, this.selected + this.windowSize()));
        } else if (data === '\r') {
            this.accept();
        } else if (data === '\u007F') {
            if (this.query) this.setQuery(codePoints(this.query).slice(0, -1).join(''));
        } else if (data === '\x15') {
            if (this.query) this.setQuery('');
        } else if (data.startsWith('\x1b')) {
            // other key sequences are ignored
        } else {
            // Typed or pasted text: one line, control characters dropped, never run as keys
            const text = data.replace(/[\u0000-\u001f\u007f]/g, '');
            if (text) this.setQuery(this.query + text);
        }
    }

    onResize(): void {
        this.clearFromFirstRow();
        this.renderAll();
    }

    protected override cancel(): void {
        this.stop();
        super.cancel();
    }

    protected override finish(value: string, shown: string): void {
        this.stop();
        super.finish(value, shown);
    }

    // ── Asking the source ────────────────────────────────────────────

    private minChars(): number {
        return Math.max(0, this.options?.minChars ?? 0);
    }

    private missing(): number {
        return Math.max(0, this.minChars() - codePoints(this.query).length);
    }

    private stop(): void {
        if (this.timer) clearTimeout(this.timer);
        this.timer = null;
        this.controller?.abort();
        this.controller = null;
        this.seq++;
    }

    private setQuery(query: string): void {
        this.query = query;
        this.error(null);
        this.selected = 0;
        this.scroll = 0;
        this.updateHint();
        this.stop();
        if (this.missing() > 0) {
            this.results = [];
            this.busy = false;
            this.renderAll();
            return;
        }
        this.busy = true;
        this.renderAll();
        const wait = Math.max(0, this.options?.debounceMs ?? 150);
        this.timer = setTimeout(() => {
            this.timer = null;
            this.run();
        }, wait);
    }

    /** Ask the source now for the current query. */
    private run(): void {
        this.stop();
        this.answered = false;
        if (this.missing() > 0) {
            this.busy = false;
            this.results = [];
            this.renderAll();
            return;
        }
        const seq = this.seq;
        const controller = new AbortController();
        this.controller = controller;
        this.busy = true;
        this.renderAll();
        void this.ask(seq, controller);
    }

    private async ask(seq: number, controller: AbortController): Promise<void> {
        try {
            const found = await this.source(this.query, controller.signal);
            if (seq !== this.seq || this.isResolved) return;
            this.results = (found ?? [])
                .filter((o) => !o.disabled)
                .map((o) => ({ ...o, label: oneLine(o.label), description: o.description ? oneLine(o.description) : o.description }));
            this.selected = 0;
            this.scroll = 0;
            this.error(null);
        } catch (e) {
            if (seq !== this.seq || this.isResolved) return;
            this.error(oneLine(e instanceof Error ? e.message : String(e)));
        }
        this.busy = false;
        this.answered = true;
        this.controller = null;
        this.renderAll();
    }

    private accept(): void {
        if (this.busy || this.missing() > 0) return;
        const option = this.results[this.selected];
        if (option) {
            this.finish(option.value, option.label);
        } else if (this.options?.allowCustom && this.query) {
            this.finish(this.query, this.query);
        }
    }

    // ── Navigation ───────────────────────────────────────────────────

    private windowSize(): number {
        const byRows = Math.max(1, this.host.getTerminalRows() - 6);
        const page = this.options?.pageSize;
        const size = page && page > 0 ? Math.min(Math.floor(page), byRows) : byRows;
        return Math.max(1, Math.min(this.results.length || 1, size));
    }

    private move(direction: 1 | -1): void {
        if (!this.results.length) return;
        this.jump((this.selected + direction + this.results.length) % this.results.length);
    }

    private jump(index: number): void {
        if (!this.results.length) return;
        this.selected = Math.max(0, Math.min(index, this.results.length - 1));
        this.renderAll();
    }

    // ── Drawing ──────────────────────────────────────────────────────

    private updateHint(): void {
        this.hint([
            '\u2191/\u2193 navigate',
            'type to filter',
            'enter to select',
            this.query ? 'esc to clear' : 'esc to cancel',
        ]);
    }

    private renderAll(): void {
        const size = this.windowSize();
        if (this.selected < this.scroll) this.scroll = this.selected;
        if (this.selected >= this.scroll + size) this.scroll = this.selected - size + 1;
        this.scroll = Math.max(0, Math.min(this.scroll, Math.max(0, this.results.length - size)));

        this.clearExtraLines();
        this.host.terminal.write('\x1b[2K\r' + this.question(this.label(this.promptText)));

        const cols = this.host.getTerminalCols();
        const room = Math.max(1, cols - 1 - 4);
        const placeholder = oneLine(this.options?.placeholder);
        let input: string;
        if (this.query) {
            // Keep the end of a long query and the cursor cell in view; a dim ellipsis marks the cut start
            const chars = Array.from(oneLine(this.query));
            let used = 1;
            let start = chars.length;
            while (start > 0 && used + visibleLength(chars[start - 1]) <= room - (start > 1 ? 1 : 0)) {
                start--;
                used += visibleLength(chars[start]);
            }
            const lead = start > 0 ? '\x1b[2m\u2026\x1b[0m' : '';
            input = `  \x1b[2m/\x1b[0m ${lead}${chars.slice(start).join('')}\x1b[7m \x1b[0m`;
        } else {
            input = `  \x1b[2m/\x1b[0m \x1b[7m \x1b[0m${placeholder ? `\x1b[2m${truncateToWidth(placeholder, Math.min(40, Math.max(0, room - 1)), '')}\x1b[0m` : ''}`;
        }
        this.rowOf(input);

        const missing = this.missing();
        if (missing === 0) {
            const end = Math.min(this.results.length, this.scroll + size);
            for (let i = this.scroll; i < end; i++) {
                const label = this.results[i].label;
                const desc = this.results[i].description ? ` \x1b[2;3m\u2014 ${this.results[i].description}\x1b[0m` : '';
                this.rowOf(i === this.selected
                    ? `  \x1b[36m\u276F\x1b[0m \x1b[1m${label}\x1b[0m${desc}`
                    : `    ${label}${desc}`);
            }
        }
        let note: string | null = null;
        if (missing > 0) {
            note = `Type ${missing} more ${missing === 1 ? 'character' : 'characters'}`;
        } else if (this.busy) {
            note = 'Searching\u2026';
        } else if (this.answered && this.results.length === 0) {
            note = 'No matches';
        } else if (this.results.length > size) {
            note = `${this.scroll + 1}\u2013${Math.min(this.results.length, this.scroll + size)} of ${this.results.length}`;
        }
        if (note) this.rowOf(`\x1b[2m  ${note}\x1b[0m`);

        this.writeFooterRows();
        if (this.rows > 0) this.host.terminal.write(`\x1b[${this.rows}A`);
    }

    private rowOf(text: string): void {
        this.writeRow(text);
        this.rows++;
    }
}
