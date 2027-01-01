import { ICliExecutionContext, ICliFileTransferService_TOKEN } from '@qodalis/cli-core';
import { CliDataExplorerCommandProcessor } from '../lib/processors/cli-data-explorer-command-processor';
import {
    DataExplorerCapabilities,
    DataExplorerLanguage,
    DataExplorerOutputFormat,
    DataExplorerSourceInfo,
} from '../lib/models/data-explorer-types';

export const SERVER = 'http://srv';

export interface FakeCall {
    method: string;
    path: string;
    query: URLSearchParams;
    body: any;
    signal?: AbortSignal | null;
}

export type FakeHandler = (call: FakeCall) => Response | Promise<Response> | undefined;

export function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
    return new Response(JSON.stringify(body), {
        status,
        headers: { 'Content-Type': 'application/json', ...headers },
    });
}

export const ALL_CAPABILITIES: DataExplorerCapabilities = {
    objects: true,
    describe: true,
    browse: 'page',
    browseSort: true,
    count: true,
    explain: true,
    cancel: 'database',
    multipleResults: true,
    parameters: true,
    export: true,
    savedQueries: true,
    manageSavedQueries: true,
};

export function makeSource(overrides: Partial<DataExplorerSourceInfo> = {}): DataExplorerSourceInfo {
    return {
        name: 'main',
        description: 'Main database',
        language: DataExplorerLanguage.Sql,
        defaultOutputFormat: DataExplorerOutputFormat.Table,
        templates: [],
        parameters: [],
        readOnly: false,
        kind: 'relational',
        terms: { object: 'table', field: 'column' },
        capabilities: { ...ALL_CAPABILITIES },
        ...overrides,
    };
}

/** A source of an older server: none of the workbench fields. */
export function makeOldSource(overrides: Partial<DataExplorerSourceInfo> = {}): DataExplorerSourceInfo {
    const source = makeSource(overrides);
    delete source.kind;
    delete source.terms;
    delete source.capabilities;
    delete source.maxRows;
    return source;
}

/** Waits for the promises the processor is chaining to settle. */
export async function settle(): Promise<void> {
    // Response bodies are read through streams, which take real time; poll in small steps.
    for (let i = 0; i < 6; i++) {
        await new Promise((resolve) => setTimeout(resolve, 10));
    }
}

/**
 * The processor driven through a fake execution context. `http.fetch` answers by method and path from
 * the handlers; an unhandled route answers 404 like a server that lacks it.
 */
export class FakeConsole {
    readonly out: string[] = [];
    /** The rows of every table drawn through the view, as the command passed the cells */
    readonly tableRows: unknown[][][] = [];
    readonly calls: FakeCall[] = [];
    readonly downloads: { name: string; blob: Blob }[] = [];
    readonly state: Record<string, unknown> = {};
    exited = false;
    readonly handlers: { method: string; path: string; handler: FakeHandler }[] = [];
    readonly processor = new CliDataExplorerCommandProcessor();
    readonly context: ICliExecutionContext;

    constructor(options: { withFileTransfer?: boolean } = {}) {
        const withFileTransfer = options.withFileTransfer ?? true;
        const out = this.out;
        const writer: any = {
            write: (t: string) => out.push(t),
            writeln: (t = '') => out.push(t),
            writeSuccess: (t: string) => out.push(t),
            writeInfo: (t: string) => out.push(t),
            writeError: (t: string) => out.push(`ERROR: ${t}`),
            writeWarning: (t: string) => out.push(t),
            wrapInColor: (t: string) => t,
            writeJson: (j: unknown) => out.push(JSON.stringify(j)),
            writeTable: (headers: string[], rows: string[][]) => {
                out.push(`TABLE ${headers.join(' | ')}`);
                for (const row of rows) out.push(`ROW ${row.join(' | ')}`);
            },
        };
        // The view of the context: the data as plain lines, like the harness's view
        const cellText = (c: any): string => (c === null || c === undefined ? '' : typeof c === 'object' ? c.text : String(c));
        const view = {
            table: async (columns: any[], rows: any[][], options?: { title?: string; footer?: string }) => {
                this.tableRows.push(rows);
                if (options?.title) out.push(options.title);
                out.push(`TABLE ${columns.map((c) => (typeof c === 'string' ? c : c.header)).join(' | ')}`);
                for (const row of rows) out.push(`ROW ${row.map(cellText).join(' | ')}`);
                if (options?.footer) out.push(options.footer);
            },
            keyValue: async (entries: any) => {
                for (const [k, v] of Array.isArray(entries) ? entries : Object.entries(entries)) out.push(`${k}: ${cellText(v)}`);
            },
            list: async (items: any[], options?: { title?: string }) => {
                if (options?.title) out.push(options.title);
                for (const item of items) out.push(`- ${cellText(item)}`);
            },
            section: async (title: string) => void out.push(title),
            hint: async (text: string) => void out.push(text),
        };
        const fileTransfer = {
            downloadToBrowser: (name: string, content: string | Blob) => {
                this.downloads.push({ name, blob: content instanceof Blob ? content : new Blob([content]) });
            },
        };
        this.context = {
            options: { servers: [{ name: 'srv', url: SERVER }] },
            services: {
                get: (token: unknown) => (withFileTransfer && token === ICliFileTransferService_TOKEN ? fileTransfer : undefined),
            },
            writer,
            view,
            terminal: { write: (t: string) => out.push(t) },
            spinner: { show: () => undefined, hide: () => undefined },
            state: {
                getState: () => ({ ...this.state }),
                updateState: (s: Record<string, unknown>) => Object.assign(this.state, s),
            },
            reader: {
                readSelect: async () => 'main',
            },
            http: {
                fetch: (url: string, init?: RequestInit) => this.fetch(url, init),
            },
            enterFullScreenMode: () => undefined,
            exitFullScreenMode: () => {
                this.exited = true;
            },
        } as unknown as ICliExecutionContext;
    }

    on(method: string, path: string, handler: FakeHandler | Response | object): this {
        const fn: FakeHandler =
            typeof handler === 'function'
                ? (handler as FakeHandler)
                : handler instanceof Response
                  ? () => handler.clone()
                  : () => json(handler);
        this.handlers.push({ method, path, handler: fn });
        return this;
    }

    /** Calls to a path (any method). */
    callsTo(path: string, method?: string): FakeCall[] {
        return this.calls.filter((c) => c.path === path && (!method || c.method === method));
    }

    private async fetch(url: string, init?: RequestInit): Promise<Response> {
        const parsed = new URL(url);
        const call: FakeCall = {
            method: init?.method ?? 'GET',
            path: parsed.pathname.replace('/api/qd/data-explorer', ''),
            query: parsed.searchParams,
            body: init?.body ? JSON.parse(String(init.body)) : undefined,
            signal: init?.signal,
        };
        this.calls.push(call);
        for (const h of this.handlers) {
            if (h.method === call.method && h.path === call.path) {
                const answer = h.handler(call);
                if (answer) return answer;
            }
        }
        return json({ error: 'Not found' }, 404);
    }

    /** Opens the console on a source of the given list (one source: no question). */
    async open(sources: DataExplorerSourceInfo[] = [makeSource()]): Promise<void> {
        this.on('GET', '/sources', sources);
        await this.processor.processCommand(
            { command: 'data', args: {} } as any,
            this.context,
        );
    }

    /** Types a line and presses Enter; resolves when the command it started is finished. */
    async type(text: string): Promise<void> {
        await this.processor.onData(text, this.context);
        await this.processor.onData('\r', this.context);
    }

    async key(data: string): Promise<void> {
        await this.processor.onData(data, this.context);
        await settle();
    }

    text(): string {
        return this.out.join('\n');
    }

    /** The output without colour codes. */
    plain(): string {
        return this.text().replace(/\x1b\[[0-9;]*[A-Za-z]/g, '');
    }

    clearOutput(): void {
        this.out.length = 0;
    }
}
