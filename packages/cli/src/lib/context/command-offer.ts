import { ICliExecutionContext } from '@qodalis/cli-core';

/**
 * Numbered follow-up commands offered after a server command (output v2
 * `actions` and numbered `rowCommands`): right after the command ends, a line
 * holding only one of the numbers runs that command. The offer ends with the
 * next command line, whatever it is.
 */
const offers = new WeakMap<object, string[]>();

/** The terminal (root execution context) a command context belongs to. */
function rootOf(context: ICliExecutionContext): object {
    return ((context as { context?: ICliExecutionContext }).context ?? context) as object;
}

/** Offer `commands` as 1..n on the terminal of `context` (replaces an earlier offer). */
export function offerNumberedCommands(context: ICliExecutionContext, commands: string[]): void {
    if (commands.length) offers.set(rootOf(context), [...commands]);
    else offers.delete(rootOf(context));
}

/** The commands offered on the terminal of `context` (for tests). */
export function offeredCommands(context: ICliExecutionContext): string[] | undefined {
    return offers.get(rootOf(context));
}

/**
 * Ends the offer on the terminal of `context` and returns the command a line
 * of only a number stands for, or `undefined` (run `line` as typed).
 */
export function takeOfferedCommand(context: ICliExecutionContext, line: string): string | undefined {
    const root = rootOf(context);
    const commands = offers.get(root);
    if (!commands) return undefined;
    offers.delete(root);
    const match = /^\s*(\d{1,3})\s*$/.exec(line);
    if (!match) return undefined;
    return commands[Number(match[1]) - 1];
}
