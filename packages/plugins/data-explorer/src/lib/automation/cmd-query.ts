import { ICliFileTransferService, ICliFileTransferService_TOKEN } from '@qodalis/cli-core';
import { RawJson } from '../raw-json';
import * as api from '../api';
import { DataExplorerPlan, DataExplorerResult, DataExplorerResultSet, DataExplorerSourceInfo } from '../models/data-explorer-types';
import { formatPlan } from '../formatters/plan-formatter';
import { sanitize, sanitizeLine } from '../sanitize';
import { countRecords, safeFileName } from '../commands/export';
import { firstLine } from '../commands/support';
import { Outcome, fail, succeed } from './outcome';
import { msg } from './messages';
import { Invocation, RAW_OPTION, defineCommand, isOutcome, newRequestId, terminalSafeJson } from './runtime';
import { OptionSpec } from './options';
import { readParameterTypes, readParameters } from './params';
import { classifyQuery, isBlankSql } from './write-guard';
import { count, csvOfSet, rowObjects, setsOf, writeRun } from './render';

/** The options of every command that sends query text. */
export const QUERY_TEXT_OPTIONS: OptionSpec[] = [
    { name: 'file', aliases: ['f'], kind: 'string', value: '<path>', description: 'Read the query from a file of the CLI\'s virtual file system (files plugin); the text can also be piped in' },
    { name: 'param', aliases: ['p'], kind: 'list', value: '<name[:type]=value>', description: 'A query parameter; types text (default), number, integer, decimal, bool, date, datetime, null, json: --param id:number=5 --param on:bool=true --param x:null --param ids:json=[1,2]. A number a double cannot hold (--param id:integer=9007199254740993) is sent exactly, as text' },
    { name: 'params', kind: 'string', value: '<json>', description: 'Query parameters as a JSON object, for example \'{"id":5}\' (--param wins for the same name)' },
    { name: 'request-id', kind: 'string', value: '<id>', description: 'Name the run so `data cancel <id>` can stop it' },
];

const RUN_OPTIONS: OptionSpec[] = [
    ...QUERY_TEXT_OPTIONS,
    { name: 'statement', kind: 'string', value: 'all|<n>', description: 'Run all statements (default) or only the n-th (from 0)' },
    { name: 'yes', aliases: ['y'], kind: 'boolean', description: 'Confirm the writes of the query (a script without --yes stops with confirmation_required)' },
    { name: 'max-rows', kind: 'string', value: '<n>', description: 'Keep at most n rows of each result set in the answer (applied here, after the server answered; truncated becomes true)' },
    RAW_OPTION,
];

/** The statement option: `all` or a whole number. */
function statementOf(inv: Invocation): 'all' | number | undefined | Outcome {
    const text = inv.opts.str('statement');
    if (text === undefined) return undefined;
    if (text === 'all') return 'all';
    if (/^\d+$/.test(text)) return Number(text);
    return fail('usage', msg('statement_invalid'));
}

/** Keeps `limit` rows of each set; a cut set says `truncated`. Everything else stays as the server sent it. */
function limitRows(answer: DataExplorerResult, limit: number): DataExplorerResult {
    const cut = (set: DataExplorerResultSet): DataExplorerResultSet =>
        set.rows.length > limit ? { ...set, rows: set.rows.slice(0, limit) as DataExplorerResultSet['rows'], truncated: true } : set;
    const first = cut(answer);
    return {
        ...answer,
        rows: first.rows,
        truncated: first.truncated,
        ...(answer.results ? { results: answer.results.map(cut) } : {}),
    };
}

/** An outcome whose answer carries rows: the table, the NDJSON lines and the CSV text all come from the sets. */
function rowsOutcome(inv: Invocation, answer: DataExplorerResult, raw: string | undefined): Outcome {
    const sets = setsOf(answer);
    if (inv.mode === 'ndjson' && sets.length > 1) {
        return fail('usage', msg('result_sets', { count: sets.length }));
    }
    const writer = inv.context.writer;
    return succeed(answer, {
        raw,
        human: () => writeRun(inv.context, answer),
        lines: () => rowObjects(sets[0]),
        csv: () => sets.map((set) => csvOfSet(set, inv.opts.bool('raw') === true)).join('\n\n'),
    });
}

/** What the server (or this plugin, for an older one) says a request that changes data would do. */
function confirmationDetails(result: { body?: unknown }): NonNullable<DataExplorerResult['confirmation']> | undefined {
    return (result.body as Partial<DataExplorerResult> | null | undefined)?.confirmation;
}

function writeStatements(inv: Invocation, statements: NonNullable<DataExplorerResult['confirmation']>['statements']): void {
    const writer = inv.context.writer;
    for (const st of statements) {
        const about = st.estimatedRows !== undefined && st.estimatedRows !== null ? ` (about ${count(st.estimatedRows)} ${st.estimatedRows === 1 ? 'row' : 'rows'})` : '';
        const target = st.object ? ` ${sanitizeLine(st.object)}` : '';
        writer.writeln(`  ${sanitizeLine(String(st.kind).toUpperCase())}${target}: ${firstLine(st.statement)}${about}`);
    }
}

/**
 * A server that does not preview writes (it ignores `confirmWrites`, so a DELETE runs at once): the source carries no
 * `capabilities`, the marker of a server older than the workbench contract. The person is protected here, before
 * anything is sent. Returns the failure to report, or undefined when the query may be sent.
 */
async function guardOlderServer(inv: Invocation, source: DataExplorerSourceInfo, query: string, yes: boolean): Promise<Outcome | undefined> {
    if (source.readOnly === true || source.capabilities) return undefined;
    if (classifyQuery(query, source.language) === 'read' || yes) return undefined;
    if (!inv.canPrompt) {
        const statements = [{ statement: query, kind: 'write' }];
        return fail('confirmation_required', msg('older_server_writes'), { confirmation: { statements, clientSide: true } });
    }
    const writer = inv.context.writer;
    writer.writeln(inv.say(msg('older_server_preview')));
    writeStatements(inv, [{ statement: query, kind: 'write' }]);
    return (await inv.askYesNo(inv.say(msg('run_prompt')))) ? undefined : fail('declined', msg('not_run'));
}

/**
 * Runs a query: sends it, and when the server answers `confirmation_required` (the request changes data) sends it
 * again with the token of that answer: with `--yes`, or after a person at the prompt says yes. A script without
 * `--yes` stops with exit status 2 and the details. A server that does not preview writes is guarded here first.
 */
export async function runQuery(
    inv: Invocation,
    source: DataExplorerSourceInfo,
    query: string,
    parameters: Record<string, unknown> | RawJson | undefined,
    parameterTypes?: Record<string, string>,
): Promise<Outcome> {
    const statement = statementOf(inv);
    if (isOutcome(statement)) return statement;
    const maxRows = inv.opts.int('max-rows', 1, 1000000);
    const requestId = inv.opts.str('request-id') ?? newRequestId();
    const yes = inv.opts.bool('yes') === true;
    const writable = source.readOnly !== true;
    const writer = inv.context.writer;
    // Nothing to run (only comments): not sent
    if (String(source.language) === 'sql' && isBlankSql(query)) return fail('usage', msg('no_query'));
    const blocked = await guardOlderServer(inv, source, query, yes);
    if (blocked) return blocked;
    // What the second call sends: the token of the server's answer (or `confirmed` when it carries none)
    let confirmation: { token?: string } | undefined;

    for (;;) {
        const result = await inv.call(
            (signal) =>
                api.execute(
                    inv.env(),
                    {
                        source: source.name,
                        query,
                        ...(parameters !== undefined ? { parameters } : {}),
                        ...(parameters !== undefined && parameterTypes ? { parameterTypes } : {}),
                        requestId,
                        ...(statement !== undefined ? { statement } : {}),
                        ...(writable ? { confirmWrites: true } : {}),
                        ...(confirmation?.token ? { confirmationToken: confirmation.token } : confirmation ? { confirmed: true } : {}),
                    },
                    signal,
                ),
            requestId,
        );
        if (result.kind === 'ok') {
            const answer = maxRows !== undefined ? limitRows(result.data, maxRows) : result.data;
            return rowsOutcome(inv, answer, maxRows !== undefined ? undefined : result.raw);
        }
        if (result.kind === 'refused' && result.errorCode === 'confirmation_required' && !confirmation) {
            const details = confirmationDetails(result);
            if (yes) {
                confirmation = { token: details?.token };
                continue;
            }
            if (inv.canPrompt) {
                writer.writeln('This will change data:');
                writeStatements(inv, details?.statements ?? []);
                if (await inv.askYesNo(inv.say(msg('run_prompt')))) {
                    confirmation = { token: details?.token };
                    continue;
                }
                return fail('declined', msg('not_run'));
            }
            // A script: stop with the details (the server's answer, in JSON mode) and exit status 2
            const stopped = inv.failureOf(result, { what: 'Running the query', route: true, source });
            if (result.body && typeof result.body === 'object') {
                stopped.data = result.body;
                stopped.raw = result.raw && !/[\r\n]/.test(result.raw) ? result.raw : undefined;
            }
            return stopped;
        }
        const outcome = inv.failureOf(result, { what: 'Running the query', route: true, source });
        // A run that failed after some statements finished still shows what finished
        const partial = (outcome.data as Partial<DataExplorerResult> | undefined)?.results;
        if (partial && partial.length > 0) {
            outcome.human = async () => {
                for (const set of partial) {
                    if (set.statement && !set.error) writer.writeln(`\x1b[2m${sanitizeLine(set.statement.split('\n')[0])}\x1b[0m`);
                    await writeRun(inv.context, { ...(outcome.data as DataExplorerResult), results: [set] });
                }
            };
        }
        return outcome;
    }
}

/** Query text and parameters from the command line, or the failure when they are wrong or missing. */
export async function readQuery(inv: Invocation, skip = 0): Promise<{ query: string; parameters: Record<string, unknown> | RawJson | undefined; parameterTypes?: Record<string, string> } | Outcome> {
    const text = await inv.queryText(skip);
    if (isOutcome(text)) return text;
    if (text === undefined || text.trim() === '') {
        return fail('usage', msg('no_query'));
    }
    return { query: text, parameters: readParameters(inv.opts), parameterTypes: readParameterTypes(inv.opts) };
}

export const queryCommand = defineCommand({
    path: ['data', 'query'],
    sourceFirst: true,
    aliases: ['run', 'exec'],
    description: 'Run a query (SQL, a MongoDB filter, a Redis command, an Elasticsearch request) and print the result',
    rows: true,
    options: RUN_OPTIONS,
    examples: [
        'data query main "SELECT id, name FROM users WHERE id > 10"',
        'data query "SELECT * FROM users WHERE id = @id" --param id:number=5 --json',
        'data query "UPDATE users SET active = 0 WHERE id = 5" --yes --json',
        'data query --file /home/q.sql --json',
    ],
    async run(inv) {
        const source = await inv.resolveSource();
        if (isOutcome(source)) return source;
        const guard = inv.exportGuard(source);
        if (guard) return guard;
        const read = await readQuery(inv);
        if (isOutcome(read)) return read;
        return runQuery(inv, source, read.query, read.parameters, read.parameterTypes);
    },
});

export const explainCommand = defineCommand({
    path: ['data', 'explain'],
    sourceFirst: true,
    description: 'Show the execution plan of a query without running it',
    options: QUERY_TEXT_OPTIONS,
    examples: ['data explain "SELECT * FROM users WHERE id = 5" --json'],
    async run(inv) {
        const source = await inv.resolveSource();
        if (isOutcome(source)) return source;
        const unsupported = inv.require(source, 'explain', 'Explaining a query');
        if (unsupported) return unsupported;
        const read = await readQuery(inv);
        if (isOutcome(read)) return read;
        const requestId = inv.opts.str('request-id') ?? newRequestId();
        const result = await inv.call(
            (signal) =>
                api.explainQuery(
                    inv.env(),
                    { source: source.name, query: read.query, ...(read.parameters !== undefined ? { parameters: read.parameters } : {}), ...(read.parameters !== undefined && read.parameterTypes ? { parameterTypes: read.parameterTypes } : {}), requestId },
                    signal,
                ),
            requestId,
        );
        if (result.kind !== 'ok') return inv.failureOf(result, { what: 'Explaining a query', route: true, source });
        const plan: DataExplorerPlan = result.data;
        return succeed(plan, {
            raw: result.raw,
            human: () => {
                for (const line of formatPlan(plan)) inv.context.writer.writeln(line);
            },
        });
    },
});

export const cancelCommand = defineCommand({
    path: ['data', 'cancel'],
    description: 'Stop a running query by the request id it was started with (--request-id)',
    options: [],
    examples: ['data cancel 6f9619ff-8b86-4d11-b42d-00c04fc964ff'],
    async run(inv) {
        const requestId = inv.opts.positionals[0] ?? inv.opts.str('request-id');
        if (!requestId) return fail('usage', msg('request_id_missing'));
        const result = await inv.call((signal) => api.cancelRun(inv.env(), requestId, signal));
        if (result.kind === 'refused' && result.status === 404) {
            const body = result.body as { error?: string } | null;
            // The server's 404 for an unknown run says so; any other 404 is a server without the route
            if (/no running request/i.test(body?.error ?? '')) {
                return fail('unknown_request', body!.error!, { requestId });
            }
        }
        if (result.kind !== 'ok') return inv.failureOf(result, { what: 'Cancelling a run', route: true });
        const data = { success: true, requestId, cancelled: true };
        return succeed(data, { human: () => inv.context.writer.writeSuccess(inv.say(msg('cancel_sent', { id: sanitizeLine(requestId) }))) });
    },
});

const FORMATS = ['csv', 'json', 'ndjson'];
const MIME: Record<string, string> = { csv: 'text/csv', json: 'application/json', ndjson: 'application/x-ndjson' };

export const exportCommand = defineCommand({
    path: ['data', 'export'],
    sourceFirst: true,
    description: 'Export the rows of a query or of a whole object as CSV, JSON or NDJSON (the server streams it; its row limit applies)',
    options: [
        ...QUERY_TEXT_OPTIONS,
        { name: 'object', kind: 'string', value: '<name>', description: 'Export a whole table, collection, key or index instead of a query' },
        { name: 'format', kind: 'string', value: '<format>', choices: FORMATS, description: 'csv, json (default) or ndjson' },
        { name: 'out', kind: 'string', value: '<path>', description: 'Write the file to this path of the CLI\'s virtual file system (files plugin)' },
        { name: 'stdout', kind: 'boolean', description: 'Print the exported data to the terminal instead of saving a file' },
    ],
    examples: ['data export "SELECT * FROM users" --format csv --out /home/users.csv', 'data export --object orders --format ndjson --stdout'],
    async run(inv) {
        const source = await inv.resolveSource();
        if (isOutcome(source)) return source;
        const unsupported = inv.require(source, 'export', 'Exporting');
        if (unsupported) return unsupported;
        if (source.canExport === false) return fail('forbidden', msg('export_forbidden_source', { source: source.name }));
        const format = (inv.opts.str('format') ?? 'json').toLowerCase();
        if (!FORMATS.includes(format)) return fail('usage', msg('format_invalid', { formats: FORMATS.join(', ') }));
        const object = inv.opts.str('object');
        const text = await inv.queryText(0);
        if (isOutcome(text)) return text;
        if ((object === undefined) === (text === undefined || text.trim() === '')) {
            return fail('usage', msg('export_target'));
        }
        const out = inv.opts.str('out');
        const stdout = inv.opts.bool('stdout') === true;
        if (out !== undefined && stdout) return fail('usage', msg('out_or_stdout'));
        const parameters = object === undefined ? readParameters(inv.opts) : undefined;
        const parameterTypes = object === undefined ? readParameterTypes(inv.opts) : undefined;
        const requestId = inv.opts.str('request-id') ?? newRequestId();
        const result = await inv.call(
            (signal) =>
                (stdout || out !== undefined ? api.exportRowsAsText : api.exportRows)(
                    inv.env(),
                    {
                        source: source.name,
                        ...(object !== undefined ? { object } : { query: text }),
                        ...(parameters !== undefined ? { parameters } : {}),
                        ...(parameters !== undefined && parameterTypes ? { parameterTypes } : {}),
                        format,
                        requestId,
                    },
                    signal,
                ),
            requestId,
        );
        if (result.kind !== 'ok') return inv.failureOf(result, { what: 'Exporting', route: true, source });
        const file = result.data;
        const records = countRecords(format, file.bytes);
        const limitReached = file.truncated ?? (file.maxRows !== undefined && records === file.maxRows);
        const content = new TextDecoder('utf-8', { ignoreBOM: true }).decode(file.bytes);
        const summary: Record<string, unknown> = {
            success: true,
            format,
            rows: records,
            ...(file.maxRows !== undefined ? { maxRows: file.maxRows } : {}),
            limitReached,
        };
        const writer = inv.context.writer;
        if (stdout) {
            const body = content.replace(/^\uFEFF/, '');
            return succeed({ ...summary, content: body }, {
                // The exported text is the output: no wrapper
                raw: undefined,
                human: () => writer.writeln(format === 'csv' ? sanitize(body).replace(/\r/g, '').replace(/\n$/, '') : terminalSafeJson(body).replace(/\n$/, '')),
                // NDJSON records are objects; the lines of other formats stay text
                lines: () => body.split('\n').filter((l) => l.length > 0).map((l) => (format === 'ndjson' ? parseJsonLine(l) : l)),
            });
        }
        if (out !== undefined) {
            const written = await inv.writeFile(out, content);
            if (written) return written;
            const data = { ...summary, out };
            return succeed(data, {
                human: () => {
                    writer.writeSuccess(inv.say(msg(records === 1 ? 'rows_exported_one' : 'rows_exported_other', { count: count(records), path: sanitizeLine(out) })));
                    if (limitReached) writer.writeWarning(inv.say(msg('export_limit', { count: count(file.maxRows ?? records) })));
                },
            });
        }
        const name = safeFileName('', file.fileName, source.name, format);
        const transfer = inv.context.services?.get<ICliFileTransferService>(ICliFileTransferService_TOKEN);
        if (!transfer) return fail('files_unavailable', msg('files_unavailable_save'));
        transfer.downloadToBrowser(name, new Blob([file.bytes], { type: `${MIME[format]};charset=utf-8` }));
        const data = { ...summary, download: name };
        return succeed(data, {
            human: () => {
                writer.writeSuccess(inv.say(msg(records === 1 ? 'rows_exported_one' : 'rows_exported_other', { count: count(records), path: sanitizeLine(name) })));
                if (limitReached) writer.writeWarning(inv.say(msg('export_limit', { count: count(file.maxRows!) })));
            },
        });
    },
});

/** A line of an NDJSON export as the object it holds (the text when it is not JSON). */
function parseJsonLine(line: string): unknown {
    try {
        return JSON.parse(line);
    } catch {
        return line;
    }
}
