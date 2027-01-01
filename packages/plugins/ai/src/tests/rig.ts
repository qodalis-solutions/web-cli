import { CliProcessCommand, ICliExecutionContext } from '@qodalis/cli-core';
import { CliAiCommandProcessor } from '../lib/processors/cli-ai-command-processor';

/** The engine's `ProcessExitedError`. */
export class ProcessExitedError extends Error {
    constructor(readonly code: number) {
        super(`Process exited with code ${code}`);
        this.name = 'ProcessExitedError';
    }
}

export interface Req {
    method: string;
    url: string;
    path: string;
    query: URLSearchParams;
    headers: Record<string, string>;
    body: any;
}

export interface Reply {
    status?: number;
    json?: unknown;
    /** A server-sent event stream: the chunks, in order. */
    sse?: string[];
    /** Keep the stream open until the request is aborted (the server never ends a stream by itself). */
    hold?: boolean;
    /** The request fails like a network error. */
    network?: boolean;
}

export type Handler = Reply | ((req: Req) => Reply);

/** One server-sent record. */
export function sse(type: string, seq: number, data: unknown): string {
    return `event: ${type}\nid: ${seq}\ndata: ${JSON.stringify(data)}\n\n`;
}

/** A fake terminal, a fake server (the assistant API) and the processor under test. */
export class AiRig {
    readonly requests: Req[] = [];
    readonly out: string[] = [];
    readonly errors: string[] = [];
    readonly json: unknown[] = [];
    /** What the command handed to `context.process.output` (the structured result of a pipe or `run()`). */
    readonly outputs: unknown[] = [];
    readonly tables: { headers: string[]; rows: string[][] }[] = [];
    /** The calls to `context.view`, as the test harness records them. */
    readonly views: { kind: string; args: unknown[] }[] = [];
    readonly selects: { prompt: string; options: { label: string; value: string }[] }[] = [];
    readonly exits: number[] = [];
    /** Ctrl+C as the engine does it: the command's abort first, then its own `Ctrl+C` line written to the terminal. */
    ctrlC(): void {
        this.abortController.abort();
        this.out.push('Ctrl+C\r\n');
    }
    /** What readSelect answers, in order; `null` is an aborted prompt. */
    selectAnswers: (string | null)[] = [];
    /** What readText answers, in order. */
    lineAnswers: (string | null)[] = [];
    readonly abortController = new AbortController();
    servers: { name: string; url: string }[] = [{ name: 'node', url: 'http://node.test' }];
    locale = 'de';
    /** Output goes into a pipe, a file or `$(...)`: the writer says so as the engine's capturing writer does. */
    muted = false;
    /** What went straight to the terminal (as the engine's own echo does), past the writer and any capture. */
    readonly shown: string[] = [];
    readonly terminal = { cols: 100, rows: 30, writeln: (t: string) => void this.shown.push(t) };
    /** The prompts `readText` was asked with (the chat reads its lines with it). */
    readonly prompts: string[] = [];
    /** The options `readText` was asked with. */
    readonly textOptions: unknown[] = [];
    private routes = new Map<string, Handler[]>();
    readonly processor = new CliAiCommandProcessor();
    readonly context: ICliExecutionContext;

    constructor(options: { servers?: { name: string; url: string }[]; connections?: Record<string, { url: string; connected?: boolean }> } = {}) {
        if (options.servers) this.servers = options.servers;
        const connections = new Map<string, any>();
        for (const [name, c] of Object.entries(options.connections ?? {})) {
            connections.set(name, { config: { name, url: c.url }, connected: c.connected ?? true });
        }
        const text = (value: unknown) => this.out.push(String(value ?? ''));
        const rigMuted = () => this.muted;
        const fetchImpl = (url: string, init: RequestInit = {}) => this.fetch(url, init);
        this.context = {
            options: { servers: this.servers },
            services: {
                get: (token: any) => {
                    const name = typeof token === 'string' ? token : token?.name ?? token?.description ?? String(token);
                    if (/server-manager/.test(String(name)) && options.connections) {
                        return { connections, preferredServer: () => [...connections].find(([, c]) => c.connected)?.[0] ?? null };
                    }
                    return undefined;
                },
                getRequired: () => undefined,
            },
            terminal: this.terminal,
            signal: this.abortController.signal,
            translator: {
                t: (_key: string, def: string, params?: Record<string, string | number>) =>
                    def.replace(/\{(\w+)\}/g, (_m, k) => String(params?.[k] ?? `{${k}}`)),
                getLocale: () => this.locale,
            },
            writer: {
                get muted() {
                    return rigMuted();
                },
                write: text,
                writeln: text,
                writeError: (m: string) => this.errors.push(m),
                writeInfo: text,
                writeWarning: text,
                writeSuccess: text,
                writeJson: (j: unknown) => this.json.push(j),
                writeTable: (headers: string[], rows: string[][]) => this.tables.push({ headers, rows }),
                wrapInColor: (t: string) => t,
            },
            reader: {
                readSelect: async (prompt: string, options: { label: string; value: string }[]) => {
                    this.selects.push({ prompt, options });
                    return this.selectAnswers.length ? this.selectAnswers.shift()! : null;
                },
                readText: async (prompt?: string, options?: unknown) => {
                    this.textOptions.push(options);
                    this.prompts.push(String(prompt ?? ''));
                    return this.lineAnswers.length ? this.lineAnswers.shift()! : null;
                },
            },
            view: {
                table: async (...args: unknown[]) => void this.views.push({ kind: 'table', args }),
                error: async (...args: unknown[]) => void this.views.push({ kind: 'error', args }),
            },
            http: { fetch: fetchImpl },
            process: {
                // As the engine's: a non-silent exit throws, a silent one only records the code
                exit: (code: number, options?: { silent?: boolean }) => {
                    this.exits.push(code);
                    if (!options?.silent) throw new ProcessExitedError(code);
                },
                output: (data: unknown) => this.outputs.push(data),
            },
            executor: { showHelp: async () => this.out.push('HELP') },
        } as unknown as ICliExecutionContext;
        // A request after Ctrl+C goes around the command's own client (its signal is aborted)
        const around = ((url: any, init: any) => this.fetch(String(url), { ...init, signal: undefined })) as any;
        // The newest rig of the spec answers (a spec may make two)
        if (jasmine.isSpy(globalThis.fetch)) (globalThis.fetch as jasmine.Spy).and.callFake(around);
        else spyOn(globalThis, 'fetch').and.callFake(around);
    }

    on(route: string, ...replies: Handler[]): this {
        this.routes.set(route, replies);
        return this;
    }

    /** Everything written to the terminal, joined. */
    get text(): string {
        return [...this.out, ...this.errors, ...this.json.map((j) => JSON.stringify(j)), ...this.tables.map((t) => JSON.stringify(t)), ...this.views.map((v) => JSON.stringify(v))].join('\n');
    }

    called(route: string): Req[] {
        return this.requests.filter((r) => `${r.method} ${r.path}` === route);
    }

    private async fetch(url: string, init: RequestInit): Promise<Response> {
        const u = new URL(url);
        const headers: Record<string, string> = {};
        new Headers(init.headers as HeadersInit).forEach((v, k) => (headers[k.toLowerCase()] = v));
        const req: Req = {
            method: (init.method ?? 'GET').toUpperCase(),
            url,
            path: u.pathname.replace('/api/v1/qd/ai', ''),
            query: u.searchParams,
            headers,
            body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined,
        };
        this.requests.push(req);
        const key = Object.keys(Object.fromEntries(this.routes)).find((k) => {
            const [m, p] = k.split(' ');
            return m === req.method && new RegExp(`^${p.replace(/:\w+/g, '[^/]+')}$`).test(req.path);
        });
        const list = key ? this.routes.get(key)! : [];
        const handler = list.length > 1 ? list.shift()! : list[0];
        const reply: Reply = typeof handler === 'function' ? handler(req) : handler ?? { status: 404, json: { error: 'not_found', message: 'no route' } };
        if (reply.network) throw new TypeError('Failed to fetch');
        if (reply.sse) {
            const signal = init.signal as AbortSignal | undefined;
            const chunks = reply.sse;
            const stream = new ReadableStream({
                start(controller) {
                    for (const c of chunks) controller.enqueue(new TextEncoder().encode(c));
                    if (!reply.hold) controller.close();
                    signal?.addEventListener('abort', () => {
                        try {
                            controller.error(new DOMException('aborted', 'AbortError'));
                        } catch {
                            /* closed */
                        }
                    });
                },
            });
            return new Response(stream, { status: reply.status ?? 200, headers: { 'Content-Type': 'text/event-stream' } });
        }
        return new Response(reply.json === undefined ? null : JSON.stringify(reply.json), { status: reply.status ?? 200, headers: { 'Content-Type': 'application/json' } });
    }

    /** Runs `ai <path...> <value>`: `path` is the sub-command words, `value` the text after them. */
    async run(path: string[], options: { value?: string; args?: Record<string, any> } = {}): Promise<void> {
        const value = options.value ?? '';
        const command: CliProcessCommand = {
            command: 'ai',
            chainCommands: [],
            rawCommand: ['ai', ...path, value].join(' ').trim(),
            value: [...path, value].filter(Boolean).join(' '),
            // free text is one request: the engine splits words, the processor joins them again
            positionals: [...path, ...(value ? value.split(' ') : [])],
            args: options.args ?? {},
            rawArgs: {},
        };
        await this.processor.processCommand(command, this.context);
    }
}
