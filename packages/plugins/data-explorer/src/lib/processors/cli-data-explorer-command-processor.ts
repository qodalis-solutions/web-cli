import {
    CliForegroundColor,
    CliProcessCommand,
    CliProcessorMetadata,
    CliServerConfig,
    CliViewColumn,
    DefaultLibraryAuthor,
    ICliCommandAuthor,
    ICliCommandChildProcessor,
    ICliCommandProcessor,
    ICliExecutionContext,
    resolveServerHeaders,
    CliKeyData,
    ICliCommandControls,
} from '@qodalis/cli-core';
import { LIBRARY_VERSION } from '../version';
import {
    DataExplorerLanguage,
    DataExplorerOutputFormat,
    DataExplorerResult,
    DataExplorerResultSet,
    DataExplorerSchemaResult,
    DataExplorerSourceInfo,
} from '../models/data-explorer-types';
import { formatCsv } from '../formatters';
import { hasDuplicateColumns, isNumericType, resultCell } from '../formatters/cell';
import { highlightLine } from '../syntax/highlighter';
import * as api from '../api';
import { chooseServer, dataBackend } from '../server-command';
import { msg } from '../automation/messages';
import { say } from '../automation/outcome';
import { sanitize, sanitizeLine } from '../sanitize';
import { classifyQuery } from '../automation/write-guard';
import { firstStatementLine } from '../automation/render';
import { ConsoleHost, dim, firstLine, formatCount, isSupported, termsOf, CapabilityName } from '../commands/support';
import { objectsCommand } from '../commands/objects';
import { describeCommand } from '../commands/describe';
import { browseCommand } from '../commands/browse';
import { countCommand } from '../commands/count';
import { explainCommand } from '../commands/explain';
import { runSavedCommand, saveCommand, savedCommand, unsaveCommand } from '../commands/saved';
import { exportCommand } from '../commands/export';
import { automationCommands } from '../automation';

const ESC = '\x1b';
const CSI = `${ESC}[`;

const MAX_HISTORY = 50;

/** Thrown into a running call when the user presses Ctrl+C. */
const CANCELLED = Symbol('cancelled');

interface RunningCall {
    controller: AbortController;
    requestId: string;
    cancelled: boolean;
    cancel: () => void;
}

/** A client-made id for a run, so `/cancel` can name it. */
function newRequestId(): string {
    const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
    if (c?.randomUUID) return c.randomUUID();
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (ch) => {
        const r = (Math.random() * 16) | 0;
        return (ch === 'x' ? r : (r & 0x3) | 0x8).toString(16);
    });
}

export class CliDataExplorerCommandProcessor implements ICliCommandProcessor {
    /** `data`: the terminal UI of the server's `data` command. */
    command = 'data';

    controls: ICliCommandControls = {
        textInput: true,
        keys: [
            { label: 'ESC', key: 'Esc', data: CliKeyData.escape, description: 'Quit' },
            { label: '←', key: 'Left', data: CliKeyData.left, description: 'Left', repeat: true },
            { label: '↑', key: 'Up', data: CliKeyData.up, description: 'Up', repeat: true },
            { label: '↓', key: 'Down', data: CliKeyData.down, description: 'Down', repeat: true },
            { label: '→', key: 'Right', data: CliKeyData.right, description: 'Right', repeat: true },
            { label: 'HOME', key: 'Home', data: CliKeyData.home, description: 'Start of the line' },
            { label: 'END', key: 'End', data: CliKeyData.end, description: 'End of the line' },
        ],
    };

    description = "Query console and data commands for the server's data sources";

    author: ICliCommandAuthor = DefaultLibraryAuthor;

    version = LIBRARY_VERSION;

    /** The scriptable sub-commands (`data query`, `objects`, `saved run`, ...); bare `data` is the console. */
    processors?: ICliCommandChildProcessor[] | undefined = automationCommands();

    metadata?: CliProcessorMetadata = {
        icon: '\uD83D\uDD0D',
        module: 'server',
        requireServer: true,
        // The UI of the server's own `data` command: it runs `<server>:data ...` and renders the answer
        extendsServerCommand: true,
    };

    // ── REPL state ──────────────────────────────────────────────────

    private context: ICliExecutionContext | null = null;
    private serverUrl = '';
    private serverConfig: CliServerConfig | null = null;
    private source: DataExplorerSourceInfo | null = null;
    private outputFormat: DataExplorerOutputFormat = DataExplorerOutputFormat.Table;

    /** All lines of the current query being composed. Always has at least one entry. */
    private lines: string[] = [''];
    /** Which line the cursor is on (index into `lines`). */
    private lineIndex = 0;
    /** Cursor column within `lines[lineIndex]`. */
    private cursorPos = 0;

    private history: string[] = [];
    private historyIndex = -1;
    private executing = false;

    /** The last query run in this session (for \\explain, \\save and \\export). */
    private lastQuery: string | null = null;
    /** The server call Ctrl+C can cancel, while one runs. */
    private run: RunningCall | null = null;
    /** Who gets the next key (paging mode, questions), instead of the editor. */
    private keyWaiter: ((data: string) => void) | null = null;
    /** Set by `\\run` and friends: the prompt shows the loaded text once the command ends. */
    private prefilled = false;

    // ── Convenience accessors ────────────────────────────────────────

    private get currentLine(): string {
        return this.lines[this.lineIndex];
    }

    private set currentLine(value: string) {
        this.lines[this.lineIndex] = value;
    }

    private get isMultiLine(): boolean {
        return this.lines.length > 1 || this.lines[0].length > 0;
    }

    /** The source's name as drawn in the header and prompt (control characters removed). */
    private get displayName(): string {
        return sanitizeLine(this.source?.name ?? '');
    }

    /** Resolve auth headers fresh on each call (supports JWT refresh). */
    private getServerHeaders(): Record<string, string> {
        return resolveServerHeaders(
            this.context?.services,
            this.serverConfig?.name ?? '',
            this.serverConfig?.headers,
        );
    }

    // ── ICliCommandProcessor ────────────────────────────────────────

    async processCommand(
        command: CliProcessCommand,
        context: ICliExecutionContext,
    ): Promise<void> {
        // The console needs a person at the keyboard: in a script, a pipe or `$(...)` it would wait for keys forever.
        if (context.interactive === false) {
            context.writer.writeError(
                'data without a sub-command opens an interactive console; run one of its sub-commands instead (query, schema, objects, describe, browse, count, explain, export, relations, access, saved, ...).',
            );
            await context.executor?.showHelp?.(command, context);
            context.process?.exit(1, { silent: true });
            return;
        }

        // Resolve server
        const server = this.resolveServer(command, context);
        if (!server) return;

        this.serverUrl = server.url.replace(/\/+$/, '');
        this.serverConfig = server;
        // Needed by getServerHeaders() for the first request (auth providers)
        this.context = context;

        // Fetch sources
        const sources = await this.fetchSources(context);
        if (!sources || sources.length === 0) {
            context.writer.writeError(
                'No data sources available on the server.',
            );
            this.context = null;
            return;
        }

        // Select source
        let selectedSource: DataExplorerSourceInfo;

        if (sources.length === 1) {
            selectedSource = sources[0];
        } else {
            const choice = await context.reader.readSelect(
                'Select a data source:',
                sources.map((s) => ({
                    label: sanitizeLine(`${s.name}${s.readOnly ? ' (read-only)' : ''}${maskingTag(s, ' ')}`),
                    value: s.name,
                    description: sanitizeLine(s.description),
                })),
            );
            if (!choice) {
                this.context = null;
                return;
            }
            selectedSource = sources.find((s) => s.name === choice)!;
        }

        this.source = selectedSource;
        this.outputFormat = initialOutputFormat(selectedSource);
        this.resetInput();
        this.historyIndex = -1;
        this.executing = false;
        this.lastQuery = null;
        this.run = null;
        this.keyWaiter = null;
        this.context = context;

        // Load persisted history for this source
        this.loadHistory(context);

        // Enter full-screen REPL
        context.enterFullScreenMode(this, { showCursor: true });
        this.drawHeader(context);
        this.drawPrompt(context);
    }

    async onData(data: string, context: ICliExecutionContext): Promise<void> {
        // Paging mode and questions take the keys first.
        if (this.keyWaiter) {
            const waiter = this.keyWaiter;
            this.keyWaiter = null;
            waiter(data);
            return;
        }

        // Ctrl+C while a call runs cancels it; it never leaves the console.
        if (data === '\x03' && this.run) {
            this.run.cancel();
            return;
        }

        if (this.executing) return;

        // Escape key — quit
        if (data === ESC) {
            this.quit(context);
            return;
        }

        // Up arrow
        if (data === `${ESC}[A`) {
            if (this.lineIndex > 0) {
                // Move to previous line
                this.moveToLine(this.lineIndex - 1, context);
            } else {
                // Navigate history (only when on line 0)
                this.navigateHistory(-1, context);
            }
            return;
        }

        // Down arrow
        if (data === `${ESC}[B`) {
            if (this.lineIndex < this.lines.length - 1) {
                // Move to next line
                this.moveToLine(this.lineIndex + 1, context);
            } else if (this.historyIndex >= 0) {
                // Navigate history forward
                this.navigateHistory(1, context);
            }
            return;
        }

        // Left arrow — move cursor left
        if (data === `${ESC}[D`) {
            if (this.cursorPos > 0) {
                this.cursorPos--;
                context.terminal.write(`${CSI}D`);
            }
            return;
        }

        // Right arrow — move cursor right
        if (data === `${ESC}[C`) {
            if (this.cursorPos < this.currentLine.length) {
                this.cursorPos++;
                context.terminal.write(`${CSI}C`);
            }
            return;
        }

        // Home — move to start of input
        if (data === `${ESC}[H` || data === '\x01') {
            if (this.cursorPos > 0) {
                context.terminal.write(`${CSI}${this.cursorPos}D`);
                this.cursorPos = 0;
            }
            return;
        }

        // End — move to end of input
        if (data === `${ESC}[F` || data === '\x05') {
            const diff = this.currentLine.length - this.cursorPos;
            if (diff > 0) {
                context.terminal.write(`${CSI}${diff}C`);
                this.cursorPos = this.currentLine.length;
            }
            return;
        }

        // Backspace
        if (data === '\x7f' || data === '\b') {
            if (this.cursorPos > 0) {
                // Delete char before cursor on current line
                const before = this.currentLine.slice(0, this.cursorPos - 1);
                const after = this.currentLine.slice(this.cursorPos);
                this.currentLine = before + after;
                this.cursorPos--;
                this.redrawLineContent(context);
            } else if (this.lineIndex > 0) {
                // At start of line: merge with previous line
                const prevLine = this.lines[this.lineIndex - 1];
                const thisLine = this.currentLine;
                const newCursorPos = prevLine.length;

                // Remove current line
                this.lines.splice(this.lineIndex, 1);
                this.lineIndex--;
                this.currentLine = prevLine + thisLine;
                this.cursorPos = newCursorPos;

                // Redraw from current line down
                this.redrawFromLine(this.lineIndex, context);
            }
            return;
        }

        // Delete key
        if (data === `${ESC}[3~`) {
            if (this.cursorPos < this.currentLine.length) {
                const before = this.currentLine.slice(0, this.cursorPos);
                const after = this.currentLine.slice(this.cursorPos + 1);
                this.currentLine = before + after;
                this.redrawLineContent(context);
            } else if (this.lineIndex < this.lines.length - 1) {
                // At end of line: merge with next line
                const nextLine = this.lines[this.lineIndex + 1];
                this.currentLine = this.currentLine + nextLine;
                this.lines.splice(this.lineIndex + 1, 1);
                // Redraw from current line down
                this.redrawFromLine(this.lineIndex, context);
            }
            return;
        }

        // Ctrl+L — clear screen
        if (data === '\x0c') {
            context.terminal.write(`${CSI}2J${CSI}H`);
            this.drawHeader(context);
            this.redrawAllLines(context);
            return;
        }

        // Ctrl+C — cancel or quit
        if (data === '\x03') {
            if (this.isMultiLine) {
                context.terminal.write('\r\n');
                this.resetInput();
                this.drawPrompt(context);
            } else {
                this.quit(context);
            }
            return;
        }

        // Enter
        if (data === '\r' || data === '\n') {
            // Backslash or slash commands (only single-line, empty query)
            if (
                this.lines.length === 1 &&
                (this.currentLine.trim().startsWith('\\') ||
                    this.currentLine.trim().startsWith('/'))
            ) {
                const trimmed = this.currentLine.trim();
                const normalized = trimmed.startsWith('/')
                    ? '\\' + trimmed.slice(1)
                    : trimmed;
                context.terminal.write('\r\n');
                this.resetInput();
                this.prefilled = false;
                await this.handleBackslashCommand(normalized, context);
                if (this.prefilled) {
                    this.prefilled = false;
                    this.redrawAllLines(context);
                } else {
                    this.drawPrompt(context);
                }
                return;
            }

            // Check if query is complete with current content
            const fullQuery = this.lines.join('\n').trim();
            if (fullQuery && this.isQueryComplete(fullQuery)) {
                context.terminal.write('\r\n');
                this.resetInput();
                await this.executeQuery(fullQuery, context);
                this.drawPrompt(context);
                return;
            }

            // Not complete — add new line after current position
            const afterCursor = this.currentLine.slice(this.cursorPos);
            this.currentLine = this.currentLine.slice(0, this.cursorPos);
            this.lineIndex++;
            this.lines.splice(this.lineIndex, 0, afterCursor);
            this.cursorPos = 0;

            // Redraw from the truncated line so highlighting updates
            this.redrawFromLine(this.lineIndex - 1, context);
            return;
        }

        // Printable character(s) — handles single keystrokes and paste
        if (data.length >= 1 && !data.includes('\x1b')) {
            // Printable characters only (the plugin's unsafe set out); a tab becomes four spaces, CR and CRLF a newline
            const printable = sanitize(data.replace(/\r\n|\r/g, '\n').replace(/\t/g, '    '));
            if (!printable) return;

            // Split pasted text by newlines
            const pastedLines = printable.split('\n');

            // Insert first segment into current line at cursor
            const before = this.currentLine.slice(0, this.cursorPos);
            const after = this.currentLine.slice(this.cursorPos);

            if (pastedLines.length === 1) {
                // Single line — simple insert
                this.currentLine = before + pastedLines[0] + after;
                this.cursorPos += pastedLines[0].length;
                this.redrawLineContent(context);
            } else {
                // Multi-line paste: splice new lines into the lines array
                this.currentLine = before + pastedLines[0];
                const newLines = pastedLines.slice(1, -1);
                const lastPasted = pastedLines[pastedLines.length - 1];

                // Insert middle lines and last line (with trailing content)
                const insertAt = this.lineIndex + 1;
                const toInsert = [...newLines, lastPasted + after];
                this.lines.splice(insertAt, 0, ...toInsert);

                // Move cursor to end of last pasted segment
                this.lineIndex = insertAt + toInsert.length - 1;
                this.cursorPos = lastPasted.length;

                this.redrawFromLine(insertAt - 1, context);
            }
        }
    }

    onDispose(): void {
        this.run?.controller.abort();
        this.keyWaiter = null;
        this.context = null;
        this.source = null;
        this.resetInput();
        this.history = [];
    }

    writeDescription(context: ICliExecutionContext): void {
        const { writer } = context;
        writer.writeln(this.description!);
        writer.writeln();
        writer.writeln(
            `  ${writer.wrapInColor('data', CliForegroundColor.Cyan)}    Open interactive query console`,
        );
        writer.writeln(
            `  ${writer.wrapInColor('data <command> [--json]', CliForegroundColor.Cyan)}    Scriptable commands: sources, use, schema, objects, describe, browse, count, query, explain, cancel, export, relations, access, saved`,
        );
        writer.writeln();
        writer.writeln(
            "The terminal UI of the server's `data` command (without this plugin `data ...` still runs on the server).",
        );
        writer.writeln('Requires a configured server with the data explorer plugin.');
    }

    // ── Private helpers ─────────────────────────────────────────────

    private resetInput(): void {
        this.lines = [''];
        this.lineIndex = 0;
        this.cursorPos = 0;
    }

    private historyStateKey(): string {
        return `history:${this.source?.name ?? 'default'}`;
    }

    private loadHistory(context: ICliExecutionContext): void {
        const state = context.state.getState<Record<string, unknown>>();
        const key = this.historyStateKey();
        const saved = state[key];
        this.history = Array.isArray(saved) ? (saved as unknown[]).filter((q) => typeof q === 'string').map((q) => sanitize(q)) : [];
    }

    private saveHistory(context: ICliExecutionContext): void {
        context.state.updateState({
            [this.historyStateKey()]: [...this.history],
        });
    }

    private resolveServer(
        command: CliProcessCommand,
        context: ICliExecutionContext,
    ): CliServerConfig | null {
        const servers = context.options?.servers;
        if (!servers || servers.length === 0) {
            context.writer.writeError(
                'No servers configured. Add servers to CLI options.',
            );
            return null;
        }

        const serverArg = command.args['server'] as string | undefined;
        if (serverArg) {
            if (
                serverArg.startsWith('http://') ||
                serverArg.startsWith('https://')
            ) {
                return { name: 'custom', url: serverArg };
            }
            const match = servers.find(
                (s) => s.name.toLowerCase() === serverArg.toLowerCase(),
            );
            if (!match) {
                context.writer.writeError(`Unknown server: ${serverArg}`);
                context.writer.writeInfo(
                    'Available: ' + servers.map((s) => s.name).join(', '),
                );
                return null;
            }
            return match;
        }

        return chooseServer(context, servers);
    }

    private async fetchSources(
        context: ICliExecutionContext,
    ): Promise<DataExplorerSourceInfo[] | null> {
        const result = await api.fetchSources(this.env());
        if (result.kind === 'ok') return result.data;
        if (result.kind === 'refused' && result.status === 404 && !result.errorCode) {
            context.writer.writeError(
                say(context.translator, msg('not_installed', { server: this.serverConfig?.name ?? this.serverUrl })),
            );
        } else if (result.kind === 'refused') {
            context.writer.writeError(
                `Failed to fetch sources: ${result.status} ${sanitizeLine(result.statusText)}`,
            );
        } else {
            context.writer.writeError(
                `Failed to connect to server: ${sanitizeLine(result.error)}`,
            );
        }
        return null;
    }

    // ── Calls, keys and questions (the host the commands use) ──────

    /** The server's `data` command, when it has one: the console's calls run it (the routes are the fallback). */
    private commandEnv(): { command?: ReturnType<typeof dataBackend> } {
        const backend = this.serverConfig && this.context ? dataBackend(this.context, this.serverConfig) : undefined;
        return backend ? { command: backend } : {};
    }

    /** Route-call environment with fresh auth headers. */
    private env(): api.ApiEnv {
        return {
            http: this.context!.http,
            serverUrl: this.serverUrl,
            headers: this.getServerHeaders(),
            ...this.commandEnv(),
        };
    }

    /**
     * Runs a server call that Ctrl+C can cancel. While it runs `executing` is true (the editor ignores
     * keys) and Ctrl+C aborts the request, tells the server to stop the run (`/cancel`, whose answer is
     * ignored) and returns undefined. A cancel never leaves the console.
     */
    private async call<T>(
        label: string,
        fn: (run: { signal: AbortSignal; requestId: string }) => Promise<T>,
    ): Promise<T | undefined> {
        const context = this.context!;
        const controller = new AbortController();
        const requestId = newRequestId();
        let stop!: (reason: symbol) => void;
        const stopped = new Promise<never>((_, reject) => {
            stop = reject;
        });
        const run: RunningCall = {
            controller,
            requestId,
            cancelled: false,
            cancel: () => {
                if (run.cancelled) return;
                run.cancelled = true;
                controller.abort();
                // Tell the server too (proxies can hide a disconnect); a 404 or any failure is fine.
                void api.cancelRequest(this.env(), requestId).catch(() => undefined);
                stop(CANCELLED);
            },
        };
        this.run = run;
        this.executing = true;
        context.spinner?.show(label);
        try {
            const pending = fn({ signal: controller.signal, requestId });
            pending.catch(() => undefined);
            const value = await Promise.race([pending, stopped]);
            if (run.cancelled) {
                this.writeCancelled(context);
                return undefined;
            }
            return value;
        } catch (err) {
            if (err === CANCELLED || run.cancelled) {
                this.writeCancelled(context);
                return undefined;
            }
            throw err;
        } finally {
            context.spinner?.hide();
            this.run = null;
            this.executing = false;
        }
    }

    private writeCancelled(context: ICliExecutionContext): void {
        context.spinner?.hide();
        context.writer.writeln(
            this.source?.capabilities?.cancel === 'database'
                ? 'Cancelled'
                : 'Stopped waiting; the query may still be running on the source',
        );
    }

    /** The next key the user presses, instead of the editor getting it. */
    private readKey(): Promise<string> {
        return new Promise<string>((resolve) => {
            this.keyWaiter = resolve;
        });
    }

    private async confirmYes(question: string): Promise<boolean> {
        const context = this.context!;
        context.terminal.write(`${question} (y/N) `);
        const key = await this.readKey();
        const yes = key === 'y' || key === 'Y';
        context.terminal.write(`${yes ? 'y' : 'n'}\r\n`);
        return yes;
    }

    /** Puts text into the prompt (not run); drawn when the current command ends. */
    private prefill(text: string): void {
        const lines = sanitize(text)
            .replace(/\t/g, '  ')
            .split('\n');
        this.lines = lines.length > 0 ? lines : [''];
        this.lineIndex = this.lines.length - 1;
        this.cursorPos = this.currentLine.length;
        this.prefilled = true;
    }

    private host(): ConsoleHost {
        const self = this;
        return {
            context: this.context!,
            source: this.source!,
            get outputFormat() {
                return self.outputFormat;
            },
            get lastQuery() {
                return self.lastQuery;
            },
            env: () => this.env(),
            call: (label, fn) => this.call(label, fn),
            readKey: () => this.readKey(),
            confirm: (question) => this.confirmYes(question),
            prefill: (text) => this.prefill(text),
            runQuery: (query) => this.executeQuery(query, this.context!),
            writeResultSet: (set) => this.writeResult(set, this.context!),
        };
    }

    private async executeQuery(
        rawQuery: string,
        context: ICliExecutionContext,
    ): Promise<void> {
        // Text from a server (a saved query) or a paste never reaches the history, the screen or the server with controls in it
        const query = sanitize(rawQuery);
        // Add to history and persist
        if (
            this.history.length === 0 ||
            this.history[this.history.length - 1] !== query
        ) {
            this.history.push(query);
            if (this.history.length > MAX_HISTORY) {
                this.history.shift();
            }
            this.saveHistory(context);
        }
        this.historyIndex = -1;
        this.lastQuery = query;

        const writable = this.source!.readOnly !== true;
        // A server that does not preview writes (no `capabilities`) would run a DELETE at once: ask first
        if (writable && !this.source!.capabilities && classifyQuery(query, this.source!.language) !== 'read') {
            context.writer.writeln(say(context.translator, msg('older_server_preview')));
            context.writer.writeln(`  ${firstLine(query)}`);
            if (!(await this.confirmYes(say(context.translator, msg('run_prompt'))))) {
                context.writer.writeInfo(say(context.translator, msg('not_run')));
                return;
            }
        }
        // What the second call sends once the person said yes: the token of the server's answer
        let confirmation: { token?: string } | undefined;

        for (;;) {
            const result = await this.call('Executing...', ({ signal, requestId }) =>
                api.execute(
                    this.env(),
                    {
                        source: this.source!.name,
                        query,
                        parameters: {},
                        requestId,
                        ...(writable ? { confirmWrites: true } : {}),
                        ...(confirmation?.token ? { confirmationToken: confirmation.token } : confirmation ? { confirmed: true } : {}),
                    },
                    signal,
                ),
            );
            if (!result) return;

            if (result.kind === 'failed') {
                context.writer.writeError(`Request failed: ${sanitizeLine(result.error)}`);
                return;
            }
            if (result.kind === 'refused') {
                const body = result.body as Partial<DataExplorerResult> | null;
                if (
                    result.errorCode === 'confirmation_required' &&
                    body?.confirmation?.statements &&
                    !confirmation
                ) {
                    if (!(await this.askToConfirmWrites(body.confirmation.statements, context))) {
                        context.writer.writeInfo('Not run.');
                        return;
                    }
                    confirmation = { token: body.confirmation.token };
                    continue;
                }
                // A script that stopped partway: what finished, what did not run, then the error
                if (body?.results && body.results.length > 0) {
                    await this.writeRun({ ...(body as DataExplorerResult), executedQuery: undefined }, context);
                }
                writeQueryError(context, result.error, result.errorCode);
                return;
            }

            await this.writeRun(result.data, context);
            return;
        }
    }

    /** Shows the writes the server wants confirmed, then asks "Run? (y/N)". */
    private async askToConfirmWrites(
        statements: NonNullable<DataExplorerResult['confirmation']>['statements'],
        context: ICliExecutionContext,
    ): Promise<boolean> {
        context.writer.writeln('This will change data:');
        for (const st of statements) {
            const about =
                st.estimatedRows !== undefined && st.estimatedRows !== null
                    ? ` (about ${formatCount(st.estimatedRows)} ${st.estimatedRows === 1 ? 'row' : 'rows'})`
                    : '';
            const target = st.object ? ` ${sanitizeLine(st.object)}` : '';
            context.writer.writeln(
                `  ${sanitizeLine(String(st.kind).toUpperCase())}${target}: ${firstLine(st.statement)}${about}`,
            );
        }
        return this.confirmYes('Run?');
    }

    /** Every result set of a run, one after another (each with its statement when there are several), then the messages. */
    private async writeRun(result: DataExplorerResult, context: ICliExecutionContext): Promise<void> {
        if (result.executedQuery) {
            context.writer.writeInfo(`Ran as: ${sanitizeLine(result.executedQuery)}`);
        }
        const sets: DataExplorerResultSet[] =
            result.results && result.results.length > 0 ? result.results : [result];
        for (const set of sets) {
            if (sets.length > 1 && set.statement && !set.error) {
                context.writer.writeln(dim(firstLine(set.statement)));
            }
            await this.writeResult(set, context);
        }
        for (const message of result.messages ?? []) {
            context.writer.writeln(sanitize(message));
        }
    }

    private async writeResult(
        result: DataExplorerResultSet,
        context: ICliExecutionContext,
    ): Promise<void> {
        if (result.error) {
            context.writer.writeln(
                context.writer.wrapInColor(`✕ Not run: ${firstStatementLine(result.statement)}`, CliForegroundColor.Red),
            );
            return;
        }
        const rawRows = result.rows ?? [];
        const time = typeof result.executionTime === 'number' ? ` (${result.executionTime}ms)` : '';
        // Derive columns: use server-provided columns, or extract keys from object rows
        let columns = result.columns ?? [];
        const isObjectRows = rawRows.length > 0 && !Array.isArray(rawRows[0]);

        if (columns.length === 0 && isObjectRows) {
            const keySet = new Set<string>();
            for (const row of rawRows as Record<string, unknown>[]) {
                for (const key of Object.keys(row)) {
                    keySet.add(key);
                }
            }
            columns = Array.from(keySet);
        }

        if (columns.length === 0 && rawRows.length === 0) {
            if (result.affectedRows !== undefined && result.affectedRows !== null) {
                const n = result.affectedRows;
                context.writer.writeln(`${formatCount(n)} ${n === 1 ? 'row' : 'rows'} affected${time}`);
            } else {
                context.writer.writeln(`(empty result set)${time}`);
            }
            return;
        }

        switch (this.outputFormat) {
            case DataExplorerOutputFormat.Table: {
                const rows = this.toArrayRows(rawRows, columns);
                // Every value of a result is shown: no optional column, no truncation
                await context.view.table(
                    columns.map((c, i): CliViewColumn => ({
                        header: sanitizeLine(c),
                        ...(isNumericType(result.columnTypes?.[i]) ? { align: 'right' as const } : {}),
                    })),
                    rows.map((row) => columns.map((_, i) => resultCell(row[i]))),
                );
                break;
            }
            case DataExplorerOutputFormat.Json: {
                if (isObjectRows) {
                    // Rows are already objects — write directly
                    context.writer.writeJson(rawRows);
                } else if (hasDuplicateColumns(columns)) {
                    // Two columns with one name cannot be keys of one object: keep both.
                    context.writer.writeJson({ columns, rows: rawRows });
                } else {
                    // Convert array rows to objects
                    const objects = (rawRows as unknown[][]).map((row) => {
                        const obj: Record<string, unknown> = {};
                        columns.forEach((col, i) => { obj[col] = row[i]; });
                        return obj;
                    });
                    context.writer.writeJson(objects);
                }
                break;
            }
            case DataExplorerOutputFormat.Csv:
                context.writer.writeln(formatCsv({ columns, rows: rawRows }));
                break;
            case DataExplorerOutputFormat.Raw:
                context.writer.writeln(JSON.stringify(rawRows));
                break;
        }

        // Summary line
        const rowLabel = result.rowCount === 1 ? 'row' : 'rows';
        context.writer.writeln(`${sanitizeLine(result.rowCount ?? rawRows.length)} ${rowLabel}${time}`);
        if (result.truncated) {
            context.writer.writeln('(results truncated)');
        }
    }

    private toArrayRows(
        rows: unknown[][] | Record<string, unknown>[],
        columns: string[],
    ): unknown[][] {
        if (rows.length === 0) return [];
        if (Array.isArray(rows[0])) return rows as unknown[][];
        return (rows as Record<string, unknown>[]).map((row) =>
            columns.map((col) => row[col]),
        );
    }

    private async handleBackslashCommand(
        input: string,
        context: ICliExecutionContext,
    ): Promise<void> {
        const parts = input.split(/\s+/);
        const cmd = parts[0].toLowerCase();
        const arg = parts.slice(1).join(' ');

        switch (cmd) {
            case '\\format': {
                const fmt = arg.toLowerCase() as DataExplorerOutputFormat;
                const valid = Object.values(DataExplorerOutputFormat);
                if (!valid.includes(fmt)) {
                    context.writer.writeError(
                        `Invalid format. Available: ${valid.join(', ')}`,
                    );
                    return;
                }
                if (this.source && !canUseFormat(this.source, fmt)) {
                    context.writer.writeError(
                        'Export is not allowed on this source',
                    );
                    return;
                }
                this.outputFormat = fmt;
                context.writer.writeInfo(`Output format set to: ${fmt}`);
                return;
            }

            case '\\templates': {
                const templates = this.source?.templates ?? [];
                if (templates.length === 0) {
                    context.writer.writeInfo('No templates available.');
                    return;
                }
                context.writer.writeln('');
                context.writer.writeln(
                    context.writer.wrapInColor(
                        'Available templates:',
                        CliForegroundColor.Cyan,
                    ),
                );
                for (const t of templates) {
                    context.writer.writeln(
                        `  ${context.writer.wrapInColor(sanitizeLine(t.name), CliForegroundColor.Yellow)} - ${sanitizeLine(t.description ?? '')}`,
                    );
                }
                return;
            }

            case '\\use': {
                if (!arg) {
                    context.writer.writeError(
                        'Usage: \\use <template-name>',
                    );
                    return;
                }
                const template = this.source?.templates?.find(
                    (t) => t.name.toLowerCase() === arg.toLowerCase(),
                );
                if (!template) {
                    context.writer.writeError(
                        `Template "${sanitizeLine(arg)}" not found.`,
                    );
                    return;
                }
                context.writer.writeln('');
                context.writer.writeln(
                    context.writer.wrapInColor(
                        `Template: ${sanitizeLine(template.name)}`,
                        CliForegroundColor.Cyan,
                    ),
                );
                if (template.description) {
                    context.writer.writeln(`  ${sanitizeLine(template.description)}`);
                }
                context.writer.writeln('');
                context.writer.writeln(sanitize(template.query));
                return;
            }

            case '\\history': {
                if (this.history.length === 0) {
                    context.writer.writeInfo('No query history.');
                    return;
                }
                context.writer.writeln('');
                context.writer.writeln(
                    context.writer.wrapInColor(
                        'Query history:',
                        CliForegroundColor.Cyan,
                    ),
                );
                this.history.forEach((q, i) => {
                    context.writer.writeln(
                        `  ${context.writer.wrapInColor(String(i + 1), CliForegroundColor.Yellow)}. ${sanitize(q)}`,
                    );
                });
                return;
            }

            case '\\schema': {
                // A workbench server lists objects and describes one; an older one answers the schema route.
                if (!arg && isSupported(this.source!, 'objects')) {
                    await objectsCommand(this.host(), '', '\\schema');
                } else if (arg && isSupported(this.source!, 'describe')) {
                    await describeCommand(this.host(), arg, '\\schema');
                } else {
                    await this.fetchAndDisplaySchema(arg || undefined, context);
                }
                return;
            }

            case '\\objects':
                await objectsCommand(this.host(), arg);
                return;

            case '\\describe':
                await describeCommand(this.host(), arg);
                return;

            case '\\browse':
                await browseCommand(this.host(), arg);
                return;

            case '\\count':
                await countCommand(this.host(), arg);
                return;

            case '\\explain':
                await explainCommand(this.host(), arg);
                return;

            case '\\saved':
                await savedCommand(this.host(), arg);
                return;

            case '\\save':
                await saveCommand(this.host(), arg);
                return;

            case '\\run':
                await runSavedCommand(this.host(), arg);
                return;

            case '\\unsave':
                await unsaveCommand(this.host(), arg);
                return;

            case '\\export':
                await exportCommand(this.host(), arg);
                return;

            case '\\clear': {
                context.terminal.write(`${CSI}2J${CSI}H`);
                this.drawHeader(context);
                return;
            }

            case '\\help': {
                context.writer.writeln('');
                context.writer.writeln(
                    context.writer.wrapInColor(
                        'Available commands:',
                        CliForegroundColor.Cyan,
                    ),
                );
                context.writer.writeln(
                    `  ${context.writer.wrapInColor('\\format <table|json|csv|raw>', CliForegroundColor.Yellow)}  Switch output format`,
                );
                context.writer.writeln(
                    `  ${context.writer.wrapInColor('\\templates', CliForegroundColor.Yellow)}                      List available templates`,
                );
                context.writer.writeln(
                    `  ${context.writer.wrapInColor('\\use <name>', CliForegroundColor.Yellow)}                     Show template query`,
                );
                context.writer.writeln(
                    `  ${context.writer.wrapInColor('\\history', CliForegroundColor.Yellow)}                        Show query history`,
                );
                context.writer.writeln(
                    `  ${context.writer.wrapInColor('\\schema [table]', CliForegroundColor.Yellow)}                  Show database schema`,
                );
                this.writeWorkbenchHelp(context);
                context.writer.writeln(
                    `  ${context.writer.wrapInColor('\\clear', CliForegroundColor.Yellow)} / ${context.writer.wrapInColor('Ctrl+L', CliForegroundColor.Yellow)}                  Clear screen`,
                );
                context.writer.writeln(
                    `  ${context.writer.wrapInColor('\\help', CliForegroundColor.Yellow)}                           Show this help`,
                );
                context.writer.writeln(
                    `  ${context.writer.wrapInColor('\\quit', CliForegroundColor.Yellow)}                           Exit data explorer`,
                );
                context.writer.writeln('');
                context.writer.writeln(
                    context.writer.wrapInColor(
                        'Multi-line: SQL queries execute on ";". Other queries execute when brackets are balanced.',
                        CliForegroundColor.White,
                    ),
                );
                context.writer.writeln(
                    context.writer.wrapInColor(
                        'Use Up/Down arrows to navigate between lines. Ctrl+C cancels a running query (or discards the current input).',
                        CliForegroundColor.White,
                    ),
                );
                return;
            }

            case '\\quit':
            case '\\q': {
                this.quit(context);
                return;
            }

            default:
                context.writer.writeError(
                    `Unknown command: ${sanitizeLine(cmd)}. Type \\help for available commands.`,
                );
        }
    }

    /** The commands of the workbench servers; those the source cannot do are marked. */
    private writeWorkbenchHelp(context: ICliExecutionContext): void {
        const terms = termsOf(this.source!);
        const entries: [string, string, CapabilityName][] = [
            ['\\objects [filter]', `List the ${terms.objects}, paged`, 'objects'],
            [`\\describe <${terms.object}>`, `Show ${terms.fields}, indexes and references`, 'describe'],
            [`\\browse <${terms.object}> [sort <${terms.field}> [desc]]`, 'Page through the rows in the current format', 'browse'],
            [`\\count <${terms.object}>`, 'Count the rows', 'count'],
            ['\\explain [query]', 'Show the plan of a query (default: the last one)', 'explain'],
            ['\\saved [filter]', 'List saved queries', 'savedQueries'],
            ['\\save <name>', 'Save the last query', 'savedQueries'],
            ['\\run <name>', 'Run a saved query (or load it into the prompt)', 'savedQueries'],
            ['\\unsave <name>', 'Delete a saved query', 'savedQueries'],
            ['\\export <csv|json|ndjson> [file]', 'Export the last query from the server', 'export'],
        ];
        for (const [usage, text, capability] of entries) {
            const note = isSupported(this.source!, capability) ? '' : ' (not supported by this source)';
            context.writer.writeln(
                `  ${context.writer.wrapInColor(usage, CliForegroundColor.Yellow)}  ${text}${note}`,
            );
        }
    }

    private async fetchAndDisplaySchema(
        tableName: string | undefined,
        context: ICliExecutionContext,
    ): Promise<void> {
        const result = await this.call('Fetching schema...', ({ signal }) =>
            api.fetchSchema(this.env(), this.source!.name, signal),
        );
        if (!result) return;

        if (result.kind === 'failed') {
            if (!result.aborted) {
                context.writer.writeError(`Failed to fetch schema: ${sanitizeLine(result.error)}`);
            }
            return;
        }
        if (result.kind === 'refused') {
            context.writer.writeError(sanitizeLine(result.error));
            return;
        }

        const schema = result.data;
        let tables = schema.tables;
        const terms = termsOf(this.source!);

        if (tableName) {
            tables = tables.filter(
                (t) => t.name.toLowerCase() === tableName.toLowerCase(),
            );
            if (tables.length === 0) {
                context.writer.writeError(
                    `Table or collection "${sanitizeLine(tableName)}" not found.`,
                );
                return;
            }
        }

        if (!tableName) {
            // Overview: list all tables
            await context.view.list(
                tables.map((table) => {
                    const colCount = table.columns.length;
                    return `${sanitizeLine(table.name)} (${sanitizeLine(table.type)}, ${colCount} ${colCount !== 1 ? terms.fields : terms.field})`;
                }),
                { title: `Schema for ${sanitizeLine(schema.source)}:` },
            );
            await context.view.hint(
                `${tables.length} ${tables.length !== 1 ? terms.objects : terms.object} found. Use \\schema <name> for details.`,
            );
        } else {
            // Detail: show columns for specific table
            for (const table of tables) {
                await context.view.table(
                    [
                        { header: 'Column' },
                        { header: 'Type' },
                        { header: 'Nullable', optional: true },
                        { header: 'PK', optional: true },
                    ],
                    table.columns.map((col) => [
                        sanitizeLine(col.name),
                        sanitizeLine(col.type),
                        col.nullable ? 'YES' : 'NO',
                        col.primaryKey ? '*' : '',
                    ]),
                    { title: `${sanitizeLine(table.name)} (${sanitizeLine(table.type)}):` },
                );
            }
        }
    }

    // ── Line navigation ─────────────────────────────────────────────

    /**
     * Move cursor to a different line. Handles terminal cursor movement
     * and updates lineIndex/cursorPos.
     */
    private moveToLine(
        targetLine: number,
        context: ICliExecutionContext,
    ): void {
        const delta = targetLine - this.lineIndex;
        if (delta === 0) return;

        // Move terminal cursor up or down by |delta| lines
        if (delta < 0) {
            context.terminal.write(`${CSI}${-delta}A`);
        } else {
            context.terminal.write(`${CSI}${delta}B`);
        }

        this.lineIndex = targetLine;
        const targetLineText = this.currentLine;
        // Clamp cursor to new line length
        this.cursorPos = Math.min(this.cursorPos, targetLineText.length);

        // Position cursor at correct column (after the prompt)
        const promptLen = this.getPromptLength(targetLine);
        context.terminal.write(`\r${CSI}${promptLen + this.cursorPos}C`);
    }

    private navigateHistory(
        direction: number,
        context: ICliExecutionContext,
    ): void {
        if (this.history.length === 0) return;

        if (direction < 0) {
            // Up
            if (this.historyIndex === -1) {
                this.historyIndex = this.history.length - 1;
            } else if (this.historyIndex > 0) {
                this.historyIndex--;
            } else {
                return; // Already at oldest
            }
        } else {
            // Down
            if (this.historyIndex === -1) return;
            if (this.historyIndex < this.history.length - 1) {
                this.historyIndex++;
            } else {
                this.historyIndex = -1;
                this.clearDisplayedInput(context);
                this.resetInput();
                this.drawPrompt(context);
                return;
            }
        }

        this.clearDisplayedInput(context);

        const entry = sanitize(this.history[this.historyIndex]);
        this.lines = entry.split('\n');
        this.lineIndex = this.lines.length - 1;
        this.cursorPos = this.currentLine.length;

        this.redrawAllLines(context);
    }

    // ── Syntax highlighting ─────────────────────────────────────────

    private highlightText(text: string): string {
        if (!this.source) return text;
        return highlightLine(text, this.source.language);
    }

    /**
     * Redraw the content of the current line in-place with syntax highlighting.
     * Preserves cursor position. Used after single-character edits.
     */
    private redrawLineContent(context: ICliExecutionContext): void {
        const promptLen = this.getPromptLength(this.lineIndex);
        const highlighted = this.highlightText(this.currentLine);
        // Move to start of content (after prompt), clear to end of line, write highlighted
        context.terminal.write(`\r${CSI}${promptLen}C${CSI}K${highlighted}`);
        // Move cursor back to correct position
        const tailLen = this.currentLine.length - this.cursorPos;
        if (tailLen > 0) {
            context.terminal.write(`${CSI}${tailLen}D`);
        }
    }

    // ── Terminal drawing helpers ─────────────────────────────────────

    /**
     * Clear all currently displayed input lines from the terminal.
     * After this call the cursor is at the beginning of where line 0's prompt was.
     */
    private clearDisplayedInput(context: ICliExecutionContext): void {
        // Move from current lineIndex up to line 0
        if (this.lineIndex > 0) {
            context.terminal.write(`${CSI}${this.lineIndex}A`);
        }
        // Clear from line 0 down
        context.terminal.write(`\r${CSI}J`);
    }

    /**
     * Redraw all lines with prompts and position cursor on the current line.
     */
    private redrawAllLines(context: ICliExecutionContext): void {
        for (let i = 0; i < this.lines.length; i++) {
            this.drawLinePrompt(i, context);
            context.terminal.write(this.highlightText(this.lines[i]));
            if (i < this.lines.length - 1) {
                context.terminal.write('\r\n');
            }
        }
        // If cursor is not on the last line, move up
        const linesBelow = this.lines.length - 1 - this.lineIndex;
        if (linesBelow > 0) {
            context.terminal.write(`${CSI}${linesBelow}A`);
        }
        // Position cursor at correct column
        const promptLen = this.getPromptLength(this.lineIndex);
        context.terminal.write(`\r${CSI}${promptLen + this.cursorPos}C`);
    }

    /**
     * Redraw from a specific line index to the end.
     * Cursor ends on `this.lineIndex` at `this.cursorPos`.
     */
    private redrawFromLine(
        fromLine: number,
        context: ICliExecutionContext,
    ): void {
        // Move to the target line if needed
        const currentScreenLine = this.lineIndex;
        const moveUp = currentScreenLine - fromLine;

        // We're already positioned — just need to handle the redraw
        // First, go to start of fromLine
        if (moveUp > 0) {
            context.terminal.write(`${CSI}${moveUp}A`);
        } else if (moveUp < 0) {
            context.terminal.write(`${CSI}${-moveUp}B`);
        }

        // Clear from here to end of screen
        context.terminal.write(`\r${CSI}J`);

        // Redraw from fromLine to end
        for (let i = fromLine; i < this.lines.length; i++) {
            this.drawLinePrompt(i, context);
            context.terminal.write(this.highlightText(this.lines[i]));
            if (i < this.lines.length - 1) {
                context.terminal.write('\r\n');
            }
        }

        // Move cursor back to current editing line
        const linesBelow = this.lines.length - 1 - this.lineIndex;
        if (linesBelow > 0) {
            context.terminal.write(`${CSI}${linesBelow}A`);
        }
        // Position cursor
        const promptLen = this.getPromptLength(this.lineIndex);
        context.terminal.write(`\r${CSI}${promptLen + this.cursorPos}C`);
    }

    private drawHeader(context: ICliExecutionContext): void {
        if (!this.source) return;
        const { writer } = context;

        writer.writeln('');
        const terms = termsOf(this.source);
        const objects = isSupported(this.source, 'objects') ? ` | \\objects lists the ${terms.objects}` : '';
        writer.writeln(
            writer.wrapInColor(
                `[${this.displayName}]`,
                CliForegroundColor.Cyan,
            ) +
                ` (${sanitizeLine(this.source.language)})${this.source.readOnly ? ' | read-only' : ''}${maskingTag(this.source)} | format: ${this.outputFormat}${objects} | \\help for commands`,
        );
        writer.writeln('');
    }

    private drawPrompt(context: ICliExecutionContext): void {
        if (!this.source) return;
        context.terminal.write(
            `${CSI}36m${this.displayName}> ${CSI}0m`,
        );
    }

    private drawContinuationPrompt(context: ICliExecutionContext): void {
        if (!this.source) return;
        const pad = ' '.repeat(Math.max(0, this.displayName.length - 3));
        context.terminal.write(
            `${CSI}36m${pad}...> ${CSI}0m`,
        );
    }

    /** Draw the appropriate prompt for a given line index. */
    private drawLinePrompt(
        lineIdx: number,
        context: ICliExecutionContext,
    ): void {
        if (lineIdx === 0) {
            this.drawPrompt(context);
        } else {
            this.drawContinuationPrompt(context);
        }
    }

    /** Get the visible character length of the prompt for a given line. */
    private getPromptLength(lineIdx: number): number {
        if (!this.source) return 0;
        // "name> " or "   ...> "
        return this.displayName.length + 2; // both prompts have equal visible width
    }

    private isQueryComplete(query: string): boolean {
        if (!query) return false;

        // SQL: must end with semicolon
        if (this.source?.language === DataExplorerLanguage.Sql) {
            return query.endsWith(';');
        }

        // Redis: always single-line, always complete
        if (this.source?.language === DataExplorerLanguage.Redis) {
            return true;
        }

        // Elasticsearch: complete if no braces, or braces are balanced
        if (this.source?.language === DataExplorerLanguage.Elasticsearch) {
            const openCount = (query.match(/\{/g) || []).length;
            const closeCount = (query.match(/\}/g) || []).length;
            if (openCount === 0) return true;
            return openCount > 0 && openCount === closeCount;
        }

        // MongoDB / other: check balanced brackets and parens
        let depth = 0;
        let inString = false;
        let stringChar = '';
        for (let i = 0; i < query.length; i++) {
            const c = query[i];
            if (inString) {
                if (c === '\\') {
                    i++; // skip escaped char
                } else if (c === stringChar) {
                    inString = false;
                }
            } else {
                if (c === '"' || c === "'") {
                    inString = true;
                    stringChar = c;
                } else if (c === '(' || c === '[' || c === '{') {
                    depth++;
                } else if (c === ')' || c === ']' || c === '}') {
                    depth--;
                }
            }
        }

        // Complete when all brackets are balanced and there's actual content
        return depth <= 0;
    }

    private quit(context: ICliExecutionContext): void {
        context.exitFullScreenMode();
        this.context = null;
    }
}

/** The masking of a source for the REPL banner and source list (nothing when the source has no rules). */
function maskingTag(source: Pick<DataExplorerSourceInfo, 'masking'>, separator = ' | '): string {
    switch (source.masking) {
        case 'strict':
            return `${separator}masked (strict)`;
        case 'results':
            return `${separator}masked (results only)`;
        case 'off':
            return `${separator}masking off`;
        default:
            return '';
    }
}

/** What to do about a refused query, for the codes where the error alone does not say. */
export function queryErrorHint(code: string | null | undefined): string | null {
    switch (code) {
        case 'masked_column':
        case 'object_not_allowed':
            return 'This source restricts what may be read. Rewrite the query in a simpler form (name the columns, add AS before aliases), or ask an administrator.';
        default:
            return null;
    }
}

/** A failed or refused query: the server's error, then a hint for its code. */
function writeQueryError(
    context: ICliExecutionContext,
    error: string,
    code: string | null | undefined,
): void {
    context.writer.writeError(sanitizeLine(error));
    const hint = queryErrorHint(code);
    if (hint) context.writer.writeInfo(hint);
}

/** Output formats that export results (refused when the source says `canExport: false`). */
const EXPORT_FORMATS: readonly string[] = [
    DataExplorerOutputFormat.Json,
    DataExplorerOutputFormat.Csv,
];

/** Whether results of `source` may be shown in `format` (older servers send no `canExport`). */
export function canUseFormat(
    source: Pick<DataExplorerSourceInfo, 'canExport'>,
    format: string,
): boolean {
    return source.canExport !== false || !EXPORT_FORMATS.includes(format);
}

/** The source's default output format, or table when the source does not allow exports. */
export function initialOutputFormat(
    source: Pick<DataExplorerSourceInfo, 'canExport' | 'defaultOutputFormat'>,
): DataExplorerOutputFormat {
    return canUseFormat(source, source.defaultOutputFormat)
        ? source.defaultOutputFormat
        : DataExplorerOutputFormat.Table;
}
