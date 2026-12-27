import { ICliExecutionContext, stripControlChars } from '@qodalis/cli-core';
import { TodoModeError, USE_LOCAL_HINT } from './mode';
import { TasksApiError, TasksNetworkError } from './tasks-client';

/** A mistake in what was typed (an unknown option, a missing ref): reported, exit code 1, no request sent for it. */
export class UsageError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'UsageError';
    }
}

/**
 * The message for a failed command. Failures that mean the server cannot be used (no connection, not signed in, no access, no tasks
 * plugin, a server error) name `todo use local`, so the person knows the way back; the others (not found, a conflict, a bad value) do not.
 */
export function describeError(err: unknown, server: string | undefined, subject?: string): string {
    const name = server ? `"${server}"` : 'the server';
    if (err instanceof TodoModeError || err instanceof UsageError) return err.message;
    if (err instanceof TasksNetworkError) {
        return `Cannot reach ${name}: ${stripControlChars(err.message)}. ${USE_LOCAL_HINT}`;
    }
    if (err instanceof TasksApiError) {
        const text = stripControlChars(err.message);
        if (err.status === 401) return `Not signed in to ${name} (or the session expired). Sign in to the server, then try again. ${USE_LOCAL_HINT}`;
        if (err.status === 403) return `Your account has no access to tasks on ${name} (it needs the permission tasks:use). ${USE_LOCAL_HINT}`;
        if (err.status === 404) {
            if (err.isTaskNotFound) return `${subject ?? 'That'} was not found (or you cannot see it).`;
            return `${name[0] === '"' ? `Server ${name}` : 'The server'} has no tasks plugin. ${USE_LOCAL_HINT}`;
        }
        if (err.status === 409) {
            if (err.currentTask) return `${subject ?? 'The task'} was changed by someone else meanwhile. Read it again (todo show) and retry.`;
            return text;
        }
        if (err.status >= 500) return `${name[0] === '"' ? `Server ${name}` : 'The server'} failed (${err.status}): ${text}. ${USE_LOCAL_HINT}`;
        return err.field ? `${text} (${err.field})` : text;
    }
    return err instanceof Error ? stripControlChars(err.message) : String(err);
}

/** Writes the failure and ends the command with exit code 1. */
export function fail(context: ICliExecutionContext, err: unknown, server: string | undefined, subject?: string): void {
    context.writer.writeError(describeError(err, server, subject));
    context.process.exit(1, { silent: true });
}
