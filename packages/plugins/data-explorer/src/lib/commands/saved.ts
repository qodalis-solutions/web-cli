import { createSavedQuery, deleteSavedQuery, listSavedQueries } from '../api';
import { CliFormField } from '@qodalis/cli-core';
import { DataExplorerSavedQuery } from '../models/data-explorer-types';
import { sanitizeLine } from '../sanitize';
import { classifyQuery } from '../automation/write-guard';
import { runPager } from './pager';
import { ConsoleHost, firstLine, nameOf, reportFailure, requireCapability } from './support';

const PAGE_SIZE = 50;

/** `\saved [filter]`: the saved queries of this source (and those for any source of its language). */
export async function savedCommand(host: ConsoleHost, filter: string, command = '\\saved'): Promise<void> {
    if (!requireCapability(host, 'savedQueries', command)) return;
    const writer = host.context.writer;

    await runPager(host, async (position) => {
        const result = await host.call('Listing saved queries...', ({ signal }) =>
            listSavedQueries(
                host.env(),
                { source: host.source.name, q: filter || undefined, page: position.page, size: PAGE_SIZE },
                signal,
            ),
        );
        if (!result) return undefined;
        if (result.kind !== 'ok') {
            reportFailure(host, result, command);
            return undefined;
        }
        const items = result.data.items ?? [];
        const total = result.data.total;
        const pageCount = total !== undefined ? Math.max(1, Math.ceil(total / PAGE_SIZE)) : undefined;
        return {
            pageCount,
            hasNext: pageCount !== undefined ? position.page < pageCount : items.length >= PAGE_SIZE,
            render: async () => {
                if (items.length === 0) {
                    writer.writeInfo(filter ? `No saved queries match "${sanitizeLine(filter)}".` : 'No saved queries.');
                    return;
                }
                await host.context.view.table(
                    ['name', { header: 'shared', optional: true }, { header: 'owner', optional: true }],
                    items.map((q) => [
                        sanitizeLine(q.name),
                        q.shared ? 'shared' : '',
                        sanitizeLine(q.ownerName ?? ''),
                    ]),
                );
            },
        };
    });
}

/** `\save <name>`: saves the last run query, private to the caller. */
export async function saveCommand(host: ConsoleHost, arg: string, command = '\\save'): Promise<void> {
    if (!requireCapability(host, 'savedQueries', command)) return;
    const writer = host.context.writer;
    const name = nameOf(arg);
    if (!name) {
        writer.writeError(`Usage: ${command} <name>   (quote a name with spaces: ${command} "my query")`);
        return;
    }
    if (!host.lastQuery) {
        writer.writeInfo('No query to save: run one first.');
        return;
    }
    const query = host.lastQuery;
    const result = await host.call('Saving...', ({ signal }) =>
        createSavedQuery(host.env(), { name, source: host.source.name, query, shared: false }, signal),
    );
    if (!result) return;
    if (result.kind !== 'ok') {
        reportFailure(host, result, command);
        return;
    }
    writer.writeSuccess(`Saved "${sanitizeLine(name)}".`);
}

/**
 * `\run [name]`: runs a saved query. A saved query with parameters asks for them in a form (the saved values are the
 * defaults) and runs with the answers; one that may write is loaded into the prompt instead of run blindly. Without a
 * name a search over the saved names opens.
 */
export async function runSavedCommand(host: ConsoleHost, arg: string, command = '\\run'): Promise<void> {
    if (!requireCapability(host, 'savedQueries', command)) return;
    const saved = nameOf(arg) ? await resolveSaved(host, arg, command) : await pickSaved(host, command);
    if (!saved) return;
    const writer = host.context.writer;
    const parameters = saved.parameters && Object.keys(saved.parameters).length > 0 ? saved.parameters : undefined;
    if (parameters) {
        const answers = await host.context.reader.readForm(
            `Parameters of ${sanitizeLine(saved.name)}`,
            Object.entries(parameters).map(([name, value]) => parameterField(name, value)),
        );
        if (!answers) {
            writer.writeInfo('Not run.');
            return;
        }
        writer.writeInfo(`Running "${sanitizeLine(saved.name)}": ${firstLine(saved.query)}`);
        await host.runQuery(saved.query, answersOf(parameters, answers));
        return;
    }
    const writable = host.source.readOnly !== true;
    if (writable && classifyQuery(saved.query, host.source.language) !== 'read') {
        host.prefill(saved.query);
        writer.writeInfo(`"${sanitizeLine(saved.name)}" may write: it is in the prompt, press Enter to run it.`);
        return;
    }
    writer.writeInfo(`Running "${sanitizeLine(saved.name)}": ${firstLine(saved.query)}`);
    await host.runQuery(saved.query);
}

/** The form field of one parameter: a number, a yes/no or a text, with the saved value as its default. */
function parameterField(name: string, value: unknown): CliFormField {
    const label = sanitizeLine(name);
    const hasDefault = value !== null && value !== undefined;
    const base = { name, label, required: !hasDefault };
    if (typeof value === 'number') return { ...base, kind: 'number', default: value };
    if (typeof value === 'boolean') return { ...base, kind: 'confirm', default: value };
    if (value !== null && typeof value === 'object') return { ...base, kind: 'text', default: JSON.stringify(value) };
    return { ...base, kind: 'text', ...(hasDefault ? { default: String(value) } : {}) };
}

/** The answers as the values to send: a parameter that was saved as JSON comes back as JSON. */
function answersOf(saved: Record<string, unknown>, answers: Record<string, unknown>): Record<string, unknown> {
    const values: Record<string, unknown> = {};
    for (const [name, value] of Object.entries(answers)) {
        const was = saved[name];
        if (was !== null && typeof was === 'object' && typeof value === 'string') {
            try {
                values[name] = JSON.parse(value);
                continue;
            } catch {
                // not JSON: sent as the text it is
            }
        }
        values[name] = value;
    }
    return values;
}

/** A search over the saved names of the source; the chosen one, or undefined when the person left. */
async function pickSaved(host: ConsoleHost, command: string): Promise<DataExplorerSavedQuery | undefined> {
    if (host.context.interactive === false) {
        host.context.writer.writeError(`Usage: ${command} <name>`);
        return undefined;
    }
    const found = new Map<string, DataExplorerSavedQuery>();
    const id = await host.context.reader.readSearch('Saved query', async (query, signal) => {
        const result = await listSavedQueries(
            host.env(),
            { source: host.source.name, q: query || undefined, page: 1, size: PAGE_SIZE },
            signal,
        );
        if (result.kind !== 'ok') return [];
        const items = result.data.items ?? [];
        for (const q of items) found.set(q.id, q);
        return items.map((q) => ({
            label: sanitizeLine(q.name),
            value: q.id,
            ...(q.shared ? { description: `shared${q.ownerName ? ', ' + sanitizeLine(q.ownerName) : ''}` } : {}),
        }));
    });
    return id ? found.get(id) : undefined;
}

/** `\unsave <name>`: deletes a saved query after a question. */
export async function unsaveCommand(host: ConsoleHost, arg: string, command = '\\unsave'): Promise<void> {
    if (!requireCapability(host, 'savedQueries', command)) return;
    const saved = await resolveSaved(host, arg, command);
    if (!saved) return;
    const writer = host.context.writer;
    const yes = await host.confirm(`Delete the saved query "${sanitizeLine(saved.name)}"?`);
    if (!yes) {
        writer.writeInfo('Not deleted.');
        return;
    }
    const result = await host.call('Deleting...', ({ signal }) => deleteSavedQuery(host.env(), saved.id, signal));
    if (!result) return;
    if (result.kind !== 'ok') {
        reportFailure(host, result, command);
        return;
    }
    writer.writeSuccess(`Deleted "${sanitizeLine(saved.name)}".`);
}

/**
 * Finds the saved query a name points to: an exact name (any case) when only one has it, else the only
 * query whose name contains the text. Several matches are listed and nothing is chosen.
 */
async function resolveSaved(host: ConsoleHost, arg: string, command: string): Promise<DataExplorerSavedQuery | undefined> {
    const writer = host.context.writer;
    const name = nameOf(arg);
    if (!name) {
        writer.writeError(`Usage: ${command} <name>`);
        return undefined;
    }
    const result = await host.call('Finding the saved query...', ({ signal }) =>
        listSavedQueries(host.env(), { source: host.source.name, q: name, page: 1, size: 100 }, signal),
    );
    if (!result) return undefined;
    if (result.kind !== 'ok') {
        reportFailure(host, result, command);
        return undefined;
    }
    const items = result.data.items ?? [];
    const wanted = name.toLowerCase();
    const exact = items.filter((q) => q.name.toLowerCase() === wanted);
    const candidates = exact.length > 0 ? exact : items.filter((q) => q.name.toLowerCase().includes(wanted));
    if (candidates.length === 0) {
        writer.writeError(`No saved query named "${sanitizeLine(name)}".`);
        return undefined;
    }
    if (candidates.length > 1) {
        writer.writeError(`"${sanitizeLine(name)}" matches ${candidates.length} saved queries; be more specific:`);
        for (const q of candidates) {
            writer.writeln(`  ${sanitizeLine(q.name)}${q.shared ? ' (shared' + (q.ownerName ? ', ' + sanitizeLine(q.ownerName) : '') + ')' : ''}`);
        }
        return undefined;
    }
    return candidates[0];
}
