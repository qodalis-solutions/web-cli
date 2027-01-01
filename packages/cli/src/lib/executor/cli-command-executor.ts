import { movedCommandLines } from './moved-commands';
import {
    ICliExecutionContext,
    ICliCommandProcessor,
    CliProcessCommand,
    getRightOfWord,
    getParameterValue,
    ICliCommandExecutorService,
    ICliCommandParameterDescriptor,
    ICliGlobalParameterHandler,
    CancellablePromise,
    CliForegroundColor,
    ICliCommandProcessorRegistry,
    ICliProcessRegistry,
    ICliCommandGuard,
    ICliCommandGuard_TOKEN,
    isCliAccessDeniedError,
    CliCommandGuardResult,
    splitShellWords,
    quoteShellWord,
    CliCommandResult,
    CliRunCommand,
    CliRunExitCode,
    CliRunOptions,
} from '@qodalis/cli-core';
import { RunStop, createRunScope, rootOf } from './cli-run-scope';
import { CliProcessRegistry_TOKEN } from '../services/cli-process-registry';
import { CommandParser, CommandPart } from '../parsers';
import { flagTakesNextWord, reconcileArgs } from '../parsers/reconcile-args';
import { ParsedToken } from '../parsers/command-parser';
import { CliExecutionProcess } from '../context/cli-execution-process';
import { CliArgsParser } from '../parsers/args-parser';
import { ProcessExitedError } from '../errors';
import { CliCommandExecutionContext } from '../context/cli-command-execution-context';
import { CliHttpClient } from '../services/cli-http-client';
import { CliAliasCommandProcessor } from '../processors';
import { CapturingTerminalWriter } from '../services/capturing-terminal-writer';
import { ICliEnvironment, ICliEnvironment_TOKEN } from '../services/cli-environment';
import {
    versionGlobalParameter,
    helpGlobalParameter,
    contextGlobalParameter,
} from './global-parameters';
import {
    writeOutputToFile,
    appendOutputToFile,
    writeStderrToFile,
    appendStderrToFile,
} from './cli-io-redirect-handler';
import { tryExecuteScript, expandEnvironmentVars } from './cli-script-executor';
import { expandBracesAndGlobs } from './lazy-glob';
import { substituteCommands } from './cli-command-substitution';
import { runScript } from './cli-script-runner';
import { commandPathOf, resolveWithSpinner } from './lazy-resolve';

/** A line starting with shell control flow (`if`, `for`, `while`, `until`). */
const CONTROL_FLOW = /^\s*(?:if|for|while|until)\s/;

/**
 * Extended execution context interface used internally by the command executor.
 * The concrete implementation (e.g. CliExecutionContext in angular-cli) provides these.
 */
export interface ICliExecutionHost extends ICliExecutionContext {
    contextProcessor?: ICliCommandProcessor;
    abort?(): void;
    lastCommandResult?: { command: string; success: boolean };
    isExecuting?: boolean;
}

/** Shell-style exit status: 0 for success or no code, 1 for internal failures (-1). */
function toExitStatus(code: number | undefined): number {
    if (code === undefined) return 0;
    return code < 0 ? 1 : code;
}

export class CliCommandExecutor implements ICliCommandExecutorService {
    private commandParser: CommandParser = new CommandParser();
    private globalParameters: ICliGlobalParameterHandler[] = [];
    /** Exit status of the last command, expanded as `$?` (0 = success). */
    private lastExitCode = 0;
    /** Command lines running per terminal (they can overlap). */
    private readonly running = new WeakMap<ICliExecutionHost, number>();

    /** Exit status of the last command line run (`$?`). */
    get exitStatus(): number {
        return this.lastExitCode;
    }

    constructor(protected readonly registry: ICliCommandProcessorRegistry) {
        this.registerGlobalParameter(versionGlobalParameter);
        this.registerGlobalParameter(helpGlobalParameter);
        this.registerGlobalParameter(contextGlobalParameter);
    }

    registerGlobalParameter(handler: ICliGlobalParameterHandler): void {
        this.globalParameters.push(handler);
        this.globalParameters.sort(
            (a, b) => (a.priority ?? 0) - (b.priority ?? 0),
        );
    }

    getGlobalParameters(): ICliCommandParameterDescriptor[] {
        return this.globalParameters.map((h) => h.parameter);
    }

    public async executeCommand(
        command: string,
        context: ICliExecutionContext,
        options?: { interactive?: boolean; input?: unknown },
    ): Promise<void> {
        await this.executeLine(command, context, options, true);
    }

    /**
     * Runs a command line. `track` records its status as the person's (`$?`, the last command's result): a line
     * typed or submitted by code does, a `run()` does not.
     */
    private async executeLine(
        command: string,
        context: ICliExecutionContext,
        options: { interactive?: boolean; input?: unknown } | undefined,
        track: boolean,
    ): Promise<void> {
        // A loop or condition typed at the prompt (`for f in *.md; do ...;
        // done`) runs like a one-line script, without stopping on errors
        if (CONTROL_FLOW.test(command)) {
            await runScript(command, context, { name: 'shell', stopOnError: false });
            return;
        }

        // A literal-input command (`eval` code) gets the whole line: its `>`,
        // `|` and `&&` are code, not operators
        const parts: CommandPart[] = this.isLiteralInput(command, context as ICliExecutionHost)
            ? [{ type: 'command', value: command.trim() }]
            : CommandParser.splitByOperators(command);

        let rootContext: ICliExecutionHost;
        if (context instanceof CliCommandExecutionContext) {
            rootContext = context.context as ICliExecutionHost;
        } else {
            rootContext = context as ICliExecutionHost;
        }

        // Runs can overlap (`$(...)` inside a command, a cron job during
        // one): the terminal is executing while any of them is
        const running = (this.running.get(rootContext) ?? 0) + 1;
        this.running.set(rootContext, running);
        rootContext.isExecuting = true;
        try {

        // Track the last *executed* command's success — skipped commands don't change this.
        let lastExitSuccess = true;
        // Whether the next command part should be executed.
        let shouldRunNext = true;
        // Data flowing through the pipeline — explicitly tracked so it survives
        // process.start() resets and failed commands.
        let pipelineData: any = options?.input;
        // The capturing writer from the last executed command, used for stderr redirects.
        let lastCapturingWriter: CapturingTerminalWriter | undefined;

        for (let i = 0; i < parts.length; i++) {
            const part = parts[i];

            if (part.type === '&&') {
                shouldRunNext = lastExitSuccess;
                continue;
            } else if (part.type === '||') {
                shouldRunNext = !lastExitSuccess;
                continue;
            } else if (part.type === '|') {
                // Pipe: always run next command with previous output
                shouldRunNext = true;
                continue;
            } else if (part.type === ';') {
                // Sequential: always run next, reset pipeline data
                shouldRunNext = true;
                pipelineData = undefined;
                continue;
            } else if (part.type === '>>') {
                const nextPart = parts[i + 1];
                i++;
                if (!nextPart || nextPart.type !== 'command') {
                    context.writer.writeError('Missing file path after >>');
                    lastExitSuccess = false;
                    continue;
                }
                if (shouldRunNext) {
                    await appendOutputToFile(nextPart.value, context);
                    // Data was consumed by the redirect — clear it
                    pipelineData = undefined;
                }
                continue;
            } else if (part.type === '>') {
                const nextPart = parts[i + 1];
                i++;
                if (!nextPart || nextPart.type !== 'command') {
                    context.writer.writeError('Missing file path after >');
                    lastExitSuccess = false;
                    continue;
                }
                if (shouldRunNext) {
                    await writeOutputToFile(nextPart.value, context);
                    pipelineData = undefined;
                }
                continue;
            } else if (part.type === '2>>') {
                const nextPart = parts[i + 1];
                i++;
                if (!nextPart || nextPart.type !== 'command') {
                    context.writer.writeError('Missing file path after 2>>');
                    lastExitSuccess = false;
                    continue;
                }
                if (shouldRunNext) {
                    await appendStderrToFile(nextPart.value, context, lastCapturingWriter);
                }
                continue;
            } else if (part.type === '2>') {
                const nextPart = parts[i + 1];
                i++;
                if (!nextPart || nextPart.type !== 'command') {
                    context.writer.writeError('Missing file path after 2>');
                    lastExitSuccess = false;
                    continue;
                }
                if (shouldRunNext) {
                    await writeStderrToFile(nextPart.value, context, lastCapturingWriter);
                }
                continue;
            }

            // Command part — only execute if shouldRunNext
            if (!shouldRunNext) {
                // Skipped: do NOT update lastExitSuccess or pipelineData
                continue;
            }

            try {
                // Output going into a pipe or a file is not shown (as in a
                // shell); errors and warnings still are
                const nextType = parts[i + 1]?.type;
                const muted = nextType === '|' || nextType === '>' || nextType === '>>';
                lastCapturingWriter = await this.executeSingleCommand(
                    part.value,
                    pipelineData,
                    rootContext,
                    muted,
                    // A person can answer questions only when the output is shown
                    !!options?.interactive && !muted,
                );

                lastExitSuccess =
                    context.process.exitCode === undefined ||
                    context.process.exitCode === 0;
                if (track) {
                    this.lastExitCode = toExitStatus(context.process.exitCode);

                    rootContext.lastCommandResult = {
                        command: part.value,
                        success: lastExitSuccess,
                    };
                }

                // Capture output for the next command in the chain
                pipelineData = context.process.data;
            } catch (e) {
                lastExitSuccess = false;
                if (track) {
                    this.lastExitCode = 1;
                    rootContext.lastCommandResult = {
                        command: part.value,
                        success: false,
                    };
                }
                // Failed command didn't produce usable output — preserve
                // whatever data was available before the failure so that
                // a >> redirect after || can still access it.

                context.writer.writeError(`Command ${part.value} failed: ${e}`);
            }

            // Default: next command runs unless an operator says otherwise
            shouldRunNext = true;
        }

        } finally {
            const left = (this.running.get(rootContext) ?? 1) - 1;
            this.running.set(rootContext, left);
            if (left === 0) {
                rootContext.isExecuting = false;
                rootContext.notifier?.clear();
            }
        }
    }

    /**
     * Runs a command and returns its result (see {@link ICliCommandExecutorService.run}). The command gets its own
     * process scope, so nothing it sets (data, exit code, abort) is seen by the caller or by another run.
     */
    public async run(
        command: CliRunCommand,
        options: CliRunOptions = {},
        context?: ICliExecutionContext,
    ): Promise<CliCommandResult> {
        const parent = context;
        if (!parent) {
            return {
                exitCode: 1,
                error: { message: 'run() needs the context to run in: call context.run(...) or pass it as the third argument.', code: 'failed' },
            };
        }
        const translator = rootOf(parent).translator;
        const tr = (key: string, text: string, params?: Record<string, string | number>): string =>
            translator ? translator.t(key, text, params) : text.replace(/\{(\w+)\}/g, (_m, k) => String(params?.[k] ?? _m));
        // The scope links the caller's signal, the parent's and the timeout BEFORE anything is awaited: an abort
        // that arrives while guards run is seen by the command (its signal is already aborted)
        const scope = createRunScope(parent, options);
        const scoped = scope.context as ICliExecutionHost;
        const interactive = options.interactive === true;

        let failure: unknown;
        let settled: Promise<void> = Promise.resolve();
        // Already aborted: the command is not started at all
        if (!scope.stopReason()) {
            const execution = (async (): Promise<void> => {
                if (typeof command === 'string') {
                    await this.executeLine(command, scoped, { interactive, input: options.input }, false);
                } else {
                    await this.runStructured(command, scoped, scope.process, interactive, options.input, options.inContext === true);
                }
            })();
            settled = execution.then(
                () => undefined,
                (e) => {
                    failure = e;
                },
            );
        }

        const stop: RunStop | undefined = await Promise.race([settled.then(() => undefined), scope.stopped]);
        scope.dispose();
        // The command may still be unwinding after an abort; whatever it does later is ignored
        settled.catch(() => undefined);
        if (stop) this.endProcesses(scoped, scope.process);

        const stderr = scope.capture?.getCapturedStderr();
        const output = scope.capture
            ? [scope.capture.getCapturedText(), stderr].filter((x) => !!x).join('\n')
            : undefined;
        const base = { ...(output !== undefined ? { output } : {}) };

        if (stop === 'aborted') {
            return { exitCode: CliRunExitCode.Aborted, ...base, error: { message: tr('cli.run.aborted', 'The command was aborted.'), code: 'aborted' } };
        }
        if (stop === 'timeout') {
            return {
                exitCode: CliRunExitCode.Timeout,
                ...base,
                error: { message: tr('cli.run.timeout', 'The command did not finish within {ms} ms.', { ms: scope.timeoutMs }), code: 'timeout' },
            };
        }

        // A throw that is only the command's exit (`process.exit(n)`) is not a failure of its own
        if (failure instanceof ProcessExitedError) failure = undefined;
        let exitCode = scope.process.exitCode ?? 0;
        if (failure !== undefined) exitCode = exitCode || 1;
        // `data` is what the command returned with `process.output(...)`: its terminal text is `output`
        const data = scope.process.outputCalled ? scope.process.data : undefined;
        if (exitCode === 0) return { exitCode: 0, ...(data !== undefined ? { data } : {}), ...base };

        const notFound = scope.process.notFound;
        if (exitCode < 0) exitCode = notFound ? CliRunExitCode.NotFound : 1;
        const failed = data && typeof data === 'object' ? (data as { error?: unknown; errorCode?: unknown }) : undefined;
        let code: string = typeof failed?.errorCode === 'string' ? failed.errorCode : 'failed';
        if (notFound) code = 'not_found';
        if (scope.promptAttempted()) code = 'prompt';
        if (scope.interactiveAttempted()) code = 'interactive';
        const thrown = scope.process.failure ?? (failure instanceof Error ? { message: failure.message, name: failure.name } : undefined);
        const message =
            (typeof failed?.error === 'string' ? failed.error : undefined) ??
            thrown?.message ??
            stderr ??
            tr('cli.run.exited', 'The command exited with code {code}.', { code: exitCode });
        return {
            exitCode,
            ...(data !== undefined ? { data } : {}),
            ...base,
            error: { message, code, ...(thrown?.name ? { name: thrown.name } : {}) },
        };
    }

    /** After an abort or a timeout the run's process entries are over: `ps` must not list them as running. */
    private endProcesses(context: ICliExecutionHost, process: CliExecutionProcess): void {
        if (!process.pids.length) return;
        const registry = context.services.get<ICliProcessRegistry>(CliProcessRegistry_TOKEN);
        for (const pid of process.pids) registry?.kill(pid);
    }

    /**
     * The object form of `run()`: the command words pick the processor (every word must name a command or
     * sub-command), `args` reach it as positionals and `options` as given. Nothing is parsed, guessed or joined.
     */
    private async runStructured(
        spec: { command: string | string[]; args?: string[]; options?: Record<string, unknown> },
        context: ICliExecutionHost,
        process: CliExecutionProcess,
        interactive: boolean,
        input: unknown,
        inContext: boolean,
    ): Promise<void> {
        const words = (Array.isArray(spec.command) ? spec.command : spec.command.split(/\s+/))
            .map((w) => String(w))
            .filter((w) => w !== '');
        process.start();

        let level: ICliCommandProcessor[] =
            inContext && context.contextProcessor ? (context.contextProcessor.processors ?? []) : this.registry.processors;
        let processor: ICliCommandProcessor | undefined;
        let unknown: string | undefined = words.length ? undefined : '';
        let reached = 0;
        for (const word of words) {
            const lower = word.toLowerCase();
            const next = level.find((p) => p.command.toLowerCase() === lower || p.aliases?.some((a) => a.toLowerCase() === lower));
            if (!next) {
                unknown = word;
                break;
            }
            processor = next;
            level = next.processors ?? [];
            reached++;
        }
        if (!processor || unknown !== undefined) {
            process.notFound = true;
            const named = unknown ? [...words.slice(0, reached), unknown].join(' ') : words.join(' ');
            // A command that moved to a package says where it lives (only when nothing is registered under the name)
            const moved = reached === 0 && !inContext && unknown ? movedCommandLines(context.translator, unknown) : undefined;
            if (moved) {
                moved.forEach((line) => context.writer.writeError(line));
            } else {
                context.writer.writeError(
                    context.translator.t('cli.run.command_not_found', 'Command not found: {command}', { command: named }),
                );
            }
            process.exit(-1, { silent: true });
            return;
        }

        const positionals = (spec.args ?? []).map((a) => String(a));
        const args: Record<string, any> = {};
        const rawArgs: Record<string, string | string[]> = {};
        const declaredOf = (key: string) =>
            processor!.parameters?.find((p) => p.name === key || p.aliases?.includes(key));
        for (const [key, given] of Object.entries(spec.options ?? {})) {
            const declared = declaredOf(key);
            let value = given;
            // A repeatable option always arrives as a list, as when it is typed
            if ((declared?.repeatable || declared?.type === 'array') && value !== undefined && !Array.isArray(value)) value = [value];
            const names = declared ? [declared.name, ...(declared.aliases ?? [])] : [key];
            for (const name of names) {
                args[name] = value;
                if (value === undefined || value === null || typeof value === 'boolean') continue;
                rawArgs[name] = Array.isArray(value) ? value.map((v) => String(v)) : String(value);
            }
        }
        const procRegistry = context.services.get<ICliProcessRegistry>(CliProcessRegistry_TOKEN);
        const display = [...words, ...positionals.map((a) => quoteShellWord(a))].join(' ');
        const processEntry = procRegistry?.register(display);
        if (processEntry) process.pids.push(processEntry.pid);
        const commandToProcess: CliProcessCommand = {
            command: words.join(' '),
            chainCommands: words.slice(1).map((w) => w.toLowerCase()),
            rawCommand: display,
            args,
            rawArgs,
            data: input,
        };
        await this.executeProcessor(
            processor,
            commandToProcess,
            words.join(' '),
            context,
            process,
            processEntry,
            false,
            interactive,
            // `value` is the positionals as a typed line would carry them (quoted, so the words survive a re-parse)
            { value: positionals.length ? positionals.map((a) => quoteShellWord(a)).join(' ') : undefined, positionals },
        );
    }

    /** Whether the command named first on the line takes literal input. */
    private isLiteralInput(command: string, context: ICliExecutionHost): boolean {
        const name = /^\s*(\S+)/.exec(command)?.[1];
        if (!name) return false;
        const processors = context.contextProcessor
            ? (context.contextProcessor.processors ?? [])
            : this.registry.processors;
        const processor = this.registry.findProcessorInCollection(name, [], processors);
        return !!processor?.metadata?.literalInput;
    }

    /**
     * Run a command line and return its output as text instead of showing
     * it (`$(...)`); its errors and warnings are still shown.
     */
    async capture(command: string, from: ICliExecutionContext): Promise<string> {
        const context: ICliExecutionHost =
            from instanceof CliCommandExecutionContext
                ? (from.context as ICliExecutionHost)
                : (from as ICliExecutionHost);
        const writer = context.writer;
        const capture = new CapturingTerminalWriter(writer, { muted: true });
        context.writer = capture;
        try {
            await this.executeCommand(command, context);
        } finally {
            context.writer = writer;
        }
        const data = capture.hasOutput() ? capture.getCapturedData() : context.process.data;
        if (data === undefined || data === null) return '';
        return typeof data === 'string' ? data : JSON.stringify(data);
    }

    private async executeSingleCommand(
        command: string,
        data: any | undefined,
        context: ICliExecutionHost,
        muted = false,
        interactive = false,
    ): Promise<CapturingTerminalWriter | undefined> {
        const process = context.process as CliExecutionProcess;

        // Command output first (`$(date)`, `` `date` ``), then environment
        // variables ($VAR / ${VAR}), braces (`file.{ts,js}`) and wildcards
        // (`rm *.txt`, against the files plugin's file system), before
        // parsing. Not for commands whose input is literal (`eval` code).
        if (!this.isLiteralInput(command, context)) {
            command = await substituteCommands(command, (inner) =>
                this.capture(inner, context),
            );
            command = expandEnvironmentVars(command, context, this.lastExitCode);
            const expanded = await expandBracesAndGlobs(command, context);
            if (expanded === undefined) return undefined;
            command = expanded;
        }

        // Handle inline variable assignment: VAR=value (no command after it),
        // for this terminal only
        const assignMatch = command.match(/^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/);
        if (assignMatch) {
            const env = context.services.get<ICliEnvironment>(ICliEnvironment_TOKEN);
            if (env) {
                let val = assignMatch[2];
                if (
                    (val.startsWith('"') && val.endsWith('"')) ||
                    (val.startsWith("'") && val.endsWith("'"))
                ) {
                    val = val.slice(1, -1);
                }
                // As in a shell: this terminal only (`export` saves it)
                env.set(assignMatch[1], val, 'session');
                process.start();
                process.end();
                return;
            }
            // Environment service not available — treat as command
        }

        process.start();

        let processEntry: { pid: number; abortController: AbortController } | undefined;
        const procRegistry = context.services.get<ICliProcessRegistry>(CliProcessRegistry_TOKEN);
        if (procRegistry) {
            processEntry = procRegistry.register(command);
            process.pids.push(processEntry.pid);
        }

        const parsed = this.commandParser.parse(command);
        let { commandName } = parsed;
        let parsedArgs = parsed.args;

        const searchableProcessors = context.contextProcessor
            ? (context.contextProcessor.processors ?? [])
            : this.registry.processors;

        // The words of the command path, without the values of
        // space-separated flags (`dice roll --sides 6` is `dice roll`)
        const { words, descriptors } = this.commandWords(
            parsed.tokens,
            searchableProcessors,
        );
        const [mainCommand = '', ...other] = words.length
            ? words
            : commandName.split(' ');

        const chainCommands = other.map((c) => c.toLowerCase());

        const processor = this.registry.findProcessorInCollection(
            mainCommand,
            chainCommands,
            searchableProcessors,
        );

        // Reconcile space-separated args (e.g. --server dotnet)
        // using the parameter descriptors of the command path.
        // Update both parsedArgs AND commandName so that consumed
        // flag values (e.g. "5" in "-n 5") are excluded from
        // the positional value passed to the processor.
        if (processor && descriptors.length) {
            const reconciled = reconcileArgs(parsed.tokens, descriptors);
            parsedArgs = reconciled.args;
            commandName = reconciled.commandParts.join(' ');
        }

        if (!processor) {
            const aliasProcessor = this.registry.findProcessor('alias', []) as
                | CliAliasCommandProcessor
                | undefined;
            // Per-user aliases when an auth module is loaded
            const aliases = aliasProcessor?.aliasesFor?.(context) ?? aliasProcessor?.userAliases ?? {};

            if (aliases[mainCommand]) {
                this.completeProcess(processEntry, context, 0);
                return await this.executeSingleCommand(
                    aliases[mainCommand],
                    data,
                    context,
                    muted,
                );
            }

            // Try executing as a script file (./path or /path)
            if (mainCommand.startsWith('./') || mainCommand.startsWith('/')) {
                const executed = await tryExecuteScript(
                    mainCommand,
                    context,
                    this.executeCommand.bind(this),
                );
                if (executed) {
                    this.completeProcess(processEntry, context, 0);
                    process.end();
                    return;
                }
            }

            process.notFound = true;
            // Only when nothing answers to the first word (a registered command with an unknown sub-command is
            // plainly not found), and not inside a context processor, as on the structured path
            const moved =
                !context.contextProcessor &&
                !this.registry.findProcessorInCollection(mainCommand, [], searchableProcessors)
                    ? movedCommandLines(context.translator, mainCommand)
                    : undefined;
            if (moved) {
                // A command that moved to a package says where it lives; no suggestions follow
                moved.forEach((line) => context.writer.writeError(line));
                this.failProcess(processEntry, context);
                context.process.exit(-1, { silent: true });
                return;
            }
            context.writer.writeError(
                `Command not found: ${context.writer.wrapInColor(commandName, CliForegroundColor.Cyan)}`,
            );

            context.writer.writeln();

            context.writer.writeInfo(
                `💡 Type ${context.writer.wrapInColor('help', CliForegroundColor.Cyan)} for a list of available commands`,
            );
            context.writer.writeInfo(
                `📦 Use ${context.writer.wrapInColor('pkg add <name>', CliForegroundColor.Cyan)} to install additional commands`,
            );

            this.failProcess(processEntry, context);

            context.process.exit(-1, {
                silent: true,
            });

            return;
        }

        const args = CliArgsParser.convertToRecord(parsedArgs, processor);

        const commandToProcess: CliProcessCommand = {
            command: commandName,
            chainCommands: chainCommands,
            rawCommand: command,
            args: args,
            rawArgs: CliArgsParser.collectRaw(parsedArgs, processor),
            data: data,
        };

        return this.executeProcessor(
            processor,
            commandToProcess,
            commandName,
            context,
            process,
            processEntry,
            muted,
            interactive,
        );
    }

    /**
     * Runs a resolved processor: global parameters, positional value, guards,
     * validation, hooks, the command itself, and its exit handling. Shared by
     * command lines (parsed) and `run()` with the object form (not parsed).
     * `preset` gives the positional value and words when nothing was parsed.
     */
    private async executeProcessor(
        processor: ICliCommandProcessor,
        commandToProcess: CliProcessCommand,
        commandName: string,
        context: ICliExecutionHost,
        process: CliExecutionProcess,
        processEntry: { pid: number; abortController: AbortController } | undefined,
        muted: boolean,
        interactive: boolean,
        preset?: { value?: string; positionals: string[] },
    ): Promise<CapturingTerminalWriter | undefined> {
        const args = commandToProcess.args;
        const data = commandToProcess.data;

        for (const handler of this.globalParameters) {
            // Skip global handler if the processor declares its own parameter
            // with the same name or overlapping alias (e.g. curl's -v for verbose)
            if (this.processorOwnsParameter(processor, handler.parameter)) {
                continue;
            }
            if (await handler.handle(args, processor, commandToProcess, context)) {
                this.completeProcess(processEntry, context, 0);
                process.end();
                return;
            }
        }

        // Extract positional value BEFORE parameter validation so that
        // we can distinguish positional-mode from named-arg-mode.
        const value = preset
            ? preset.value
            : processor.acceptsRawInput || processor.valueRequired
              ? this.extractPositionalValue(commandName, processor)
              : undefined;

        commandToProcess.value = value;
        // Arguments as a shell splits them, for every command (verbatim when
        // the caller gave them as a list)
        commandToProcess.positionals = preset
            ? preset.positionals
            : splitShellWords(
                  value ?? this.extractPositionalValue(commandName, processor) ?? '',
              );

        // Global guards (auth, permissions, ...): registered once, run before
        // validation, hooks and the command itself.
        const blockedBy = await this.runGuards(commandToProcess, processor, context);
        if (blockedBy) {
            context.writer.writeError(blockedBy);
            this.failProcess(processEntry, context);
            context.process.exit(-1, { silent: true });
            return;
        }

        const hasPositionalInput = !!value || !!data;
        const hasNamedArgs = Object.keys(args).length > 0;

        // valueRequired is satisfied by: positional value, piped data, or named args
        if (processor.valueRequired && !hasPositionalInput && !hasNamedArgs) {
            context.writer.writeError(
                `Value required: ${context.writer.wrapInColor(`${commandName} <value>`, CliForegroundColor.Cyan)}`,
            );

            this.failProcess(processEntry, context);
            context.process.exit(-1, { silent: true });

            return;
        }

        // A lazy command (a stub: data only) is replaced by its real processor before validation, hooks and
        // execution: its validators and code arrive with it. A failed load fails this command; the stub stays.
        try {
            processor = await resolveWithSpinner(this.registry, processor, context.spinner);
        } catch (e) {
            // A chunk that loaded but lacks the command is not a connection problem: no retry hint
            const message = (e as { missing?: boolean })?.missing
                ? context.translator.t(
                      'cli.run.command_missing',
                      'The "{command}" command is not in the package that was loaded.',
                      { command: commandPathOf(processor) },
                  )
                : context.translator.t(
                      'cli.run.command_load_failed',
                      'Could not load the "{command}" command. Check the connection and try again.',
                      { command: commandPathOf(processor) },
                  );
            context.logger?.warn?.(`Loading the "${commandPathOf(processor)}" command failed:`, e);
            context.writer.writeError(message);
            process.failure = { message, name: 'Error' };
            this.failProcess(processEntry, context);
            context.process.exit(-1, { silent: true });
            return;
        }

        // Required parameter validation only applies in named-arg mode.
        // When positional input is present the processor parses it internally.
        if (!this.validateBeforeExecution(context, processor, args, hasPositionalInput)) {
            if (process.failOnInvalid) {
                this.failProcess(processEntry, context);
                process.exit(1, { silent: true });
            } else {
                process.end();
            }
            return;
        }

        if (processor.validateBeforeExecution) {
            const validationResult = processor.validateBeforeExecution(
                commandToProcess,
                context,
            );

            if (validationResult.valid === false) {
                context.writer.writeError(
                    validationResult?.message ||
                        'An error occurred while validating the command.',
                );

                this.failProcess(processEntry, context);
                context.process.exit(-1, { silent: true });

                return;
            }
        }

        let cancellable: CancellablePromise<void> = null!;

        const commandContext = new CliCommandExecutionContext(
            context,
            processor,
        );

        commandContext.interactive = interactive;

        const commandAbortController = new AbortController();
        commandContext.signal = commandAbortController.signal;
        commandContext.http = new CliHttpClient(commandAbortController.signal);

        // An abort that already happened (while guards ran, say) counts: the command's signal starts aborted
        const abortSub = context.onAbort.subscribe(() => {
            commandAbortController.abort();
        });
        const outerSignal = context.signal;
        const onOuterAbort = (): void => commandAbortController.abort();
        if (outerSignal?.aborted) commandAbortController.abort();
        else outerSignal?.addEventListener('abort', onOuterAbort, { once: true });
        const neverStarted = (): boolean => {
            if (!commandAbortController.signal.aborted) return false;
            // Aborted before the command could start: it is not invoked at all
            this.failProcess(processEntry, context);
            process.exit(CliRunExitCode.Aborted, { silent: true });
            return true;
        };

        // Wrap the writer to capture stdout-equivalent output.
        // If the command doesn't call process.output() explicitly,
        // the captured text becomes the implicit pipeline data.
        const capturingWriter = new CapturingTerminalWriter(
            commandContext.writer,
            { muted },
        );
        commandContext.writer = capturingWriter;

        try {
            if (neverStarted()) return capturingWriter;

            // The command's saved state is loaded before it first runs
            // (done once per store; later calls return at once)
            await commandContext.state.initialize();

            const hooks = processor.hooks ?? [];

            for (const hook of hooks.filter((h) => h.when === 'before')) {
                if (neverStarted()) return capturingWriter;
                await hook.execute(commandContext);
            }

            // The last look before the command is invoked
            if (neverStarted()) return capturingWriter;

            // Help the command asked for without awaiting it is written before the command ends
            const helpBefore = new Set(this.helpInFlight);

            cancellable = new CancellablePromise<void>(
                async (resolve, reject) => {
                    processor
                        .processCommand(commandToProcess, commandContext)
                        .then(() =>
                            Promise.all(
                                [...this.helpInFlight].filter((h) => !helpBefore.has(h)),
                            ),
                        )
                        .then(() => {
                            resolve();
                        })
                        .catch((e) => {
                            reject(e);
                        });
                },
            );

            await cancellable.execute();

            for (const hook of hooks.filter((h) => h.when === 'after')) {
                await hook.execute(commandContext);
            }

            this.completeProcess(processEntry, context, context.process.exitCode ?? 0);

            if (!process.exited) {
                process.end();
            }

            // Auto-capture: if the command didn't call process.output()
            // but did write to the terminal, use that output as pipeline data.
            // After `end()`: what a live list writes when it ends is output too.
            if (!process.outputCalled && capturingWriter.hasOutput()) {
                process.data = capturingWriter.getCapturedData();
            }

            return capturingWriter;
        } catch (e) {
            context.spinner?.hide();

            if (e instanceof ProcessExitedError) {
                if (e.code === 0) {
                    this.completeProcess(processEntry, context, 0);
                } else {
                    this.failProcess(processEntry, context);
                }

                cancellable?.cancel();

                context.abort?.();

                if (e.code !== 0) {
                    // A command that already explained the error needs no
                    // generic line after it (the exit code is kept)
                    if (!capturingWriter.hasErrors()) {
                        context.writer.writeError(
                            `Process exited with code ${e.code}`,
                        );
                    }
                } else {
                    context.writer.writeInfo(
                        'Process exited successfully with code 0',
                    );
                }
            } else if (isCliAccessDeniedError(e)) {
                // Authorization failures are expected outcomes: print the message only
                this.failProcess(processEntry, context);
                process.failure = { message: e.message, name: e.name };
                context.writer.writeError(e.message);
                context.process.exit(-1);
            } else {
                this.failProcess(processEntry, context);
                // What the command threw is what a program reads from the result
                const thrown = e as { message?: unknown; name?: unknown } | undefined;
                process.failure = {
                    message: typeof thrown?.message === 'string' ? thrown.message : String(e),
                    name: typeof thrown?.name === 'string' ? thrown.name : 'Error',
                };
                context.writer.writeError(`Error executing command: ${e}`);
                context.process.exit(-1);
            }
        } finally {
            capturingWriter.ended = true;
            abortSub.unsubscribe();
            outerSignal?.removeEventListener('abort', onOuterAbort);
        }

        return capturingWriter;
    }

    private completeProcess(
        processEntry: { pid: number } | undefined,
        context: ICliExecutionContext,
        exitCode: number,
    ): void {
        if (!processEntry) return;
        const procRegistry = context.services.get<ICliProcessRegistry>(CliProcessRegistry_TOKEN);
        procRegistry?.complete(processEntry.pid, exitCode);
    }

    private failProcess(
        processEntry: { pid: number } | undefined,
        context: ICliExecutionContext,
    ): void {
        if (!processEntry) return;
        const failRegistry = context.services.get<ICliProcessRegistry>(CliProcessRegistry_TOKEN);
        failRegistry?.fail(processEntry.pid);
    }

    private readonly helpInFlight = new Set<Promise<void>>();

    public showHelp(
        command: CliProcessCommand,
        context: ICliExecutionContext,
    ): Promise<void> {
        const help = this.executeCommand('help ' + command.rawCommand, context)
            .catch((e) => {
                context.writer.writeError(`Error executing command: ${e}`);
            })
            .finally(() => this.helpInFlight.delete(help));
        this.helpInFlight.add(help);
        return help;
    }

    /**
     * Validates the command arguments before execution.
     * @param context The current CLI execution context.
     * @param processor The processor to validate.
     * @param args The command arguments.
     * @param hasPositionalInput Whether the command has positional or piped input.
     *   When true, required-parameter checks are skipped because the processor
     *   will parse the positional text itself.
     * @returns True if the arguments are valid, false otherwise.
     */
    private validateBeforeExecution(
        context: ICliExecutionContext,
        processor: ICliCommandProcessor,
        args: Record<string, any>,
        hasPositionalInput: boolean,
    ): boolean {
        // When the user provides positional input (e.g. `scp cat node /app`)
        // the processor is responsible for parsing that text into individual
        // values.  Required-parameter checks only apply in named-arg mode
        // (e.g. `scp cat --server=node --path=/app`).
        if (!hasPositionalInput && processor.parameters?.some((p) => p.required)) {
            const missingParams = processor.parameters?.filter(
                (p) =>
                    p.required &&
                    !args[p.name] &&
                    !p.aliases?.some((a) => args[a]),
            );

            if (missingParams?.length) {
                context.writer.writeError(
                    context.translator.t(
                        'cli.validation.missing_required',
                        'Missing required parameters: {names}',
                        {
                            names: missingParams
                                .map((p) =>
                                    context.writer.wrapInColor(
                                        `--${p.name}`,
                                        CliForegroundColor.Cyan,
                                    ),
                                )
                                .join(', '),
                        },
                    ),
                );

                return false;
            }
        }

        // Check for parameter validation
        const parametersToValidate =
            processor.parameters
                ?.filter((x) => x.validator)
                ?.map((p) => ({
                    parameter: p,
                    value: getParameterValue(p, args),
                }))
                ?.filter((p) => p.value) ?? [];

        if (parametersToValidate.length > 0) {
            const invalidParams = parametersToValidate
                .map((p) => ({
                    name: p.parameter.name,
                    result: p.parameter.validator!(p.value),
                }))
                .filter((p) => !p.result.valid)
                .map((p) => ({
                    name: p.name,
                    message: p.result.message,
                }));

            if (invalidParams?.length) {
                context.writer.writeError('Invalid parameters:');

                invalidParams.forEach((p, index) => {
                    context.writer.writeln(
                        `  ${index + 1}. ${context.writer.wrapInColor(`--${p.name}`, CliForegroundColor.Cyan)} = "${args[p.name]}" → ${p.message}`,
                    );
                });

                return false;
            }
        }

        return true;
    }

    /**
     * Returns true when the processor (or one of its ancestors) declares a
     * parameter whose name or aliases overlap with the global handler's
     * parameter.  In that case the global handler must be skipped so the
     * processor can handle the flag itself.
     */
    /**
     * Runs all registered {@link ICliCommandGuard}s that apply to this command,
     * in priority order. Returns the block message of the first guard that
     * denies the command, or `undefined` when every guard allows it.
     * A guard that throws is treated as a denial (fail closed).
     */
    private async runGuards(
        command: CliProcessCommand,
        processor: ICliCommandProcessor,
        context: ICliExecutionContext,
    ): Promise<string | undefined> {
        let guards: ICliCommandGuard[];
        try {
            guards = context.services.getAll<ICliCommandGuard>(ICliCommandGuard_TOKEN);
        } catch {
            return undefined; // no guards registered
        }
        if (!guards.length) {
            return undefined;
        }

        const ordered = [...guards].sort(
            (a, b) => (a.priority ?? 0) - (b.priority ?? 0),
        );

        for (const guard of ordered) {
            let result: CliCommandGuardResult;
            try {
                if (guard.appliesTo && !(await guard.appliesTo(processor, command, context))) {
                    continue;
                }
                result = await guard.canActivate(command, processor, context);
            } catch (e: any) {
                return `${processor.command}: blocked by guard '${guard.name}' (${e?.message ?? e})`;
            }

            const denial = this.guardDenial(result, processor.command);
            if (denial) {
                return denial;
            }
        }

        return undefined;
    }

    /**
     * The text after the word that selected `processor`, which may be its
     * command or one of its aliases (e.g. `pkg rm guid` -> `guid`).
     */
    /**
     * Reads the words of a command left to right, matching each against the
     * sub-commands of the processor matched so far. A flag that takes a
     * value (by the parameters of the processors matched so far, nearest
     * first) consumes the word after it, so that word is neither a
     * sub-command nor part of the command's value.
     */
    private commandWords(
        tokens: ParsedToken[],
        processors: ICliCommandProcessor[],
    ): { words: string[]; descriptors: ICliCommandParameterDescriptor[] } {
        const words: string[] = [];
        let descriptors: ICliCommandParameterDescriptor[] = [];
        let candidates: ICliCommandProcessor[] | undefined = processors;

        for (let i = 0; i < tokens.length; i++) {
            const token = tokens[i];
            if (token.kind === 'flag') {
                if (tokens[i + 1]?.kind === 'word' && flagTakesNextWord(token, descriptors)) {
                    i++;
                }
                continue;
            }
            words.push(token.value);
            const name = token.value.toLowerCase();
            const match: ICliCommandProcessor | undefined = candidates?.find(
                (p) =>
                    p.command.toLowerCase() === name ||
                    p.aliases?.some((a) => a.toLowerCase() === name),
            );
            if (match) {
                descriptors = [...(match.parameters ?? []), ...descriptors];
            }
            // Past the command path, the remaining words are its value
            candidates = match?.processors?.length ? match.processors : undefined;
        }

        return { words, descriptors };
    }

    private extractPositionalValue(
        commandName: string,
        processor: ICliCommandProcessor,
    ): string | undefined {
        const names = new Set(
            [processor.command, ...(processor.aliases ?? [])].map((n) =>
                n.toLowerCase(),
            ),
        );
        const word = /\S+/g;
        let match: RegExpExecArray | null;
        while ((match = word.exec(commandName)) !== null) {
            if (names.has(match[0].toLowerCase())) {
                return commandName.slice(match.index + match[0].length).trim();
            }
        }
        return getRightOfWord(commandName, processor.command);
    }

    private guardDenial(result: CliCommandGuardResult, commandName: string): string | undefined {
        const denied = `${commandName}: permission denied`;
        if (result === undefined || result === true) return undefined;
        if (result === false) return denied;
        if (typeof result === 'string') return result || denied;
        if (typeof result === 'object' && result !== null) {
            return result.allowed ? undefined : (result.message || denied);
        }
        return undefined;
    }

    private processorOwnsParameter(
        processor: ICliCommandProcessor,
        globalParam: ICliCommandParameterDescriptor,
    ): boolean {
        const globalNames = new Set<string>([
            globalParam.name,
            ...(globalParam.aliases ?? []),
        ]);

        const params = processor.parameters;
        if (!params) return false;

        return params.some(
            (p) =>
                globalNames.has(p.name) ||
                p.aliases?.some((a) => globalNames.has(a)),
        );
    }
}
