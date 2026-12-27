import {
    ICliCompletionProvider,
    ICliCompletionContext,
    ICliServiceProvider,
} from '@qodalis/cli-core';
import { CliTodoCommandProcessor } from '../processors/cli-todo-command-processor';
import { clientFor, connectedServerNames } from '../server/servers';
import { checkKeyShape, checkRefShape } from '../server/commands';
import { cacheEpoch } from '../server/epoch';
import { TasksClient } from '../server/tasks-client';

const TODO_ID_SUBCOMMANDS = new Set(['rm', 'done', 'complete', 'toggle', 'edit']);
/** Sub-commands of server mode whose first value is the ref of one of my tasks. */
const SERVER_REF_SUBCOMMANDS = new Set(['rm', 'remove', 'delete', 'get', 'done', 'complete', 'toggle', 'edit', 'show', 'move', 'assign', 'comment']);
/** Sub-commands whose first value is a project key. */
const SERVER_KEY_SUBCOMMANDS = new Set(['board']);

/** How long the refs and keys of a server are kept, and how long a failed request is not tried again. */
const CACHE_MS = 30_000;
const FAILURE_MS = 5_000;
/** A request that takes longer than this gives no suggestions: the prompt is never held for a slow server. */
const TIMEOUT_MS = 1_500;

interface Cached {
    at: number;
    values: string[];
    epoch: number;
}

/**
 * Tab completion for `todo`. Local mode: the ids of the local list, as before. Server mode: the refs of my open tasks and the project keys
 * of the server, kept for a short time; a request that fails or is slow gives nothing and never holds the prompt.
 */
export class CliTodoIdCompletionProvider
    implements ICliCompletionProvider
{
    priority = 50;

    private services: ICliServiceProvider | null = null;
    private readonly inflight = new Map<string, Promise<string[]>>();

    /** The clock of the cache; tests move it. */
    now: () => number = () => Date.now();

    constructor(
        private readonly todoProcessor: CliTodoCommandProcessor,
    ) {}

    setServices(services: ICliServiceProvider): void {
        this.services = services;
    }

    getCompletions(context: ICliCompletionContext): string[] | Promise<string[]> {
        const { tokens, tokenIndex, token } = context;

        if (tokens.length < 2 || tokens[0].toLowerCase() !== 'todo') {
            return [];
        }

        const subCommand = tokens[1].toLowerCase();
        const prefix = token.toLowerCase();

        // `todo use <server|local>` and `todo use server <name>`
        if (subCommand === 'use') {
            if (tokenIndex === 2) return ['server', 'local'].filter((x) => x.startsWith(prefix));
            if (tokenIndex === 3 && tokens[2].toLowerCase() === 'server' && this.services) {
                return connectedServerNames(this.services).filter((n) => n.toLowerCase().startsWith(prefix)).sort();
            }
            return [];
        }

        const server = this.todoProcessor.getServer();
        if (this.todoProcessor.getMode() === 'server' && server) {
            const previous = tokenIndex > 0 ? tokens[tokenIndex - 1] : '';
            if (previous === '--project' || previous === '-p') {
                return this.complete(server, 'keys', prefix);
            }
            if (tokenIndex === 2 && SERVER_REF_SUBCOMMANDS.has(subCommand)) {
                return this.complete(server, 'refs', prefix);
            }
            if (tokenIndex === 2 && SERVER_KEY_SUBCOMMANDS.has(subCommand)) {
                return this.complete(server, 'keys', prefix);
            }
            return [];
        }

        if (tokenIndex !== 2 || !TODO_ID_SUBCOMMANDS.has(subCommand)) {
            return [];
        }

        const todos = this.todoProcessor.getTodos();
        const lowerPrefix = prefix;

        // For 'done' and 'complete', only show non-completed todos
        const filtered =
            subCommand === 'done' || subCommand === 'complete'
                ? todos.filter((t) => !t.completed)
                : todos;

        return filtered
            .map((t) => String(t.id))
            .filter((id) => id.startsWith(lowerPrefix))
            .sort((a, b) => Number(a) - Number(b));
    }

    private async complete(server: string, kind: 'refs' | 'keys', prefix: string): Promise<string[]> {
        try {
            const values = await this.load(server, kind);
            return values.filter((v) => v.toLowerCase().startsWith(prefix));
        } catch {
            return [];
        }
    }

    /** Cached per server and per session of it (another account signing in never sees the earlier one's refs), and dropped by this plugin's writes. */
    private async load(server: string, kind: 'refs' | 'keys'): Promise<string[]> {
        const client: TasksClient | undefined = this.services ? clientFor(this.services, server) : undefined;
        if (!client) return [];
        const key = `${client.identityKey}|${kind}`;
        const epoch = cacheEpoch.n;
        const hit = this.cache.get(key);
        const fresh = hit && hit.epoch === epoch ? hit : undefined;
        if (fresh && this.now() - fresh.at < CACHE_MS) return fresh.values;
        const failure = this.failedAt.get(key);
        if (failure && failure.epoch === epoch && this.now() - failure.at < FAILURE_MS) return fresh?.values ?? [];
        let pending = this.inflight.get(key);
        if (!pending) {
            pending = this.fetch(client, kind).then(
                (values) => {
                    this.cache.set(key, { at: this.now(), values, epoch });
                    this.failedAt.delete(key);
                    return values;
                },
                () => {
                    this.failedAt.set(key, { at: this.now(), epoch });
                    return fresh?.values ?? [];
                },
            ).finally(() => this.inflight.delete(key));
            this.inflight.set(key, pending);
        }
        return pending;
    }

    private readonly cache = new Map<string, Cached>();
    private readonly failedAt = new Map<string, { at: number; epoch: number }>();

    private async fetch(client: TasksClient, kind: 'refs' | 'keys'): Promise<string[]> {
        const controller = new AbortController();
        const request =
            kind === 'refs'
                ? client.listTasks({ assignee: 'me', category: 'open', sort: 'due', size: 100 }, controller.signal).then((p) => p.items.map((t) => t.ref).filter(checkRefShape))
                : client.listProjects({ size: 100 }, controller.signal).then((p) => p.items.map((x) => x.key).filter(checkKeyShape));
        let timer: ReturnType<typeof setTimeout> | undefined;
        const timeout = new Promise<never>((_, reject) => {
            timer = setTimeout(() => {
                controller.abort();
                reject(new Error('timeout'));
            }, TIMEOUT_MS);
        });
        try {
            return await Promise.race([request, timeout]);
        } finally {
            clearTimeout(timer);
        }
    }
}
