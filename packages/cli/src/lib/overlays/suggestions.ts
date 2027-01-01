import type { Terminal } from '@xterm/xterm';
import type {
    CliCompletionItem,
    ICliCommandProcessorRegistry,
    ICliCompletionContext,
    ICliTranslationService,
} from '@qodalis/cli-core';
import { candidateLines } from './candidate-list';
import { describeCandidates } from './describe-candidates';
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
        this.timer = setTimeout(async () => {
            const { host } = this;
            if (host.mode() !== 'popover' || !host.isIdleAtPrompt()) {
                this.close();
                return;
            }
            const found = await this.query();
            if (!found) {
                return;
            }
            const { items, context } = found;
            const worthy =
                context.token.length > 0 &&
                items.length > 0 &&
                items.every(
                    (i) => i.kind === 'command' || i.kind === 'option',
                ) &&
                (items.length > 1 || items[0].value !== context.token);
            if (!worthy || !this.show(items, context)) {
                this.close();
            }
        }, DEBOUNCE_MS);
    }

    /** Tab: true when the popover handled it (several candidates, or an open popover). */
    async tab(): Promise<boolean> {
        const { host } = this;
        if (host.mode() !== 'popover' || !host.isIdleAtPrompt()) {
            return false;
        }
        if (this.open) {
            return this.handleKey('\t');
        }
        const found = await this.query();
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
        return this.show(found.items, context);
    }

    /** Keys while open: true when the key was consumed. */
    handleKey(data: string): boolean {
        const overlay = this.overlay;
        if (!overlay?.visible) {
            return false;
        }
        switch (data) {
            case '\u001B[B':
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
                overlay.accept();
                return true;
            case '\r':
                if (overlay.selectedIndex >= 0) {
                    overlay.accept();
                    return true;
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

    /** Candidates for the line as it is now; undefined when the answer is stale or nothing is asked for. */
    private async query(): Promise<
        | { items: CliCompletionItem[]; context: ICliCompletionContext }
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
            return undefined;
        }
        return {
            items: describeCandidates(
                found.items,
                found.context,
                host.registry,
                host.translator,
            ),
            context: found.context,
        };
    }

    private show(
        items: CliCompletionItem[],
        context: ICliCompletionContext,
    ): boolean {
        const { host } = this;
        if (!cursorCell(host.terminal)) {
            return false;
        }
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
        const fresh =
            this.at.text === host.lineBuffer.text &&
            this.at.cursor === host.lineBuffer.cursorPosition;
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
        const { left, top, maxWidth } = placeAtCell(
            box,
            {
                width: overlay.element.offsetWidth,
                height: overlay.element.offsetHeight,
            },
            {
                width: host.container.clientWidth,
                height: host.container.clientHeight,
            },
        );
        overlay.placeAt({ left, top, maxWidth });
    }
}

const commonPrefix = (values: string[]): string =>
    values.reduce((prefix, v) => {
        let i = 0;
        while (i < prefix.length && prefix[i] === v[i]) i++;
        return prefix.slice(0, i);
    });
