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
    /** What reached the terminal as bytes (`terminal.write`, and `writeln` with its line end), for a screen model */
    readonly raw: string[] = [];
    /** Questions the console asked the reader, and the answers queued for them (null answers: the person aborted) */
    readonly selects: { prompt: string; options: any[] }[] = [];
    selectAnswers: (string | null | undefined)[] = [];
    readonly forms: { title: string; fields: any[]; options?: unknown }[] = [];
    formAnswers: (Record<string, unknown> | null)[] = [];
    readonly searches: { prompt: string; options: any[]; source: (q: string, s: AbortSignal) => any }[] = [];
    searchAnswers: (string | null)[] = [];
    /** The rows of every table drawn through the view, as the command passed the cells */
    readonly tableRows: unknown[][][] = [];
    /** The columns of every table drawn through the view, as the command passed them */
    readonly tableColumns: any[][] = [];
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
        const emit = (t: string): void => {
            out.push(t);
            this.raw.push(`${t}\r\n`);
        };
        const writer: any = {
            write: (t: string) => (out.push(t), this.raw.push(t)),
            writeln: (t = '') => (out.push(t), this.raw.push(`${t}\r\n`)),
            writeSuccess: (t: string) => emit(t),
            writeInfo: (t: string) => emit(t),
            writeError: (t: string) => emit(`ERROR: ${t}`),
            writeWarning: (t: string) => emit(t),
            wrapInColor: (t: string) => t,
            writeJson: (j: unknown) => emit(JSON.stringify(j)),
            writeTable: (headers: string[], rows: string[][]) => {
                emit(`TABLE ${headers.join(' | ')}`);
                for (const row of rows) emit(`ROW ${row.join(' | ')}`);
            },
        };
        // The view of the context: the data as plain lines, like the harness's view
        const cellText = (c: any): string => (c === null || c === undefined ? '' : typeof c === 'object' ? c.text : String(c));
        const view = {
            table: async (columns: any[], rows: any[][], options?: { title?: string; footer?: string }) => {
                this.tableRows.push(rows);
                this.tableColumns.push(columns);
                if (options?.title) emit(options.title);
                emit(`TABLE ${columns.map((c) => (typeof c === 'string' ? c : c.header)).join(' | ')}`);
                for (const row of rows) emit(`ROW ${row.map(cellText).join(' | ')}`);
                if (options?.footer) emit(options.footer);
            },
            keyValue: async (entries: any) => {
                for (const [k, v] of Array.isArray(entries) ? entries : Object.entries(entries)) emit(`${k}: ${cellText(v)}`);
            },
            list: async (items: any[], options?: { title?: string }) => {
                if (options?.title) emit(options.title);
                for (const item of items) emit(`- ${cellText(item)}`);
            },
            section: async (title: string) => void emit(title),
            hint: async (text: string) => void emit(text),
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
            terminal: { write: (t: string) => (out.push(t), this.raw.push(t)), cols: 80 },
            spinner: { show: () => undefined, hide: () => undefined },
            state: {
                getState: () => ({ ...this.state }),
                updateState: (s: Record<string, unknown>) => Object.assign(this.state, s),
            },
            reader: {
                readSelect: async (prompt: string, options: any[]) => {
                    this.selects.push({ prompt, options });
                    return this.selectAnswers.length > 0 ? this.selectAnswers.shift() : 'main';
                },
                readForm: async (title: string, fields: any[], options?: unknown) => {
                    this.forms.push({ title, fields, options });
                    return this.formAnswers.length > 0 ? this.formAnswers.shift() : null;
                },
                readSearch: async (prompt: string, source: (q: string, s: AbortSignal) => any, options?: unknown) => {
                    const found = await source('', new AbortController().signal);
                    this.searches.push({ prompt, options: found, source });
                    return this.searchAnswers.length > 0 ? this.searchAnswers.shift() : null;
                },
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
