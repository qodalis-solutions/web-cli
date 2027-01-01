import { CliTestHarness, CliTestResult } from '@qodalis/cli-testing';
import { ICliFileSystem_TOKEN, CliMemoryFileSystem, ICliFileTransferService_TOKEN } from '@qodalis/cli-core';
import { CliDataExplorerCommandProcessor } from '../lib/processors/cli-data-explorer-command-processor';
import { DataExplorerSourceInfo } from '../lib/models/data-explorer-types';
import { FakeCall, FakeHandler, SERVER, json, makeSource } from './fake-console';

export { json, makeSource, SERVER };

/** The in-memory file system of core, with the `files` map view the specs read (current directory /home). */
export class FakeFileSystem extends CliMemoryFileSystem {
    readonly files = {
        set: (path: string, text: string): void => this.put(path, text),
        get: (path: string): string | undefined => this.snapshot()[path],
        get size(): number {
            return 0;
        },
    };

    constructor() {
        super({}, '/');
        // Directories the specs write into (a real file system needs the parent directory)
        for (const dir of ['/home', '/x']) this.put(`${dir}/.keep`, '');
        this.chdir('/home');
        const self = this;
        Object.defineProperty(this.files, 'size', {
            get: () => Object.keys(self.snapshot()).filter((p) => !p.endsWith('/.keep')).length,
        });
    }
}

/**
 * The real command engine (`CliTestHarness`: parser, executor, pipes, exit codes) with the plugin registered and the
 * network replaced by handlers that answer by method and path. Every question the plugin asks the person is recorded.
 */
export class Rig {
    readonly harness = new CliTestHarness();
    readonly calls: FakeCall[] = [];
    /** The reader methods the plugin called (a prompt). */
    readonly prompts: string[] = [];
    readonly handlers: { method: string; path: string; handler: FakeHandler }[] = [];
    readonly downloads: { name: string; size: number }[] = [];
    readonly fs = new FakeFileSystem();
    /** Whether the line is "typed at the prompt" (a person can answer). */
    interactive = false;
    /** The context of the last line run, to abort it. */
    lastContext: any;
    servers = [{ name: 'srv', url: SERVER }];
    /** Calls of `writer.writeTable`: a command that still uses it was not moved to `context.view` */
    legacyTables = 0;

    constructor(options: { sources?: DataExplorerSourceInfo[] | false; files?: boolean; transfer?: boolean } = {}) {
        const processor = new CliDataExplorerCommandProcessor();
        this.harness.registerProcessor(processor);
        const harness: any = this.harness;
        const original = harness.createContext.bind(harness);
        harness.createContext = (writer: unknown) => {
            const context = original(writer);
            context.options = { servers: this.servers };
            // A command that still draws a table with the writer is a table that was not moved to the view
            const writeTable = writer as { writeTable?: (...args: unknown[]) => void };
            writeTable.writeTable = () => {
                this.legacyTables++;
            };
            const reader = context.reader;
            context.reader = new Proxy(reader, {
                get: (target, key: string) => (...args: unknown[]) => {
                    this.prompts.push(key);
                    return target[key](...args);
                },
            });
            this.lastContext = context;
            return context;
        };
        const execute = this.harness.executor.executeCommand.bind(this.harness.executor);
        this.harness.executor.executeCommand = (command: string, context: any, o?: { interactive?: boolean }) =>
            execute(command, context, { interactive: this.interactive, ...o });
        if (options.files !== false) this.harness.registerService(ICliFileSystem_TOKEN, this.fs);
        if (options.transfer !== false) {
            this.harness.registerService(ICliFileTransferService_TOKEN, {
                downloadToBrowser: (name: string, content: Blob | string) =>
                    this.downloads.push({ name, size: content instanceof Blob ? content.size : content.length }),
            });
        }
        if (options.sources !== false) this.on('GET', '/sources', options.sources ?? [makeSource()]);
        this.originalFetch = window.fetch;
        window.fetch = ((url: any, init?: RequestInit) => this.fetch(String(url), init)) as typeof window.fetch;
    }

    private readonly originalFetch: typeof window.fetch;

    /** Puts the real `fetch` back (call it after every test). */
    dispose(): void {
        window.fetch = this.originalFetch;
    }

    on(method: string, path: string, handler: FakeHandler | Response | object | string): this {
        const fn: FakeHandler =
            typeof handler === 'function'
                ? (handler as FakeHandler)
                : handler instanceof Response
                  ? () => handler.clone()
                  : typeof handler === 'string'
                    ? () => new Response(handler, { status: 200, headers: { 'Content-Type': 'application/json' } })
                    : () => json(handler);
        this.handlers.unshift({ method, path, handler: fn });
        return this;
    }

    callsTo(path: string, method?: string): FakeCall[] {
        return this.calls.filter((c) => c.path === path && (!method || c.method === method));
    }

    private async fetch(url: string, init?: RequestInit): Promise<Response> {
        const parsed = new URL(url);
        const call: FakeCall & { rawBody?: string; headers?: Record<string, string> } = {
            method: init?.method ?? 'GET',
            path: parsed.pathname.replace('/api/qd/data-explorer', ''),
            query: parsed.searchParams,
            body: init?.body ? JSON.parse(String(init.body)) : undefined,
            signal: init?.signal,
        };
        (call as any).rawBody = init?.body ? String(init.body) : undefined;
        this.calls.push(call);
        for (const h of this.handlers) {
            if (h.method === call.method && h.path === call.path) {
                const answer = h.handler(call);
                if (answer) return answer;
            }
        }
        return json({ error: 'Not found' }, 404);
    }

    /** Runs a line through the real engine. */
    async run(line: string): Promise<CliTestResult> {
        this.legacyTables = 0;
        const before = this.harness.views.length;
        const result = await this.harness.execute(line);
        if (this.legacyTables > 0) {
            throw new Error(`"${line}" called writer.writeTable: draw tables with context.view.table`);
        }
        // The tables of the view (as headers and rows of plain text), where the specs read `tables`
        const text = (cell: any): string => (cell === null || cell === undefined ? '' : typeof cell === 'object' ? cell.text : String(cell));
        (result as any).tables = this.harness.views
            .slice(before)
            .filter((v) => v.kind === 'table')
            .map((v) => {
                const [columns, rows] = v.args as [any[], any[][]];
                return {
                    headers: columns.map((c) => (typeof c === 'string' ? c : c.header)),
                    rows: rows.map((row) => row.map(text)),
                };
            });
        return result;
    }

    /** The one JSON line a machine-mode command printed (fails the test when there is more or it is not JSON). */
    json(result: CliTestResult): any {
        const lines = result.stdout.filter((l) => l !== '');
        if (lines.length !== 1) throw new Error(`expected one JSON line, got ${JSON.stringify(result.stdout)}`);
        return JSON.parse(lines[0]);
    }
}

/** A fetch answer that waits until the request is aborted, like a slow query. */
export function hang(call: FakeCall): Promise<Response> {
    return new Promise((_resolve, reject) => {
        const abort = (): void => {
            const err = new Error('The operation was aborted');
            err.name = 'AbortError';
            reject(err);
        };
        if (call.signal?.aborted) abort();
        else call.signal?.addEventListener('abort', abort, { once: true });
    });
}

export function raw(text: string, status = 200, headers: Record<string, string> = {}): Response {
    return new Response(text, { status, headers: { 'Content-Type': 'application/json', ...headers } });
}

export async function tick(ms = 20): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, ms));
}
