import { ICliServiceProvider, resolveServerHeaders } from '@qodalis/cli-core';
import { TasksClient } from './tasks-client';

/** What `todo` needs to know of a connected server of the terminal's server manager. */
interface Connection {
    connected: boolean;
    config: { name: string; url: string; headers?: any };
}

function connections(services: ICliServiceProvider): Map<string, Connection> {
    try {
        return (services.get<any>('cli-server-manager')?.connections as Map<string, Connection> | undefined) ?? new Map();
    } catch {
        return new Map();
    }
}

/** The names of the connected servers. */
export function connectedServerNames(services: ICliServiceProvider): string[] {
    return [...connections(services)].filter(([, c]) => c.connected).map(([name]) => name);
}

/** The tasks client of a connected server: its URL and, on every request, the headers of the signed-in session. */
export function clientFor(services: ICliServiceProvider, name: string): TasksClient | undefined {
    const connection = connections(services).get(name);
    if (!connection?.connected) return undefined;
    const config = connection.config;
    return new TasksClient(name, config.url, () => resolveServerHeaders(services, name, config.headers));
}
