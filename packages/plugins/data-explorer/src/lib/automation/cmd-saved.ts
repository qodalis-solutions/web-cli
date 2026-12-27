import * as api from '../api';
import { DataExplorerSavedQuery, DataExplorerSourceInfo } from '../models/data-explorer-types';
import { sanitize, sanitizeLine } from '../sanitize';
import { Outcome, fail, succeed } from './outcome';
import { msg } from './messages';
import { CommandSpec, Invocation, RAW_OPTION, defineCommand, isOutcome } from './runtime';
import { RawJson } from '../raw-json';
import { OptionSpec } from './options';
import { readParameterTypes, readParameters, splitJsonObject } from './params';
import { capOf, followPages } from './paging';
import { count, heading } from './render';
import { QUERY_TEXT_OPTIONS, readQuery, runQuery } from './cmd-query';
import { CliForegroundColor } from '@qodalis/cli-core';

type Saved = DataExplorerSavedQuery;

const WHAT = 'Saved queries';

/** The failure of a saved-query call; a 404 is a missing query (or an older server, which says nothing of its routes). */
function savedFailure(
    inv: Invocation,
    result: Parameters<Invocation['failureOf']>[0],
    source?: DataExplorerSourceInfo,
    collection = false,
): Outcome {
    // A server with no saved query store answers 404 to every route; so does one that predates the routes
    const storeMissing = result.kind === 'refused' && result.status === 404 && /not available on this server/i.test(result.error ?? '');
    return inv.failureOf(result, {
        what: WHAT,
        route: collection || storeMissing || (source ? !source.capabilities : false),
        notFound: 'Unknown saved query.',
        source,
    });
}

function row(q: Saved): string[] {
    return [
        sanitizeLine(q.name),
        sanitizeLine(q.source ?? '(any source)'),
        q.shared ? 'shared' : '',
        sanitizeLine(q.ownerName ?? ''),
        sanitizeLine(q.updatedAt ?? ''),
    ];
}

function writeSaved(inv: Invocation, q: Saved): void {
    const writer = inv.context.writer;
    heading(writer, sanitizeLine(q.name));
    const line = (label: string, value: unknown): void => {
        if (value !== undefined && value !== null && value !== '') writer.writeln(`  ${label.padEnd(12)}${sanitizeLine(value)}`);
    };
    line('id', q.id);
    line('description', q.description);
    line('source', q.source ?? `(any ${q.language ?? ''} source)`);
    line('shared', q.shared ? 'yes' : 'no');
    line('owner', q.ownerName);
    line('version', q.version);
    line('updated', q.updatedAt);
    if (q.parameters && Object.keys(q.parameters).length > 0) line('parameters', JSON.stringify(q.parameters));
    writer.writeln('');
    writer.writeln(sanitize(q.query));
}

/** How many names an error lists. */
const LISTED_NAMES = 8;

/**
 * The saved query a reference points to: an id, else the one query with exactly that name (the same case first, then
 * any case). Nothing is guessed from part of a name, because the commands that use it change or run the query:
 * several exact matches are `ambiguous` and none is `not_found`, both listing the names to choose from (a name that
 * merely contains the text is only offered in that list, never acted on).
 */
async function findSaved(inv: Invocation, ref: string): Promise<Saved | Outcome> {
    const byId = await inv.call((signal) => api.getSavedQuery(inv.env(), ref, signal));
    if (byId.kind === 'ok') return byId.data;
    if (byId.kind === 'failed') return savedFailure(inv, byId);
    // A 404 may be a name that is not an id (or a server without the route): the list tells; any other refusal ends here
    if (byId.status !== 404) return savedFailure(inv, byId);

    // Every query whose name contains the text, a few pages at most: an exact name is among them
    const items: Saved[] = [];
    for (let page = 1; page <= 10; page++) {
        const list = await inv.call((signal) => api.listSavedQueries(inv.env(), { q: ref, page, size: 100 }, signal));
        if (list.kind !== 'ok') return savedFailure(inv, list, undefined, true);
        const got = (list.data.items ?? []) as Saved[];
        items.push(...got);
        if (got.length < 100 || items.length >= (list.data.total ?? 0)) break;
    }
    const wanted = ref.toLowerCase();
    const exact = items.filter((q) => q.name === ref);
    const matches = exact.length > 0 ? exact : items.filter((q) => q.name.toLowerCase() === wanted);
    const names = (list: Saved[]): string =>
        list.slice(0, LISTED_NAMES).map((q) => `"${sanitizeLine(q.name)}"`).join(', ') + (list.length > LISTED_NAMES ? ', ...' : '');
    const describe = (q: Saved) => ({ id: q.id, name: q.name, source: q.source, shared: q.shared, ownerName: q.ownerName });
    if (matches.length === 1) return matches[0];
    if (matches.length > 1) {
        return fail('ambiguous', msg('saved_ambiguous', { ref, count: matches.length, names: names(matches) }), { matches: matches.map(describe) });
    }
    const similar = items.filter((q) => q.name.toLowerCase().includes(wanted));
    if (similar.length === 0) return fail('not_found', msg('saved_not_found', { ref }));
    return fail('not_found', msg('saved_not_found_similar', { ref, names: names(similar) }), { similar: similar.slice(0, LISTED_NAMES).map(describe) });
}

const SAVED_SCOPE: OptionSpec = { name: 'scope', kind: 'string', value: '<scope>', choices: ['mine', 'shared', 'all'], description: 'Whose queries: mine, shared or all (default)' };

const listSpec: CommandSpec = {
    path: ['data', 'saved', 'list'],
    aliases: ['ls'],
    description: 'List the saved queries you can see (all sources unless --source is given)',
    options: [
        SAVED_SCOPE,
        { name: 'q', aliases: ['filter'], kind: 'string', value: '<text>', description: 'Only queries whose name or description contains the text (also the first word)' },
        { name: 'page', kind: 'string', value: '<n>', description: 'Page number, from 1' },
        { name: 'size', kind: 'string', value: '<n>', description: 'Queries per page (default 20, at most 100)' },
        { name: 'all', kind: 'boolean', description: 'Follow every page, up to --max-rows' },
        { name: 'max-rows', kind: 'string', value: '<n>', description: 'With --all the most queries collected (default 10000)' },
    ],
    examples: ['data saved list --json', 'data saved list nightly --source main'],
    async run(inv) {
        const source = await optionalSource(inv);
        if (isOutcome(source)) return source;
        const unsupported = source ? inv.require(source, 'savedQueries', WHAT) : null;
        if (unsupported) return unsupported;
        const q = inv.opts.str('q') ?? (inv.opts.positionals.join(' ').trim() || undefined);
        const scope = inv.opts.str('scope');
        const size = inv.opts.int('size', 1, 100) ?? 20;
        const request = (page: number) => ({ source: source?.name, q, ...(scope ? { scope } : {}), page, size });
        const writer = inv.context.writer;
        const render = (items: Saved[], total: number | undefined, capped = false): void => {
            if (items.length === 0) {
                writer.writeInfo(inv.say(q ? msg('no_saved_queries_match', { query: sanitizeLine(q) }) : msg('no_saved_queries')));
                return;
            }
            writer.writeTable(['name', 'source', 'shared', 'owner', 'updated'], items.map(row));
            writer.writeln(writer.wrapInColor(`${count(total ?? items.length)} saved ${(total ?? items.length) === 1 ? 'query' : 'queries'}`, CliForegroundColor.White));
            if (capped) writer.writeln('(stopped at the --max-rows limit; there are more)');
        };
        if (inv.opts.bool('all')) {
            const walked = await followPages(
                { page: inv.opts.int('page', 1, 1000000) ?? 1, size },
                false,
                capOf(inv),
                size,
                (read) => inv.call((signal) => api.listSavedQueries(inv.env(), request(read.page), signal)),
                (d) => ({ count: d.items?.length ?? 0, total: d.total }),
            );
            if (walked.failure) return savedFailure(inv, walked.failure, source, true);
            const items = walked.pages.flatMap((p) => p.items ?? []).slice(0, capOf(inv)) as Saved[];
            const last = walked.pages[walked.pages.length - 1];
            const data = { items, total: walked.capped ? (last?.total ?? items.length) : items.length, capped: walked.capped };
            return succeed(data, { human: () => render(items, data.total, walked.capped) });
        }
        const result = await inv.call((signal) => api.listSavedQueries(inv.env(), request(inv.opts.int('page', 1, 1000000) ?? 1), signal));
        if (result.kind !== 'ok') return savedFailure(inv, result, source, true);
        return succeed(result.data, { raw: result.raw, human: () => render((result.data.items ?? []) as Saved[], result.data.total) });
    },
};
const listCommand = defineCommand(listSpec);

/** The source named by `--source`, if any (saved commands do not fall back to a default source). */
async function optionalSource(inv: Invocation): Promise<DataExplorerSourceInfo | undefined | Outcome> {
    if (inv.opts.str('source') === undefined) return undefined;
    return inv.resolveSource();
}

const showCommand = defineCommand({
    path: ['data', 'saved', 'show'],
    aliases: ['get'],
    description: 'Show a saved query: its text, parameters, source and sharing',
    options: [],
    examples: ['data saved show "daily report" --json'],
    async run(inv) {
        const ref = inv.opts.positionals.join(' ').trim();
        if (!ref) return fail('usage', msg('saved_ref_show'));
        const found = await findSaved(inv, ref);
        if (isOutcome(found)) return found;
        return succeed(found, { human: () => writeSaved(inv, found) });
    },
});

const saveCommand = defineCommand({
    path: ['data', 'saved', 'save'],
    aliases: ['create'],
    description: 'Save a query under a name (private to you unless --shared)',
    options: [
        ...QUERY_TEXT_OPTIONS,
        { name: 'description', aliases: ['d'], kind: 'string', value: '<text>', description: 'What the query is for' },
        { name: 'shared', kind: 'boolean', description: 'Share it with everyone who may use the source (needs data:manage)' },
        { name: 'any-source', kind: 'boolean', description: 'Save it for every source of one language instead of one source (needs --language)' },
        { name: 'language', kind: 'string', value: '<language>', description: 'With --any-source: sql, json, redis, elasticsearch, ...' },
    ],
    examples: ['data saved save "active users" "SELECT * FROM users WHERE active = 1" --source main --shared'],
    async run(inv) {
        const name = inv.opts.positionals[0];
        if (!name) return fail('usage', msg('saved_name_missing'));
        const anySource = inv.opts.bool('any-source') === true;
        let source: DataExplorerSourceInfo | undefined;
        if (!anySource) {
            const resolved = await inv.resolveSource();
            if (isOutcome(resolved)) return resolved;
            source = resolved;
            const unsupported = inv.require(source, 'savedQueries', WHAT);
            if (unsupported) return unsupported;
        } else if (!inv.opts.str('language')) {
            return fail('usage', msg('any_source_language'));
        }
        const read = await readQuery(inv, 1);
        if (isOutcome(read)) return read;
        const result = await inv.call((signal) =>
            api.createSavedQuery(
                inv.env(),
                {
                    name,
                    ...(inv.opts.str('description') !== undefined ? { description: inv.opts.str('description') } : {}),
                    source: source ? source.name : null,
                    ...(anySource ? { language: inv.opts.str('language') } : {}),
                    query: read.query,
                    ...(read.parameters !== undefined ? { parameters: read.parameters } : {}),
                    shared: inv.opts.bool('shared') === true,
                },
                signal,
            ),
        );
        if (result.kind !== 'ok') return savedFailure(inv, result, source, true);
        return succeed(result.data, { raw: result.raw, human: () => inv.context.writer.writeSuccess(inv.say(msg('saved_saved', { name: sanitizeLine(result.data.name), id: sanitizeLine(result.data.id) }))) });
    },
});

const updateCommand = defineCommand({
    path: ['data', 'saved', 'update'],
    aliases: ['edit'],
    description: 'Change a saved query: its text, name, description, parameters, source or sharing (only what you pass changes)',
    options: [
        ...QUERY_TEXT_OPTIONS,
        { name: 'name', kind: 'string', value: '<new name>', description: 'Rename it' },
        { name: 'description', aliases: ['d'], kind: 'string', value: '<text>', description: 'A new description' },
        { name: 'shared', kind: 'boolean', description: 'Share it (--no-shared makes it private; needs data:manage)' },
        { name: 'clear-params', kind: 'boolean', description: 'Remove the stored parameters' },
        { name: 'expected-version', kind: 'string', value: '<n>', description: 'The version you read; the change is refused (version_conflict) when it moved. Default: the current one' },
        { name: 'version', kind: 'string', value: '<n>', description: 'The version you read; the change is refused (version_conflict) when it moved. Default: the current one' },
    ],
    examples: ['data saved update "active users" "SELECT * FROM users WHERE active = 1 LIMIT 100" --expected-version 3'],
    async run(inv) {
        const ref = inv.opts.positionals[0];
        if (!ref) return fail('usage', msg('saved_ref_update'));
        const current = await findSaved(inv, ref);
        if (isOutcome(current)) return current;
        const text = await inv.queryText(1);
        if (isOutcome(text)) return text;
        const newSource = inv.opts.str('source');
        const parameters = readParameters(inv.opts);
        const version = inv.opts.int('expected-version', 1, 1000000000) ?? inv.opts.int('version', 1, 1000000000) ?? current.version ?? 1;
        const result = await inv.call((signal) =>
            api.updateSavedQuery(
                inv.env(),
                current.id,
                {
                    name: inv.opts.str('name') ?? current.name,
                    description: inv.opts.str('description') ?? current.description ?? '',
                    source: newSource ?? current.source,
                    ...(current.source === null && newSource === undefined ? { language: current.language } : {}),
                    query: text !== undefined && text.trim() !== '' ? text : current.query,
                    ...(inv.opts.bool('clear-params')
                        ? {}
                        : parameters !== undefined
                          ? { parameters }
                          : current.parameters
                            ? { parameters: current.parameters }
                            : {}),
                    shared: inv.opts.bool('shared') ?? current.shared,
                    version,
                    ...(inv.opts.bool('clear-params') ? { clearParameters: true } : {}),
                },
                signal,
            ),
        );
        if (result.kind !== 'ok') return savedFailure(inv, result);
        return succeed(result.data, { raw: result.raw, human: () => inv.context.writer.writeSuccess(inv.say(msg('saved_updated', { name: sanitizeLine(result.data.name), version: result.data.version ?? '' }))) });
    },
});

const deleteCommand = defineCommand({
    path: ['data', 'saved', 'delete'],
    aliases: ['rm'],
    description: 'Delete a saved query (asks first at the prompt; scripts pass --yes)',
    options: [{ name: 'yes', aliases: ['y'], kind: 'boolean', description: 'Delete without asking' }],
    examples: ['data saved delete "active users" --yes --json'],
    async run(inv) {
        const ref = inv.opts.positionals.join(' ').trim();
        if (!ref) return fail('usage', msg('saved_ref_delete'));
        const found = await findSaved(inv, ref);
        if (isOutcome(found)) return found;
        if (inv.opts.bool('yes') !== true) {
            if (!inv.canPrompt) {
                return fail('confirmation_required', msg('delete_confirmation', { name: found.name }), { id: found.id, name: found.name });
            }
            if (!(await inv.askYesNo(inv.say(msg('delete_prompt', { name: sanitizeLine(found.name) }))))) return fail('declined', msg('not_deleted'));
        }
        const result = await inv.call((signal) => api.deleteSavedQuery(inv.env(), found.id, signal));
        if (result.kind !== 'ok') return savedFailure(inv, result);
        return succeed({ success: true, id: found.id, name: found.name, deleted: true }, {
            human: () => inv.context.writer.writeSuccess(inv.say(msg('saved_deleted', { name: sanitizeLine(found.name) }))),
        });
    },
});

const runCommand = defineCommand({
    path: ['data', 'saved', 'run'],
    aliases: ['exec'],
    description: 'Run a saved query by name or id; --param values replace the saved parameters of the same name',
    rows: true,
    options: [
        { name: 'param', aliases: ['p'], kind: 'list', value: '<name[:type]=value>', description: 'A parameter (see `query`: typed forms such as id:integer=9007199254740993 are sent exactly); wins over the saved one' },
        { name: 'params', kind: 'string', value: '<json>', description: 'Parameters as a JSON object' },
        { name: 'request-id', kind: 'string', value: '<id>', description: 'Name the run so `data cancel <id>` can stop it' },
        { name: 'statement', kind: 'string', value: 'all|<n>', description: 'Run all statements (default) or only the n-th' },
        { name: 'yes', aliases: ['y'], kind: 'boolean', description: 'Confirm the writes of the query' },
        { name: 'max-rows', kind: 'string', value: '<n>', description: 'Keep at most n rows of each result set in the answer' },
        RAW_OPTION,
    ],
    examples: ['data saved run "orders of a customer" --param customer:number=42 --json'],
    async run(inv) {
        const ref = inv.opts.positionals.join(' ').trim();
        if (!ref) return fail('usage', msg('saved_ref_run'));
        const saved = await findSaved(inv, ref);
        if (isOutcome(saved)) return saved;
        // The source it was saved for, unless --source says otherwise; a query for any source needs one chosen
        let source: DataExplorerSourceInfo | Outcome;
        if (saved.source !== null && inv.opts.str('source') === undefined) {
            const list = await inv.sources();
            if (list.kind !== 'ok') return inv.sourcesFailure(list);
            const found = list.data.find((s) => s.name === saved.source);
            source = found ?? fail('unknown_source', msg('saved_source_unknown', { source: saved.source }));
        } else {
            source = await inv.resolveSource();
        }
        if (isOutcome(source)) return source;
        const guard = inv.exportGuard(source);
        if (guard) return guard;
        const given = readParameters(inv.opts);
        // The saved parameters are the defaults; what the caller gives wins by name
        let parameters: Parameters<typeof runQuery>[3] = saved.parameters;
        if (given !== undefined) {
            // The text of a 64-bit integer in --params is spliced as written, not parsed and written again
            const overrides = given instanceof RawJson ? splitJsonObject(given.text) : given;
            parameters = { ...(saved.parameters ?? {}), ...overrides };
        }
        return runQuery(inv, source, saved.query, parameters, readParameterTypes(inv.opts));
    },
});

export const savedCommand = defineCommand({
    path: ['data', 'saved'],
    description: 'Saved queries: list, show, save, update, delete and run',
    options: listSpec.options,
    rows: false,
    children: [listCommand, showCommand, saveCommand, updateCommand, deleteCommand, runCommand],
    examples: ['data saved list', 'data saved run <name> --json'],
    // `saved` alone is the list
    run: (inv) => listSpec.run(inv),
});
