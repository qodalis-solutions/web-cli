import { ICliExecutionContext } from '@qodalis/cli-core';
import { clean } from './text';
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
    if (err instanceof TodoModeError || err instanceof UsageError) return clean(err.message);
    if (err instanceof TasksNetworkError) {
        return `Cannot reach ${name}: ${clean(err.message)}. ${USE_LOCAL_HINT}`;
    }
    if (err instanceof TasksApiError) {
        const text = clean(err.message);
        if (err.status === 401) return `Not signed in to ${name} (or the session expired). Sign in to the server, then try again. ${USE_LOCAL_HINT}`;
        if (err.status === 403) {
            // `server_access`: the account may not use the server at all; `forbidden`: it lacks the permission of this plugin
            if (err.code === 'server_access') return `This account cannot use this server (it has no server access permission). ${USE_LOCAL_HINT}`;
            return `Your account has no access to tasks on ${name} (it needs the permission tasks:use). ${USE_LOCAL_HINT}`;
        }
        if (err.status === 404) {
            if (err.isTaskNotFound) return `${subject ?? 'That'} was not found (or you cannot see it).`;
            return `${name[0] === '"' ? `Server ${name}` : 'The server'} has no tasks plugin. ${USE_LOCAL_HINT}`;
        }
        if (err.status === 409) {
            if (err.currentTask) return `${subject ?? 'The task'} was changed by someone else meanwhile. Read it again (todo show) and retry.`;
            return text;
        }
        if (err.status >= 500) return `${name[0] === '"' ? `Server ${name}` : 'The server'} failed (${err.status}): ${text}. ${USE_LOCAL_HINT}`;
        return err.field ? `${text} (${clean(err.field)})` : text;
    }
    return err instanceof Error ? clean(err.message) : String(err);
}

/** Writes the failure and ends the command with exit code 1. */
export function fail(context: ICliExecutionContext, err: unknown, server: string | undefined, subject?: string): void {
    context.writer.writeError(clean(describeError(err, server, subject)));
    context.process.exit(1, { silent: true });
}
