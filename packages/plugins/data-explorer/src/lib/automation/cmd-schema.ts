import { CliForegroundColor } from '@qodalis/cli-core';
import * as api from '../api';
import {
    DataExplorerBrowseResult,
    DataExplorerObjectDetails,
    DataExplorerObjectsPage,
    DataExplorerSourceInfo,
} from '../models/data-explorer-types';
import { sanitizeLine } from '../sanitize';
import { termsOf, countNoun } from '../commands/support';
import { Outcome, fail, succeed } from './outcome';
import { msg } from './messages';
import { Invocation, RAW_OPTION, defineCommand, isOutcome, newRequestId } from './runtime';
import { capOf, followPages } from './paging';
import { count, csvOfSet, heading, rowObjects, writeFacts, writeSet } from './render';

const PAGE_OPTIONS = [
    { name: 'page', kind: 'string' as const, value: '<n>', description: 'Page number, from 1 (page sources)' },
    { name: 'size', kind: 'string' as const, value: '<n>', description: 'Items or rows per page (default 50)' },
    { name: 'cursor', kind: 'string' as const, value: '<cursor>', description: 'Continue from a cursor (cursor sources; the `nextCursor` of the last answer)' },
    { name: 'all', kind: 'boolean' as const, description: 'Follow every page or cursor, up to --max-rows' },
    { name: 'max-rows', kind: 'string' as const, value: '<n>', description: 'With --all the most items/rows collected (default 10000, at most 1000000)' },
];

const DEFAULT_SIZE = 50;

/** The name of an object from the words after the command: several words are one name (`order items`). */
function objectArg(inv: Invocation, terms: string): string | Outcome {
    const name = inv.opts.positionals.join(' ').trim();
    return name === '' ? fail('usage', msg('name_missing', { terms, command: inv.command.chainCommands[0] ?? '' })) : name;
}

/** `GET /sources`: all, or one with everything it can do. */
export const sourcesCommand = defineCommand({
    path: ['data', 'sources'],
    aliases: ['source'],
    description: 'List the data sources of the server, or show one with its capabilities',
    options: [],
    examples: ['data sources', 'data sources main --json'],
    async run(inv) {
        const result = await inv.sources();
        if (result.kind !== 'ok') return inv.sourcesFailure(result);
        const wanted = inv.opts.positionals[0] ?? inv.opts.str('source');
        const writer = inv.context.writer;
        if (wanted === undefined) {
            const remembered = inv.rememberedSource();
            return succeed(result.data, {
                raw: result.raw,
                human: async () => {
                    if (result.data.length === 0) {
                        writer.writeInfo(inv.say(msg('no_sources_listed')));
                        return;
                    }
                    await inv.context.view.table(
                        ['name', { header: 'kind', optional: true }, { header: 'language', optional: true }, 'access', 'default'],
                        result.data.map((s) => [
                            sanitizeLine(s.name),
                            sanitizeLine(s.kind ?? ''),
                            sanitizeLine(s.language),
                            [s.readOnly ? 'read-only' : 'read-write', maskingText(inv, s)].filter(Boolean).join(', '),
                            s.name === remembered ? 'yes' : '',
                        ]),
                    );
                },
            });
        }
        const found = result.data.find((s) => s.name === wanted) ?? result.data.find((s) => s.name.toLowerCase() === wanted.toLowerCase());
        if (!found) {
            const available = result.data.map((s) => s.name);
            return fail('unknown_source', msg('unknown_source', { name: wanted, available: available.join(', ') }), { available });
        }
        return succeed(found, { human: () => writeSource(inv, found) });
    },
});

/** The masking of a source in words (the server sends `masking` only for a source with mask or drop rules). */
function maskingText(inv: Invocation, s: DataExplorerSourceInfo): string {
    switch (s.masking) {
        case 'strict':
            return inv.say(msg('masking_strict'));
        case 'results':
            return inv.say(msg('masking_results'));
        case 'off':
            return inv.say(msg('masking_off'));
        default:
            return '';
    }
}

async function writeSource(inv: Invocation, s: DataExplorerSourceInfo): Promise<void> {
    const writer = inv.context.writer;
    const terms = termsOf(s);
    await heading(inv.context, sanitizeLine(s.name));
    await writeFacts(inv.context, [
        ['description', s.description],
        ['language', s.language],
        ['kind', s.kind],
        ['objects are', `${terms.objects} (each with ${terms.fields})${s.terms?.namespace ? `, grouped in a ${s.terms.namespace}` : ''}`],
        ['access', [s.readOnly ? 'read-only' : 'read-write', maskingText(inv, s)].filter(Boolean).join(', ')],
        ['max rows', s.maxRows],
        ['can export', s.canExport === false ? 'no' : 'yes'],
    ]);
    if (s.capabilities) {
        await heading(inv.context, 'Capabilities');
        await inv.context.view.keyValue(Object.entries(s.capabilities).map(([name, value]): [string, string] => [name, sanitizeLine(String(value))]));
    } else {
        writer.writeInfo(inv.say(msg('older_server')));
    }
    if (s.templates?.length) {
        await heading(inv.context, 'Templates');
        for (const t of s.templates) writer.writeln(`  ${sanitizeLine(t.name)}${t.description ? ` - ${sanitizeLine(t.description)}` : ''}`);
    }
}

/** `data use [name]`: remember the source the other commands use when `--source` is absent. */
export const useCommand = defineCommand({
    path: ['data', 'use'],
    description: 'Remember the data source later commands use (shows it without a name)',
    options: [{ name: 'clear', kind: 'boolean', description: 'Forget the remembered source' }],
    examples: ['data use main', 'data use --clear'],
    async run(inv) {
        const writer = inv.context.writer;
        if (inv.opts.bool('clear')) {
            inv.rememberSource(undefined);
            return succeed({ success: true, server: inv.serverUrl, source: null }, { human: () => writer.writeInfo(inv.say(msg('no_default_source'))) });
        }
        const name = inv.opts.positionals.join(' ').trim() || inv.opts.str('source');
        if (!name) {
            const current = inv.rememberedSource() ?? null;
            return succeed({ success: true, server: inv.serverUrl, source: current }, {
                human: () => writer.writeInfo(inv.say(current ? msg('default_source', { name: sanitizeLine(current) }) : msg('no_default_source_hint'))),
            });
        }
        const sources = await inv.sources();
        if (sources.kind !== 'ok') return inv.sourcesFailure(sources);
        const found = sources.data.find((s) => s.name === name) ?? sources.data.find((s) => s.name.toLowerCase() === name.toLowerCase());
        if (!found) {
            const available = sources.data.map((s) => s.name);
            return fail('unknown_source', msg('unknown_source', { name, available: available.join(', ') }), { available });
        }
        inv.rememberSource(found.name);
        return succeed({ success: true, server: inv.serverUrl, source: found.name }, {
            human: () => {
                writer.writeSuccess(inv.say(msg('default_source', { name: sanitizeLine(found.name) })));
                const masking = maskingText(inv, found);
                if (masking) writer.writeInfo(inv.say(msg('source_masking', { mode: masking })));
            },
        });
    },
});

/**
 * `GET /schema`, the route every server has (older ones have only this one): the tables with their columns.
 * `objects` and `describe` are the paged, richer way on a current server.
 */
export const schemaCommand = defineCommand({
    path: ['data', 'schema'],
    sourceFirst: true,
    description: 'Show the schema of a source (all tables with their columns, or one): the route older servers have',
    options: [],
    examples: ['data schema main --json', 'data schema main orders'],
    async run(inv) {
        const source = await inv.resolveSource();
        if (isOutcome(source)) return source;
        const name = inv.opts.positionals.join(' ').trim();
        const result = await inv.call((signal) => api.fetchSchema(inv.env(), source.name, signal));
        if (result.kind !== 'ok') return inv.failureOf(result, { what: 'The schema', route: true, source });
        const terms = termsOf(source);
        const writer = inv.context.writer;
        let data = result.data;
        let raw: string | undefined = result.raw;
        if (name) {
            const tables = data.tables.filter((t) => t.name.toLowerCase() === name.toLowerCase());
            if (tables.length === 0) return fail('unknown_object', msg('unknown_object', { name }));
            data = { ...data, tables };
            raw = undefined;
        }
        return succeed(data, {
            raw,
            human: async () => {
                if (!name) {
                    await inv.context.view.table(
                        ['name', { header: 'type', optional: true }, { header: terms.fields, align: 'right' }],
                        data.tables.map((t) => [sanitizeLine(t.name), sanitizeLine(t.type), String(t.columns?.length ?? 0)]),
                        { footer: `${data.tables.length} ${data.tables.length === 1 ? terms.object : terms.objects}` },
                    );
                    return;
                }
                for (const table of data.tables) {
                    await heading(inv.context, `${sanitizeLine(table.name)} (${sanitizeLine(table.type)}):`);
                    await inv.context.view.table(
                        [terms.field, 'type', { header: 'nullable', optional: true }, 'key'],
                        (table.columns ?? []).map((c) => [sanitizeLine(c.name), sanitizeLine(c.type), c.nullable ? 'yes' : 'no', c.primaryKey ? 'primary' : '']),
                    );
                }
            },
        });
    },
});

/** `GET /objects`: tables, collections, keys or indices, paged or all. */
export const objectsCommand = defineCommand({
    path: ['data', 'objects'],
    sourceFirst: true,
    aliases: ['ls'],
    description: 'List the tables, collections, keys or indices of a source',
    options: [
        { name: 'namespace', kind: 'string', value: '<name>', description: 'Only this schema or database' },
        { name: 'q', aliases: ['filter'], kind: 'string', value: '<text>', description: 'Only objects whose name contains the text (also the first word)' },
        ...PAGE_OPTIONS,
    ],
    examples: ['data objects main --q user', 'data objects --all --json'],
    async run(inv) {
        const source = await inv.resolveSource();
        if (isOutcome(source)) return source;
        const unsupported = inv.require(source, 'objects', 'Listing objects');
        if (unsupported) return unsupported;
        const terms = termsOf(source);
        const filter = inv.opts.str('q') ?? (inv.opts.positionals.join(' ').trim() || undefined);
        const cursorMode = source.capabilities?.browse === 'cursor';
        const size = inv.opts.int('size', 1, 100) ?? DEFAULT_SIZE;
        const page = inv.opts.int('page', 1, 1000000);
        const cursor = inv.opts.str('cursor');
        const request = (read: { page: number; cursor?: string }) => ({
            source: source.name,
            namespace: inv.opts.str('namespace'),
            q: filter,
            size,
            ...(read.cursor !== undefined ? { cursor: read.cursor } : cursorMode ? {} : { page: read.page }),
        });
        const writer = inv.context.writer;
        const render = async (data: DataExplorerObjectsPage, capped = false): Promise<void> => {
            const items = data.items ?? [];
            if (items.length === 0) {
                writer.writeInfo(inv.say(filter ? msg('no_objects_match', { objects: terms.objects, filter: sanitizeLine(filter) }) : msg('no_objects', { objects: terms.objects })));
                return;
            }
            const withRows = items.some((o) => o.rows !== undefined && o.rows !== null);
            const withNamespace = items.some((o) => o.namespace);
            const total = data.total !== undefined ? `${count(data.total)} ${data.total === 1 ? terms.object : terms.objects}` : `${count(items.length)} ${items.length === 1 ? terms.object : terms.objects} shown`;
            await inv.context.view.table(
                [
                    ...(withNamespace ? [{ header: 'namespace', optional: true }] : []),
                    'name',
                    { header: 'type', optional: true },
                    ...(withRows ? [{ header: 'rows', align: 'right' as const }] : []),
                ],
                items.map((o) => [
                    ...(withNamespace ? [sanitizeLine(o.namespace ?? '')] : []),
                    sanitizeLine(o.name),
                    sanitizeLine(o.subtype ?? o.type),
                    ...(withRows ? [o.rows !== undefined && o.rows !== null ? count(o.rows) : ''] : []),
                ]),
                { footer: total },
            );
            if (data.nextCursor) writer.writeln(`more: --cursor ${sanitizeLine(data.nextCursor)}`);
            else if (data.total !== undefined && page !== undefined && page * size < data.total) writer.writeln(`more: --page ${page + 1}`);
            else if (data.total !== undefined && page === undefined && !capped && size < data.total) writer.writeln('more: --page 2 (or --all)');
            if (capped) writer.writeln('(stopped at the --max-rows limit; there are more)');
        };

        if (inv.opts.bool('all')) {
            const cap = capOf(inv);
            const walked = await followPages(
                { page: page ?? 1, size, cursor },
                cursorMode,
                cap,
                size,
                (read) => inv.call((signal) => api.listObjects(inv.env(), request(read), signal)),
                (d) => ({ count: d.items?.length ?? 0, total: d.total, nextCursor: d.nextCursor }),
            );
            if (walked.failure) return inv.failureOf(walked.failure, { what: 'Listing objects', route: true, source });
            const items = walked.pages.flatMap((p) => p.items ?? []).slice(0, cap);
            const last = walked.pages[walked.pages.length - 1];
            const data: DataExplorerObjectsPage & { capped: boolean } = {
                source: source.name,
                items,
                total: walked.capped ? last?.total : (last?.total ?? items.length),
                ...(walked.capped && last?.nextCursor ? { nextCursor: last.nextCursor } : {}),
                capped: walked.capped,
            };
            return succeed(data, { human: () => render(data, walked.capped) });
        }

        const result = await inv.call((signal) => api.listObjects(inv.env(), request({ page: page ?? 1, cursor }), signal));
        if (result.kind !== 'ok') return inv.failureOf(result, { what: 'Listing objects', route: true, source });
        return succeed(result.data, { raw: result.raw, human: () => render(result.data) });
    },
});

/** `GET /objects/describe`: the fields, indexes, references and properties of one object. */
export const describeCommand = defineCommand({
    path: ['data', 'describe'],
    sourceFirst: true,
    aliases: ['desc'],
    description: 'Describe a table, collection, key or index: fields, indexes, references and a sample',
    options: [],
    examples: ['data describe main orders --json'],
    async run(inv) {
        const source = await inv.resolveSource();
        if (isOutcome(source)) return source;
        const unsupported = inv.require(source, 'describe', 'Describing an object');
        if (unsupported) return unsupported;
        const terms = termsOf(source);
        const name = objectArg(inv, terms.object);
        if (typeof name !== 'string') return name;
        const result = await inv.call((signal) => api.describeObject(inv.env(), source.name, name, signal));
        if (result.kind !== 'ok') return inv.failureOf(result, { what: 'Describing an object', route: true, source });
        return succeed(result.data, { raw: result.raw, human: () => writeDescription(inv, result.data, terms) });
    },
});

async function writeDescription(inv: Invocation, d: DataExplorerObjectDetails, terms: ReturnType<typeof termsOf>): Promise<void> {
    await heading(inv.context, `${sanitizeLine(d.object?.name ?? '')} (${sanitizeLine(d.object?.subtype ?? d.object?.type ?? '')}):`);
    const fields = d.fields ?? [];
    if (fields.length > 0) {
        await inv.context.view.table(
            [
                terms.field,
                'type',
                'key',
                { header: 'nullable', optional: true },
                { header: 'default', truncate: 'end', optional: true },
                { header: 'masked', optional: true },
            ],
            fields.map((f) => [
                sanitizeLine(f.name),
                sanitizeLine(f.type),
                f.key ? sanitizeLine(f.references ? `${f.key} -> ${f.references.object}.${f.references.field}` : f.key) : '',
                f.nullable === undefined ? '' : f.nullable ? 'yes' : 'no',
                f.default !== undefined && f.default !== null ? sanitizeLine(f.default) : '',
                f.masked ? 'masked' : '',
            ]),
        );
    }
    if ((d.indexes ?? []).length > 0) {
        await heading(inv.context, 'Indexes:');
        await inv.context.view.table(
            ['name', terms.fields, { header: 'unique', optional: true }, { header: 'primary', optional: true }, { header: 'type', optional: true }],
            d.indexes.map((i) => [sanitizeLine(i.name), sanitizeLine((i.fields ?? []).join(', ')), i.unique ? 'yes' : '', i.primary ? 'yes' : '', sanitizeLine(i.type ?? '')]),
        );
    }
    if ((d.references ?? []).length > 0) {
        await heading(inv.context, 'References:');
        await inv.context.view.table(
            ['name', terms.fields, 'refers to'],
            d.references.map((r) => [sanitizeLine(r.name ?? ''), sanitizeLine((r.fields ?? []).join(', ')), sanitizeLine(`${r.object} (${(r.referencedFields ?? []).join(', ')})`)]),
        );
    }
    if ((d.properties ?? []).length > 0) {
        await heading(inv.context, 'Properties:');
        await inv.context.view.keyValue(d.properties.map((p): [string, string] => [sanitizeLine(p.name), sanitizeLine(p.value)]));
    }
    if (d.sample && d.sample.rows?.length > 0) {
        await heading(inv.context, 'Sample:');
        await writeSet(inv.context, d.sample);
    }
}

/** `POST /objects/count`. */
export const countCommand = defineCommand({
    path: ['data', 'count'],
    sourceFirst: true,
    description: 'Count the rows (or documents, keys) of an object',
    options: [],
    examples: ['data count main orders'],
    async run(inv) {
        const source = await inv.resolveSource();
        if (isOutcome(source)) return source;
        const unsupported = inv.require(source, 'count', 'Counting');
        if (unsupported) return unsupported;
        const terms = termsOf(source);
        const name = objectArg(inv, terms.object);
        if (typeof name !== 'string') return name;
        const result = await inv.call((signal) => api.countObject(inv.env(), source.name, name, signal));
        if (result.kind !== 'ok') return inv.failureOf(result, { what: 'Counting', route: true, source });
        const data = result.data;
        return succeed(data, {
            raw: result.raw,
            human: () => inv.context.writer.writeln(`${data.estimated ? 'about ' : ''}${count(data.count)} ${countNoun(terms)}`),
        });
    },
});

/** `POST /objects/browse`: a page of an object's rows, optionally sorted, or every page with `--all`. */
export const browseCommand = defineCommand({
    path: ['data', 'browse'],
    sourceFirst: true,
    description: 'Read the rows of a table, collection, key or index, a page at a time',
    rows: true,
    options: [
        ...PAGE_OPTIONS,
        { name: 'sort', kind: 'string', value: '<field>[:desc]', description: 'Sort by a described field (:asc or :desc)' },
        { name: 'fields', kind: 'string', value: '<a,b>', description: 'Keep only these fields in the answer (applied here, after the server answered)' },
        { name: 'request-id', kind: 'string', value: '<id>', description: 'Name the run so `data cancel <id>` can stop it' },
        RAW_OPTION,
    ],
    examples: ['data browse orders --sort created:desc --size 20', 'data browse orders --all --max-rows 500 --json'],
    async run(inv) {
        const source = await inv.resolveSource();
        if (isOutcome(source)) return source;
        const unsupported = inv.require(source, 'browse', 'Browsing');
        if (unsupported) return unsupported;
        const guard = inv.exportGuard(source);
        if (guard) return guard;
        const terms = termsOf(source);
        const name = objectArg(inv, terms.object);
        if (typeof name !== 'string') return name;

        const sortText = inv.opts.str('sort');
        let sort: { field: string; descending?: boolean } | undefined;
        if (sortText !== undefined) {
            const sortUnsupported = inv.require(source, 'browseSort', 'Sorting');
            if (sortUnsupported) return sortUnsupported;
            const m = /^(.*?)(?::(asc|desc))?$/i.exec(sortText)!;
            if (!m[1]) return fail('usage', msg('sort_field'));
            sort = { field: m[1], ...(m[2]?.toLowerCase() === 'desc' ? { descending: true } : {}) };
        }
        const fields = inv.opts.str('fields')?.split(',').map((f) => f.trim()).filter(Boolean);
        const cursorMode = source.capabilities?.browse === 'cursor';
        const size = inv.opts.int('size', 1, 200) ?? DEFAULT_SIZE;
        const page = inv.opts.int('page', 1, 1000000);
        const cursor = inv.opts.str('cursor');
        const requestId = inv.opts.str('request-id') ?? newRequestId();
        const body = (read: { page: number; cursor?: string }) => ({
            source: source.name,
            object: name,
            size,
            ...(read.cursor !== undefined ? { cursor: read.cursor } : cursorMode ? {} : { page: read.page }),
            ...(sort ? { sort } : {}),
            requestId,
        });
        const fetchPage = (read: { page: number; cursor?: string }) =>
            inv.call((signal) => api.browseObject(inv.env(), body(read), signal), requestId);

        let answer: DataExplorerBrowseResult & { pages?: number; capped?: boolean };
        let raw: string | undefined;
        if (inv.opts.bool('all')) {
            const cap = capOf(inv);
            const walked = await followPages(
                { page: page ?? 1, size, cursor },
                cursorMode,
                cap,
                size,
                fetchPage,
                (d) => ({ count: d.rows?.length ?? 0, total: d.total, nextCursor: d.nextCursor }),
            );
            if (walked.failure) return inv.failureOf(walked.failure, { what: 'Browsing', route: true, source });
            const first = walked.pages[0];
            const last = walked.pages[walked.pages.length - 1];
            const rows = walked.pages.flatMap((p) => p.rows as unknown[]).slice(0, cap) as unknown[][];
            answer = {
                ...first,
                rows,
                rowCount: rows.length,
                truncated: walked.capped || walked.pages.some((p) => p.truncated),
                executionTime: walked.pages.reduce((n, p) => n + (p.executionTime ?? 0), 0),
                size,
                ...(last.nextCursor && walked.capped ? { nextCursor: last.nextCursor } : { nextCursor: undefined }),
                pages: walked.pages.length,
                capped: walked.capped,
            };
            delete (answer as { page?: number }).page;
            if (answer.nextCursor === undefined) delete (answer as { nextCursor?: string }).nextCursor;
        } else {
            const result = await fetchPage({ page: page ?? 1, cursor });
            if (result.kind !== 'ok') return inv.failureOf(result, { what: 'Browsing', route: true, source });
            answer = result.data;
            raw = result.raw;
        }

        if (fields && fields.length > 0) {
            const projected = project(answer, fields);
            if (typeof projected === 'string') return fail('unknown_field', projected, { available: columnList(answer) });
            answer = projected as typeof answer;
            raw = undefined;
        }
        const writer = inv.context.writer;
        return succeed(answer, {
            raw,
            lines: () => rowObjects(answer),
            csv: () => csvOfSet(answer, inv.opts.bool('raw') === true),
            human: async () => {
                await writeSet(inv.context, answer);
                if (answer.nextCursor) writer.writeln(`more: --cursor ${sanitizeLine(answer.nextCursor)}`);
                else if (answer.total !== undefined && answer.page !== undefined) {
                    const pages = Math.max(1, Math.ceil(answer.total / (answer.size || size)));
                    writer.writeln(`page ${answer.page} of ${pages}, ${count(answer.total)} ${terms.objects === 'tables' ? 'rows' : 'items'} in total${answer.page < pages ? ` (more: --page ${answer.page + 1})` : ''}`);
                }
                if ((answer as { capped?: boolean }).capped) writer.writeln('(stopped at the --max-rows limit; there are more)');
            },
        });
    },
});

function columnList(answer: { columns: string[] | null; rows: unknown[] }): string[] {
    if (answer.columns && answer.columns.length > 0) return answer.columns;
    const keys = new Set<string>();
    for (const row of answer.rows as Record<string, unknown>[]) {
        if (row && typeof row === 'object') Object.keys(row).forEach((k) => keys.add(k));
    }
    return Array.from(keys);
}

/** The answer with only `fields`: a message when one of them is not in it. */
function project(answer: DataExplorerBrowseResult, fields: string[]): DataExplorerBrowseResult | string {
    const available = columnList(answer);
    const missing = fields.filter((f) => !available.includes(f));
    if (missing.length > 0 && (answer.rows.length > 0 || (answer.columns?.length ?? 0) > 0)) {
        return `Unknown field${missing.length > 1 ? 's' : ''}: ${missing.join(', ')}. Available: ${available.join(', ')}`;
    }
    const rows = answer.rows as unknown[];
    if (rows.length > 0 && !Array.isArray(rows[0])) {
        return {
            ...answer,
            rows: (rows as Record<string, unknown>[]).map((row) => Object.fromEntries(fields.filter((f) => f in row).map((f) => [f, row[f]]))),
        };
    }
    const indexes = fields.map((f) => (answer.columns ?? []).indexOf(f));
    return {
        ...answer,
        columns: fields,
        ...(answer.columnTypes ? { columnTypes: indexes.map((i) => answer.columnTypes![i] ?? null) } : {}),
        rows: (rows as unknown[][]).map((row) => indexes.map((i) => row[i])),
    };
}
