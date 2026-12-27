import { ICliExecutionContext, ICliExecutionProcess } from '@qodalis/cli-core';
import { ProcessExitedError } from '../errors';

export class CliExecutionProcess implements ICliExecutionProcess {
    exited?: boolean | undefined;
    exitCode?: number | undefined;
    running: boolean = false;
    data: any | undefined;

    /**
     * Whether `output()` was explicitly called during this command's execution.
     * Used by the executor to decide whether to auto-capture terminal output.
     */
    outputCalled = false;

    /**
     * When set (by `run()`), a command that fails its parameter validation exits with code 1 instead of ending
     * quietly with 0, so a program sees the failure.
     */
    failOnInvalid = false;

    /** What the command threw, when it threw (the message and name `run()` reports in `error`). */
    failure?: { message: string; name: string };

    /** The process-registry entries of the commands this process ran (`run()` ends them when it stops early). */
    readonly pids: number[] = [];

    /** Set when the command to run does not exist (so `run()` reports `not_found` whatever the language). */
    notFound = false;

    constructor(private readonly context: ICliExecutionContext) {}

    exit(
        code?: number,
        options?: {
            silent?: boolean;
        },
    ) {
        code = code ?? 0;

        this.exited = true;
        this.exitCode = code;
        this.running = false;

        if (!options?.silent) {
            throw new ProcessExitedError(code);
        }
    }

    output(data: any) {
        this.data = data;
        this.outputCalled = true;
    }

    start() {
        this.exited = undefined;
        this.exitCode = undefined;
        this.data = undefined;
        this.outputCalled = false;
        this.failure = undefined;
        this.running = true;
    }

    end() {
        this.running = false;
        if (!this.exited) {
            this.exitCode = 0;
        }
    }
}
