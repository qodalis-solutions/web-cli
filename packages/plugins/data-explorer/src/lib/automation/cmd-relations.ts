import { CliForegroundColor } from '@qodalis/cli-core';
import * as api from '../api';
import { DataExplorerAccessResult, DataExplorerRelation, DataExplorerRelationsResult } from '../models/data-explorer-types';
import { sanitizeLine } from '../sanitize';
import { termsOf } from '../commands/support';
import { fail, succeed } from './outcome';
import { msg } from './messages';
import { Invocation, defineCommand, isOutcome } from './runtime';
import { count, heading, writeFacts } from './render';
import { toDot, toMermaid } from './diagram';

const DEFAULT_SIZE = 50;
const DIAGRAM_FORMATS = ['table', 'mermaid', 'dot'];

/** `orders.customer_id` or `orders.(a, b)`. */
function endOf(end: { object: string; fields: string[] }): string {
    const fields = (end.fields ?? []).map(sanitizeLine);
    const list = fields.length === 1 ? fields[0] : `(${fields.join(', ')})`;
    return `${sanitizeLine(end.object)}.${list}`;
}

function ruleOf(r: DataExplorerRelation): string {
    return [r.onDelete ? `on delete ${sanitizeLine(r.onDelete)}` : '', r.onUpdate ? `on update ${sanitizeLine(r.onUpdate)}` : ''].filter(Boolean).join(', ');
}

/** `GET /relations`: the foreign keys between the objects, as a table, a Mermaid or a DOT diagram, or JSON. */
export const relationsCommand = defineCommand({
    path: ['data', 'relations'],
    sourceFirst: true,
    aliases: ['diagram'],
    description: 'Show the relations between the tables of a source (foreign keys), as a table or as a Mermaid or Graphviz diagram',
    options: [
        { name: 'namespace', kind: 'string', value: '<name>', description: 'Only this schema or database' },
        { name: 'q', aliases: ['filter'], kind: 'string', value: '<text>', description: 'Only objects whose name contains the text (also the first word)' },
        { name: 'limit', kind: 'string', value: '<n>', description: 'The most objects to include, from 1 to 500 (default 200)' },
        { name: 'format', kind: 'string', value: '<format>', choices: DIAGRAM_FORMATS, description: 'table (default), mermaid (an erDiagram) or dot (Graphviz) for people; --json prints the server answer' },
    ],
    examples: [
        'data relations main',
        'data relations main --format mermaid',
        'data relations --namespace sales --format dot',
        'data relations main --json',
    ],
    async run(inv) {
        const source = await inv.resolveSource();
        if (isOutcome(source)) return source;
        const unsupported = inv.require(source, 'relations', 'Listing relations');
        if (unsupported) return unsupported;
        const format = (inv.opts.str('format') ?? 'table').toLowerCase();
        if (!DIAGRAM_FORMATS.includes(format)) return fail('usage', msg('format_invalid', { formats: DIAGRAM_FORMATS.join(', ') }));
        if (format !== 'table' && inv.mode !== 'human') return fail('usage', msg('format_with_json', { format }));
        const limit = inv.opts.int('limit', 1, 500);
        const terms = termsOf(source);
        const q = inv.opts.str('q') ?? (inv.opts.positionals.join(' ').trim() || undefined);
        const result = await inv.call((signal) =>
            api.getRelations(inv.env(), { source: source.name, namespace: inv.opts.str('namespace'), q, limit }, signal),
        );
        if (result.kind !== 'ok') return inv.failureOf(result, { what: 'Listing relations', route: true, source });
        const data = result.data;
        const writer = inv.context.writer;
        return succeed(data, {
            raw: result.raw,
            lines: () => data.relations ?? [],
            human: async () => {
                if (format === 'mermaid') return void writer.writeln(toMermaid(data));
                if (format === 'dot') return void writer.writeln(toDot(data));
                await writeRelations(inv, data, terms);
            },
        });
    },
});

async function writeRelations(inv: Invocation, data: DataExplorerRelationsResult, terms: ReturnType<typeof termsOf>): Promise<void> {
    const writer = inv.context.writer;
    const objects = data.objects ?? [];
    const relations = data.relations ?? [];
    if (relations.length > 0) {
        await inv.context.view.table(
            ['from', 'to', { header: 'rule', optional: true }],
            relations.map((r) => [endOf(r.from), endOf(r.to), ruleOf(r)]),
        );
    }
    const relationsText = inv.say(relations.length === 1 ? msg('relation_count_one') : msg('relation_count_other', { count: count(relations.length) }));
    const things = objects.length === 1 ? terms.object : terms.objects;
    // `total` is missing on a server older than 2026-12-27: the notice then has no number
    const line = data.truncated
        ? data.total !== undefined
            ? msg('relations_found_truncated', { shown: count(objects.length), total: count(data.total), things: terms.objects, relations: relationsText })
            : msg('relations_found_truncated_unknown', { shown: count(objects.length), things: terms.objects, relations: relationsText })
        : msg('relations_found', { count: count(objects.length), things, relations: relationsText });
    writer.writeln(writer.wrapInColor(inv.say(line), CliForegroundColor.White));
    if (data.truncated) writer.writeln(inv.say(msg('relations_more_hint')));
}

/** `GET /access`: who the source connects as and what that account may do. */
export const accessCommand = defineCommand({
    path: ['data', 'access'],
    sourceFirst: true,
    description: 'Show the account a source connects as and its privileges: summary, the source read-only layer, per-object rights and grants',
    options: [
        { name: 'q', aliases: ['filter'], kind: 'string', value: '<text>', description: 'Only objects whose name contains the text (also the first word)' },
        { name: 'page', kind: 'string', value: '<n>', description: 'Page number of the objects, from 1' },
        { name: 'size', kind: 'string', value: '<n>', description: 'Objects per page, from 1 to 100 (default 50)' },
        { name: 'refresh', kind: 'boolean', description: 'Read the account again instead of the answer the server kept for 60 seconds' },
    ],
    examples: ['data access main', 'data access main --q order --size 20', 'data access main --refresh --json'],
    async run(inv) {
        const source = await inv.resolveSource();
        if (isOutcome(source)) return source;
        const unsupported = inv.require(source, 'access', 'Reading the access');
        if (unsupported) return unsupported;
        const size = inv.opts.int('size', 1, 100);
        const page = inv.opts.int('page', 1, 1000000);
        const q = inv.opts.str('q') ?? (inv.opts.positionals.join(' ').trim() || undefined);
        const refresh = inv.opts.bool('refresh') === true;
        const result = await inv.call((signal) => api.getAccess(inv.env(), { source: source.name, q, page, size, refresh }, signal));
        if (result.kind !== 'ok') return inv.failureOf(result, { what: 'Reading the access', route: true, source });
        const data = result.data;
        const terms = termsOf(source);
        return succeed(data, {
            raw: result.raw,
            lines: () => data.objects?.items ?? [],
            human: () => writeAccess(inv, data, terms, page ?? 1, size ?? DEFAULT_SIZE),
        });
    },
});

async function writeAccess(inv: Invocation, d: DataExplorerAccessResult, terms: ReturnType<typeof termsOf>, page: number, size: number): Promise<void> {
    const writer = inv.context.writer;
    const account = d.account ?? { name: '' };
    await heading(inv.context, sanitizeLine(d.source));
    const details = [account.host ? `host ${account.host}` : '', account.database ? `database ${account.database}` : '', account.superuser ? 'superuser' : ''].filter(Boolean);
    const s = d.summary;
    await writeFacts(inv.context, [
        ['account', `${account.name}${details.length > 0 ? ` (${details.join(', ')})` : ''}`],
        ['roles', (d.roles ?? []).length > 0 ? d.roles!.join(', ') : undefined],
        ['server', `${d.server?.product ?? ''} ${d.server?.version ?? ''}`.trim()],
    ]);
    await heading(inv.context, 'Summary');
    await inv.context.view.table(['read', 'write', 'ddl', 'admin'], [[sanitizeLine(s?.read ?? ''), sanitizeLine(s?.write ?? ''), sanitizeLine(s?.ddl ?? ''), sanitizeLine(s?.admin ?? '')]]);
    await heading(inv.context, 'Layers');
    await writeFacts(inv.context, [
        ['source', d.readOnlySource ? 'read-only (the source\'s own setting: nothing is written through it)' : 'read-write (the source allows writes)'],
        ['account', `read ${s?.read}, write ${s?.write}, ddl ${s?.ddl}, admin ${s?.admin} (what the database lets the account do)`],
    ]);
    for (const note of d.notes ?? []) writer.writeInfo(sanitizeLine(note));

    const items = d.objects?.items ?? [];
    const total = d.objects?.total ?? items.length;
    if (items.length === 0) {
        writer.writeInfo(inv.say(msg('access_no_objects')));
    } else {
        await heading(inv.context, 'Privileges');
        const withNamespace = items.some((o) => o.namespace);
        await inv.context.view.table(
            [...(withNamespace ? [{ header: 'namespace', optional: true }] : []), terms.object, 'privileges'],
            items.map((o) => [...(withNamespace ? [sanitizeLine(o.namespace ?? '')] : []), sanitizeLine(o.object), sanitizeLine((o.privileges ?? []).join(', '))]),
            { footer: `${count(total)} ${total === 1 ? terms.object : terms.objects}` },
        );
        if (page * size < total) writer.writeln(`more: --page ${page + 1}`);
    }
    if ((d.grants ?? []).length > 0) {
        await heading(inv.context, 'Grants');
        await inv.context.view.list(d.grants!.map((grant) => sanitizeLine(grant)));
    } else if (d.grantsHidden === true) {
        writer.writeInfo(inv.say(msg('access_grants_hidden')));
    }
}
