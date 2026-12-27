import { ICliExecutionContext, ICliStateStore } from '@qodalis/cli-core';
import { bumpCaches } from './epoch';
import { clientFor, connectedServerNames } from './servers';
import { TasksClient } from './tasks-client';

export type TodoMode = 'local' | 'server';

export interface ModeState {
    mode: TodoMode;
    /** The server of server mode. */
    server?: string;
    /** The server account that chose the mode (`todo use server`); another account signed in later is told. */
    account?: string;
}

/** The mode kept in the plugin's state store; `local` when nothing is stored (and never changed by anything but `todo use`). */
export function readMode(state: ICliStateStore | undefined): ModeState {
    try {
        const s = state?.getState() as Record<string, any> | undefined;
        if (s?.['mode'] === 'server') return { mode: 'server', server: typeof s['server'] === 'string' ? s['server'] : undefined };
    } catch {
        // an unreadable store is the local list
    }
    return { mode: 'local' };
}

export async function writeMode(state: ICliStateStore, mode: ModeState): Promise<void> {
    await state.update(() => ({ mode: mode.mode, server: mode.server, modeAccount: mode.account, announcedAccount: undefined }));
    bumpCaches();
}

/** The key under which a server account's own things are kept: the connection name and the server account id. */
export const accountKey = (server: string, accountId: string | undefined): string => `${server}|${accountId ?? ''}`;

/** The personal project remembered for a server and a server account (`todo push` without `--project`). */
export function readPersonalKey(state: ICliStateStore, server: string, accountId: string): string | undefined {
    const personal = (state.getState() as Record<string, any>)['personal'] as Record<string, string> | undefined;
    return personal?.[accountKey(server, accountId)];
}

export async function writePersonalKey(state: ICliStateStore, server: string, accountId: string, key: string | undefined): Promise<void> {
    await state.update((s) => {
        const { [accountKey(server, accountId)]: _old, ...rest } = ((s['personal'] as Record<string, string> | undefined) ?? {});
        return { personal: key ? { ...rest, [accountKey(server, accountId)]: key } : rest };
    });
}

/** A failure that ends the command with a message for the person (and exit code 1). */
export class TodoModeError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'TodoModeError';
    }
}

export const USE_LOCAL_HINT = 'Run "todo use local" to work on the local list.';

/** The client of server mode: the server stored by `todo use server`, which must still be connected. */
export function requireServerClient(context: ICliExecutionContext, server?: string): TasksClient {
    const name = server ?? readMode(context.state).server;
    if (!name) {
        throw new TodoModeError(`Server mode has no server. Run "todo use server <name>" to choose one. ${USE_LOCAL_HINT}`);
    }
    const client = clientFor(context.services, name);
    if (!client) {
        const connected = connectedServerNames(context.services);
        throw new TodoModeError(
            `Server "${name}" is not connected${connected.length ? ` (connected: ${connected.join(', ')}; "todo use server <name>" switches)` : ''}. ${USE_LOCAL_HINT}`,
        );
    }
    return client;
}
