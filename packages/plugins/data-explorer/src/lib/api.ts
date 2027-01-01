import { ICliHttpClient, quoteShellWord } from '@qodalis/cli-core';
import { RawJson, serializeBody } from './raw-json';
import { DataCommandBackend, DataCommandResult, textFailureCode } from './server-command';
import {
    DataExplorerAccessResult,
    DataExplorerBrowseResult,
    DataExplorerObjectDetails,
    DataExplorerObjectsPage,
    DataExplorerPlan,
    DataExplorerRelationsResult,
    DataExplorerResult,
    DataExplorerSavedQuery,
    DataExplorerSchemaResult,
    DataExplorerSourceInfo,
} from './models/data-explorer-types';

/** What a route call needs: the CLI's HTTP client, the server and its (fresh) auth headers. */
export interface ApiEnv {
    http: Pick<ICliHttpClient, 'fetch'>;
    serverUrl: string;
    headers: Record<string, string>;
    /**
     * The server's own `data` command, when it has one. Every function below then runs that command (with `--json`,
     * which answers what the REST route answers) for the operations it covers; the REST routes are the fallback for a
     * server without it and the way a large export is downloaded as a file.
     */
    command?: DataCommandBackend;
}

/** The answer of a route; server answers never throw. */
export type ApiResult<T> =
    | { kind: 'ok'; data: T; status: number; headers: Headers; /** The answer body as the server sent it. */ raw?: string }
    | {
          kind: 'refused';
          status: number;
          statusText: string;
          error: string;
          errorCode?: string;
          /** The parsed answer body, for refusals that carry more (a write confirmation). */
          body?: any;
          /** The answer body as the server sent it. */
          raw?: string;
      }
    | { kind: 'failed'; error: string; aborted?: boolean };

const BASE = '/api/qd/data-explorer';

function url(env: ApiEnv, path: string, query?: Record<string, string | number | undefined>): string {
    let result = `${env.serverUrl}${BASE}${path}`;
    if (query) {
        const parts = Object.entries(query)
            .filter(([, v]) => v !== undefined && v !== '')
            .map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`);
        if (parts.length > 0) result += `?${parts.join('&')}`;
    }
    return result;
}

function failure(err: unknown): { kind: 'failed'; error: string; aborted?: boolean } {
    const aborted = err instanceof Error && err.name === 'AbortError';
    return {
        kind: 'failed',
        error: err instanceof Error ? err.message : String(err),
        ...(aborted ? { aborted: true } : {}),
    };
}

/** Classifies a response: ok with its body, or a refusal (HTTP error, or 200 with `success: false`). */
async function classify<T>(response: Response): Promise<ApiResult<T>> {
    const raw = await response.text().catch(() => '');
    let body: any;
    try {
        body = raw.length > 0 ? JSON.parse(raw) : null;
    } catch {
        body = null;
    }
    if (!response.ok) {
        return {
            kind: 'refused',
            status: response.status,
            statusText: response.statusText,
            error: body?.error ?? body?.detail ?? `Server error: ${response.status} ${response.statusText}`,
            errorCode: body?.errorCode,
            body,
            raw,
        };
    }
    if (body && typeof body === 'object' && body.success === false) {
        return {
            kind: 'refused',
            status: response.status,
            statusText: response.statusText,
            error: body.error ?? 'The request failed',
            errorCode: body.errorCode,
            body,
            raw,
        };
    }
    return { kind: 'ok', data: body as T, status: response.status, headers: response.headers, raw };
}

async function send<T>(
    env: ApiEnv,
    method: 'GET' | 'POST' | 'DELETE',
    target: string,
    body?: unknown,
    signal?: AbortSignal,
    verb?: 'PUT',
): Promise<ApiResult<T>> {
    try {
        const response = await env.http.fetch(target, {
            method: verb ?? method,
            headers: {
                ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
                ...env.headers,
            },
            ...(body !== undefined ? { body: serializeBody(body) } : {}),
            ...(signal ? { signal } : {}),
        });
        return await classify<T>(response);
    } catch (err) {
        return failure(err);
    }
}


// ── The server's `data` command ─────────────────────────────────────────────────────────────────────────────────

const WIRE_TYPES = new Set(['text', 'integer', 'decimal', 'number', 'boolean', 'date', 'datetime', 'null', 'json']);

/** The status a REST route answers for an error code (the command prints the body, not the status). */
function statusOf(errorCode: string | undefined, exitCode: number): number {
    switch (errorCode) {
        case 'forbidden':
            return 403;
        case 'unauthorized':
            return 401;
        case 'rate_limited':
            return 429;
        case 'not_found':
        case 'unknown_source':
        case 'unknown_object':
        case 'unknown_request':
            return 404;
        case 'version_conflict':
        case 'duplicate_request':
        case 'conflict':
            return 409;
        case 'query_too_long':
            return 413;
        case 'query_failed':
            // The database refused the statement: the route answers 200 with `success: false`, the command 1
            return 500;
        case 'usage':
        case 'invalid_argument':
        case 'invalid_parameter':
            return 400;
        default:
            return exitCode === 2 ? 400 : 500;
    }
}

/** The answer of the `data` command as the result of the route it stands for. */
function fromCommand<T>(result: DataCommandResult): ApiResult<T> {
    if (result.aborted) return { kind: 'failed', error: 'The operation was aborted', aborted: true };
    // A non-zero exit makes the engine add `Process exited with code N` to what the command wrote
    const text = result.output.replace(/(?:\r?\n)?(?:\[\w+\] )?Process exited with code -?\d+\s*$/, '').trim();
    let body: any;
    try {
        body = text.length > 0 ? JSON.parse(text) : undefined;
    } catch {
        body = undefined;
    }
    const isObject = body !== null && typeof body === 'object' && !Array.isArray(body);
    if (body !== undefined && result.exitCode === 0 && !(isObject && body.success === false)) {
        return { kind: 'ok', data: body as T, status: 200, headers: new Headers(), raw: text };
    }
    if (isObject) {
        // `success: false` is the route's own refusal (HTTP 200 with the answer); `{ error, errorCode }` an HTTP failure
        // `not_found` is the route's 404 (`saved show <name>`: not an id). Only a server that sends no codes is read by
        // its text: an error without a code that says something is unknown
        const unknown = !body.errorCode && /\b(unknown|not found|no such)\b/i.test(String(body.error ?? ''));
        const status = body.success === false ? 200 : unknown ? 404 : statusOf(body.errorCode, result.exitCode);
        return {
            kind: 'refused',
            status,
            statusText: '',
            error: body.error ?? 'The request failed',
            errorCode: body.errorCode,
            body,
            raw: text,
        };
    }
    // Text: the server's gate (`forbidden: missing permission data:query`), or a failure outside the command
    const known = textFailureCode(text);
    const line = text.split('\n').find((l) => l.trim() !== '') ?? `The command exited with code ${result.exitCode}.`;
    return {
        kind: 'refused',
        status: known?.status ?? statusOf(undefined, result.exitCode),
        statusText: '',
        error: line.trim(),
        ...(known ? { errorCode: known.errorCode } : {}),
        raw: text,
    };
}

const quote = (value: string | number): string => quoteShellWord(String(value));

/** `--name value` for each given option (a value of `undefined` or an empty text is left out). */
function flags(options: Record<string, string | number | boolean | undefined | null>): string[] {
    const out: string[] = [];
    for (const [name, value] of Object.entries(options)) {
        if (value === undefined || value === null || value === '' || value === false) continue;
        // `--name=value`: unambiguous whether or not the engine knows the option takes a value
        out.push(value === true ? `--${name}` : `--${name}=${quote(value)}`);
    }
    return out;
}

/** One `--param name[:type]=value` for a parameter as the REST body carries it. */
function paramArg(name: string, value: unknown, declared?: string): string {
    const text = value instanceof RawJson ? value.text : undefined;
    let type = declared && WIRE_TYPES.has(declared) ? declared : undefined;
    if (value === null || text === 'null') return `${name}:null`;
    if (text !== undefined) {
        // An exact JSON number, or JSON text, as written
        if (!type) type = /^-?\d/.test(text) ? 'number' : /^"/.test(text) ? 'text' : /^(true|false)$/.test(text) ? 'boolean' : 'json';
        if (type === 'text' && text.startsWith('"')) return `${name}${declared ? ':text' : ''}=${JSON.parse(text)}`;
        return `${name}:${type}=${text}`;
    }
    if (typeof value === 'boolean') return `${name}:boolean=${value}`;
    if (typeof value === 'number') return `${name}:${type ?? 'number'}=${value}`;
    if (typeof value === 'string') return type ? `${name}:${type}=${value}` : `${name}=${value}`;
    return `${name}:json=${JSON.stringify(value)}`;
}

/** `--param ...` arguments for the parameters of a request body (an object, or the text of one). */
function paramArgs(parameters: Record<string, unknown> | RawJson | undefined, types?: Record<string, string>): string[] {
    if (parameters === undefined) return [];
    const entries = Object.entries(parameters instanceof RawJson ? splitJsonMembers(parameters.text) : parameters);
    return entries.map(([name, value]) => `--param=${quote(paramArg(name, value, types?.[name]))}`);
}

/** The members of a JSON object text, each as the text it was written with (a number keeps every digit). */
function splitJsonMembers(text: string): Record<string, RawJson> {
    const out: Record<string, RawJson> = {};
    const parsed = JSON.parse(text) as Record<string, unknown>;
    let i = text.indexOf('{') + 1;
    for (const key of Object.keys(parsed)) {
        const keyText = JSON.stringify(key);
        const at = text.indexOf(keyText, i);
        let j = text.indexOf(':', at + keyText.length) + 1;
        while (/\s/.test(text[j])) j++;
        let depth = 0;
        let k = j;
        while (k < text.length) {
            const c = text[k];
            if (c === '"') {
                k++;
                while (k < text.length && text[k] !== '"') k += text[k] === '\\' ? 2 : 1;
            } else if (c === '{' || c === '[') depth++;
            else if (c === '}' || c === ']') {
                if (depth === 0) break;
                depth--;
            } else if (c === ',' && depth === 0) break;
            k++;
        }
        out[key] = new RawJson(text.slice(j, k).trim());
        i = k;
    }
    return out;
}

/** Runs one sub-command of the server's `data` command and reads its answer as the route's. */
async function viaCommand<T>(env: ApiEnv, path: string[], words: string[], signal?: AbortSignal): Promise<ApiResult<T>> {
    try {
        return fromCommand<T>(await env.command!.run(path, words, signal));
    } catch (err) {
        return failure(err);
    }
}

/** Whether the server's `data` command can do `path` (the REST route is used otherwise). */
function commandHas(env: ApiEnv, path: string[]): boolean {
    return env.command !== undefined && env.command.supports(path);
}

export function fetchSources(env: ApiEnv, signal?: AbortSignal): Promise<ApiResult<DataExplorerSourceInfo[]>> {
    if (commandHas(env, ['sources'])) return viaCommand(env, ['sources'], [], signal);
    return send(env, 'GET', url(env, '/sources'), undefined, signal);
}

export function fetchSchema(env: ApiEnv, source: string, signal?: AbortSignal): Promise<ApiResult<DataExplorerSchemaResult>> {
    if (commandHas(env, ['schema'])) return viaCommand(env, ['schema'], [quote(source)], signal);
    return send(env, 'GET', url(env, '/schema', { source }), undefined, signal);
}

export interface ExecuteBody {
    source: string;
    query: string;
    parameters?: Record<string, unknown> | RawJson;
    /** The type each typed `--param` is bound as (an exact number travels as a string). */
    parameterTypes?: Record<string, string>;
    requestId?: string;
    /** `'all'` (default) or the number of the one statement to run. */
    statement?: 'all' | number;
    confirmWrites?: boolean;
    /**
     * The token of a `confirmation_required` answer: the second call of a request that changes data sends it with the
     * identical source, text and parameters. Single use; it expires after 5 minutes.
     */
    confirmationToken?: string;
    /** Only for a server whose confirmation carries no token (an older one): `true` alone confirms. */
    confirmed?: boolean;
}

export function execute(env: ApiEnv, body: ExecuteBody, signal?: AbortSignal): Promise<ApiResult<DataExplorerResult>> {
    if (commandHas(env, ['query'])) {
        // The command always previews a write (`confirmWrites` is its behaviour); the token of its answer is `--confirm`
        const words = [
            quote(body.source),
            quote(body.query),
            ...paramArgs(body.parameters, body.parameterTypes),
            ...flags({
                statement: body.statement === undefined || body.statement === 'all' ? undefined : body.statement,
                'request-id': body.requestId,
                confirm: body.confirmationToken,
            }),
        ];
        return viaCommand(env, ['query'], words, signal);
    }
    return send(env, 'POST', url(env, '/execute'), body, signal);
}

export function listObjects(
    env: ApiEnv,
    request: { source: string; namespace?: string; q?: string; page?: number; size?: number; cursor?: string },
    signal?: AbortSignal,
): Promise<ApiResult<DataExplorerObjectsPage>> {
    if (commandHas(env, ['objects'])) {
        const words = [quote(request.source), ...flags({ search: request.q, namespace: request.namespace, page: request.page, size: request.size, cursor: request.cursor })];
        return viaCommand(env, ['objects'], words, signal);
    }
    return send(env, 'GET', url(env, '/objects', request), undefined, signal);
}

export function describeObject(
    env: ApiEnv,
    source: string,
    object: string,
    signal?: AbortSignal,
): Promise<ApiResult<DataExplorerObjectDetails>> {
    if (commandHas(env, ['describe'])) return viaCommand(env, ['describe'], [quote(source), quote(object)], signal);
    return send(env, 'GET', url(env, '/objects/describe', { source, object }), undefined, signal);
}

export function getRelations(
    env: ApiEnv,
    request: { source: string; namespace?: string; q?: string; limit?: number },
    signal?: AbortSignal,
): Promise<ApiResult<DataExplorerRelationsResult>> {
    if (commandHas(env, ['relations'])) {
        return viaCommand(env, ['relations'], [quote(request.source), ...flags({ namespace: request.namespace, search: request.q, limit: request.limit })], signal);
    }
    return send(env, 'GET', url(env, '/relations', request), undefined, signal);
}

export function getAccess(
    env: ApiEnv,
    request: { source: string; q?: string; page?: number; size?: number; refresh?: boolean },
    signal?: AbortSignal,
): Promise<ApiResult<DataExplorerAccessResult>> {
    if (commandHas(env, ['access'])) {
        const words = [quote(request.source), ...flags({ search: request.q, page: request.page, size: request.size, refresh: request.refresh === true })];
        return viaCommand(env, ['access'], words, signal);
    }
    const { refresh, ...rest } = request;
    return send(env, 'GET', url(env, '/access', { ...rest, ...(refresh ? { refresh: 'true' } : {}) }), undefined, signal);
}

export interface BrowseBody {
    source: string;
    object: string;
    page?: number;
    size?: number;
    cursor?: string;
    sort?: { field: string; descending?: boolean };
    requestId?: string;
}

export function browseObject(env: ApiEnv, body: BrowseBody, signal?: AbortSignal): Promise<ApiResult<DataExplorerBrowseResult>> {
    if (commandHas(env, ['browse'])) {
        const words = [
            quote(body.source),
            quote(body.object),
            ...flags({ sort: body.sort?.field, desc: body.sort?.descending === true, page: body.page, size: body.size, cursor: body.cursor, 'request-id': body.requestId }),
        ];
        return viaCommand(env, ['browse'], words, signal);
    }
    return send(env, 'POST', url(env, '/objects/browse'), body, signal);
}

export function countObject(
    env: ApiEnv,
    source: string,
    object: string,
    signal?: AbortSignal,
): Promise<ApiResult<{ count: number; estimated: boolean }>> {
    if (commandHas(env, ['count'])) return viaCommand(env, ['count'], [quote(source), quote(object)], signal);
    return send(env, 'POST', url(env, '/objects/count'), { source, object }, signal);
}

export function explainQuery(
    env: ApiEnv,
    body: { source: string; query: string; parameters?: Record<string, unknown> | RawJson; parameterTypes?: Record<string, string>; requestId?: string },
    signal?: AbortSignal,
): Promise<ApiResult<DataExplorerPlan>> {
    if (commandHas(env, ['explain'])) {
        const words = [quote(body.source), quote(body.query), ...paramArgs(body.parameters, body.parameterTypes), ...flags({ 'request-id': body.requestId })];
        return viaCommand(env, ['explain'], words, signal);
    }
    return send(env, 'POST', url(env, '/explain'), body, signal);
}

/** Asks the server to stop a run; the answer (204, or 404 for an unknown run) does not matter to the console. */
export async function cancelRequest(env: ApiEnv, requestId: string): Promise<void> {
    await cancelRun(env, requestId);
}

/** `POST /cancel`: ok for a 204, a refusal (404 `{ error }`) for a run the server does not know. */
export async function cancelRun(env: ApiEnv, requestId: string, signal?: AbortSignal): Promise<ApiResult<null>> {
    if (commandHas(env, ['cancel'])) {
        const result = await viaCommand<unknown>(env, ['cancel'], [quote(requestId)], signal);
        // The route answers 204 (nothing to read) or 404 `{ error }` for a run it does not know
        if (result.kind === 'ok') return { ...result, data: null, status: 204 };
        if (result.kind === 'refused' && result.status !== 403 && /no running request/i.test(result.error)) return { ...result, status: 404 };
        return result as ApiResult<null>;
    }
    try {
        const response = await env.http.fetch(url(env, '/cancel'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...env.headers },
            body: JSON.stringify({ requestId }),
            ...(signal ? { signal } : {}),
        });
        if (response.ok) {
            return { kind: 'ok', data: null, status: response.status, headers: response.headers };
        }
        return await classify<null>(response);
    } catch (err) {
        return failure(err);
    }
}

export interface ExportedFile {
    bytes: ArrayBuffer;
    contentType: string;
    /** The file name the server suggested (`Content-Disposition`). */
    fileName?: string;
    /** `X-Qd-Export-Max-Rows`: the most rows the server exports. */
    maxRows?: number;
    /** Set when the server command exported the rows (`data export`): its own `truncated`, the rows it wrote. */
    truncated?: boolean;
    rows?: number;
}

/** The most rows the server command `data export` returns as text. */
export const COMMAND_EXPORT_MAX_ROWS = 10000;

/**
 * Exports a query's rows as text with the server's `data export` command (at most {@link COMMAND_EXPORT_MAX_ROWS}
 * rows), when the server has it; else through the HTTP export route ({@link exportRows}).
 */
export async function exportRowsAsText(
    env: ApiEnv,
    body: Parameters<typeof exportRows>[1],
    signal?: AbortSignal,
): Promise<ApiResult<ExportedFile>> {
    if (!commandHas(env, ['export'])) return exportRows(env, body, signal);
    const words = [
        quote(body.source),
        ...(body.object !== undefined ? [`--object=${quote(body.object)}`] : [quote(body.query ?? '')]),
        ...paramArgs(body.parameters, body.parameterTypes),
        ...flags({ format: body.format, 'max-rows': COMMAND_EXPORT_MAX_ROWS, 'request-id': body.requestId }),
    ];
    const result = await viaCommand<{ content: string; rows: number; truncated?: boolean; maxRows?: number; format?: string }>(env, ['export'], words, signal);
    if (result.kind !== 'ok') return result as ApiResult<ExportedFile>;
    const answer = result.data;
    const mime: Record<string, string> = { csv: 'text/csv', json: 'application/json', ndjson: 'application/x-ndjson' };
    return {
        kind: 'ok',
        status: 200,
        headers: result.headers,
        data: {
            bytes: new TextEncoder().encode(String(answer.content ?? '')).buffer as ArrayBuffer,
            contentType: mime[body.format] ?? 'text/plain',
            rows: answer.rows,
            truncated: answer.truncated === true,
            ...(answer.maxRows !== undefined ? { maxRows: answer.maxRows } : {}),
        },
    };
}

/**
 * Exports a query's rows. A refusal that has no status code of its own answers 200 with a JSON body
 * `{ success: false, error, errorCode }` and no `Content-Disposition`: it is reported as a refusal and
 * nothing is returned to save.
 */
export async function exportRows(
    env: ApiEnv,
    body: {
        source: string;
        query?: string;
        object?: string;
        parameters?: Record<string, unknown> | RawJson;
        parameterTypes?: Record<string, string>;
        format: string;
        requestId?: string;
    },
    signal?: AbortSignal,
): Promise<ApiResult<ExportedFile>> {
    let response: Response;
    try {
        response = await env.http.fetch(url(env, '/export'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...env.headers },
            body: serializeBody(body),
            ...(signal ? { signal } : {}),
        });
    } catch (err) {
        return failure(err);
    }
    try {
        const disposition = response.headers.get('Content-Disposition');
        const contentType = response.headers.get('Content-Type') ?? '';
        if (!response.ok || (!disposition && /json/i.test(contentType))) {
            // Either an HTTP error, or a body that may be a refusal: a real JSON export has a
            // Content-Disposition and is an array.
            const text = await response.text();
            let parsed: any = null;
            try {
                parsed = JSON.parse(text);
            } catch {
                parsed = null;
            }
            if (!response.ok || (parsed && !Array.isArray(parsed) && parsed.success === false)) {
                return {
                    kind: 'refused',
                    status: response.status,
                    statusText: response.statusText,
                    error: parsed?.error ?? `Server error: ${response.status} ${response.statusText}`,
                    errorCode: parsed?.errorCode,
                    body: parsed,
                };
            }
            return {
                kind: 'ok',
                status: response.status,
                headers: response.headers,
                data: exportedFile(response, new TextEncoder().encode(text).buffer as ArrayBuffer, contentType, disposition),
            };
        }
        const bytes = await response.arrayBuffer();
        return {
            kind: 'ok',
            status: response.status,
            headers: response.headers,
            data: exportedFile(response, bytes, contentType, disposition),
        };
    } catch (err) {
        return failure(err);
    }
}

/**
 * The file name a Content-Disposition suggests: `filename*=UTF-8''…` (percent-encoded) before `filename=`, with any
 * directory part and control characters taken out, so a server cannot point the save outside the folder or hide text.
 */
export function downloadName(disposition: string | null): string | undefined {
    if (!disposition) return undefined;
    let name: string | undefined;
    const extended = /filename\*\s*=\s*[^']*'[^']*'([^;]+)/i.exec(disposition);
    if (extended) {
        const raw = extended[1].trim().replace(/^"|"$/g, '');
        try {
            name = decodeURIComponent(raw);
        } catch {
            name = raw;
        }
    } else {
        name = /filename\s*=\s*"?([^";]+)"?/i.exec(disposition)?.[1];
    }
    if (name === undefined) return undefined;
    const cleaned = (name.split(/[\\/]/).pop() ?? '').replace(/[\u0000-\u001f\u007f-\u009f]/g, '').trim();
    return cleaned === '' ? undefined : cleaned;
}

function exportedFile(response: Response, bytes: ArrayBuffer, contentType: string, disposition: string | null): ExportedFile {
    const max = Number(response.headers.get('X-Qd-Export-Max-Rows'));
    return {
        bytes,
        contentType,
        fileName: downloadName(disposition),
        maxRows: Number.isFinite(max) && max > 0 ? max : undefined,
    };
}

export function listSavedQueries(
    env: ApiEnv,
    request: { source?: string; q?: string; scope?: string; page?: number; size?: number },
    signal?: AbortSignal,
): Promise<ApiResult<{ items: DataExplorerSavedQuery[]; total?: number }>> {
    if (commandHas(env, ['saved', 'list'])) {
        const words = flags({ scope: request.scope ?? 'all', source: request.source, search: request.q, page: request.page, size: request.size });
        return viaCommand(env, ['saved', 'list'], words, signal);
    }
    return send(env, 'GET', url(env, '/saved-queries', { scope: 'all', ...request }), undefined, signal);
}

export function getSavedQuery(env: ApiEnv, id: string, signal?: AbortSignal): Promise<ApiResult<DataExplorerSavedQuery>> {
    if (commandHas(env, ['saved', 'show'])) return viaCommand(env, ['saved', 'show'], [quote(id)], signal);
    return send(env, 'GET', url(env, `/saved-queries/${encodeURIComponent(id)}`), undefined, signal);
}

export interface SavedQueryBody {
    name: string;
    description?: string;
    /** A source name, or null for a query of any source of `language`. */
    source: string | null;
    language?: string;
    query: string;
    parameters?: Record<string, unknown> | RawJson;
    shared: boolean;
}

export function createSavedQuery(env: ApiEnv, body: SavedQueryBody, signal?: AbortSignal): Promise<ApiResult<DataExplorerSavedQuery>> {
    if (commandHas(env, ['saved', 'create'])) {
        const words = [
            quote(body.name),
            quote(body.query),
            ...flags({ source: body.source ?? undefined, language: body.language, description: body.description, shared: body.shared === true }),
            ...paramArgs(body.parameters),
        ];
        return viaCommand(env, ['saved', 'create'], words, signal);
    }
    return send(env, 'POST', url(env, '/saved-queries'), body, signal);
}

/** `PUT /saved-queries/{id}`: replaces the query's fields; `version` is the one the caller read (409 when it moved). */
export function updateSavedQuery(
    env: ApiEnv,
    id: string,
    body: SavedQueryBody & { version: number; /** Remove the stored parameters: only the route can (the command's `--param` adds or replaces). */ clearParameters?: boolean },
    signal?: AbortSignal,
): Promise<ApiResult<DataExplorerSavedQuery>> {
    // The command has no way to clear stored default parameters: that update goes to the route
    const { clearParameters, ...wire } = body;
    body = wire as typeof body;
    if (commandHas(env, ['saved', 'update']) && !clearParameters) {
        const words = [
            quote(id),
            ...flags({ name: body.name, query: body.query, language: body.language }),
            // `--expected-version` when the server command lists it, else its older `--version`
            `--${env.command?.hasOption(['saved', 'update'], 'expected-version') ? 'expected-version' : 'version'}=${body.version}`,
            ...(body.source === null ? ['--clear-source'] : flags({ source: body.source })),
            // A description cannot be emptied with a flag that skips empty values: send it as given
            ...(body.description !== undefined ? [`--description=${quote(body.description)}`] : []),
            ...(body.shared ? ['--shared'] : ['--shared=false']),
            ...paramArgs(body.parameters),
        ];
        return viaCommand(env, ['saved', 'update'], words, signal);
    }
    return send(env, 'POST', url(env, `/saved-queries/${encodeURIComponent(id)}`), body, signal, 'PUT');
}

export async function deleteSavedQuery(env: ApiEnv, id: string, signal?: AbortSignal): Promise<ApiResult<null>> {
    if (commandHas(env, ['saved', 'delete'])) {
        const result = await viaCommand<unknown>(env, ['saved', 'delete'], [quote(id)], signal);
        return result.kind === 'ok' ? { ...result, data: null, status: 204 } : (result as ApiResult<null>);
    }
    try {
        const response = await env.http.fetch(url(env, `/saved-queries/${encodeURIComponent(id)}`), {
            method: 'DELETE',
            headers: env.headers,
            ...(signal ? { signal } : {}),
        });
        if (response.ok) {
            return { kind: 'ok', data: null, status: response.status, headers: response.headers };
        }
        return await classify<null>(response);
    } catch (err) {
        return failure(err);
    }
}
