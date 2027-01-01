import { CliTestHarness } from '@qodalis/cli-testing';
import { CliTodoCommandProcessor } from '../lib/processors/cli-todo-command-processor';
import { CliTodoServerExtensionProcessor } from '../lib/processors/cli-todo-server-processors';
import { CliTodoIdCompletionProvider } from '../lib/completion/cli-todo-id-completion-provider';
import { clock } from '../lib/server/days';
import { resetServerToday } from '../lib/server/today';

export const PREFIX = '/api/v1/qd/tasks';

export interface Reply {
    status?: number;
    body?: any;
    /** Reject the request as a network failure. */
    network?: string;
}

export interface Call {
    method: string;
    url: string;
    /** The path after the tasks prefix, no query. */
    path: string;
    query: Record<string, string>;
    body?: any;
    headers: Record<string, string>;
}

export type Handler = any;

/**
 * A fake fetch for the tasks API, keyed by "METHOD /path" (after the tasks prefix). A handler is a reply `{ status, body }`, a function
 * of the call, or the body itself. Unknown routes answer 404 with a body that is not the tasks plugin's own (a missing plugin).
 */
export function installApi(routes: Record<string, Handler>): Call[] {
    const calls: Call[] = [];
    const spy = jasmine.isSpy(window.fetch) ? (window.fetch as jasmine.Spy) : spyOn(window, 'fetch');
    spy.and.callFake(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = new URL(String(input));
        const method = (init?.method ?? 'GET').toUpperCase();
        const path = url.pathname.startsWith(PREFIX) ? url.pathname.slice(PREFIX.length) : url.pathname.startsWith('/api/v1/qd/') ? `/..${url.pathname.slice('/api/v1/qd'.length)}` : url.pathname;
        const call: Call = {
            method,
            url: String(input),
            path,
            query: Object.fromEntries(url.searchParams.entries()),
            body: init?.body ? JSON.parse(String(init.body)) : undefined,
            headers: (init?.headers as Record<string, string>) ?? {},
        };
        calls.push(call);
        let handler = routes[`${method} ${path}`];
        if (handler === undefined) {
            // `GET /projects/:key/members`: a route with a parameter
            for (const [pattern, value] of Object.entries(routes)) {
                if (pattern.includes(':') && new RegExp(`^${pattern.replace(/:[a-z]+/gi, '[^/]+')}$`).test(`${method} ${path}`)) handler = value;
            }
        }
        if (handler === undefined) {
            return new Response(JSON.stringify({ error: 'Not found' }), { status: 404 });
        }
        let reply: any = await (typeof handler === 'function' ? handler(call) : handler);
        const isReply =
            reply && typeof reply === 'object' && !Array.isArray(reply) && Object.keys(reply).every((k) => ['status', 'body', 'network'].includes(k)) && ('network' in reply || typeof reply.status === 'number');
        if (!isReply) reply = { body: reply };
        if (reply.network) throw new TypeError(reply.network);
        const status = reply.status ?? 200;
        return new Response(reply.body === undefined || status === 204 ? null : JSON.stringify(reply.body), { status });
    });
    return calls;
}

export const notFound = (): Reply => ({ status: 404, body: { error: 'not_found', message: 'not found' } });
export const page = <T>(items: T[], total = items.length) => ({ items, total });

export const STATUSES = [
    { id: 's-backlog', name: 'Backlog', category: 'todo', position: 0 },
    { id: 's-todo', name: 'To do', category: 'todo', position: 1 },
    { id: 's-progress', name: 'In progress', category: 'active', position: 2 },
    { id: 's-review', name: 'Review', category: 'active', position: 3 },
    { id: 's-done', name: 'Done', category: 'done', position: 4 },
    { id: 's-cancelled', name: 'Cancelled', category: 'done', position: 5 },
];

export function taskView(ref: string, extra: Record<string, any> = {}): any {
    const [projectKey, number] = ref.split('-');
    const status = extra['status'] ?? STATUSES[1];
    return {
        id: `id-${ref}`,
        ref,
        projectKey,
        number: Number(number),
        title: `Task ${ref}`,
        status,
        priority: 'none',
        reporter: { id: 'u1', name: 'root' },
        assignees: [],
        labels: [],
        parentRef: null,
        subtaskCount: 0,
        dueAt: null,
        startAt: null,
        version: 3,
        createdAt: '2026-12-20T10:00:00.000Z',
        updatedAt: '2026-12-21T10:00:00.000Z',
        ...extra,
    };
}

export function projectView(key: string, extra: Record<string, any> = {}): any {
    return { id: `p-${key}`, key, name: `Project ${key}`, description: '', private: false, archived: false, role: 'admin', taskCount: 5, openCount: 3, ...extra };
}

export interface ServerSpec {
    name: string;
    url?: string;
    connected?: boolean;
    headers?: Record<string, string>;
}

export interface Setup {
    harness: CliTestHarness;
    provider: CliTodoIdCompletionProvider;
    processor: CliTodoCommandProcessor;
}

/** A terminal with the todo plugin and a server manager that knows `servers`. */
export function setup(servers: ServerSpec[] = [{ name: 'main', headers: { Authorization: 'Bearer t0' } }], options: { interactive?: boolean } = {}): Setup {
    try {
        localStorage.clear();
    } catch {
        // no storage: the harness keeps state in memory
    }
    resetServerToday();
    const harness = new CliTestHarness();
    const processor = new CliTodoCommandProcessor();
    harness.registerProcessors([processor, new CliTodoServerExtensionProcessor(processor)]);
    const connections = new Map<string, any>();
    for (const s of servers) {
        connections.set(s.name, { connected: s.connected ?? true, config: { name: s.name, url: s.url ?? `https://${s.name}.test`, headers: s.headers } });
    }
    harness.registerService('cli-server-manager', { connections });
    if (options.interactive) {
        const original = harness.executor.executeCommand.bind(harness.executor);
        (harness.executor as any).executeCommand = (command: string, context: any, opts?: any) => original(command, context, { ...opts, interactive: true });
    }
    const provider = new CliTodoIdCompletionProvider(processor);
    provider.setServices(harness.services);
    return { harness, provider, processor };
}

/** Switches the terminal to server mode on `server` without going through `todo use` (its own tests cover that). */
export async function serverMode(s: Setup, server = 'main'): Promise<void> {
    const store = (s.harness as any).stateStoreManager.getProcessorStateStore(s.processor);
    store.updateState({ mode: 'server', server });
}

export function setNow(y: number, m: number, d: number, h = 12, min = 0): void {
    clock.now = () => new Date(y, m - 1, d, h, min, 0);
}

export function resetNow(): void {
    clock.now = () => new Date();
}

export const anyOf = (call: Call | undefined) => call;

/** Switches the terminal back to the local list without going through `todo use`. */
export async function localMode(s: Setup): Promise<void> {
    const store = (s.harness as any).stateStoreManager.getProcessorStateStore(s.processor);
    store.updateState({ mode: 'local', server: undefined });
}

/** The server's own answer to "who am I" (the users plugin's current session). */
export const sessionAs = (id: string, name: string) => ({ user: { id, name, email: `${name}@x.test`, groups: [], createdAt: 0, updatedAt: 0 } });

/** The tables the commands drew through `context.view`, with headers and cells as plain text (cells as the view got them: `raw`). */
export function tablesOf(harness: CliTestHarness): { headers: string[]; rows: string[][]; raw: any[][]; columns: any[]; options: any }[] {
    const text = (cell: any): string => (cell === null || cell === undefined ? '' : typeof cell === 'object' ? cell.text : String(cell));
    return harness.views
        .filter((v) => v.kind === 'table')
        .map((v) => {
            const [columns, rows, options] = v.args as [any[], any[][], any];
            return {
                headers: columns.map((c) => (typeof c === 'string' ? c : c.header)),
                rows: rows.map((row) => row.map(text)),
                raw: rows,
                columns: columns.map((c) => (typeof c === 'string' ? { header: c } : c)),
                options,
            };
        });
}
