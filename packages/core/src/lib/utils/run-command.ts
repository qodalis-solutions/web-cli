import type { ICliExecutionContext } from '../interfaces/execution-context';
import type { CliCommandResult, CliRunCommand, CliRunOptions } from '../models/run';
import { quoteShellWord } from './shell-words';

/** The command line an object-form command stands for, for an engine that cannot run it as data. */
function lineOf(command: CliRunCommand): string {
    if (typeof command === 'string') return command;
    const words = Array.isArray(command.command) ? command.command : command.command.split(/\s+/);
    const parts = [...words.filter((w) => w !== '').map(String), ...(command.args ?? []).map((a) => quoteShellWord(String(a)))];
    for (const [name, value] of Object.entries(command.options ?? {})) {
        if (value === undefined || value === null || value === false) continue;
        const flag = name.length === 1 ? `-${name}` : `--${name}`;
        if (value === true) parts.push(flag);
        else for (const v of Array.isArray(value) ? value : [value]) parts.push(flag, quoteShellWord(String(v)));
    }
    return parts.join(' ');
}

/**
 * Calls a command from code and returns its result. Uses the engine's `context.run` when it has one; on a host that
 * predates it, falls back to running the command line through the executor and capturing its text (the result then
 * has `exitCode` and `output` only, the command shares the caller's process, and an option given as data is turned
 * into text on the line). Prefer this to `context.run?.(...) ?? ...`.
 */
export async function runCommand(
    context: Pick<ICliExecutionContext, 'run' | 'executor' | 'process'>,
    command: CliRunCommand,
    options?: CliRunOptions,
): Promise<CliCommandResult> {
    if (context.run) return context.run(command, options);
    const executor = context.executor;
    if (!executor?.capture) {
        return { exitCode: 1, error: { message: 'This engine cannot run commands from code.', code: 'failed' } };
    }
    try {
        const output = await executor.capture(lineOf(command), context as ICliExecutionContext);
        const exitCode = context.process?.exitCode ?? 0;
        return exitCode === 0
            ? { exitCode: 0, output }
            : { exitCode: exitCode < 0 ? 1 : exitCode, output, error: { message: output || `The command exited with code ${exitCode}.`, code: 'failed' } };
    } catch (error) {
        return { exitCode: 1, error: { message: error instanceof Error ? error.message : String(error), code: 'failed', ...(error instanceof Error ? { name: error.name } : {}) } };
    }
}
