import { Subject } from 'rxjs';
import {
    CliRunOptions,
    ICliExecutionContext,
    ICliInputReader,
    ICliNotifier,
    ICliPercentageProgressBar,
    ICliTerminalWriter,
    ICliTranslationService,
} from '@qodalis/cli-core';
import { CliExecutionProcess } from '../context/cli-execution-process';
import { CliCommandExecutionContext } from '../context/cli-command-execution-context';
import { CapturingTerminalWriter } from '../services/capturing-terminal-writer';

/** Why a run ended before the command did. */
export type RunStop = 'aborted' | 'timeout';

/** A prompt asked in a run that may not ask questions. */
export class CliPromptNotAllowedError extends Error {
    readonly code = 'prompt';
    constructor(method: string, translator?: ICliTranslationService) {
        const text = 'The command asked a question ({method}) but it was run without a person: pass the answer as an option, or run it with interactive: true.';
        super(translator ? translator.t('cli.run.prompt', text, { method }) : text.replace('{method}', method));
        this.name = 'CliPromptNotAllowedError';
    }
}

/** A command of a run that may not reach a person tried to (full screen, a context processor, the prompt line). */
export class CliInteractiveNotAllowedError extends Error {
    readonly code = 'interactive';
    constructor(what: string, translator?: ICliTranslationService) {
        const text = 'The command tried to take over the terminal ({what}) but it was run without a person: run it with interactive: true.';
        super(translator ? translator.t('cli.run.interactive', text, { what }) : text.replace('{what}', what));
        this.name = 'CliInteractiveNotAllowedError';
    }
}

/** How long a non-interactive run may take when the caller gave no `timeoutMs` (0 means no timeout). */
export const DEFAULT_RUN_TIMEOUT_MS = 60000;

const noopWriter = new Proxy({} as ICliTerminalWriter, {
    get: (_target, prop) =>
        prop === 'wrapInColor' || prop === 'wrapInBackgroundColor' ? (text: string) => text : () => undefined,
});

const noopProgress: ICliPercentageProgressBar = {
    show() {},
    update() {},
    hide() {},
    complete() {},
    setText() {},
    isRunning: false,
} as unknown as ICliPercentageProgressBar;

const noopNotifier = { info() {}, success() {}, warn() {}, error() {}, clear() {} } as unknown as ICliNotifier;

/** The context of a command that is not the caller's own: where `run()` runs it. */
export function rootOf(context: ICliExecutionContext): ICliExecutionContext {
    return context instanceof CliCommandExecutionContext ? context.context : context;
}

export interface RunScope {
    /** The context to run the command in: its own process, abort, writer and reader. */
    context: ICliExecutionContext;
    process: CliExecutionProcess;
    /** Collects the output when `capture` is on. */
    capture?: CapturingTerminalWriter;
    /** Resolves when the run must stop early (the caller aborted, the parent was aborted, or the time ran out). */
    stopped: Promise<RunStop>;
    /** Whether a prompt was attempted in a run that does not allow them. */
    readonly promptAttempted: () => boolean;
    /** Whether the command tried to take over the terminal in a run that may not. */
    readonly interactiveAttempted: () => boolean;
    /** The timeout in force (the caller's, or the default of a non-interactive run); 0 for none. */
    readonly timeoutMs: number;
    stopReason(): RunStop | undefined;
    dispose(): void;
}

/**
 * A run's own scope over `parent`: a prototype-linked context with its own process (data and exit code), abort
 * subject and signal, writer (captured or the terminal's) and reader (rejecting when no person may answer).
 * Everything else (services, state, http, ...) is the parent's.
 */
export function createRunScope(parent: ICliExecutionContext, options: CliRunOptions): RunScope {
    const root = rootOf(parent);
    const scoped = Object.create(root) as ICliExecutionContext & Record<string, unknown>;
    // A run is a fresh program call: the commands of the person's current context processor are not its commands
    if (options.inContext !== true) (scoped as any).contextProcessor = undefined;
    const process = new CliExecutionProcess(scoped);
    process.failOnInvalid = true;
    const interactive = options.interactive === true;
    const capture = options.capture !== false;

    const onAbort = new Subject<void>();
    const controller = new AbortController();
    let reason: RunStop | undefined;
    let resolveStopped!: (value: RunStop) => void;
    const stopped = new Promise<RunStop>((resolve) => (resolveStopped = resolve));
    const stop = (why: RunStop): void => {
        if (reason) return;
        reason = why;
        controller.abort();
        onAbort.next();
        resolveStopped(why);
    };

    // Abort sources: the caller's signal, the parent command's signal, the terminal's Ctrl+C, the timeout
    const cleanups: (() => void)[] = [];
    const listen = (signal: AbortSignal | undefined): void => {
        if (!signal) return;
        if (signal.aborted) {
            // Synchronously, before anything is awaited: the scope's own signal is aborted before the command exists
            stop('aborted');
            return;
        }
        const handler = (): void => stop('aborted');
        signal.addEventListener('abort', handler, { once: true });
        cleanups.push(() => signal.removeEventListener('abort', handler));
    };
    listen(options.signal);
    listen(parent.signal);
    // The root's abort fires on Esc / Ctrl+C at the idle prompt and whenever a typed command exits: only a run that
    // takes the terminal (interactive) is interrupted like a typed command. Any other run is cancelled by its
    // caller's signal, its timeout, or (inside a command) that command's own signal (parent.signal above).
    const sub = interactive ? root.onAbort?.subscribe(() => stop('aborted')) : undefined;
    if (sub) cleanups.push(() => sub.unsubscribe());
    const timeoutMs = Math.max(0, options.timeoutMs ?? (interactive ? 0 : DEFAULT_RUN_TIMEOUT_MS));
    if (timeoutMs > 0 && !reason) {
        const timer = setTimeout(() => stop('timeout'), timeoutMs);
        cleanups.push(() => clearTimeout(timer));
    }

    let prompted = false;
    let tookOver = false;
    const refuse = (what: string): never => {
        tookOver = true;
        throw new CliInteractiveNotAllowedError(what, root.translator);
    };
    const reader = new Proxy(root.reader ?? ({} as ICliInputReader), {
        get: (target, prop) => {
            const member = (target as unknown as Record<string | symbol, unknown>)[prop];
            if (typeof member !== 'function' || typeof prop !== 'string' || !prop.startsWith('read')) return member;
            if (!interactive) {
                return () => {
                    prompted = true;
                    return Promise.reject(new CliPromptNotAllowedError(prop, root.translator));
                };
            }
            // A person may answer, but not after the run was aborted
            return (...args: unknown[]) =>
                Promise.race([
                    (member as (...a: unknown[]) => Promise<unknown>).apply(target, args),
                    stopped.then(() => Promise.reject(new Error(root.translator?.t('cli.run.aborted', 'The command was aborted.') ?? 'The command was aborted.'))),
                ]);
        },
    });

    let captureWriter: CapturingTerminalWriter | undefined;
    if (capture) captureWriter = new CapturingTerminalWriter(noopWriter, { muted: true });

    if (!interactive) {
        // Nothing here may reach the person's terminal: refuse it like a prompt, or leave the person's line alone
        const hostile = scoped as any;
        hostile.setContextProcessor = (processor?: unknown) => {
            if (processor) refuse('setContextProcessor');
        };
        hostile.enterFullScreenMode = () => refuse('enterFullScreenMode');
        hostile.exitFullScreenMode = () => undefined;
        hostile.submitCommand = async () => refuse('submitCommand');
        for (const member of ['showPrompt', 'clearLine', 'clearCurrentLine', 'setCurrentLine', 'refreshCurrentLine']) {
            hostile[member] = () => undefined;
        }
        if ((root as any).filePickerProvider) {
            hostile.filePickerProvider = new Proxy(
                {},
                { get: (_t, prop) => (typeof prop === 'string' ? () => refuse(`filePickerProvider.${prop}`) : undefined) },
            );
        }
    }
    const rootTerminal = root.terminal as unknown as Record<string | symbol, unknown> | undefined;
    if (rootTerminal) {
        scoped.terminal = new Proxy(rootTerminal, {
            get: (target, prop) => {
                const member = target[prop];
                if (typeof prop === 'string') {
                    if ((prop === 'write' || prop === 'writeln') && captureWriter) {
                        return (text?: string) => (prop === 'write' ? captureWriter!.write(text ?? '') : captureWriter!.writeln(text));
                    }
                    if (!interactive && ['onData', 'onKey', 'attachCustomKeyEventHandler', 'focus', 'paste'].includes(prop)) {
                        return () => refuse(`terminal.${prop}`);
                    }
                }
                if (typeof prop !== 'string' || typeof member !== 'function') return member;
                return (member as (...a: unknown[]) => unknown).bind(target);
            },
        }) as unknown as typeof root.terminal;
    }

    scoped.process = process;
    scoped.onAbort = onAbort;
    scoped.signal = controller.signal;
    scoped.reader = reader;
    scoped.interactive = interactive;
    (scoped as { isExecuting?: boolean }).isExecuting = false;
    scoped.notifier = noopNotifier;
    if (captureWriter) {
        scoped.writer = captureWriter;
        scoped.spinner = undefined;
        scoped.textAnimator = undefined;
        scoped.progressBar = noopProgress;
    }
    // A scope has its own `run`, so a command that runs another command nests under this scope's abort
    scoped.run = (command: Parameters<NonNullable<ICliExecutionContext['run']>>[0], o?: CliRunOptions) =>
        root.executor.run!(command, o, scoped);

    return {
        context: scoped,
        process,
        capture: captureWriter,
        stopped,
        promptAttempted: () => prompted,
        interactiveAttempted: () => tookOver,
        timeoutMs,
        stopReason: () => reason,
        dispose: () => (cleanups.forEach((c) => c()), onAbort.complete()),
    };
}
