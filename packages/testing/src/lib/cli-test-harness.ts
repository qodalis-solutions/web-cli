import { visibleLength, cliAccessMetadataGuards, ICliCommandOffers_TOKEN, ICliCommandGuard_TOKEN, ICliEventBus_TOKEN, ICliPermissionRegistry_TOKEN } from '@qodalis/cli-core';
import { Subject } from 'rxjs';
import {
    CliBackgroundColor,
    CliForegroundColor,
    ICliCommandProcessor,
    ICliCommandChildProcessor,
    ICliExecutionContext,
    ICliExecutionProcess,
    ICliServiceProvider,
    ICliSpinner,
    ICliPercentageProgressBar,
    ICliTerminalWriter,
    ICliClipboard,
    ICliLogger,
    ICliStateStore,
    ICliInputReader,
    ICliOutputView,
    CliViewCell,
    CliViewStatus,
    CliViewTaskList,
    ICliTextAnimator,
    ICliManagedInterval,
    ICliManagedTimer,
    ICliBackgroundServiceRegistry,
    ICliUserSession,
    ICliKeyValueStore,
    ICliTranslationService,
    CliCommandResult,
    CliRunCommand,
    CliRunOptions,
} from '@qodalis/cli-core';

import {
    CliCommandExecutor,
    ICliExecutionHost,
    CliCommandProcessorRegistry,
    CliExecutionProcess,
    CliServiceContainer,
    CliStateStoreManager,
    CliKeyValueStore_TOKEN,
    CliStateStoreManager_TOKEN,
    CliProcessorsRegistry_TOKEN,
    CliProcessRegistry,
    CliProcessRegistry_TOKEN,
    CliTranslationService,
    CliEnvironment,
    ICliEnvironment_TOKEN,
    CliHttpClient,
    CliNotifier,
    CliPermissionRegistry,
    cliScriptRunner,
    ICliScriptRunner_TOKEN,
    CliEventBus,
    CliBackgroundServiceRegistry,
} from '@qodalis/cli';

/**
 * Result of executing a command through the test harness.
 */
export interface CliTestResult {
    /** All stdout-equivalent lines (write, writeln, writeJson, etc.) */
    stdout: string[];
    /** All stderr-equivalent lines (writeError, writeWarning) */
    stderr: string[];
    /** The full stdout joined with newlines */
    output: string;
    /** The exit code of the last command (0 = success) */
    exitCode: number | undefined;
    /** Pipeline data produced by process.output() or auto-captured */
    data: any;
    /** Captured table outputs from writeTable() calls */
    tables: { headers: string[]; rows: string[][] }[];
    /** Captured list outputs from writeList() calls */
    lists: string[][];
    /** The images the command wrote with writeImage() (the text `[image: alt]` is in stdout) */
    images: { alt?: string; width?: number; height?: number }[];
}

/**
 * A headless CLI test harness that enables integration testing of the full
 * command execution pipeline without xterm.js or DOM dependencies.
 *
 * Usage:
 * ```typescript
 * const harness = new CliTestHarness();
 * harness.registerProcessor(new MyProcessor());
 * const result = await harness.execute('mycommand --flag value');
 * expect(result.output).toContain('expected text');
 * ```
 *
 * For pipes:
 * ```typescript
 * const result = await harness.execute('echo hello world | grep hello');
 * expect(result.output).toContain('hello world');
 * ```
 */
export class CliTestHarness {
    readonly registry: CliCommandProcessorRegistry;
    readonly executor: CliCommandExecutor;
    readonly services: CliServiceContainer;
    /** Shared by every command: add a language pack and switch locale to test translations. */
    readonly translator = new CliTranslationService();

    private readonly stateStoreManager: CliStateStoreManager;
    private readonly initialized = new Set<ICliCommandProcessor>();
    private readonly processRegistry: CliProcessRegistry;

    /**
     * What the commands showed through `context.view`, in order: the kind of call and its arguments. The data is also
     * written as plain text lines, so `output`-based assertions see it.
     */
    readonly views: HarnessViewCall[] = [];

    /** The task lists the commands showed through `context.view.tasks`, with the final state of each task. */
    readonly tasks: HarnessTaskList[] = [];

    /** Current user session — set via setUserSession() */
    userSession?: ICliUserSession;

    /** Reader responses — set via setReaderResponses() for interactive commands */
    private readerResponses: any[] = [];
    private readerValidates = false;
    private eventBus?: CliEventBus;
    private realBackgroundServices?: CliBackgroundServiceRegistry;

    /**
     * The engine's real background service registry, created on first use and given to the contexts the harness makes
     * after that (by default they get a registry that does nothing). For specs of daemons and `services`.
     */
    get backgroundServices(): ICliBackgroundServiceRegistry {
        if (!this.realBackgroundServices) {
            this.realBackgroundServices = new CliBackgroundServiceRegistry(
                this.stateStoreManager.getStateStore('background-services'),
                this.services,
            );
            this.realBackgroundServices.setProcessRegistry(this.processRegistry);
        }
        return this.realBackgroundServices;
    }

    /**
     * The engine's event bus (the real one), created on first use and given to the contexts the harness makes after
     * that (`context.events`, and the `ICliEventBus_TOKEN` service). For specs of commands that read or emit events.
     */
    get events(): CliEventBus {
        if (!this.eventBus) {
            this.eventBus = new CliEventBus();
            this.services.set({ provide: ICliEventBus_TOKEN, useValue: this.eventBus });
        }
        return this.eventBus;
    }
    private userSessionProvider?: () => ICliUserSession | undefined;

    /**
     * The numbered follow-up commands the last command offered (a server
     * command's `actions` and numbered rows): the same list the engine keeps
     * for the next line, `undefined` when nothing was offered.
     */
    offeredCommands: string[] | undefined;

    constructor() {
        this.registry = new CliCommandProcessorRegistry();

        this.registry.translator = this.translator;
        // Processors a lazy chunk delivers are initialized as the engine's boot does
        this.registry.onProcessorsLoaded = () => this.initializeProcessors();
        this.executor = new CliCommandExecutor(this.registry);
        this.services = new CliServiceContainer();

        // The engine keeps the offer for its next line; the harness records it for the spec to read
        this.services.set({
            provide: ICliCommandOffers_TOKEN,
            useValue: {
                offer: (_context: ICliExecutionContext, commands: string[]) => {
                    this.offeredCommands = commands.length ? [...commands] : undefined;
                },
            },
        });
        this.processRegistry = new CliProcessRegistry();

        // Register an in-memory KV store
        this.services.set({
            provide: CliKeyValueStore_TOKEN,
            useValue: createInMemoryKvStore(),
        });

        // Register core services
        this.services.set({
            provide: CliProcessRegistry_TOKEN,
            useValue: this.processRegistry,
        });

        this.services.set({
            provide: CliProcessorsRegistry_TOKEN,
            useValue: this.registry,
        });

        this.stateStoreManager = new CliStateStoreManager(
            this.services,
            this.registry,
        );

        this.services.set({
            provide: CliStateStoreManager_TOKEN,
            useValue: this.stateStoreManager,
        });

        // Register environment variable store
        this.services.set({
            provide: ICliEnvironment_TOKEN,
            useValue: new CliEnvironment(),
        });

        // Shell-style script runner (`sh` / `source`)
        this.services.set({
            provide: ICliScriptRunner_TOKEN,
            useValue: cliScriptRunner,
        });

        // Same access infrastructure as the engine: permission registry and the
        // access-metadata guards (inactive until an authorization service exists)
        this.services.set({
            provide: ICliPermissionRegistry_TOKEN,
            useValue: new CliPermissionRegistry(),
        });
        this.services.set(
            cliAccessMetadataGuards.map((guard) => ({
                provide: ICliCommandGuard_TOKEN,
                useValue: guard,
                multi: true,
            })),
        );
    }

    /**
     * Resolve `context.userSession` on every command from this function
     * (e.g. a session service), instead of the value set via setUserSession().
     */
    setUserSessionProvider(provider: () => ICliUserSession | undefined): void {
        this.userSessionProvider = provider;
    }

    /**
     * Register a service in the test container.
     */
    registerService(token: any, value: any): void {
        this.services.set({ provide: token, useValue: value });
    }

    /**
     * Register a command processor. If the processor has an `initialize()`
     * method, it is called (with the processor's own state store, as in the
     * engine) before the first `execute()`, or by `initializeProcessors()`.
     */
    registerProcessor(processor: ICliCommandProcessor): void {
        this.registry.registerProcessor(processor);
    }

    /**
     * Register multiple command processors.
     */
    registerProcessors(processors: ICliCommandProcessor[]): void {
        for (const p of processors) {
            this.registry.registerProcessor(p);
        }
    }

    /**
     * Initialize all registered processors that have an `initialize()` method.
     * Call this after registering all services and processors.
     */
    async initializeProcessors(): Promise<void> {
        await this.initializeTree(this.registry.processors);
    }

    /** As the engine's boot: link sub-commands to their parent, then initialize. */
    private async initializeTree(
        processors: ICliCommandProcessor[],
        parent?: ICliCommandProcessor,
    ): Promise<void> {
        for (const p of processors) {
            // Sub-commands added after the first pass (a lazy chunk, an extension) are still visited
            (p as ICliCommandChildProcessor).parent =
                parent && (this.registry as { parentFor?: (c: ICliCommandProcessor, h: ICliCommandProcessor) => ICliCommandProcessor }).parentFor?.(p, parent) || parent;
            if (!this.initialized.has(p)) {
                this.initialized.add(p);
                if (p.initialize) {
                    const ctx = this.createContext(createTestWriter());
                    // Its own store (the root command's), as during execution
                    ctx.state = this.stateStoreManager.getProcessorStateStore(p);
                    await ctx.state.initialize();
                    await p.initialize(ctx);
                }
            }
            if (p.processors?.length) {
                await this.initializeTree(p.processors, p);
            }
        }
    }

    /**
     * Set the active user session. Commands that check `context.userSession`
     * will see this session.
     */
    setUserSession(session: ICliUserSession): void {
        this.userSession = session;
    }

    /**
     * Make the queued reader model the real controls' `validate` option: an answer the validator
     * refuses is not returned; its message is written as an error (the control shows it in place)
     * and the next queued answer is tried. An empty queue then answers `null` (cancel).
     */
    setReaderValidation(enabled = true): void {
        this.readerValidates = enabled;
    }

    /**
     * Queue reader responses for interactive prompts (readLine, readPassword, etc.).
     * Responses are consumed in order.
     */
    setReaderResponses(...responses: any[]): void {
        this.readerResponses = [...responses];
    }

    /**
     * Execute a command string through the full parsing → execution → piping pipeline.
     * Returns captured stdout, stderr, exit code, and pipeline data.
     */
    async execute(command: string): Promise<CliTestResult> {
        // Processors registered since the last call are set up first
        await this.initializeProcessors();
        const writer = createTestWriter();
        const context = this.createContext(writer);

        await this.executor.executeCommand(command, context);

        return {
            stdout: writer.stdout,
            stderr: writer.stderr,
            output: writer.stdout.join('\n'),
            exitCode: context.process.exitCode,
            data: context.process.data,
            tables: writer.tables,
            images: writer.images,
            lists: writer.lists,
        };
    }

    /**
     * Run a command from code (see `ICliCommandExecutorService.run`) in a fresh context of this harness: the
     * result has `exitCode`, `data`, `output` and `error`.
     */
    async run(command: CliRunCommand, options?: CliRunOptions): Promise<CliCommandResult> {
        await this.initializeProcessors();
        const context = this.createContext(createTestWriter());
        return this.executor.run(command, options, context);
    }

    private createContext(
        writer: TestWriter,
    ): ICliExecutionHost {
        const process = new CliExecutionProcess(null as any);
        const reader = createQueuedReader(this.readerResponses, this.readerValidates ? writer : undefined);
        const provider = this.userSessionProvider;
        const views = this.views;
        const tasks = this.tasks;
        const fallback = this.userSession;
        const assigned: { set: boolean; value?: ICliUserSession } = { set: false };

        const context: ICliExecutionHost = {
            writer,
            services: this.services,
            events: this.events,
            isBooted: true,
            translator: this.translator,
            spinner: createNoopSpinner(),
            progressBar: createNoopProgressBar(),
            textAnimator: createNoopTextAnimator(),
            onAbort: new Subject<void>(),
            terminal: {} as any,
            reader,
            executor: this.executor,
            clipboard: createNoopClipboard(),
            options: undefined,
            logger: createNoopLogger(),
            process,
            // Live, like the engine's root context (commands run by a command see changes)
            get userSession() {
                return assigned.set ? assigned.value : provider ? provider() : fallback;
            },
            set userSession(value: ICliUserSession | undefined) {
                assigned.set = true;
                assigned.value = value;
            },
            // Read through `this`: a run scope (its own writer) gets its own view
            get view() {
                return harnessViewFor(this, views, tasks);
            },
            state: this.stateStoreManager.getStateStore('shared'),
            backgroundServices: this.realBackgroundServices ?? createNoopBackgroundServices(),
            http: new CliHttpClient(),
            promptLength: 0,
            currentLine: '',
            cursorPosition: 0,
            showPrompt: () => {},
            setContextProcessor: () => {},
            setCurrentLine: () => {},
            clearLine: () => {},
            clearCurrentLine: () => {},
            refreshCurrentLine: () => {},
            enterFullScreenMode: () => {},
            exitFullScreenMode: () => {},
            submitCommand: async (command: string) => {
                await this.executor.executeCommand(command, context);
            },
            run: (command, options) => this.executor.run(command, options, context),
            notifier: new CliNotifier(),
            createInterval: (cb: () => void, ms: number): ICliManagedInterval => {
                const id = setInterval(cb, ms);
                return {
                    clear: () => clearInterval(id),
                    setDelay: (newMs: number) => {
                        clearInterval(id);
                        setInterval(cb, newMs);
                    },
                };
            },
            createTimeout: (cb: () => void, ms: number): ICliManagedTimer => {
                const id = setTimeout(cb, ms);
                return { clear: () => clearTimeout(id) };
            },
        };

        // Wire process back to context
        (process as any).context = context;

        return context;
    }
}

// ---------------------------------------------------------------------------
// Test view — records the calls of `context.view` and writes the data as plain lines
// ---------------------------------------------------------------------------

/** One call of `context.view`: `args` are the arguments as the command passed them. */
export interface HarnessViewCall {
    kind: 'table' | 'keyValue' | 'tree' | 'list' | 'section' | 'error' | 'hint' | 'tasks' | 'tabs';
    args: unknown[];
}

/** A task list of `context.view.tasks`: the title and each task with the state it ended in. */
export interface HarnessTaskList {
    title?: string;
    items: { label: string; state: 'pending' | 'running' | 'done' | 'failed' | 'skipped'; note?: string }[];
}

/**
 * The view's data lines, in the shapes the real view writes when output is captured (a pipe, a file). Kept in step with
 * the renderer of `@qodalis/cli` by the spec `view-parity.spec.ts`. Status words are the English defaults.
 */
const GLYPHS: Record<CliViewStatus, [string, string]> = {
    success: ['●', 'ok'],
    running: ['◐', 'running'],
    pending: ['○', 'pending'],
    off: ['○', 'off'],
    warning: ['▲', 'warning'],
    error: ['✕', 'failed'],
};

const ESCAPES = /\x1b\[[0-?]*[ -/]*[@-~]|\x1b[\]PX^_][^\x07\x1b]*(?:\x07|\x1b\\)?|\x1b[@-Z\\-_]/g;
const SGR = /\x1b\[[0-9;]*m/g;
const strip = (text: string): string => text.replace(ESCAPES, '');
const oneLine = (text: string): string => text.replace(/\s*\r?\n\s*/g, ' ');

/** A cell as the text a program gets (empty cells are empty). */
function cellString(cell: CliViewCell): string {
    if (cell === null || cell === undefined || cell === '') return '';
    if (typeof cell !== 'object') return strip(String(cell));
    if (cell.plain !== undefined) return cell.plain;
    if (cell.status) return (cell.text || GLYPHS[cell.status][1]).replace(SGR, '');
    return cell.link ? `${cell.text} (${cell.link})` : cell.text;
}

const cellText = (cell: CliViewCell): string => oneLine(cellString(cell));

/** The lines of a value, its own line breaks kept. */
const cellLines = (cell: CliViewCell): string[] => cellString(cell).split('\n');

function createHarnessView(context: ICliExecutionContext, views: HarnessViewCall[], taskLists: HarnessTaskList[]): ICliOutputView & { withContext(context: ICliExecutionContext): ICliOutputView } {
    const record = (kind: HarnessViewCall['kind'], ...args: unknown[]) => views.push({ kind, args });
    let openList: CliViewTaskList | undefined;
    const out = (...lines: string[]) => lines.forEach((l) => context.writer.writeln(l));
    const flatten = (nodes: { label: CliViewCell; detail?: string; children?: any[] }[], indent: string, top: boolean, lines: { text: string; width: number; detail?: string }[]) =>
        nodes.forEach((n, i) => {
            const last = i === nodes.length - 1;
            const text = (top ? '' : indent + (last ? '└─ ' : '├─ ')) + cellText(n.label);
            lines.push({ text, width: visibleLength(text), detail: n.detail });
            if (n.children) flatten(n.children, top ? '' : indent + (last ? '   ' : '│  '), false, lines);
        });
    return {
        async table(columns, rows, options) {
            record('table', columns, rows, options);
            if (options?.title) out(strip(options.title));
            out(columns.map((c) => strip(typeof c === 'string' ? c : c.header)).join('  '));
            for (const row of rows) out(columns.map((_c, i) => cellText(row[i])).join('  '));
            if (options?.footer) out(strip(options.footer));
        },
        async keyValue(entries, options) {
            record('keyValue', entries, options);
            if (options?.title) out(strip(options.title));
            for (const [k, v] of Array.isArray(entries) ? entries : Object.entries(entries)) {
                const [first, ...rest] = cellLines(v);
                out(`${strip(k)}: ${first}`, ...rest);
            }
        },
        async tree(nodes, options) {
            record('tree', nodes, options);
            if (options?.title) out(strip(options.title));
            const lines: { text: string; width: number; detail?: string }[] = [];
            flatten(nodes, '', true, lines);
            const column = Math.max(0, ...lines.map((l) => (l.detail ? l.width : 0))) + 2;
            for (const l of lines) out((l.detail ? l.text + ' '.repeat(column - l.width) + strip(l.detail) : l.text).replace(/ +$/, ''));
        },
        async list(items, options) {
            record('list', items, options);
            if (options?.title) out(strip(options.title));
            for (const item of items) out(...cellLines(item));
        },
        async section(title) {
            record('section', title);
            out(strip(title));
        },
        async error(message, options) {
            record('error', message, options);
            const detail = options?.detail === undefined ? [] : Array.isArray(options.detail) ? options.detail : [options.detail];
            // Through the writer's error path, like `writeError`
            for (const line of [message, ...detail, ...(options?.hint ? [options.hint] : [])]) context.writer.writeError(strip(line));
        },
        async hint(text) {
            record('hint', text);
        },
        async tasks(options) {
            // One live list per context: a second call joins the first until `done()`
            if (openList) return openList;
            record('tasks', options);
            const entry: HarnessTaskList = { title: options?.title, items: [] };
            taskLists.push(entry);
            if (options?.title) out(strip(options.title));
            const ended = (item: HarnessTaskList['items'][number]) => item.state === 'done' || item.state === 'failed' || item.state === 'skipped';
            // Like the captured output of the real list: one line per task when it finishes
            const finish = (item: HarnessTaskList['items'][number], state: 'done' | 'failed' | 'skipped', note?: string) => {
                if (closed || ended(item)) return;
                item.state = state;
                item.note = note;
                out(`${{ done: '✓', failed: '✕', skipped: '–' }[state]} ${strip(item.label)}${note ? `  ${strip(note)}` : ''}`);
            };
            let closed = false;
            openList = {
                add: (label) => {
                    const item: HarnessTaskList['items'][number] = { label, state: 'pending' };
                    if (!closed) entry.items.push(item);
                    const run = (note?: string) => {
                        if (closed || ended(item)) return;
                        item.state = 'running';
                        if (note !== undefined) item.note = note;
                    };
                    return {
                        start: run,
                        progress: (_value, note) => run(note),
                        succeed: (note) => finish(item, 'done', note),
                        fail: (note) => finish(item, 'failed', note),
                        skip: (note) => finish(item, 'skipped', note),
                    };
                },
                done: async () => {
                    entry.items.forEach((item) => finish(item, 'skipped'));
                    closed = true;
                    openList = undefined;
                    const count = (state: string) => entry.items.filter((i) => i.state === state).length;
                    return { succeeded: count('done'), failed: count('failed'), skipped: count('skipped') };
                },
            };
            return openList;
        },
        async tabs(tabs, options) {
            record('tabs', tabs, options);
            if (!tabs.length) return null;
            const view = harnessViewFor(context, views, taskLists);
            for (const tab of tabs) {
                if (tabs.length > 1) out(strip(tab.title));
                await tab.render(view, context.writer);
            }
            return 0;
        },
        badge: (status: CliViewStatus, label?: string) => label ?? status,
        ready: async () => {},
        /** The same view over another context (the command's own, whose writer captures for pipes): the engine's command wrapper calls this. */
        withContext: (other) => harnessViewFor(other, views, taskLists),
    };
}

const harnessViews = new WeakMap<object, ICliOutputView>();

function harnessViewFor(context: ICliExecutionContext, views: HarnessViewCall[], taskLists: HarnessTaskList[]): ICliOutputView {
    let view = harnessViews.get(context);
    if (!view) harnessViews.set(context, (view = createHarnessView(context, views, taskLists)));
    return view;
}

// ---------------------------------------------------------------------------
// Test writer — captures stdout and stderr
// ---------------------------------------------------------------------------

interface TestWriter extends ICliTerminalWriter {
    stdout: string[];
    stderr: string[];
    tables: { headers: string[]; rows: string[][] }[];
    lists: string[][];
    images: { alt?: string; width?: number; height?: number }[];
}

function createTestWriter(): TestWriter {
    const stdout: string[] = [];
    const stderr: string[] = [];
    const tables: { headers: string[]; rows: string[][] }[] = [];
    const lists: string[][] = [];
    const images: { alt?: string; width?: number; height?: number }[] = [];

    return {
        stdout,
        stderr,
        tables,
        lists,
        images,
        write(text: string) { stdout.push(text); },
        writeln(text?: string) { stdout.push(text ?? ''); },
        writeSuccess(msg: string) { stdout.push(`[success] ${msg}`); },
        writeInfo(msg: string) { stdout.push(`[info] ${msg}`); },
        writeWarning(msg: string) { stderr.push(`[warn] ${msg}`); },
        writeError(msg: string) { stderr.push(`[error] ${msg}`); },
        wrapInColor(text: string, _color: CliForegroundColor) { return text; },
        wrapInBackgroundColor(text: string, _color: CliBackgroundColor) { return text; },
        writeJson(json: any) { stdout.push(JSON.stringify(json)); },
        writeToFile(_fn: string, _content: string) {},
        writeObjectsAsTable(objects: any[]) { stdout.push(JSON.stringify(objects)); },
        writeTable(headers: string[], rows: string[][]) {
            tables.push({ headers, rows });
            // Also push to stdout so output assertions can find table data
            stdout.push(headers.join('\t'));
            for (const row of rows) {
                stdout.push(row.join('\t'));
            }
        },
        writeDivider() {},
        writeList(items: string[], _options?: any) {
            lists.push(items);
            for (const item of items) {
                stdout.push(item);
            }
        },
        writeKeyValue(entries: any, _options?: any) {
            if (typeof entries === 'object' && !Array.isArray(entries)) {
                for (const [k, v] of Object.entries(entries)) {
                    stdout.push(`${k}: ${v}`);
                }
            }
        },
        writeColumns(items: string[], _options?: any) {
            for (const item of items) {
                stdout.push(item);
            }
        },
        writeLink(text: string, _url: string) {
            stdout.push(text);
        },
        async writeImage(_source: unknown, options?: { alt?: string; width?: number; height?: number }) {
            // The engine's own `drop` check is not part of what the command passed
            const { drop: _drop, ...given } = (options ?? {}) as { drop?: unknown };
            images.push(given);
            stdout.push(options?.alt ? `[image: ${options.alt.replace(/\p{Cc}/gu, '')}]` : '[image]');
        },
        writeBox(content: string | string[], _options?: any) {
            const lines = Array.isArray(content) ? content : [content];
            for (const line of lines) {
                stdout.push(line);
            }
        },
        writeIndented(text: string, level: number = 1) {
            stdout.push('  '.repeat(level) + text);
        },
    };
}

// ---------------------------------------------------------------------------
// Noop stubs for context dependencies
// ---------------------------------------------------------------------------

function createNoopSpinner(): ICliSpinner {
    return {
        show() {},
        hide() {},
        setText() {},
        isRunning: false,
    };
}

function createNoopProgressBar(): ICliPercentageProgressBar {
    return {
        show() {},
        update() {},
        hide() {},
        complete() {},
        setText() {},
        isRunning: false,
    };
}

function createNoopTextAnimator(): ICliTextAnimator {
    return {
        show() {},
        hide() {},
        showText: async () => {},
        cancel() {},
        isRunning: false,
    };
}

function createNoopLogger(): ICliLogger {
    return {
        log() {},
        info() {},
        warn() {},
        error() {},
        debug() {},
        setCliLogLevel() {},
    };
}

function createNoopClipboard(): ICliClipboard {
    return {
        write: async () => {},
        read: async () => '',
    };
}

function createQueuedReader(queue: any[], validating?: TestWriter): ICliInputReader {
    let index = 0;
    const next = () => queue[index++];
    const validated = async (options?: { validate?: (v: string) => string | null }): Promise<string | null> => {
        if (!validating || !options?.validate) return next() ?? '';
        for (;;) {
            if (index >= queue.length) return null;
            const value = next() ?? '';
            const error = options.validate(value);
            if (!error) return value;
            validating.writeError(error);
        }
    };
    return {
        readLine: (_p, options) => validated(options),
        readPassword: (_p, options) => validated(options),
        readConfirm: async () => next() ?? false,
        readSelect: async () => next() ?? '',
        readSelectInline: async () => next() ?? '',
        readMultiSelect: async () => next() ?? [],
        readNumber: async () => next() ?? 0,
        readDate: async () => next() ?? null,
        readText: (_p, options) => validated(options),
        readSearch: async () => next() ?? null,
        readForm: async () => next() ?? null,
        readSteps: async () => next() ?? null,
        readFile: async () => next() ?? null,
    };
}

function createNoopBackgroundServices(): ICliBackgroundServiceRegistry {
    return {
        register: () => {},
        unregister: () => {},
        get: () => undefined as any,
        getAll: () => [],
        destroyAll: async () => {},
    } as any;
}

function createInMemoryKvStore(): ICliKeyValueStore {
    const store = new Map<string, any>();
    return {
        get: async <T = any>(key: string) => store.get(key) as T | undefined,
        set: async (key: string, value: any) => { store.set(key, value); },
        remove: async (key: string) => { store.delete(key); },
        clear: async () => { store.clear(); },
    };
}
