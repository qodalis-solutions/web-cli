import { IInputMode } from './input-mode';
import {
    applyEditingKey,
    CliKillRing,
    CliLineBuffer,
    isEscapeSequence,
} from './cli-line-buffer';
import {
    CliTerminalLineRenderer,
    PromptOptions,
} from './cli-terminal-line-renderer';
import { CliCompletionEngine } from '../completion/cli-completion-engine';
import { CliCommandHistory } from '../services/cli-command-history';
import { Terminal } from '@xterm/xterm';
import type { Suggestions } from '../overlays/suggestions';
import {
    ICliCommandExecutorService,
    ICliExecutionContext,
} from '@qodalis/cli-core';

/**
 * Host interface for CommandLineMode — provides access to
 * the execution context's services without a circular dependency.
 */
export interface CommandLineModeHost {
    readonly terminal: Terminal;
    readonly lineBuffer: CliLineBuffer;
    readonly lineRenderer: CliTerminalLineRenderer;
    readonly completionEngine: CliCompletionEngine;
    readonly commandHistory: CliCommandHistory;
    getPromptOptions(): PromptOptions;
    getPromptLength(): number;
    setPromptLength(value: number): void;
    getExecutionContext(): ICliExecutionContext;
    isProgressRunning(): boolean;
    isRawModeActive(): boolean;
    abort(): void;
    showPrompt(options?: {
        reset?: boolean;
        newLine?: boolean;
        keepCurrentLine?: boolean;
    }): void;
}

/** Where the suggestion overlay loads from (replaceable for specs). */
export const overlayChunks = { suggestions: () => import('../overlays') };

export class CommandLineMode implements IInputMode {
    private suggest?: Suggestions;
    private loading?: Promise<Suggestions | undefined>;
    /** The overlay chunk failed to load: only Tab tries again */
    private failed = false;
    private historyIndex = 0;
    /** History generation `historyIndex` points into (another user's history may be loaded since) */
    private historyGeneration = 0;
    /** @internal a command started from this line is running */
    isExecutingCommand = false;
    private selectionStart: { x: number; y: number } | null = null;
    private selectionEnd: { x: number; y: number } | null = null;
    private ghostText = '';
    private ghostDebounceTimer: ReturnType<typeof setTimeout> | null = null;
    /** Non-null while the user is doing prefix-based history search (Up arrow with text in buffer). */
    private historySearchPrefix: string | null = null;
    /** True when the buffer text was set by history navigation (not typed by user). */
    private bufferSetByHistory = false;
    /**
     * Keys typed while a command runs. They belong to the next prompt, so they
     * are held back and replayed once it is shown, instead of being echoed
     * into the command's output and appended to the line just submitted.
     */
    private typeAhead: string[] = [];
    private readonly killRing: CliKillRing = { text: '' };

    constructor(readonly host: CommandLineModeHost) {}

    activate(): void {
        this.host.commandHistory.initialize().then(() => {
            this.historyIndex = this.host.commandHistory.getLastIndex();
        });
    }

    /** Another mode took over or the engine is gone: the overlay goes with it. */
    deactivate(): void {
        this.loading = undefined;
        this.suggest?.destroy();
        this.suggest = undefined;
    }

    /** @internal a command starts: the popover and the picker close */
    closeOverlays(): void {
        this.suggest?.close();
    }

    /** Loads the overlay chunk on first use; a failed load or build gives `undefined`. */
    private suggestions(): Promise<Suggestions | undefined> {
        const p: Promise<Suggestions | undefined> = (this.loading ??=
            overlayChunks
                .suggestions()
                .then((m) =>
                    this.loading === p
                        ? (this.suggest = m.createSuggestions(this))
                        : undefined,
                )
                .catch(() => {
                    this.failed = true;
                    return (this.loading = undefined);
                }));
        return p;
    }

    async handleInput(data: string): Promise<void> {
        if (this.isExecutingCommand) {
            this.typeAhead.push(data);
            return;
        }

        if (this.suggest?.handleKey(data)) return;

        const buffer = this.host.lineBuffer;

        if (data === '\u0009') {
            this.clearGhostText();
            const s = await this.suggestions();
            if (!(s && (await s.tab()))) await this.handleTabCompletion();
            return;
        }

        this.host.completionEngine.resetState();

        if (data === '\r') {
            this.leaveLine();
            this.host.terminal.write('\r\n');

            const text = buffer.text;

            this.isExecutingCommand = true;
            try {
                const ctx = this.host.getExecutionContext();
                await ctx.submitCommand(text);
            } finally {
                this.isExecutingCommand = false;
            }
            if (text) {
                // Read after submitting: the command is in history only now,
                // so the next Up arrow recalls it.
                this.historyIndex = this.host.commandHistory.getLastIndex();
                this.bufferSetByHistory = false;
                this.historySearchPrefix = null;
            }
            await this.replayTypeAhead();
        } else if (data === '\u001B[A') {
            this.showPreviousCommand();
        } else if (data === '\u001B[B') {
            this.showNextCommand();
        } else if (data === '\u001B[D') {
            if (buffer.cursorPosition > 0) {
                buffer.moveCursorLeft();
                this.refreshLine();
            }
        } else if (data === '\u001B[C') {
            if (
                this.ghostText &&
                buffer.cursorPosition === buffer.text.length
            ) {
                // Accept ghost text suggestion
                buffer.insert(this.ghostText);
                this.ghostText = '';
                this.refreshLine();
            } else if (buffer.cursorPosition < buffer.text.length) {
                buffer.moveCursorRight();
                this.refreshLine();
            }
        } else if (data === '\u007F') {
            this.handleBackspace();
        } else if (this.applyEditingKey(data)) {
            // handled
        } else if (isEscapeSequence(data)) {
            // Other keys (F1-F12, PageUp, ...) are not text
        } else {
            this.handleInputText(data);
        }
    }

    /**
     * Feeds held-back keys to the new prompt in order. A replayed Enter runs
     * the next command, which holds back and replays whatever follows it.
     */
    private async replayTypeAhead(): Promise<void> {
        // A command that took over the terminal (a game, an editor) owns the
        // keyboard now; keys typed before it started are not meant for it.
        if (this.host.isRawModeActive()) {
            this.typeAhead = [];
            return;
        }
        while (this.typeAhead.length > 0 && !this.isExecutingCommand) {
            await this.handleInput(this.typeAhead.shift()!);
        }
    }

    handleKeyEvent(event: KeyboardEvent): boolean {
        if (event.code === 'Escape' && this.suggest?.open) {
            this.suggest.close();
            return false;
        }

        if (event.code === 'KeyC' && event.ctrlKey) {
            // Ctrl+C also discards anything typed ahead of the prompt
            this.typeAhead = [];
            this.host.abort();
            if (!this.isExecutingCommand) this.leaveLine();
            this.host.terminal.writeln('Ctrl+C');

            // Clear context processor if one is active (e.g. --context mode)
            this.host.getExecutionContext().setContextProcessor(undefined);

            if (!this.isExecutingCommand) {
                this.host.showPrompt();
            }

            return false;
        }

        if (event.code === 'Escape') {
            this.typeAhead = [];
            this.host.abort();
            this.host.showPrompt({ newLine: true });
            return false;
        }

        if (event.code === 'KeyV' && event.ctrlKey) {
            return false;
        }

        if (event.code === 'KeyL' && event.ctrlKey) {
            event.preventDefault();
            this.host.lineBuffer.clear();
            this.host.terminal.clear();
            this.host.showPrompt({ reset: true });
            return false;
        }

        const k = event.ctrlKey || event.metaKey ? event.code : '';
        if (
            !this.isExecutingCommand &&
            !event.altKey &&
            !event.shiftKey &&
            ((k === 'KeyR' && event.ctrlKey) ||
                (k === 'KeyK' && !this.host.lineBuffer.text))
        ) {
            event.preventDefault();
            void this.suggestions().then((s) =>
                s?.openPicker(k === 'KeyR' ? 'history' : 'commands'),
            );
            return false;
        }

        if (
            event.shiftKey &&
            (event.code === 'ArrowLeft' || event.code === 'ArrowRight')
        ) {
            if (!this.selectionStart) {
                this.selectionStart = this.getTerminalCursorPosition();
            }

            const buffer = this.host.lineBuffer;
            if (event.code === 'ArrowLeft') {
                buffer.moveCursorLeft();
            } else {
                buffer.moveCursorRight();
            }

            this.selectionEnd = this.getTerminalCursorPosition();
            this.updateSelection();
            return false;
        } else {
            this.selectionStart = null;
        }

        return true;
    }

    /**
     * Put the cursor after the whole command before leaving the prompt, so
     * what follows starts below a wrapped command, not on its cursor's row.
     * The redraw also removes ghost text.
     */
    private leaveLine(): void {
        this.suggest?.close();
        const buffer = this.host.lineBuffer;
        const hadGhostText = !!this.ghostText;
        this.clearGhostText();
        if (hadGhostText || buffer.cursorPosition < buffer.text.length) {
            buffer.cursorPosition = buffer.text.length;
            this.refreshLine();
        }
        this.host.lineRenderer.endLine();
    }

    /** @internal */
    handleInputText(text: string): void {
        text = text.replace(/[\r\n\t]+/g, '');
        this.clearGhostText();
        this.clearHistorySearch();
        this.bufferSetByHistory = false;
        this.host.lineBuffer.insert(text);
        this.refreshLine();
        this.scheduleGhostText();
        if (this.suggest || !this.failed) {
            void this.suggestions().then((s) => s?.typed());
        }
    }

    /** @internal */
    clearGhostText(): void {
        this.ghostText = '';
        if (this.ghostDebounceTimer !== null) {
            clearTimeout(this.ghostDebounceTimer);
            this.ghostDebounceTimer = null;
        }
    }

    private scheduleGhostText(): void {
        this.ghostDebounceTimer = setTimeout(() => {
            this.computeAndShowGhostText();
        }, 120);
    }

    private async computeAndShowGhostText(): Promise<void> {
        const buffer = this.host.lineBuffer;
        if (!buffer.text || buffer.cursorPosition < buffer.text.length) return;

        try {
            const result =
                (await this.host.completionEngine.completeSingle(
                    buffer.text,
                    buffer.cursorPosition,
                )) ?? this.historyGhost(buffer.text);
            if (result && result.startsWith(buffer.text)) {
                this.ghostText = result.slice(buffer.text.length);
                this.renderGhostText();
            }
        } catch {
            // silently ignore completion errors
        }
    }

    /** The newest history entry that starts with `text` and is longer than it. */
    private historyGhost(text: string): string | null {
        const h = this.host.commandHistory;
        for (let i = h.getLastIndex(); (i = h.searchBackward(text, i)) >= 0; ) {
            const entry = h.getCommand(i);
            if (entry && entry.length > text.length) return entry;
        }
        return null;
    }

    private applyEditingKey(data: string): boolean {
        const buffer = this.host.lineBuffer;
        const before = buffer.text;
        const previousContentLength =
            this.host.getPromptLength() + before.length;
        if (!applyEditingKey(buffer, data, this.killRing)) return false;
        this.clearGhostText();
        // Moving the cursor keeps the history position; editing starts over
        if (buffer.text !== before) this.clearHistorySearch();
        this.refreshLine(previousContentLength);
        return true;
    }

    private handleBackspace(): void {
        const buffer = this.host.lineBuffer;
        this.clearGhostText();
        this.clearHistorySearch();
        if (buffer.cursorPosition > 0) {
            buffer.deleteCharBefore();
            this.refreshLine();
        }
    }

    private async handleTabCompletion(): Promise<void> {
        const buffer = this.host.lineBuffer;
        const result = await this.host.completionEngine.complete(
            buffer.text,
            buffer.cursorPosition,
        );

        switch (result.action) {
            case 'complete': {
                const { replacement, tokenStart, token } = result;
                if (
                    replacement !== undefined &&
                    tokenStart !== undefined &&
                    token !== undefined
                ) {
                    this.applyCompletion(replacement, tokenStart, token);
                }
                break;
            }
            case 'show-candidates': {
                const candidates = result.candidates ?? [];
                if (candidates.length === 0) break;
                if (this.suggest) this.suggest.printCandidates(candidates);
                else this.printBelowPrompt(candidates);
                break;
            }
        }
    }

    /** Replaces the token at `tokenStart`; a space follows unless it is a folder or a partial completion. */
    /** @internal */
    applyCompletion(
        replacement: string,
        tokenStart: number,
        token: string,
        partial = false,
    ): void {
        const buffer = this.host.lineBuffer;
        const before = buffer.text.slice(0, tokenStart);
        const after = buffer.text.slice(tokenStart + token.length);
        const suffix =
            !partial && after.length === 0 && !replacement.endsWith('/')
                ? ' '
                : '';
        buffer.setText(before + replacement + suffix + after);
        buffer.cursorPosition = tokenStart + replacement.length + suffix.length;
        this.refreshLine();
    }

    /** Writes lines under the line, then a new prompt below them. */
    /** @internal */
    printBelowPrompt(lines: string[]): void {
        this.host.terminal.write('\r\n' + lines.map((l) => l + '\r\n').join(''));
        this.host.setPromptLength(
            this.host.lineRenderer.getPromptLength(this.host.getPromptOptions()),
        );
        this.host.lineRenderer.setCursorRow(0);
        this.refreshLine();
    }

    /** Start over at the end when another history was loaded (`su`, `exit`, login) */
    private syncHistory(): void {
        const generation = this.host.commandHistory.generation;
        if (generation === this.historyGeneration) return;
        this.historyGeneration = generation;
        this.historySearchPrefix = null;
        this.bufferSetByHistory = false;
        this.historyIndex = this.host.commandHistory.getLastIndex();
    }

    private showPreviousCommand(): void {
        this.syncHistory();
        this.clearGhostText();
        const buffer = this.host.lineBuffer;

        // If the buffer has user-typed text and we haven't started a prefix search, begin one.
        if (
            buffer.text &&
            !this.bufferSetByHistory &&
            this.historySearchPrefix === null
        ) {
            this.historySearchPrefix = buffer.text;
            this.historyIndex = this.host.commandHistory.getLastIndex();
        }

        if (this.historySearchPrefix !== null) {
            const found = this.host.commandHistory.searchBackward(
                this.historySearchPrefix,
                this.historyIndex,
            );
            if (found !== -1) {
                this.historyIndex = found;
                this.displayCommandFromHistory();
            }
            return;
        }

        if (this.historyIndex > 0) {
            this.historyIndex--;
            this.displayCommandFromHistory();
        }
    }

    private showNextCommand(): void {
        this.syncHistory();
        this.clearGhostText();
        const buffer = this.host.lineBuffer;

        if (this.historySearchPrefix !== null) {
            const found = this.host.commandHistory.searchForward(
                this.historySearchPrefix,
                this.historyIndex,
            );
            if (found !== -1) {
                this.historyIndex = found;
                this.displayCommandFromHistory();
            } else {
                // Restore the original search prefix in the buffer
                const previousContentLength =
                    this.host.getPromptLength() + buffer.text.length;
                const prefix = this.historySearchPrefix;
                this.clearHistorySearch();
                buffer.setText(prefix);
                this.refreshLine(previousContentLength);
            }
            return;
        }

        if (this.historyIndex < this.host.commandHistory.getLastIndex() - 1) {
            this.historyIndex++;
            this.displayCommandFromHistory();
        } else {
            this.historyIndex = this.host.commandHistory.getLastIndex();
            const previousContentLength =
                this.host.getPromptLength() + buffer.text.length;
            buffer.clear();
            this.refreshLine(previousContentLength);
        }
    }

    private clearHistorySearch(): void {
        this.historySearchPrefix = null;
        this.bufferSetByHistory = false;
        this.historyIndex = this.host.commandHistory.getLastIndex();
    }

    private displayCommandFromHistory(): void {
        const buffer = this.host.lineBuffer;
        const previousContentLength =
            this.host.getPromptLength() + buffer.text.length;
        const cmd =
            this.host.commandHistory.getCommand(this.historyIndex) || '';
        buffer.setText(cmd);
        this.bufferSetByHistory = true;
        this.refreshLine(previousContentLength);
    }

    /** @internal */
    refreshLine(previousContentLength?: number): void {
        const promptStr = this.host.lineRenderer.getPromptString(
            this.host.getPromptOptions(),
        );
        this.host.lineRenderer.refreshLine(
            this.host.lineBuffer.text,
            this.host.lineBuffer.cursorPosition,
            this.host.getPromptLength(),
            promptStr,
            previousContentLength,
        );
        this.renderGhostText();
    }

    private renderGhostText(): void {
        if (!this.ghostText || this.suggest?.hasSelection) return;
        const buffer = this.host.lineBuffer;
        // Only show ghost text when cursor is at end of input
        if (buffer.cursorPosition < buffer.text.length) return;
        this.host.lineRenderer.renderGhostText(
            this.ghostText,
            this.host.getPromptLength() + buffer.text.length,
        );
    }

    private getTerminalCursorPosition(): { x: number; y: number } {
        const x: number = (this.host.terminal as any)._core.buffer.x;
        const y: number = (this.host.terminal as any)._core.buffer.y;
        return { x, y };
    }

    private updateSelection(): void {
        if (this.selectionStart && this.selectionEnd) {
            const startRow = Math.min(
                this.selectionStart.y,
                this.selectionEnd.y,
            );
            const endRow = Math.max(this.selectionStart.y, this.selectionEnd.y);

            if (startRow === endRow) {
                const startCol = Math.min(
                    this.selectionStart.x,
                    this.selectionEnd.x,
                );
                const endCol = Math.max(
                    this.selectionStart.x,
                    this.selectionEnd.x,
                );
                this.host.terminal.select(
                    startCol,
                    startRow,
                    Math.abs(endCol - startCol),
                );
            } else {
                this.host.terminal.selectLines(startRow, endRow);
            }
        }
    }
}
