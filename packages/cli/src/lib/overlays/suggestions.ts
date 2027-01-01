import type { Terminal } from '@xterm/xterm';
import type {
    CliCompletionItem,
    ICliCommandParameterDescriptor,
    ICliCommandProcessorRegistry,
    ICliCompletionContext,
    ICliTranslationService,
} from '@qodalis/cli-core';
import { candidateLines } from './candidate-list';
import { describeCandidates, resolvePath } from './describe-candidates';
import { ListOverlay, OverlayItem } from './list-overlay';
import { cursorCell, placeAtCell } from './overlay-position';

export interface SuggestionsHost {
    terminal: Terminal;
    container: HTMLElement;
    lineBuffer: { text: string; cursorPosition: number };
    completionEngine: {
        candidates(
            input: string,
            cursor: number,
        ): Promise<{
            items: CliCompletionItem[];
            context: ICliCompletionContext;
        }>;
    };
    registry: ICliCommandProcessorRegistry;
    translator: ICliTranslationService;
    /** options.suggestions, overridden by the stored system.suggestions */
    mode(): 'popover' | 'list';
    /** No command running, no input prompt, not full screen. */
    isIdleAtPrompt(): boolean;
    /** What Tab's 'complete' case does (trailing space rule included, unless `partial`), then redraws. */
    applyCompletion(
        replacement: string,
        context: ICliCompletionContext,
        partial?: boolean,
    ): void;
    /** The global parameters (`--help`, ...), described in the popover. */
    globals(): ICliCommandParameterDescriptor[];
    /** Removes the ghost text from the line (a selection began). */
    hideGhost(): void;
    /** Writes lines under the line and redraws the prompt. */
    printBelowPrompt(lines: string[]): void;
}

const DEBOUNCE_MS = 120;
const MAX_ROWS = 8;

/** The suggestion popover: opens by itself while typing a command or option, and on Tab. */
export class Suggestions {
    private overlay?: ListOverlay;
    private timer?: ReturnType<typeof setTimeout>;
    private seq = 0;
    private dead = false;
    /** Opened by Tab: it then also lists values and files, and stays while they are typed */
    private byTab = false;
    private context?: ICliCompletionContext;
    private at = { text: '', cursor: 0 };
    private readonly subscriptions: { dispose(): void }[];

    constructor(private readonly host: SuggestionsHost) {
        this.subscriptions = [
            host.terminal.onResize(() => this.place()),
            host.terminal.onScroll(() => this.close()),
        ];
    }

    get open(): boolean {
        return !!this.overlay?.visible;
    }

    get hasSelection(): boolean {
        return this.open && this.overlay!.selectedIndex >= 0;
    }

    /** After text was typed: (re)opens or refreshes the popover once the typing paused. */
    typed(): void {
        clearTimeout(this.timer);
        if (this.dead) {
            return;
        }
        this.timer = setTimeout(async () => {
            const { host } = this;
            if (host.mode() !== 'popover' || !host.isIdleAtPrompt()) {
                this.close();
                return;
            }
            if (!this.open && !this.suggestible()) {
                return;
            }
            const found = await this.query();
            if (!found) {
                return;
            }
            const { items, context } = found;
            const byTab = this.open && this.byTab;
            // Opening needs a command or option the user started to type; an open popover just follows the line
            const keep = byTab
                ? items.length > 0
                : context.token.length > 0 &&
                  items.length > 0 &&
                  items.every(
                      (i) => i.kind === 'command' || i.kind === 'option',
                  ) &&
                  (items.length > 1 || items[0].value !== context.token);
            if (!keep || !this.show(items, context, byTab)) {
                this.close();
            }
        }, DEBOUNCE_MS);
    }

    /** Tab: true when the popover handled it (several candidates, or an open popover, or a stale answer). */
    async tab(): Promise<boolean> {
        clearTimeout(this.timer);
        const { host } = this;
        if (host.mode() !== 'popover' || !host.isIdleAtPrompt()) {
            return false;
        }
        if (this.open) {
            return this.handleKey('\t');
        }
        const found = await this.query();
        if (found === null) {
            // The line changed while the providers answered: this Tab belongs to a line that is gone
            return true;
        }
        if (!found || found.items.length < 2 || !cursorCell(host.terminal)) {
            return false;
        }
        let { context } = found;
        const common = commonPrefix(found.items.map((i) => i.value));
        if (common.length > context.token.length) {
            host.applyCompletion(common, context, true);
            context = {
                ...context,
                token: common,
                cursor: context.tokenStart + common.length,
            };
        }
        return this.show(found.items, context, true);
    }

    /** Keys while open: true when the key was consumed. */
    handleKey(data: string): boolean {
        const overlay = this.overlay;
        if (!overlay?.visible) {
            return false;
        }
        switch (data) {
            case '\u001B[B':
                if (overlay.selectedIndex < 0) {
                    this.host.hideGhost();
                }
                overlay.move(1);
                return true;
            case '\u001B[A':
                if (overlay.selectedIndex < 0) {
                    // Nothing chosen: Up walks the history
                    this.close();
                    return false;
                }
                overlay.move(-1);
                return true;
            case '\t':
                return this.choose();
            case '\r':
                if (overlay.selectedIndex >= 0) {
                    return this.choose();
                }
                this.close();
                return false;
            case '\u001B':
                this.close();
                return true;
            case '\u007F':
                this.typed();
                return false;
        }
        if (data < ' ' || data.startsWith('\u001B')) {
            this.close();
        }
        return false;
    }

    /** The 3.6 columns. */
    printCandidates(values: string[]): void {
        this.host.printBelowPrompt(
            candidateLines(values, this.host.terminal.cols),
        );
    }

    close(): void {
        this.seq++;
        this.byTab = false;
        clearTimeout(this.timer);
        this.overlay?.hide();
    }

    destroy(): void {
        this.close();
        this.dead = true;
        this.subscriptions.forEach((s) => s.dispose());
        this.overlay?.destroy();
        this.overlay = undefined;
    }

    /** The open list still belongs to the line as it is. */
    private fresh(): boolean {
        const { text, cursorPosition } = this.host.lineBuffer;
        return this.at.text === text && this.at.cursor === cursorPosition;
    }

    /** Accepts the selected (or first) item; false when the line moved on since the list was made. */
    private choose(): boolean {
        if (!this.fresh()) {
            this.close();
            return false;
        }
        this.overlay!.accept();
        return true;
    }

    /** Whether the word at the cursor may be a command or option: no provider is asked for values and files. */
    private suggestible(): boolean {
        const { text, cursorPosition } = this.host.lineBuffer;
        const before = text.slice(0, cursorPosition);
        if (/["'\\]/.test(before)) {
            // Quoting: the engine knows better
            return true;
        }
        if (!/\S$/.test(before)) {
            return false;
        }
        const words = before.split(/\s+/);
        const token = words.pop()!;
        const at = resolvePath(
            words,
            words.length,
            this.host.registry.processors,
            token,
        );
        return (
            !at.isFlagValue &&
            (!words.length || token.startsWith('-') || !!at.subCommands?.length)
        );
    }

    /**
     * Candidates for the line as it is now. `null`: the answer is stale (the line changed or a command started);
     * `undefined`: a provider failed.
     */
    private async query(): Promise<
        | { items: CliCompletionItem[]; context: ICliCompletionContext }
        | null
        | undefined
    > {
        const { host } = this;
        const { text, cursorPosition } = host.lineBuffer;
        const id = ++this.seq;
        let found;
        try {
            found = await host.completionEngine.candidates(
                text,
                cursorPosition,
            );
        } catch {
            return undefined;
        }
        if (
            id !== this.seq ||
            this.dead ||
            text !== host.lineBuffer.text ||
            cursorPosition !== host.lineBuffer.cursorPosition ||
            !host.isIdleAtPrompt()
        ) {
            return null;
        }
        return {
            items: describeCandidates(
                found.items,
                found.context,
                host.registry,
                host.translator,
                host.globals(),
            ),
            context: found.context,
        };
    }

    private show(
        items: CliCompletionItem[],
        context: ICliCompletionContext,
        byTab: boolean,
    ): boolean {
        const { host } = this;
        if (!cursorCell(host.terminal)) {
            return false;
        }
        this.byTab = byTab;
        this.overlay ??= new ListOverlay({
            container: host.container,
            terminal: host.terminal,
            maxRows: MAX_ROWS,
            label: host.translator.t('cli.suggestions.label', 'Suggestions'),
            onAccept: (item) => this.accept(item),
            onDismiss: () => this.close(),
        });
        this.context = context;
        this.at = {
            text: host.lineBuffer.text,
            cursor: host.lineBuffer.cursorPosition,
        };
        this.overlay.setItems(
            items.map((i): OverlayItem => ({
                id: i.value,
                label: i.value,
                description: i.description,
                kind: i.kind,
            })),
        );
        this.overlay.show();
        this.place();
        return true;
    }

    private accept(item: OverlayItem): void {
        const { host } = this;
        const context = this.context;
        const fresh = this.fresh();
        this.close();
        if (context && fresh) {
            host.applyCompletion(item.id, context);
        }
    }

    /** Under the start of the token (the cursor's cell when the line wrapped), or above when there is no room. */
    private place(): void {
        const { overlay, context, host } = this;
        const cell = cursorCell(host.terminal);
        if (!overlay?.visible || !context || !cell) {
            this.close();
            return;
        }
        const back = context.cursor - context.tokenStart;
        const onRow = host.terminal.buffer.active.cursorX >= back;
        const box = onRow
            ? { ...cell, left: cell.left - back * cell.width }
            : cell;
        const { left, top, maxWidth, maxHeight } = placeAtCell(
            box,
            overlay.natural(),
            {
                width: host.container.clientWidth,
                height: host.container.clientHeight,
            },
        );
        overlay.placeAt({ left, top, maxWidth, maxHeight });
    }
}

const commonPrefix = (values: string[]): string =>
    values.reduce((prefix, v) => {
        let i = 0;
        while (i < prefix.length && prefix[i] === v[i]) i++;
        return prefix.slice(0, i);
    });
