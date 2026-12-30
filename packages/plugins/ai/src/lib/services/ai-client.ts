import {
    cliDefaultServer,
    CliServerConfig,
    ICliExecutionContext,
    ICliServerManager,
    ICliServerManager_TOKEN,
    resolveServerHeaders,
} from '@qodalis/cli-core';
import { parseSse, SseEvent } from './sse';

/** The server could not be chosen: none is connected, or `--server` names one that is not known. */
export class AiClientError extends Error {
    constructor(
        readonly code: 'no_server' | 'unknown_server',
        message: string,
        readonly known: string[] = [],
    ) {
        super(message);
        this.name = 'AiClientError';
    }
}

/** The server answered with an error: the HTTP status and the code of the API (`not_configured`, `turn_running`, ...). */
export class AiApiError extends Error {
    constructor(
        readonly status: number,
        readonly code: string,
        message: string,
        readonly extra: Record<string, unknown> = {},
    ) {
        super(message);
        this.name = 'AiApiError';
    }
}

export interface Paging {
    page?: number;
    size?: number;
}

export interface Page<T> {
    items: T[];
    total: number;
}

export interface AiApproval {
    id: string;
    callId: string;
    tool: string;
    args: Record<string, unknown>;
    class: 'read' | 'change' | 'destructive';
    preview?: unknown[];
    canGrant: boolean;
    status: string;
}

export interface AiConversationView {
    id: string;
    title: string;
    status: 'idle' | 'running' | 'waiting_approval' | 'restarting' | 'interrupted';
    lastSeq: number;
    updatedAt?: string;
    approvals?: AiApproval[];
}

export interface AiDecision {
    decision: 'approve' | 'deny';
    scope?: 'once' | 'conversation';
    reason?: string;
    args?: Record<string, unknown>;
}

const API = '/api/v1/qd/ai';

/** The servers the terminal knows by name: the host's and the ones the server manager holds (linked with `server add`). */
function knownServers(context: ICliExecutionContext): Map<string, CliServerConfig> {
    const known = new Map<string, CliServerConfig>();
    for (const server of context.options?.servers ?? []) known.set(server.name, server);
    const manager = context.services?.get<ICliServerManager>(ICliServerManager_TOKEN);
    for (const [name, connection] of manager?.connections ?? []) known.set(name, connection.config);
    return known;
}

/** The server a request goes to: the one named, else the manager's choice (a connected one). */
function chooseServer(context: ICliExecutionContext, wanted: string | undefined): CliServerConfig {
    const known = knownServers(context);
    if (wanted) {
        const match = [...known.values()].find((s) => s.name.toLowerCase() === wanted.toLowerCase());
        if (!match) {
            throw new AiClientError('unknown_server', `Server '${wanted}' is not linked.`, [...known.keys()]);
        }
        return match;
    }
    const manager = context.services?.get<ICliServerManager>(ICliServerManager_TOKEN);
    const preferred = manager?.preferredServer ? manager.preferredServer() : undefined;
    const chosen = (preferred ? known.get(preferred) : undefined) ?? (manager ? undefined : cliDefaultServer(context));
    if (!chosen) throw new AiClientError('no_server', 'No server is connected.', [...known.keys()]);
    return chosen;
}

/**
 * The assistant API of a server (`/api/v1/qd/ai`). Requests go through the command's HTTP client, so Ctrl+C ends the ones
 * in flight; a decision or a stop sent after the signal aborted goes around it (the command is over, the request is not).
 */
export class AiClient {
    readonly serverName: string;
    private readonly base: string;
    private readonly config: CliServerConfig;

    constructor(
        private readonly context: ICliExecutionContext,
        server: string | undefined,
    ) {
        const config = chooseServer(context, server);
        this.serverName = config.name;
        this.base = `${config.url.replace(/\/+$/, '')}${API}`;
        this.config = config;
    }

    private headers(json: boolean): Record<string, string> {
        return {
            ...resolveServerHeaders(this.context.services, this.config.name, this.config.headers),
            'X-Qd-Language': this.context.translator?.getLocale?.() || 'en',
            ...(json ? { 'Content-Type': 'application/json' } : {}),
        };
    }

    private fetcher(afterAbort: boolean): (url: string, init?: RequestInit) => Promise<Response> {
        if (afterAbort && this.context.signal?.aborted) return (url, init) => globalThis.fetch(url, init);
        return (url, init) => this.context.http.fetch(url, init);
    }

    private async failure(response: Response): Promise<AiApiError> {
        let code = `http_${response.status}`;
        let message = `${response.status} ${response.statusText}`.trim();
        let extra: Record<string, unknown> = {};
        try {
            const body = await response.json();
            if (body && typeof body === 'object') {
                const { error, message: text, ...rest } = body as Record<string, unknown>;
                if (typeof error === 'string') code = error;
                if (typeof text === 'string') message = text;
                extra = rest;
            }
        } catch {
            // no JSON body: the status stands
        }
        return new AiApiError(response.status, code, message, extra);
    }

    private async request<T>(method: string, path: string, body?: unknown, afterAbort = false): Promise<T> {
        const response = await this.fetcher(afterAbort)(`${this.base}${path}`, {
            method,
            headers: this.headers(body !== undefined),
            ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        });
        if (!response.ok) throw await this.failure(response);
        const text = await response.text();
        return (text ? JSON.parse(text) : undefined) as T;
    }

    private query(paging: Paging, extra: Record<string, string | undefined> = {}): string {
        const params = new URLSearchParams();
        if (paging.page) params.set('page', String(paging.page));
        if (paging.size) params.set('size', String(paging.size));
        for (const [k, v] of Object.entries(extra)) if (v) params.set(k, v);
        const text = params.toString();
        return text ? `?${text}` : '';
    }

    status(): Promise<Record<string, unknown>> {
        return this.request('GET', '/status');
    }

    create(title?: string): Promise<AiConversationView> {
        return this.request('POST', '/conversations', title ? { title } : {});
    }

    get(id: string): Promise<AiConversationView> {
        return this.request('GET', `/conversations/${encodeURIComponent(id)}`);
    }

    send(id: string, text: string): Promise<{ turnId: string; seq: number }> {
        return this.request('POST', `/conversations/${encodeURIComponent(id)}/messages`, { text });
    }

    /** An interrupted conversation runs again. */
    resume(id: string): Promise<{ turnId: string; seq: number }> {
        return this.request('POST', `/conversations/${encodeURIComponent(id)}/continue`, {});
    }

    decide(id: string, approvalId: string, body: AiDecision): Promise<void> {
        return this.request('POST', `/conversations/${encodeURIComponent(id)}/approvals/${encodeURIComponent(approvalId)}`, body, true);
    }

    stop(id: string): Promise<void> {
        return this.request('POST', `/conversations/${encodeURIComponent(id)}/stop`, {}, true);
    }

    list(paging: Paging = {}): Promise<Page<AiConversationView>> {
        return this.request('GET', `/conversations${this.query(paging)}`);
    }

    messages(id: string, paging: Paging = {}): Promise<Page<Record<string, any>>> {
        return this.request('GET', `/conversations/${encodeURIComponent(id)}/messages${this.query(paging)}`);
    }

    usage(paging: Paging = {}): Promise<Page<Record<string, any>>> {
        return this.request('GET', `/usage${this.query(paging)}`);
    }

    /**
     * Reads the event stream of a conversation after `after` and calls `onEvent` for each event, once: an event whose
     * sequence number was already seen is skipped. `onEvent` returns `true` to stop reading. Resolves when the stream
     * ends or `onEvent` stopped it; rejects with an {@link AiApiError} when the server refuses the stream, and with
     * the fetch error when the connection breaks or `signal` aborts.
     */
    async events(
        id: string,
        after: number,
        onEvent: (event: SseEvent) => boolean | void,
        signal?: AbortSignal,
    ): Promise<void> {
        const response = await this.fetcher(false)(`${this.base}/conversations/${encodeURIComponent(id)}/events?after=${after}`, {
            method: 'GET',
            headers: { ...this.headers(false), Accept: 'text/event-stream' },
            signal,
        });
        if (!response.ok) throw await this.failure(response);
        if (!response.body) return;
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        let seen = after;
        try {
            for (;;) {
                const { done, value } = await reader.read();
                if (done) return;
                buffer += decoder.decode(value, { stream: true });
                const parsed = parseSse(buffer);
                buffer = parsed.rest;
                for (const event of parsed.events) {
                    if (event.seq > 0) {
                        if (event.seq <= seen) continue;
                        seen = event.seq;
                    }
                    if (onEvent(event) === true) return;
                }
            }
        } finally {
            reader.cancel().catch(() => undefined);
        }
    }
}
