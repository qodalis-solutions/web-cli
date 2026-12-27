import { CommandRig } from './server-command-rig';
import { Rig, json, makeSource } from './automation-rig';
import { ALL_CAPABILITIES } from './fake-console';

const CAPS = { ...ALL_CAPABILITIES, relations: true, access: true };
const SOURCES = [makeSource({ name: 'main', capabilities: CAPS }), makeSource({ name: 'other', capabilities: CAPS })];
const RESULT = { success: true, source: 'main', language: 'sql', defaultOutputFormat: 'table', executionTime: 2, columns: ['id'], columnTypes: ['integer'], rows: [[1]], rowCount: 1, truncated: false, error: null };
const DETAILS = { source: 'main', object: { name: 'orders', type: 'table' }, fields: [], indexes: [], references: [], properties: {} };
const RELATIONS = { source: 'main', truncated: false, total: 0, objects: [], relations: [] };
const ACCESS = { source: 'main', account: { name: 'app' }, server: 'x', readOnlySource: false, summary: { read: 'all', write: 'none', ddl: 'none', admin: 'no' }, objects: { items: [], total: 0 }, notes: [] };

interface Form {
    /** The command and its words after the source, as typed. */
    command: string;
    rest: string;
    /** The sub-command of the server's `data` command. */
    path: string;
    answer: unknown;
    /** The route of the REST fallback. */
    route: { method: string; path: string; answer: unknown };
}

/** Every sub-command whose server form is `<command> <source> <rest...>`. */
const FORMS: Form[] = [
    { command: 'schema', rest: '', path: 'schema', answer: { source: 'main', tables: [] }, route: { method: 'GET', path: '/schema', answer: { source: 'main', tables: [] } } },
    { command: 'objects', rest: '--q user --size 10', path: 'objects', answer: { source: 'main', items: [], total: 0 }, route: { method: 'GET', path: '/objects', answer: { source: 'main', items: [], total: 0 } } },
    { command: 'describe', rest: 'orders', path: 'describe', answer: DETAILS, route: { method: 'GET', path: '/objects/describe', answer: DETAILS } },
    { command: 'count', rest: 'orders', path: 'count', answer: { source: 'main', object: 'orders', count: 4, estimated: false }, route: { method: 'POST', path: '/objects/count', answer: { source: 'main', object: 'orders', count: 4, estimated: false } } },
    { command: 'browse', rest: 'orders --size 5', path: 'browse', answer: { ...RESULT, size: 5, page: 1, total: 1 }, route: { method: 'POST', path: '/objects/browse', answer: { ...RESULT, size: 5, page: 1, total: 1 } } },
    { command: 'query', rest: '"SELECT 1"', path: 'query', answer: RESULT, route: { method: 'POST', path: '/execute', answer: RESULT } },
    { command: 'explain', rest: '"SELECT 1"', path: 'explain', answer: { source: 'main', format: 'text', text: 'Scan', raw: 'Scan' }, route: { method: 'POST', path: '/explain', answer: { source: 'main', format: 'text', text: 'Scan', raw: 'Scan' } } },
    { command: 'export', rest: '"SELECT 1" --format csv --stdout', path: 'export', answer: { source: 'main', format: 'csv', rows: 1, truncated: false, maxRows: 10000, content: 'a\n1\n' }, route: { method: 'POST', path: '/export', answer: new Response('a\n1\n', { headers: { 'Content-Type': 'text/csv', 'Content-Disposition': 'attachment; filename="x.csv"' } }) } },
    { command: 'relations', rest: '--limit 20', path: 'relations', answer: RELATIONS, route: { method: 'GET', path: '/relations', answer: RELATIONS } },
    { command: 'access', rest: '--size 20', path: 'access', answer: ACCESS, route: { method: 'GET', path: '/access', answer: ACCESS } },
];

/** The forms a person may type for the same request. */
function variants(form: Form): { name: string; setup?: string; line: string }[] {
    const rest = form.rest ? ` ${form.rest}` : '';
    return [
        { name: 'positional', line: `data ${form.command} main${rest} --json` },
        { name: '--source', line: `data ${form.command}${rest} --source main --json` },
        { name: 'default source', setup: 'data use main', line: `data ${form.command}${rest} --json` },
    ];
}

const withoutId = (rawArgs: Record<string, unknown>): Record<string, unknown> => {
    const { 'request-id': _id, ...rest } = rawArgs;
    return rest;
};

describe('one syntax: the source first, as on the server (data <command> <source> <rest...>)', () => {
    let rig: Rig;
    afterEach(() => rig?.dispose());

    describe('with the server data command: the three forms run the same server command line', () => {
        for (const form of FORMS) {
            it(`data ${form.command}`, async () => {
                const seen: string[] = [];
                for (const v of variants(form)) {
                    const command = new CommandRig({ sources: SOURCES });
                    rig = command;
                    command.answer(form.path, { body: form.answer });
                    if (v.setup) await command.run(v.setup);
                    const result = await command.run(v.line);
                    expect(result.exitCode).withContext(v.name).toBe(0);
                    const call = command.callsOf(form.path)[0];
                    expect(call).withContext(v.name).toBeDefined();
                    expect(call.positionals[0]).withContext(`${v.name}: the source is the first argument`).toBe('main');
                    seen.push(JSON.stringify({ positionals: call.positionals, rawArgs: withoutId(call.rawArgs) }));
                    expect(command.calls.length).withContext(`${v.name}: no REST call`).toBe(0);
                    command.dispose();
                }
                expect(seen[1]).withContext('--source = positional').toBe(seen[0]);
                expect(seen[2]).withContext('default source = positional').toBe(seen[0]);
            });
        }
    });

    describe('against the REST fallback (no data command): the three forms send the same request', () => {
        for (const form of FORMS) {
            it(`data ${form.command}`, async () => {
                const seen: string[] = [];
                for (const v of variants(form)) {
                    const plain = new Rig({ sources: SOURCES });
                    rig = plain;
                    plain.on(form.route.method, form.route.path, form.route.answer as any);
                    if (v.setup) await plain.run(v.setup);
                    const result = await plain.run(v.line);
                    expect(result.exitCode).withContext(`${v.name}: ${result.stdout.join(' ')} ${result.stderr.join(' ')}`).toBe(0);
                    const call = plain.callsTo(form.route.path, form.route.method)[0];
                    expect(call).withContext(v.name).toBeDefined();
                    const body = call.body ? { ...call.body, requestId: undefined } : undefined;
                    seen.push(JSON.stringify({ query: [...call.query.entries()].filter(([k]) => k !== 'requestId'), body }));
                    plain.dispose();
                }
                expect(seen[1]).toBe(seen[0]);
                expect(seen[2]).toBe(seen[0]);
            });
        }
    });

    describe('the rules', () => {
        it('a first word that is not a source is the rest: with a default source, or the only source', async () => {
            const command = new CommandRig({ sources: [SOURCES[0]] });
            rig = command;
            command.answer('describe', { body: DETAILS });
            await command.run('data describe orders --json');
            expect(command.callsOf('describe')[0].positionals).toEqual(['main', 'orders']);
        });

        it('several sources, no default and no --source: usage error naming the sources, exit 2, nothing asked, nothing sent', async () => {
            const command = new CommandRig({ sources: SOURCES });
            rig = command;
            command.answer('describe', { body: DETAILS });
            const result = await command.run('data describe orders --json');
            expect(result.exitCode).toBe(2);
            const body = command.json(result);
            expect(body.errorCode).toBe('source_required');
            expect(body.available).toEqual(['main', 'other']);
            expect(command.callsOf('describe').length).toBe(0);
            expect(command.prompts).toEqual([]);
        });

        it('--source wins over a first word that is also a source name: the word is part of the rest', async () => {
            const command = new CommandRig({ sources: SOURCES });
            rig = command;
            command.answer('describe', { body: DETAILS });
            await command.run('data describe other --source main --json');
            expect(command.callsOf('describe')[0].positionals).toEqual(['main', 'other']);
        });

        it('a word that is a source name is the source, also when an object has that name (write --source to mean the object)', async () => {
            const command = new CommandRig({ sources: SOURCES });
            rig = command;
            command.answer('count', { body: DETAILS });
            await command.run('data count other orders --json');
            expect(command.callsOf('count')[0].positionals).toEqual(['other', 'orders']);
        });

        it('data query takes the query text after the source; a text that is a source name only is still the source', async () => {
            const command = new CommandRig({ sources: SOURCES });
            rig = command;
            command.answer('query', { body: RESULT });
            await command.run('data query other "select 2" --json');
            expect(command.callsOf('query')[0].positionals).toEqual(['other', 'select 2']);
        });
    });
});
