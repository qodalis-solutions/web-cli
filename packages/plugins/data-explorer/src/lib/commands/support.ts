import { ICliExecutionContext } from '@qodalis/cli-core';
import { ApiEnv, ApiResult } from '../api';
import {
    DataExplorerCapabilities,
    DataExplorerLanguage,
    DataExplorerOutputFormat,
    DataExplorerResultSet,
    DataExplorerSourceInfo,
} from '../models/data-explorer-types';
import { sanitizeLine } from '../sanitize';

/** What a command of the console can use of the console itself. */
export interface ConsoleHost {
    readonly context: ICliExecutionContext;
    readonly source: DataExplorerSourceInfo;
    readonly outputFormat: DataExplorerOutputFormat;
    /** The last query run in this session (null before the first). */
    readonly lastQuery: string | null;
    /** Route-call environment with fresh auth headers. */
    env(): ApiEnv;
    /**
     * Runs a server call that Ctrl+C can cancel: shows the spinner, hands the call an abort signal and a
     * request id, and returns undefined (after printing the cancel line) when the user cancelled.
     */
    call<T>(label: string, fn: (run: { signal: AbortSignal; requestId: string }) => Promise<T>): Promise<T | undefined>;
    /** The next key the user presses (paging mode, questions). */
    readKey(): Promise<string>;
    /** Asks a yes/no question, default no. */
    confirm(question: string): Promise<boolean>;
    /** Puts text into the prompt without running it. */
    prefill(text: string): void;
    /** Runs a query as if it had been typed (with the values of its parameters, when it has any). */
    runQuery(query: string, parameters?: Record<string, unknown>): Promise<void>;
    /** Writes one result set in the current output format. */
    writeResultSet(set: DataExplorerResultSet): Promise<void>;
}

export interface ResolvedTerms {
    object: string;
    objects: string;
    field: string;
    fields: string;
}

const PLURALS: Record<string, string> = {
    index: 'indices',
    key: 'keys',
    collection: 'collections',
    table: 'tables',
    object: 'objects',
    column: 'columns',
    field: 'fields',
};

function plural(word: string): string {
    return PLURALS[word] ?? `${word}s`;
}

/** The source's nouns; older servers send none, so they come from the language. */
export function termsOf(source: Pick<DataExplorerSourceInfo, 'terms' | 'language'>): ResolvedTerms {
    let object: string;
    let field: string;
    if (source.terms) {
        object = source.terms.object;
        field = source.terms.field;
    } else {
        switch (source.language) {
            case DataExplorerLanguage.Sql:
                object = 'table';
                field = 'column';
                break;
            case DataExplorerLanguage.Json:
                object = 'collection';
                field = 'field';
                break;
            case DataExplorerLanguage.Redis:
                object = 'key';
                field = 'field';
                break;
            case DataExplorerLanguage.Elasticsearch:
                object = 'index';
                field = 'field';
                break;
            default:
                object = 'object';
                field = 'field';
        }
    }
    object = sanitizeLine(object);
    field = sanitizeLine(field);
    return { object, objects: plural(object), field, fields: plural(field) };
}

/** What a count is a count of, by the kind of object. */
export function countNoun(terms: ResolvedTerms): string {
    switch (terms.object) {
        case 'table':
            return 'rows';
        case 'collection':
        case 'index':
            return 'documents';
        default:
            return 'items';
    }
}

export type CapabilityName = keyof DataExplorerCapabilities;

/** Whether the source can do what a command needs. Without `capabilities` (an older server) nothing new can. */
export function isSupported(source: Pick<DataExplorerSourceInfo, 'capabilities'>, name: CapabilityName): boolean {
    const value = source.capabilities?.[name];
    return value !== undefined && value !== false && value !== null;
}

/** Prints the one "not supported" line and returns false when the source cannot do it. */
export function requireCapability(host: ConsoleHost, name: CapabilityName, command: string): boolean {
    if (isSupported(host.source, name)) return true;
    writeUnsupported(host, command);
    return false;
}

export function writeUnsupported(host: ConsoleHost, command: string): void {
    host.context.writer.writeInfo(
        host.source.capabilities
            ? `${command} is not supported by this source.`
            : `${command} is not supported by this server (it is older than this plugin).`,
    );
}

/** Prints why a route call did not succeed; a 404 without an error code is a route the server lacks. */
export function reportFailure(host: ConsoleHost, result: ApiResult<unknown>, command: string): void {
    const writer = host.context.writer;
    switch (result.kind) {
        case 'refused':
            if (result.status === 404 && !result.errorCode) {
                writeUnsupported(host, command);
            } else if (result.errorCode === 'not_supported') {
                writeUnsupported(host, command);
            } else {
                writer.writeError(sanitizeLine(result.error));
            }
            break;
        case 'failed':
            if (!result.aborted) writer.writeError(`Request failed: ${sanitizeLine(result.error)}`);
            break;
        default:
            break;
    }
}

/**
 * Splits a command's arguments into words; single or double quotes keep words together
 * (`"order items" sort name desc`).
 */
export function tokenize(arg: string): string[] {
    const tokens: string[] = [];
    const pattern = /"([^"]*)"|'([^']*)'|(\S+)/g;
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(arg)) !== null) {
        tokens.push(match[1] ?? match[2] ?? match[3]);
    }
    return tokens;
}

/** An object or saved-query name from the rest of the line: quoted or not, spaces allowed. */
export function nameOf(arg: string): string {
    const trimmed = arg.trim();
    const quoted = /^(["'])(.*)\1$/.exec(trimmed);
    return quoted ? quoted[2] : trimmed;
}

/** `1204` as `1,204`. */
export function formatCount(n: number): string {
    return Number(n).toLocaleString('en-US');
}

/** The first line of a statement, cut. */
export function firstLine(statement: string, max = 80): string {
    const line = sanitizeLine(statement.split('\n').find((l) => l.trim().length > 0) ?? '').trim();
    return line.length > max ? line.slice(0, max - 3) + '...' : line;
}

export function dim(text: string): string {
    return `\x1b[2m${text}\x1b[0m`;
}
