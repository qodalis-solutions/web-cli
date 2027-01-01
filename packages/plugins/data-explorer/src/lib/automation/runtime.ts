import {
    CliProcessCommand,
    CliProcessorMetadata,
    CliServerConfig,
    DefaultLibraryAuthor,
    ICliCommandAuthor,
    ICliCommandChildProcessor,
    ICliCommandParameterDescriptor,
    ICliCommandProcessor,
    ICliExecutionContext,
    resolveServerHeaders,
    escapeJsonForTerminal,
    getFileSystem,
    isCliFileSystemError,
} from '@qodalis/cli-core';
import * as api from '../api';
import { DataCommandBackend, chooseServer, dataBackend } from '../server-command';
import { ApiEnv, ApiResult } from '../api';
import { DataExplorerSourceInfo } from '../models/data-explorer-types';
import { sanitize, sanitizeLine } from '../sanitize';
import { LIBRARY_VERSION } from '../version';
import { I18nText, msg } from './messages';
import { Outcome, exitCodeOf, fail, failureBody, localize, say, succeed } from './outcome';
import { OptionSpec, OptionsError, ParsedOptions, parseOptions, toDescriptors } from './options';

export type OutputMode = 'human' | 'json' | 'ndjson' | 'csv';

export const OUTPUT_CHOICES = ['json', 'ndjson', 'table', 'csv'];

/** The options every command takes. */
export const COMMON_OPTIONS: OptionSpec[] = [
    { name: 'server', kind: 'string', value: '<name|url>', description: 'The server to ask (default: the CLI\'s default server)' },
    { name: 'source', aliases: ['s'], kind: 'string', value: '<name>', description: 'The data source: the first word after the command (`data query <source> ...`, as on the server), or --source, or the one set with `data use`, or the only one' },
    { name: 'output', aliases: ['o'], kind: 'string', value: '<format>', choices: OUTPUT_CHOICES, description: 'Output: table (default, for people), json (the whole answer, only data), ndjson (one JSON value per line) or csv (rows)' },
    { name: 'json', kind: 'boolean', description: 'Shortcut for --output json: print only the answer as JSON, no colours or decoration' },
];

/** The option of the commands that print rows: `--output csv` neutralises spreadsheet formulas unless `--raw`. */
export const RAW_OPTION: OptionSpec = {
    name: 'raw',
    kind: 'boolean',
    description: 'With --output csv: write cells as they are (by default text a spreadsheet would run as a formula, starting with = + - @, gets a leading \')',
};

const REMEMBERED_SOURCES_KEY = 'defaultSources';

/** JSON text that cannot move a terminal's cursor (core's `escapeJsonForTerminal`); the same JSON. */
export const terminalSafeJson = escapeJsonForTerminal;

/** A fresh id that names a run for `cancel`. */
export function newRequestId(): string {
    const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
    if (c?.randomUUID) return c.randomUUID();
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (ch) => {
        const r = (Math.random() * 16) | 0;
        return (ch === 'x' ? r : (r & 0x3) | 0x8).toString(16);
    });
}

/** One run of a command: what it was asked, the server it talks to and the helpers every command shares. */
export class Invocation {
    private sourcesCache?: ApiResult<DataExplorerSourceInfo[]>;

    constructor(
        readonly command: CliProcessCommand,
        readonly context: ICliExecutionContext,
        readonly opts: ParsedOptions,
        readonly mode: OutputMode,
        readonly server: CliServerConfig,
    ) {}

    get serverUrl(): string {
        return this.server.url.replace(/\/+$/, '');
    }

    get signal(): AbortSignal | undefined {
        return this.context.signal;
    }

    /** True only when a person typed the line at the prompt and the output is plain text: questions may be asked. */
    get canPrompt(): boolean {
        return this.context.interactive === true && this.mode === 'human';
    }

    private backend?: DataCommandBackend | null;

    /** The server's own `data` command, when it has one (see {@link dataBackend}); else the REST routes are used. */
    get dataCommand(): DataCommandBackend | undefined {
        if (this.backend === undefined) this.backend = dataBackend(this.context, this.server) ?? null;
        return this.backend ?? undefined;
    }

    env(): ApiEnv {
        return {
            http: this.context.http,
            serverUrl: this.serverUrl,
            headers: resolveServerHeaders(this.context.services, this.server.name ?? '', this.server.headers),
            ...(this.dataCommand ? { command: this.dataCommand } : {}),
        };
    }

    /** Asks the server to stop a run when the command is aborted (Ctrl+C): a fetch that is not itself aborted. */
    private cancelEnv(): ApiEnv {
        return {
            http: { fetch: (url: string, init?: RequestInit) => globalThis.fetch(url, init) },
            serverUrl: this.serverUrl,
            headers: this.env().headers,
        };
    }

    /**
     * Runs a server call. When the command is aborted while `requestId` names it, the server is told to stop that
     * run (`POST /cancel`); the call itself ends with the abort, which the result reports as `aborted`.
     */
    async call<T>(fn: (signal: AbortSignal | undefined) => Promise<ApiResult<T>>, requestId?: string): Promise<ApiResult<T>> {
        const signal = this.signal;
        const onAbort = (): void => {
            if (requestId) void api.cancelRequest(this.cancelEnv(), requestId).catch(() => undefined);
        };
        signal?.addEventListener('abort', onAbort, { once: true });
        const showSpinner = this.mode === 'human' && this.context.interactive === true;
        if (showSpinner) this.context.spinner?.show('Working...');
        try {
            return await fn(signal);
        } finally {
            if (showSpinner) this.context.spinner?.hide();
            signal?.removeEventListener('abort', onAbort);
        }
    }

    async sources(): Promise<ApiResult<DataExplorerSourceInfo[]>> {
        if (!this.sourcesCache) this.sourcesCache = await this.call((signal) => api.fetchSources(this.env(), signal));
        return this.sourcesCache;
    }

    private rememberedSources(): Record<string, string> {
        const saved = this.context.state?.getState<Record<string, unknown>>()?.[REMEMBERED_SOURCES_KEY];
        return saved && typeof saved === 'object' ? (saved as Record<string, string>) : {};
    }

    rememberSource(name: string | undefined): void {
        const all = { ...this.rememberedSources() };
        if (name === undefined) delete all[this.serverUrl];
        else all[this.serverUrl] = name;
        this.context.state?.updateState({ [REMEMBERED_SOURCES_KEY]: all });
    }

    rememberedSource(): string | undefined {
        return this.rememberedSources()[this.serverUrl];
    }

    /**
     * The source a command runs on: `--source`, else the one `use` remembered, else the only one; with several and
     * none chosen a person is asked and a script gets `source_required`.
     */
    async resolveSource(): Promise<DataExplorerSourceInfo | Outcome> {
        const list = await this.sources();
        if (list.kind !== 'ok') return this.sourcesFailure(list);
        const sources = list.data ?? [];
        if (sources.length === 0) return fail('no_sources', msg('no_sources'));
        const available = sources.map((s) => s.name);
        const wanted = this.opts.str('source');
        if (wanted !== undefined) {
            const found = sources.find((s) => s.name === wanted) ?? sources.find((s) => s.name.toLowerCase() === wanted.toLowerCase());
            return found ?? fail('unknown_source', msg('unknown_source', { name: wanted, available: available.join(', ') }), { available });
        }
        const remembered = this.rememberedSource();
        const kept = remembered !== undefined ? sources.find((s) => s.name === remembered) : undefined;
        if (kept) return kept;
        if (sources.length === 1) return sources[0];
        if (this.canPrompt) {
            const choice = await this.context.reader.readSelect(
                this.say(msg('select_source_prompt')),
                sources.map((s) => ({
                    label: sanitizeLine(s.readOnly ? `${s.name} (read-only)` : s.name),
                    value: s.name,
                    description: sanitizeLine(s.description),
                })),
            );
            const chosen = choice ? sources.find((s) => s.name === choice) : undefined;
            return chosen ?? fail('cancelled', msg('no_source_chosen'));
        }
        return fail('source_required', msg('source_required', { count: sources.length, available: available.join(', ') }), { available });
    }

    /**
     * The failure of the sources call. A server that has no data explorer route at all (no `data` command either) is
     * told plainly: the plugin is not installed on it.
     */
    sourcesFailure(list: ApiResult<unknown>): Outcome {
        if (list.kind === 'refused' && list.status === 404 && !list.errorCode) {
            return fail('not_installed', msg('not_installed', { server: this.server.name ?? this.server.url }));
        }
        return this.failureOf(list, { what: 'the data sources', route: true });
    }

    /**
     * The server command's form is `<command> <source> <rest...>`. Decides, the same way for every such command,
     * whether the first positional is the source:
     * 1. `--source <name>` given: it is the source and every positional is the rest;
     * 2. else the first positional is the name of a source of this server (the list is read from the server for this
     *    command): it is the source and is taken off the positionals;
     * 3. else all positionals are the rest, and the source is the one `data use` remembered, the only one, or (a
     *    person at the prompt) the one picked; otherwise `source_required` (usage error, exit status 2) naming them.
     * The source is then in `--source`, where the commands read it. A word that is both an object (or a filter) and a
     * source name is read as the source: write `--source` to use it as the rest.
     */
    async takeSourcePositional(): Promise<Outcome | undefined> {
        const words = this.opts.positionals;
        if (this.opts.str('source') !== undefined || words.length === 0) return undefined;
        const list = await this.sources();
        if (list.kind !== 'ok') return this.sourcesFailure(list);
        const first = words[0];
        const sources = list.data ?? [];
        const found = sources.find((s) => s.name === first) ?? sources.find((s) => s.name.toLowerCase() === first.toLowerCase());
        if (found) {
            this.opts.strings.set('source', found.name);
            words.shift();
        }
        return undefined;
    }

    /** The failure to report when the source cannot do what the command needs (null when it can). */
    require(source: DataExplorerSourceInfo, capability: keyof NonNullable<DataExplorerSourceInfo['capabilities']>, what: string): Outcome | null {
        const caps = source.capabilities;
        if (!caps) return fail('not_supported', msg('not_supported_server', { what }));
        const value = caps[capability];
        if (value === undefined || value === false || value === null) {
            return fail('not_supported', msg('not_supported_source', { what, source: source.name }));
        }
        return null;
    }

    /** Rows in json, ndjson or csv are an export: refused on a source that does not allow exports. */
    exportGuard(source: DataExplorerSourceInfo): Outcome | null {
        if (this.mode !== 'human' && source.canExport === false) {
            return fail('forbidden', msg('export_forbidden_results', { source: source.name }));
        }
        return null;
    }

    /**
     * A failed server call as an outcome. `route` says a 404 without an error code means the server lacks the route
     * (an older server); otherwise it means the record the command named does not exist.
     */
    failureOf(result: ApiResult<unknown>, how: { what: string; route?: boolean; notFound?: string; source?: DataExplorerSourceInfo }): Outcome {
        if (result.kind === 'failed') {
            return result.aborted ? fail('cancelled', msg('cancelled')) : fail('connection_failed', msg('connection_failed', { error: result.error ?? '' }));
        }
        if (result.kind === 'ok') return succeed(result.data);
        const body = result.body as Record<string, unknown> | null;
        let code = result.errorCode;
        let message = result.error;
        if (!code) {
            switch (result.status) {
                case 401:
                    code = 'unauthorized';
                    break;
                case 403:
                    code = 'forbidden';
                    break;
                case 404:
                    if (how.route || (how.source && !how.source.capabilities)) {
                        code = 'not_supported';
                        message = `${how.what} is not supported by this server (it is older than this plugin).`;
                    } else {
                        code = 'not_found';
                        message = how.notFound ?? message;
                    }
                    break;
                case 409:
                    code = 'conflict';
                    break;
                case 413:
                    code = 'query_too_long';
                    break;
                case 429:
                    code = 'rate_limited';
                    break;
                case 400:
                    code = 'bad_request';
                    break;
                default:
                    code = result.status >= 500 ? 'server_error' : 'failed';
            }
        }
        const extra: Record<string, unknown> = {};
        if (body && typeof body === 'object') {
            if (body['confirmation'] !== undefined) extra['confirmation'] = body['confirmation'];
            if (body['current'] !== undefined) extra['current'] = body['current'];
        }
        // A 200 answer with `success: false` is the server's own refusal: it is printed as it came
        const own = body && typeof body === 'object' && body['success'] === false && result.status === 200;
        return {
            ok: false,
            errorCode: code,
            error: message,
            ...(Object.keys(extra).length > 0 ? { extra } : {}),
            ...(own ? { data: body, raw: result.raw } : {}),
        };
    }

    /** A text file from the CLI's virtual file system (core's `ICliFileSystem`, provided by the files plugin). */
    async readFile(path: string): Promise<string | Outcome> {
        const fs = getFileSystem(this.context);
        if (!fs) return fail('files_unavailable', msg('files_read_unavailable'));
        try {
            return await fs.readText(path);
        } catch (err) {
            if (isCliFileSystemError(err, 'not_found')) return fail('file_not_found', msg('file_not_found', { path }));
            return fail('file_not_found', msg('file_unreadable', { path }));
        }
    }

    async writeFile(path: string, content: string): Promise<Outcome | null> {
        const fs = getFileSystem(this.context);
        if (!fs) return fail('files_unavailable', msg('files_write_unavailable'));
        try {
            await fs.writeText(path, content);
            await fs.flush?.();
        } catch (err) {
            return fail('file_error', msg('file_write_failed', { path, error: err instanceof Error ? err.message : String(err) }));
        }
        return null;
    }

    /**
     * The query text: the words after the command (several are joined by a space), else `--file`, else the text
     * piped in. `skip` words at the front belong to the command (`saved save <name> ...`).
     */
    async queryText(skip = 0): Promise<string | Outcome | undefined> {
        const words = this.opts.positionals.slice(skip);
        const file = this.opts.str('file');
        if (words.length > 0 && file !== undefined) {
            return fail('usage', msg('text_or_file'));
        }
        if (words.length > 0) return words.join(' ');
        if (file !== undefined) return await this.readFile(file);
        const piped = this.command.data as unknown;
        if (typeof piped === 'string' && piped.trim() !== '') return piped;
        if (piped && typeof piped === 'object' && typeof (piped as { query?: unknown }).query === 'string') {
            return (piped as { query: string }).query;
        }
        return undefined;
    }

    /** A sentence of this plugin in the current language (see `messages.ts`). */
    say(text: I18nText): string {
        return say(this.context.translator, text);
    }

    async askYesNo(question: string): Promise<boolean> {
        const answer = await this.context.reader.readConfirm(question, false);
        return answer === true;
    }
}

/** An outcome is not a source: sources always have a `name` and no `ok`. */
export function isOutcome(value: unknown): value is Outcome {
    return typeof value === 'object' && value !== null && typeof (value as Outcome).ok === 'boolean';
}

export interface CommandSpec {
    /** The command words: `['data', 'saved', 'run']`. */
    path: string[];
    aliases?: string[];
    description: string;
    options: OptionSpec[];
    /** The server command's form `<source> <rest...>`: the first word may be the source (see `takeSourcePositional`). */
    sourceFirst?: boolean;
    /** Prints rows, so `--output csv` is meaningful. */
    rows?: boolean;
    /** The command is a group: sub-commands, and it runs itself when none is named. */
    children?: ICliCommandChildProcessor[];
    /** Examples for help. */
    examples?: string[];
    run(inv: Invocation): Promise<Outcome>;
}

function modeOf(opts: ParsedOptions): OutputMode {
    const output = opts.str('output')?.toLowerCase();
    const json = opts.bool('json');
    if (output !== undefined && !OUTPUT_CHOICES.includes(output)) {
        throw new OptionsError(`--output must be one of ${OUTPUT_CHOICES.join(', ')}.`);
    }
    if (json && output !== undefined && output !== 'json') {
        throw new OptionsError(`--json and --output ${output} contradict each other.`);
    }
    if (json || output === 'json') return 'json';
    if (output === 'ndjson') return 'ndjson';
    if (output === 'csv') return 'csv';
    return 'human';
}

/** Whether the line asks for machine output, read leniently (for the report of an error in the options). */
function looksMachine(raw: string): OutputMode {
    if (/(^|\s)--json(\s|=|$)|(^|\s)(--output|-o)[ =]\s*json\b/.test(raw)) return 'json';
    if (/(^|\s)(--output|-o)[ =]\s*ndjson\b/.test(raw)) return 'ndjson';
    return 'human';
}

class AutomationProcessor implements ICliCommandChildProcessor {
    command: string;
    aliases?: string[];
    description: string;
    author: ICliCommandAuthor = DefaultLibraryAuthor;
    version = LIBRARY_VERSION;
    processors?: ICliCommandChildProcessor[];
    parameters: ICliCommandParameterDescriptor[];
    metadata: CliProcessorMetadata = { module: 'server', requireServer: true, extendsServerCommand: true };
    /** Lets `--name value` (space form) reach the engine's argument reader. */
    acceptsRawInput = true;
    supportsJsonOutput = true;
    examples?: string[];
    parent?: ICliCommandProcessor;
    private readonly specOptions: OptionSpec[];

    constructor(private readonly spec: CommandSpec) {
        this.command = spec.path[spec.path.length - 1];
        this.aliases = spec.aliases;
        this.description = spec.description;
        this.processors = spec.children;
        this.examples = spec.examples;
        this.specOptions = [...COMMON_OPTIONS, ...spec.options];
        this.parameters = toDescriptors(this.specOptions);
    }

    async processCommand(command: CliProcessCommand, context: ICliExecutionContext): Promise<void> {
        let mode: OutputMode = looksMachine(command.rawCommand);
        let inv: Invocation | undefined;
        let outcome: Outcome;
        try {
            // The global parameters the host registered (beyond help, version and context) are not unknown options
            const globals = (context.executor?.getGlobalParameters?.() ?? []).flatMap((p) => [p.name, ...(p.aliases ?? [])]);
            const opts = parseOptions(command, this.specOptions, globals);
            mode = modeOf(opts);
            const server = resolveServer(opts, context);
            if (isOutcome(server)) {
                outcome = server;
            } else if (mode === 'csv' && !this.spec.rows) {
                outcome = fail('usage', msg('csv_rows_only'));
            } else {
                inv = new Invocation(command, context, opts, mode, server);
                const bad = this.spec.sourceFirst ? await inv.takeSourcePositional() : undefined;
                outcome = bad ?? (await this.spec.run(inv));
            }
        } catch (err) {
            outcome =
                err instanceof OptionsError
                    ? fail('usage', err.message)
                    : fail('error', err instanceof Error ? err.message : String(err));
        }
        await emit(context, mode, outcome);
    }
}

export function defineCommand(spec: CommandSpec): ICliCommandChildProcessor {
    return new AutomationProcessor(spec);
}

function resolveServer(opts: ParsedOptions, context: ICliExecutionContext): CliServerConfig | Outcome {
    const servers = context.options?.servers ?? [];
    const wanted = opts.str('server');
    if (wanted !== undefined) {
        if (wanted.startsWith('http://') || wanted.startsWith('https://')) return { name: 'custom', url: wanted };
        const match = servers.find((s) => s.name.toLowerCase() === wanted.toLowerCase());
        return match ?? fail('unknown_server', msg('unknown_server', { name: wanted, available: servers.map((s) => s.name).join(', ') || 'none' }));
    }
    if (servers.length === 0) return fail('no_server', msg('no_servers'));
    return chooseServer(context, servers);
}

/** Writes an outcome in the mode asked for, and ends the command with the matching exit status. */
export async function emit(context: ICliExecutionContext, mode: OutputMode, result: Outcome): Promise<void> {
    const writer = context.writer;
    // The failure sentence in the current language (`errorCode` stays the stable identifier)
    const outcome = localize(result, context.translator);
    if (outcome.ok) {
        context.process.output(outcome.data);
        switch (mode) {
            case 'json':
                writer.writeln(terminalSafeJson(oneLine(outcome.raw) ?? JSON.stringify(outcome.data)));
                break;
            case 'ndjson':
                for (const line of linesOf(outcome)) writer.writeln(terminalSafeJson(JSON.stringify(line)));
                break;
            case 'csv':
                writer.writeln(outcome.csv ? outcome.csv() : '');
                break;
            default:
                await outcome.human?.();
        }
        return;
    }
    const body = failureBody(outcome);
    context.process.output(body);
    if (mode === 'human') {
        await outcome.human?.();
        writeFailure(context, outcome);
    } else {
        writer.writeln(terminalSafeJson(outcome.data && oneLine(outcome.raw) ? oneLine(outcome.raw)! : JSON.stringify(body)));
    }
    context.process.exit(exitCodeOf(outcome), { silent: true });
}

/** The server's text when it is one line (JSON mode prints exactly one line), else undefined: the caller serialises. */
function oneLine(raw: string | undefined): string | undefined {
    return raw !== undefined && !/[\r\n]/.test(raw) ? raw : undefined;
}

function linesOf(outcome: Outcome): unknown[] {
    if (outcome.lines) return outcome.lines();
    const data = outcome.data as { items?: unknown } | unknown[] | undefined;
    if (Array.isArray(data)) return data;
    if (data && typeof data === 'object' && Array.isArray((data as { items?: unknown }).items)) {
        return (data as { items: unknown[] }).items;
    }
    return [data];
}

/** The refusal in words for a person, by error code. */
export function writeFailure(context: ICliExecutionContext, outcome: Outcome): void {
    const writer = context.writer;
    const t = context.translator;
    const code = outcome.errorCode;
    const error = sanitizeLine(outcome.error ?? 'The command failed');
    switch (code) {
        case 'confirmation_required': {
            const details = outcome.extra?.['confirmation'] as { clientSide?: boolean; statements?: { statement: string; kind: string; object?: string; estimatedRows?: number }[] } | undefined;
            // A server that does not preview writes: this plugin stopped the query (its own sentence says so)
            writer.writeError(details?.clientSide ? error : say(t, msg('confirmation_needed')));
            const statements = details?.statements ?? [];
            for (const st of statements) {
                const about = st.estimatedRows !== undefined && st.estimatedRows !== null ? say(t, msg('estimated_rows', { rows: st.estimatedRows })) : '';
                const target = st.object ? ` ${sanitizeLine(st.object)}` : '';
                writer.writeln(`  ${sanitizeLine(String(st.kind).toUpperCase())}${target}: ${sanitizeLine(String(st.statement).split('\n')[0])}${about}`);
            }
            return;
        }
        case 'invalid_parameter':
            writer.writeError(error);
            return;
        case 'read_only':
            writer.writeError(say(t, msg('source_read_only', { error })));
            return;
        case 'forbidden':
            writer.writeError(error.startsWith('forbidden') || error.startsWith('Not allowed') ? error : say(t, msg('not_allowed', { error })));
            return;
        case 'unauthorized':
            writer.writeError(say(t, msg('not_signed_in', { error })));
            return;
        case 'rate_limited':
            writer.writeError(say(t, msg('rate_limited', { error })));
            return;
        case 'timeout':
            writer.writeError(say(t, msg('query_timeout', { error })));
            return;
        case 'cancelled':
            writer.writeError(error);
            return;
        case 'masked_column':
        case 'object_not_allowed':
            writer.writeError(error);
            writer.writeInfo(say(t, msg('restricted_hint')));
            return;
        case 'missing_parameter':
            writer.writeError(say(t, msg('missing_parameter', { error })));
            return;
        case 'version_conflict': {
            writer.writeError(say(t, msg('version_conflict')));
            return;
        }
        case 'single_statement':
            writer.writeError(say(t, msg('single_statement', { error })));
            return;
        case 'query_too_long':
        case 'duplicate_request':
        case 'unknown_object':
        case 'unknown_source':
        case 'not_supported':
        case 'not_found':
            writer.writeError(error);
            return;
        default:
            writer.writeError(sanitize(error));
    }
}
