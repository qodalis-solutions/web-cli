import type { CliProcessCommand } from '../models';
import type { CliCommandResult, CliRunCommand, CliRunOptions } from '../models/run';
import type { ICliExecutionContext } from './execution-context';
import type { ICliCommandParameterDescriptor } from './command-processor';
import type { ICliGlobalParameterHandler } from './global-parameter';

/**
 * Represents a service that executes commands
 */
export interface ICliCommandExecutorService {
    /**
     * Display the help output for a command, including its description,
     * sub-commands, and parameters.
     * @param command The parsed command to show help for
     * @param context The execution context
     */
    showHelp(
        command: CliProcessCommand,
        context: ICliExecutionContext,
    ): Promise<void>;

    /**
     * Execute a command
     * @param command The command to execute
     * @param context The context in which the command is executed
     * @param options `interactive`: the line was typed at the prompt, so its
     * commands may ask questions (see `ICliExecutionContext.interactive`)
     */
    executeCommand(
        command: string,
        context: ICliExecutionContext,
        options?: { interactive?: boolean; input?: unknown },
    ): Promise<void>;

    /**
     * Run a command and get its result back, the way a program calls one. Each call has its own process scope (data,
     * exit code, abort signal), so concurrent calls never overwrite each other or the caller's `context.process`.
     * A command line is parsed like a typed one; the object form (`{ command, args, options }`) passes arguments and
     * option values verbatim, without parsing or conversion. Nothing is asked of a person unless `interactive`.
     * Never rejects: a failure is `exitCode` not 0 with `error`. Provided by the engine.
     * @param command A command line, or a command with its arguments
     * @param options Cancellation, capture, interactivity, timeout and input
     * @param context The context to run in (its abort is propagated to the command). `context.run(...)` fills it in.
     */
    run?(command: CliRunCommand, options?: CliRunOptions, context?: ICliExecutionContext): Promise<CliCommandResult>;

    /**
     * Run a command line and return its output as text instead of showing it
     * (as `$(...)` does); its errors and warnings are still shown.
     */
    capture?(command: string, context: ICliExecutionContext): Promise<string>;

    /**
     * Register a global parameter handler.
     * Global parameters (e.g. --help, --version) are evaluated for every
     * command before the processor's own processCommand runs.
     * @param handler The global parameter handler to register
     */
    registerGlobalParameter(handler: ICliGlobalParameterHandler): void;

    /**
     * Returns the descriptors of all registered global parameters.
     * Used by help output and tab-completion.
     */
    getGlobalParameters(): ICliCommandParameterDescriptor[];
}
