import {
    CliOptions,
    ICliClipboard,
    ICliCommandExecutorService,
    ICliCommandProcessor,
    ICliCommandProcessorRegistry,
    ICliServiceProvider,
    ICliExecutionContext,
    ICliExecutionProcess,
    ICliLogger,
    ICliInputReader,
    ICliOutputView,
    ICliManagedInterval,
    ICliManagedTimer,
    ICliPercentageProgressBar,
    ICliSpinner,
    ICliStateStore,
    ICliTerminalWriter,
    ICliUserSession,
    ICliTextAnimator,
    ICliBackgroundServiceRegistry,
    ICliTranslationService,
    ICliHttpClient,
    CliFullScreenOptions,
    ICliNotifier,
    ICliEventBus,
    CliCommandResult,
    CliRunCommand,
    CliRunOptions,
} from '@qodalis/cli-core';
import { Terminal } from '@xterm/xterm';
import { Subject } from 'rxjs';
import { CliOutputView, viewFor } from '../view/cli-output-view';
import {
    CliProcessorsRegistry_TOKEN,
    CliStateStoreManager_TOKEN,
} from '../tokens';
import { ICliStateStoreManager } from '../state/cli-state-store-manager';

export class CliCommandExecutionContext implements ICliExecutionContext {
    userSession?: ICliUserSession | undefined;
    spinner?: ICliSpinner | undefined;
    progressBar: ICliPercentageProgressBar;
    textAnimator?: ICliTextAnimator | undefined;
    onAbort: Subject<void>;
    signal?: AbortSignal;
    terminal: Terminal;
    writer: ICliTerminalWriter;
    executor: ICliCommandExecutorService;
    clipboard: ICliClipboard;
    state: ICliStateStore;
    options?: CliOptions | undefined;
    setContextProcessor: (
        processor: ICliCommandProcessor | undefined,
        silent?: boolean,
        fullScreen?: boolean,
    ) => void;
    process: ICliExecutionProcess;
    logger: ICliLogger;
    services: ICliServiceProvider;
    translator: ICliTranslationService;
    reader: ICliInputReader;
    readonly backgroundServices: ICliBackgroundServiceRegistry;
    http: ICliHttpClient;
    notifier: ICliNotifier;

    get promptLength(): number {
        return this.context.promptLength;
    }
    set promptLength(value: number) {
        this.context.promptLength = value;
    }

    get currentLine(): string {
        return this.context.currentLine;
    }

    setCurrentLine = (line: string): void => {
        this.context.setCurrentLine(line);
    };

    get cursorPosition(): number {
        return this.context.cursorPosition;
    }
    set cursorPosition(value: number) {
        this.context.cursorPosition = value;
    }

    clearLine: () => void;
    showPrompt: (options?: {
        reset?: boolean;
        newLine?: boolean;
        keepCurrentLine?: boolean;
    }) => void;
    clearCurrentLine: () => void;
    refreshCurrentLine: () => void;
    enterFullScreenMode: (processor: ICliCommandProcessor) => void;
    exitFullScreenMode: () => void;
    createInterval: (callback: () => void, ms: number) => ICliManagedInterval;
    createTimeout: (callback: () => void, ms: number) => ICliManagedTimer;
    submitCommand: (command: string) => Promise<void>;

    events: ICliEventBus;

    /** Runs a command in its own scope; it is aborted with this command (see ICliExecutionContext.run). */
    run = (command: CliRunCommand, options?: CliRunOptions): Promise<CliCommandResult> =>
        this.executor.run
            ? this.executor.run(command, options, this)
            : Promise.resolve({
                  exitCode: 1,
                  error: { message: this.translator.t('cli.run.unsupported', 'This engine cannot run commands from code.'), code: 'failed' },
              });

    /** Set by the executor: typed at the prompt, output shown (see ICliExecutionContext.interactive) */
    interactive = false;

    get isBooted(): boolean {
        return this.context.isBooted;
    }

    /**
     * Output helpers writing through this command's own writer (the executor swaps in a capturing one for pipes and
     * redirections). A view of another kind (the test harness's) rebinds itself to this context with `withContext`.
     */
    get view(): ICliOutputView {
        const view = this.context.view as ICliOutputView & { withContext?(context: ICliExecutionContext): ICliOutputView };
        return view instanceof CliOutputView ? viewFor(this) : view.withContext?.(this) ?? view;
    }

    constructor(
        public readonly context: ICliExecutionContext,
        processor: ICliCommandProcessor,
    ) {
        this.userSession = context.userSession;
        this.events = context.events;
        this.spinner = context.spinner;
        this.progressBar = context.progressBar;
        this.textAnimator = context.textAnimator;
        this.onAbort = context.onAbort;
        this.signal = context.signal;
        this.terminal = context.terminal;
        this.writer = context.writer;
        this.executor = context.executor;
        this.clipboard = context.clipboard;
        this.options = context.options;
        this.setContextProcessor = context.setContextProcessor;
        this.clearLine = () => context.clearLine();
        this.showPrompt = (options) => context.showPrompt(options);
        this.clearCurrentLine = () => context.clearCurrentLine();
        this.refreshCurrentLine = () => context.refreshCurrentLine();
        this.process = context.process;
        this.logger = context.logger;
        this.services = context.services;
        this.translator = context.translator;
        this.reader = context.reader;

        this.enterFullScreenMode = (
            p: ICliCommandProcessor,
            o?: CliFullScreenOptions,
        ) => context.enterFullScreenMode(p, o);
        this.exitFullScreenMode = () => context.exitFullScreenMode();
        this.submitCommand = (command: string) =>
            context.submitCommand(command);
        this.createInterval = (cb, ms) => context.createInterval(cb, ms);
        this.createTimeout = (cb, ms) => context.createTimeout(cb, ms);
        this.backgroundServices = context.backgroundServices;
        this.http = context.http;
        this.notifier = context.notifier;

        this.state = context.services
            .getRequired<ICliStateStoreManager>(CliStateStoreManager_TOKEN)
            .getProcessorStateStore(processor);
    }
}
