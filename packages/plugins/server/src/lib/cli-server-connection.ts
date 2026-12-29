import {
    CliProcessCommand,
    CliServerCapabilities,
    CliServerConfig,
    CliServerOutput,
    CliServerPrompt,
    CliServerPromptAnswer,
    CliServerResponse,
    CliServerCommandDescriptor,
    ICliBackgroundServiceRegistry,
    ICliLogger,
    ICliServerAuthService,
    OLD_SERVER_MESSAGE,
    ServerVersionNegotiator,
    buildServerWebSocketUrl,
    appendQueryParams,
    resolveHeaders,
} from '@qodalis/cli-core';
import {
    CliServerHealthMonitor,
    CliServerHealthTarget,
} from './cli-server-health-monitor';

/** The highest server output version this client renders (sent as `outputVersion`). */
export const CLI_SERVER_OUTPUT_VERSION = 2;

/** Options of {@link CliServerConnection.executeStream}. */
export interface CliServerStreamOptions {
    /** A person can answer prompts (the command runs in an interactive terminal) */
    interactive?: boolean;
    /** Ask a prompt; resolves with the answer to post */
    onPrompt?: (prompt: CliServerPrompt) => Promise<CliServerPromptAnswer>;
    /** Ctrl+C: stop reading and end the request */
    signal?: AbortSignal;
}

/** One SSE event (`event:` and `data:` lines; several data lines are joined with a newline). */
function parseSseEvent(part: string): { type: string; data: any } | null {
    if (!part.trim()) return null;
    let type = 'message';
    const data: string[] = [];
    for (const line of part.split('\n')) {
        const clean = line.endsWith('\r') ? line.slice(0, -1) : line;
        if (clean.startsWith('event:')) type = clean.slice(6).trim();
        else if (clean.startsWith('data:')) data.push(clean.slice(5).replace(/^ /, ''));
    }
    if (!data.length) return null;
    try {
        return { type, data: JSON.parse(data.join('\n')) };
    } catch {
        return null; // malformed JSON
    }
}

export class CliServerConnection implements CliServerHealthTarget {
    private _connected = false;
    private _commands: CliServerCommandDescriptor[] = [];
    private _capabilities: CliServerCapabilities | null = null;
    private _eventSocket: WebSocket | null = null;
    private _apiVersion: number = 1;
    private _basePath: string = '';
    private _wsReconnectAttempts = 0;
    private _wsReconnectTimer: ReturnType<typeof setTimeout> | null = null;
    /** True once this connection registered its `server-events:<name>` background service */
    private _eventServiceRegistered = false;
    private static readonly WS_MAX_RECONNECT_ATTEMPTS = 5;
    private static readonly WS_MAX_RECONNECT_DELAY_MS = 30000;

    /** Watches the server (`server-health:<name>`): see {@link CliServerHealthMonitor} */
    private readonly _health: CliServerHealthMonitor;

    onDisconnect?: () => void;
    onReconnected?: () => void;

    constructor(
        private readonly _config: CliServerConfig,
        private readonly _backgroundServices?: ICliBackgroundServiceRegistry,
        private readonly _logger?: ICliLogger,
        private readonly _authService?: ICliServerAuthService,
    ) {
        this._health = new CliServerHealthMonitor(this, _backgroundServices, _logger);
    }

    get config(): CliServerConfig {
        return this._config;
    }

    /**
     * The last connect was refused for want of a sign-in (401 or 403 on the
     * command list): the server is up, and a sign-in reconnects it.
     */
    get needsSignIn(): boolean {
        return this._needsSignIn;
    }

    private _needsSignIn = false;

    /**
     * Why the last connect failed when the server itself is the reason: it is
     * older than 3.1 and answers under the old names only (`OLD_SERVER_MESSAGE`);
     * null otherwise (reachable and compatible, unreachable, or the failure has another cause).
     */
    get incompatibility(): string | null {
        return this._incompatibility;
    }

    private _incompatibility: string | null = null;

    get connected(): boolean {
        return this._connected;
    }

    get commands(): CliServerCommandDescriptor[] {
        return this._commands;
    }

    get capabilities(): CliServerCapabilities | null {
        return this._capabilities;
    }

    get apiVersion(): number {
        return this._apiVersion;
    }

    /**
     * Resolve auth headers for this server connection.
     * Uses the auth service (which merges config headers with registered
     * ICliServerAuthTokenProviders), or falls back to config headers directly.
     */
    resolveAuthHeaders(): Record<string, string> {
        if (this._authService) {
            return this._authService.getHeaders(this._config.name, this._config.headers);
        }
        return resolveHeaders(this._config.headers) as Record<string, string>;
    }

    /**
     * WebSocket URL for this server with auth: single-use upgrade params from
     * auth providers when available, otherwise a ticket fetched with the
     * headers (never the headers themselves).
     */
    async buildWebSocketUrl(path: string): Promise<string> {
        const url = this.toWebSocketUrl(this.normalizeUrl(this._config.url)) + path;
        const params = await this._authService?.getWebSocketParams?.(this._config.name);
        if (params) {
            return appendQueryParams(url, params);
        }
        return buildServerWebSocketUrl(url, () => this.resolveAuthHeaders());
    }

    async connect(): Promise<void> {
        this._needsSignIn = false;
        this._incompatibility = null;
        try {
            const baseUrl = this.normalizeUrl(this._config.url);

            // Negotiate API version
            // An unreachable server fails here, without a second request for its commands
            const negotiated = await ServerVersionNegotiator.discover(
                baseUrl,
                () => this.resolveAuthHeaders(),
                { rethrowNetworkErrors: true },
            );
            if (!negotiated) {
                // No discovery under the current paths: one probe of the old
                // path, only to say the server is older. Nothing else is asked of it.
                if (await ServerVersionNegotiator.isOlderServer(baseUrl)) {
                    this._incompatibility = OLD_SERVER_MESSAGE;
                    throw new Error(OLD_SERVER_MESSAGE);
                }
                throw new Error(`${baseUrl} is not a Qodalis server (no version discovery at /api/qd/versions)`);
            }
            this._apiVersion = negotiated.apiVersion;
            this._basePath = negotiated.basePath;

            this._commands = await this.fetchCommands();
            this._connected = true;
            this._capabilities = await this.fetchCapabilities();
            this.connectEventSocket();
            this._health.notifyConnected();
        } catch (e) {
            // The manager warns once with the URL; this is the detail
            this._logger?.debug(`Failed to connect to server "${this._config.name}": ${e}`);
            this._connected = false;
            this._commands = [];
            this._capabilities = null;
        }
    }

    disconnect(): void {
        if (this._wsReconnectTimer) {
            clearTimeout(this._wsReconnectTimer);
            this._wsReconnectTimer = null;
        }
        this._wsReconnectAttempts = 0;
        this.stopHealthCheck();
        this._connected = false;
        this._commands = [];
        this._capabilities = null;
        this._apiVersion = 1;
        this._basePath = '';
        this.closeEventSocket();
    }

    /**
     * Start the health monitor (`server-health:<name>` background service):
     * it polls the server while connected and reconnects it, with a capped
     * backoff and no attempt limit, while it is down. No-op while it runs.
     */
    startHealthCheck(): void {
        this._health.start();
    }

    /** Stop the health monitor. */
    stopHealthCheck(): void {
        this._health.stop();
    }

    /** Whether the health monitor runs. */
    get healthCheckRunning(): boolean {
        return this._health.running;
    }

    /**
     * Check the server now instead of at the next tick (e.g. after a command
     * failed with a network error). Resolves once the check is done.
     */
    checkHealth(reason = 'requested'): Promise<void> {
        return this._health.checkNow(reason);
    }

    /** @internal Health monitor: the server answered again, connect it. True once connected. */
    async reconnectFromMonitor(): Promise<boolean> {
        await this.connect();
        if (this._connected) {
            this.onReconnected?.();
        }
        return this._connected;
    }

    /** @internal Health monitor: the server stopped answering. */
    markDisconnected(): void {
        if (this._connected) this.handleServerDisconnect();
    }

    async fetchCommands(): Promise<CliServerCommandDescriptor[]> {
        const url = `${this._basePath}/commands`;
        const response = await this.httpFetch(url);

        if (!response.ok) {
            if (response.status === 401 || response.status === 403) this._needsSignIn = true;
            throw new Error(
                `Server ${this._config.name} returned ${response.status}`,
            );
        }

        return response.json();
    }

    async fetchCapabilities(): Promise<CliServerCapabilities | null> {
        try {
            const url = `${this._basePath}/capabilities`;
            const response = await this.httpFetch(url);
            if (!response.ok) return null;
            return response.json();
        } catch (e) {
            this._logger?.debug(`Failed to fetch capabilities for "${this._config.name}": ${e}`);
            return null;
        }
    }

    /**
     * Run a command and wait for all of its output. Asks for output v2
     * (`outputVersion: 2`); a server without it answers with v1 blocks.
     */
    async execute(
        command: CliProcessCommand,
        options: { signal?: AbortSignal; sessions?: boolean } = {},
    ): Promise<CliServerResponse> {
        const url = `${this._basePath}/execute`;
        const response = await this.withHealthCheckOnNetworkError(() =>
            this.httpFetchWithRetry(url, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    ...command,
                    outputVersion: CLI_SERVER_OUTPUT_VERSION,
                    ...(options.sessions ? { sessions: true } : {}),
                }),
                signal: options.signal,
            }),
        );

        if (!response.ok) {
            return {
                exitCode: 1,
                outputs: [
                    {
                        type: 'text',
                        value: `Server error: ${response.status} ${response.statusText}`,
                        style: 'error',
                    },
                ],
            };
        }

        return response.json();
    }

    /**
     * Run a command and render its output as it arrives (SSE: `output`,
     * `prompt`, `done`, `error`). With `interactive` and `onPrompt` the
     * request says `interactive: true` and each `prompt` event is answered
     * through `onPrompt`, then posted to `/execute/stream/answer`. Aborting
     * `signal` stops reading and ends the request.
     */
    async executeStream(
        command: CliProcessCommand,
        onOutput: (output: CliServerOutput) => void,
        options: CliServerStreamOptions = {},
    ): Promise<{ exitCode: number }> {
        const url = `${this._basePath}/execute/stream`;
        const interactive = !!options.interactive && !!options.onPrompt;
        const response = await this.withHealthCheckOnNetworkError(() =>
            this.httpFetch(url, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    ...command,
                    outputVersion: CLI_SERVER_OUTPUT_VERSION,
                    ...(interactive ? { interactive: true, sessions: true } : {}),
                }),
                signal: options.signal,
            }),
        );

        if (!response.ok) {
            throw new Error(`Server error: ${response.status} ${response.statusText}`);
        }

        const reader = response.body?.getReader();
        if (!reader) {
            throw new Error('Response body is not readable');
        }

        const signal = options.signal;
        const onAbort = () => {
            reader.cancel().catch(() => undefined);
        };
        signal?.addEventListener('abort', onAbort);

        const decoder = new TextDecoder();
        let buffer = '';
        let exitCode = 0;

        try {
            while (!signal?.aborted) {
                const { done, value } = await reader.read();
                if (done) break;

                buffer += decoder.decode(value, { stream: true });

                // SSE events are separated by a blank line
                const parts = buffer.split('\n\n');
                buffer = parts.pop() ?? '';

                for (const part of parts) {
                    const event = parseSseEvent(part);
                    if (!event) continue;

                    if (event.type === 'output') {
                        onOutput(event.data);
                    } else if (event.type === 'prompt') {
                        const prompt = event.data as CliServerPrompt;
                        const answer: CliServerPromptAnswer =
                            interactive && !signal?.aborted
                                ? await options.onPrompt!(prompt)
                                : { streamId: prompt.streamId, id: prompt.id, cancelled: true };
                        await this.postPromptAnswer(answer);
                        if (signal?.aborted) break;
                    } else if (event.type === 'done') {
                        exitCode = event.data?.exitCode ?? 0;
                    } else if (event.type === 'error') {
                        throw new Error(event.data?.message ?? 'Stream error');
                    }
                }
            }
        } finally {
            signal?.removeEventListener('abort', onAbort);
            if (signal?.aborted) {
                await reader.cancel().catch(() => undefined);
            }
            reader.releaseLock();
        }

        return { exitCode };
    }

    /**
     * Post the answer to a prompt (`POST <base>/execute/stream/answer`). A
     * `404` (the stream ended, or the prompt timed out) is not an error: the
     * stream says what happened.
     */
    async postPromptAnswer(answer: CliServerPromptAnswer): Promise<void> {
        try {
            const response = await this.httpFetch(`${this._basePath}/execute/stream/answer`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(answer),
            });
            if (!response.ok) {
                this._logger?.debug(
                    `Prompt answer ${answer.id} for "${this._config.name}" was refused: ${response.status}`,
                );
            }
        } catch (e) {
            this._logger?.debug(`Could not post prompt answer to "${this._config.name}": ${e}`);
        }
    }

    async ping(): Promise<boolean> {
        try {
            const baseUrl = this.normalizeUrl(this._config.url);
            const url = `${baseUrl}/api/qd/versions`;
            const response = await this.httpFetch(url);
            return response.ok;
        } catch (e) {
            this._logger?.debug(`Ping failed for "${this._config.name}": ${e}`);
            return false;
        }
    }

    /**
     * Whether the server is up, for the health monitor: it answers
     * `/api/qd/versions` without a network error, a timeout or a 5xx
     * (a 401/403 means up, signed out).
     */
    async probe(): Promise<boolean> {
        try {
            const response = await this.httpFetch(
                `${this.normalizeUrl(this._config.url)}/api/qd/versions`,
            );
            return response.status < 500;
        } catch (e) {
            this._logger?.debug(`Health check failed for "${this._config.name}": ${e}`);
            return false;
        }
    }

    /** Whether the server answers HTTP at all (any status: it is running). */
    private async answers(): Promise<boolean> {
        try {
            await this.httpFetch(`${this.normalizeUrl(this._config.url)}/api/qd/versions`);
            return true;
        } catch {
            return false;
        }
    }

    private connectEventSocket(): void {
        if (!this._backgroundServices) {
            this.connectEventSocketDirect();
            return;
        }

        const serviceName = `server-events:${this._config.name}`;

        // Reconnects (re-login, dropped socket) reuse the service this connection
        // registered: restart it (onStop closes the old socket, onStart opens a new one)
        if (this._eventServiceRegistered && this._backgroundServices.getStatus(serviceName)) {
            const status = this._backgroundServices.getStatus(serviceName)!.status;
            const restart = status === 'running'
                ? this._backgroundServices.restart(serviceName)
                : this._backgroundServices.start(serviceName);
            restart.catch((e) => {
                this._logger?.debug(`Background event service failed for "${this._config.name}", falling back to direct: ${e}`);
                this.connectEventSocketDirect();
            });
            return;
        }

        try {
            this._backgroundServices.register({
                name: serviceName,
                description: `Event stream for server '${this._config.name}'`,
                type: 'daemon',
                onStart: async (ctx) => {
                    const wsUrl = await this.buildWebSocketUrl('/ws/v1/qd/events');
                    // Disconnected while the URL (ticket) was being resolved
                    if (!this._connected) return;
                    ctx.log(`Connecting to ${wsUrl.split('?')[0]}`);

                    // Never leave a previous socket open (reconnect while connected)
                    this.closeEventSocketDirect();
                    this._eventSocket = new WebSocket(wsUrl);

                    this._eventSocket.onopen = () => {
                        this._wsReconnectAttempts = 0;
                        if (this._wsReconnectTimer) {
                            clearTimeout(this._wsReconnectTimer);
                            this._wsReconnectTimer = null;
                        }
                    };

                    this._eventSocket.onmessage = (event) => {
                        try {
                            const data = JSON.parse(event.data);
                            ctx.emit({
                                source: serviceName,
                                type: data.type || 'server-event',
                                data,
                            });
                            if (data.type === 'disconnect') {
                                this.handleServerDisconnect();
                            }
                        } catch { /* ignore malformed */ }
                    };

                    this._eventSocket.onclose = (event: CloseEvent) => {
                        if (this.isSessionEndedClose(event)) {
                            ctx.log('Event socket closed: session ended', 'info');
                            return;
                        }
                        if (this._connected) {
                            ctx.log('WebSocket closed unexpectedly, scheduling reconnect', 'warn');
                            this.scheduleWsReconnect();
                        }
                    };

                    this._eventSocket.onerror = () => {
                        ctx.log('WebSocket error', 'error');
                    };
                },
                onStop: async () => {
                    this.closeEventSocketDirect();
                },
            });
            this._eventServiceRegistered = true;

            this._backgroundServices.start(serviceName).catch((e) => {
                this._logger?.debug(`Background event service failed for "${this._config.name}", falling back to direct: ${e}`);
                this.connectEventSocketDirect();
            });
        } catch (e) {
            this._logger?.debug(`Failed to register event service for "${this._config.name}", falling back to direct: ${e}`);
            this.connectEventSocketDirect();
        }
    }

    private connectEventSocketDirect(): void {
        void this.connectEventSocketDirectAsync();
    }

    private async connectEventSocketDirectAsync(): Promise<void> {
        try {
            const wsUrl = await this.buildWebSocketUrl('/ws/v1/qd/events');
            // Disconnected while the URL (ticket) was being resolved
            if (!this._connected) return;
            // Never leave a previous socket open (reconnect while connected)
            this.closeEventSocketDirect();
            this._eventSocket = new WebSocket(wsUrl);

            this._eventSocket.onopen = () => {
                this._wsReconnectAttempts = 0;
                if (this._wsReconnectTimer) {
                    clearTimeout(this._wsReconnectTimer);
                    this._wsReconnectTimer = null;
                }
            };

            this._eventSocket.onmessage = (event) => {
                try {
                    const data = JSON.parse(event.data);
                    if (data.type === 'disconnect') {
                        this.handleServerDisconnect();
                    }
                } catch {
                    // Ignore malformed messages
                }
            };

            this._eventSocket.onclose = (event: CloseEvent) => {
                if (this.isSessionEndedClose(event)) return;
                if (this._connected) {
                    this.scheduleWsReconnect();
                }
            };

            this._eventSocket.onerror = () => {
                // onclose will fire after onerror
            };
        } catch (e) {
            this._logger?.debug(`WebSocket not available for "${this._config.name}": ${e}`);
        }
    }

    /**
     * The server closes the event socket with 4401 when the session behind it
     * ended (logout, revoke, expiry). Retrying with the same credentials cannot
     * succeed; the auth layer reconnects the server when the session changes.
     */
    private isSessionEndedClose(event: CloseEvent | undefined): boolean {
        if (event?.code !== 4401) return false;
        this.closeEventSocketDirect();
        return true;
    }

    private handleServerDisconnect(): void {
        this._connected = false;
        this._commands = [];
        this._capabilities = null;
        this.closeEventSocket();
        this.onDisconnect?.();
    }

    private closeEventSocket(): void {
        if (this._backgroundServices) {
            const serviceName = `server-events:${this._config.name}`;
            const info = this._backgroundServices.getStatus(serviceName);
            if (info && info.status === 'running') {
                this._backgroundServices.stop(serviceName).catch(() => {});
                return; // onStop calls closeEventSocketDirect()
            }
        }
        this.closeEventSocketDirect();
    }

    private closeEventSocketDirect(): void {
        if (this._wsReconnectTimer) {
            clearTimeout(this._wsReconnectTimer);
            this._wsReconnectTimer = null;
        }
        if (this._eventSocket) {
            this._eventSocket.onclose = null;
            this._eventSocket.onmessage = null;
            this._eventSocket.onerror = null;
            if (
                this._eventSocket.readyState === WebSocket.OPEN ||
                this._eventSocket.readyState === WebSocket.CONNECTING
            ) {
                this._eventSocket.close();
            }
            this._eventSocket = null;
        }
    }

    private scheduleWsReconnect(): void {
        if (this._wsReconnectAttempts >= CliServerConnection.WS_MAX_RECONNECT_ATTEMPTS) {
            // Commands go over HTTP: the health monitor decides whether the
            // server is down (a proxy may block only the socket)
            this._logger?.warn(
                `WebSocket reconnect failed after ${this._wsReconnectAttempts} attempts for "${this._config.name}". Server events are unavailable until it reconnects.`,
            );
            this._wsReconnectAttempts = 0;
            this.closeEventSocket();
            void this._health.checkNow('the event socket could not reconnect');
            return;
        }

        // Clean up the dead socket before scheduling a new connection
        this.closeEventSocketDirect();

        // A server that stopped is marked disconnected at once (rather than
        // after every retry), so statuses and `server list` are current
        if (this._wsReconnectAttempts === 0) {
            void this.answers().then((alive) => {
                if (!alive && this._connected) {
                    this._logger?.warn(
                        `Server "${this._config.name}" is not responding. Marking disconnected.`,
                    );
                    this.handleServerDisconnect();
                }
            });
        }

        const delay = Math.min(
            1000 * Math.pow(2, this._wsReconnectAttempts),
            CliServerConnection.WS_MAX_RECONNECT_DELAY_MS,
        );

        this._wsReconnectTimer = setTimeout(() => {
            this._wsReconnectAttempts++;
            this._logger?.debug(
                `WebSocket reconnect attempt ${this._wsReconnectAttempts} for "${this._config.name}"...`,
            );
            this.connectEventSocket();
        }, delay);
    }

    /**
     * A request that fails without a response (server down, network gone,
     * timeout) checks the server's health at once, so a dead server is marked
     * disconnected without waiting for the next poll.
     */
    private async withHealthCheckOnNetworkError(
        request: () => Promise<Response>,
    ): Promise<Response> {
        try {
            return await request();
        } catch (e) {
            if (this._connected) {
                void this._health.checkNow('a command failed with a network error');
            }
            throw e;
        }
    }

    private async httpFetchWithRetry(
        url: string,
        init?: RequestInit,
        retries = 1,
    ): Promise<Response> {
        try {
            return await this.httpFetch(url, init);
        } catch (e: any) {
            if (retries > 0 && e.name !== 'AbortError') {
                this._logger?.debug(
                    `Transient fetch error for "${this._config.name}", retrying in 1s: ${e.message}`,
                );
                await new Promise((r) => setTimeout(r, 1000));
                return this.httpFetchWithRetry(url, init, retries - 1);
            }
            throw e;
        }
    }

    private httpFetch(url: string, init?: RequestInit): Promise<Response> {
        const timeout = this._config.timeout ?? 30000;
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeout);
        // The caller's signal (Ctrl+C) ends the request too
        const outer = init?.signal;
        if (outer) {
            if (outer.aborted) controller.abort();
            else outer.addEventListener('abort', () => controller.abort(), { once: true });
        }

        const headers: Record<string, string> = {
            ...this.resolveAuthHeaders(),
            ...((init?.headers as Record<string, string>) ?? {}),
        };

        return fetch(url, {
            ...init,
            headers,
            signal: controller.signal,
        }).finally(() => clearTimeout(timer));
    }

    private normalizeUrl(url: string): string {
        return url.endsWith('/') ? url.slice(0, -1) : url;
    }

    private toWebSocketUrl(httpUrl: string): string {
        if (!httpUrl || httpUrl.startsWith('/')) {
            // Relative URL — derive from current location
            const protocol =
                typeof location !== 'undefined' &&
                location.protocol === 'https:'
                    ? 'wss:'
                    : 'ws:';
            const host =
                typeof location !== 'undefined' ? location.host : 'localhost';
            return `${protocol}//${host}`;
        }
        return httpUrl.replace(/^https:/, 'wss:').replace(/^http:/, 'ws:');
    }
}
