import { quoteShellWord } from '@qodalis/cli-core';
import { Rig, hang, json, makeSource, raw, tick } from './automation-rig';
import { ALL_CAPABILITIES, makeOldSource } from './fake-console';

const NO_ESC = /\x1b/;

describe('data-explorer commands: sources, use, objects, describe, count, browse', () => {
    let rig: Rig;
    afterEach(() => rig?.dispose());

    describe('sources', () => {
        it('--json prints the server body byte for byte, only that, and hands the parsed list to the caller', async () => {
            rig = new Rig({ sources: false });
            const body = '[ {"name":"main","description":"d","language":"sql","kind":"relational","readOnly":false,"templates":[],"parameters":[],"defaultOutputFormat":"table","capabilities":{"objects":true}} ]';
            rig.on('GET', '/sources', body);
            const r = await rig.run('data-explorer sources --json');
            expect(r.stdout).toEqual([body]);
            expect(r.exitCode).toBe(0);
            expect(r.data[0].name).toBe('main');
            expect(r.stdout.join('')).not.toMatch(NO_ESC);
        });

        it('lists a table for a person and one source with its capabilities', async () => {
            rig = new Rig({ sources: [makeSource({ name: 'main', kind: 'relational' }), makeSource({ name: 'cache', language: 'redis' as any, kind: 'keyvalue', terms: { object: 'key', field: 'field' } })] });
            const list = await rig.run('data-explorer sources');
            expect(list.tables[0].headers).toEqual(['name', 'kind', 'language', 'access', 'default']);
            expect(list.tables[0].rows.map((r) => r[0])).toEqual(['main', 'cache']);
            const one = await rig.run('data-explorer sources cache');
            expect(one.output).toContain('Capabilities');
            expect(one.output).toContain('keys (each with fields)');
            expect(one.output).toContain('browse');
        });

        it('shows the masking mode next to the access, and passes the field through in JSON', async () => {
            rig = new Rig({ sources: [makeSource({ name: 'a', readOnly: true, masking: 'strict' } as any), makeSource({ name: 'b', masking: 'results' } as any), makeSource({ name: 'c', masking: 'off' } as any), makeSource({ name: 'd' })] });
            const list = await rig.run('data-explorer sources');
            expect(list.tables[0].rows.map((r) => r[3])).toEqual([
                'read-only, masked (strict)',
                'read-write, masked (results only)',
                'read-write, masking off',
                'read-write',
            ]);
            const one = await rig.run('data-explorer sources a');
            expect(one.output).toContain('masked (strict)');
            const raw = rig.json(await rig.run('data-explorer sources --json')) as any[];
            expect(raw.map((s) => s.masking)).toEqual(['strict', 'results', 'off', undefined]);
            expect('masking' in raw[3]).toBeFalse();
        });

        it('use mentions the masking once, and nothing without it', async () => {
            rig = new Rig({ sources: [makeSource({ name: 'a', masking: 'results' } as any), makeSource({ name: 'b' })] });
            const a = await rig.run('data-explorer use a');
            expect(a.output).toContain('Default source: a');
            expect(a.output.split('masked (results only)').length).toBe(2);
            const b = await rig.run('data-explorer use b');
            expect(b.output).not.toContain('mask');
            expect(rig.json(await rig.run('data-explorer use a --json'))).toEqual({ success: true, server: jasmine.any(String), source: 'a' });
        });

        it('one source as JSON; an unknown one is a failure with the names that exist', async () => {
            rig = new Rig();
            const ok = await rig.run('data-explorer sources main --json');
            expect(rig.json(ok).capabilities.objects).toBe(true);
            const bad = await rig.run('data-explorer sources nope --json');
            expect(rig.json(bad)).toEqual({ success: false, error: "Unknown data source: 'nope'. Available: main", errorCode: 'unknown_source', available: ['main'] });
            expect(bad.exitCode).toBe(1);
        });

        it('an older server (no capabilities) says so in the human view', async () => {
            rig = new Rig({ sources: [makeOldSource()] });
            const r = await rig.run('data-explorer sources main');
            expect(r.output).toContain('older than this plugin');
        });

        it('a server without the data explorer (404) says it is not installed; 401 says not signed in', async () => {
            rig = new Rig({ sources: false });
            const none = rig.json(await rig.run('data-explorer sources --json'));
            expect(none.errorCode).toBe('not_installed');
            expect(none.error).toBe('The data explorer is not installed on the server srv.');
            rig.on('GET', '/sources', json({ error: 'unauthorized' }, 401));
            const r = await rig.run('data-explorer sources --json');
            expect(rig.json(r).errorCode).toBe('unauthorized');
            const human = await rig.run('data-explorer sources');
            expect(human.stderr.join('\n')).toContain('Not signed in');
            expect(human.exitCode).toBe(1);
        });

        it('a connection failure is connection_failed', async () => {
            rig = new Rig({ sources: false });
            rig.on('GET', '/sources', () => {
                throw new TypeError('Failed to fetch');
            });
            const r = await rig.run('data-explorer sources --json');
            expect(rig.json(r)).toEqual({ success: false, error: 'Request failed: Failed to fetch', errorCode: 'connection_failed' });
        });
    });

    describe('server and source selection', () => {
        it('--server takes a configured name or a URL and refuses unknown names; no servers is a failure', async () => {
            rig = new Rig();
            await rig.run('data-explorer sources --server http://other:9 --json');
            expect(rig.calls[0].method).toBe('GET');
            const bad = await rig.run('data-explorer sources --server nope --json');
            expect(rig.json(bad).errorCode).toBe('unknown_server');
            rig.servers = [];
            const none = await rig.run('data-explorer sources --json');
            expect(rig.json(none).errorCode).toBe('no_server');
        });

        it('with several sources and none chosen, a script fails with source_required and nothing is asked', async () => {
            rig = new Rig({ sources: [makeSource({ name: 'a' }), makeSource({ name: 'b' })] });
            const r = await rig.run('data-explorer objects --json');
            const body = rig.json(r);
            expect(body.errorCode).toBe('source_required');
            expect(body.available).toEqual(['a', 'b']);
            expect(r.exitCode).toBe(2);
            expect(rig.prompts).toEqual([]);
        });

        it('at the prompt a person is asked to choose; in JSON output nobody is asked', async () => {
            rig = new Rig({ sources: [makeSource({ name: 'a' }), makeSource({ name: 'b' })] });
            rig.on('GET', '/objects', { source: 'b', items: [], total: 0 });
            rig.interactive = true;
            rig.harness.setReaderResponses('b');
            const asked = await rig.run('data-explorer objects');
            expect(rig.prompts).toEqual(['readSelect']);
            expect(rig.callsTo('/objects')[0].query.get('source')).toBe('b');
            expect(asked.exitCode).toBe(0);
            rig.prompts.length = 0;
            const machine = await rig.run('data-explorer objects --json');
            expect(rig.json(machine).errorCode).toBe('source_required');
            expect(rig.prompts).toEqual([]);
        });

        it('use remembers a source for this server; use alone shows it; --clear forgets it', async () => {
            rig = new Rig({ sources: [makeSource({ name: 'a' }), makeSource({ name: 'b' })] });
            rig.on('GET', '/objects', { source: 'b', items: [], total: 0 });
            expect(rig.json(await rig.run('data-explorer use B --json')).source).toBe('b');
            expect(rig.json(await rig.run('data-explorer use --json')).source).toBe('b');
            await rig.run('data-explorer objects --json');
            expect(rig.callsTo('/objects')[0].query.get('source')).toBe('b');
            // --source still wins
            await rig.run('data-explorer objects --source a --json');
            expect(rig.callsTo('/objects')[1].query.get('source')).toBe('a');
            expect(rig.json(await rig.run('data-explorer use --clear --json')).source).toBeNull();
            expect(rig.json(await rig.run('data-explorer use --json')).source).toBeNull();
            const human = await rig.run('data-explorer use a');
            expect(human.output).toContain('Default source: a');
            const unknown = await rig.run('data-explorer use zzz --json');
            expect(rig.json(unknown).errorCode).toBe('unknown_source');
        });

        it('a remembered source the server no longer has is ignored', async () => {
            rig = new Rig({ sources: [makeSource({ name: 'a' }), makeSource({ name: 'b' })] });
            await rig.run('data-explorer use a');
            rig.on('GET', '/sources', [makeSource({ name: 'b' }), makeSource({ name: 'c' })]);
            const r = await rig.run('data-explorer objects --json');
            expect(rig.json(r).errorCode).toBe('source_required');
        });

        it('an unknown --source lists the sources', async () => {
            rig = new Rig();
            const r = await rig.run('data-explorer objects --source nope --json');
            expect(rig.json(r).errorCode).toBe('unknown_source');
        });
    });

    describe('option errors', () => {
        it('are failures with errorCode usage, as JSON when machine output was asked', async () => {
            rig = new Rig();
            for (const line of [
                'data-explorer objects --json --nope',
                'data-explorer objects --size 0 --json',
                'data-explorer objects --size=abc --json',
                'data-explorer objects --json --output csv',
                'data-explorer objects --output xml --json',
                'data-explorer describe --json',
            ]) {
                const r = await rig.run(line);
                expect(rig.json(r).errorCode).withContext(line).toBe('usage');
                expect(r.exitCode).withContext(line).toBe(1);
            }
            expect(rig.calls.filter((c) => c.path === '/objects').length).toBe(0);
        });

        it('csv is only for commands that return rows', async () => {
            rig = new Rig();
            const r = await rig.run('data-explorer describe orders --output csv');
            expect(rig.json(r).errorCode).toBe('usage');
            expect(rig.json(r).error).toContain('only for commands that return rows');
            expect(r.exitCode).toBe(1);
        });
    });

    describe('objects', () => {
        it('sends source, filter, namespace, page and size; default page 1 size 50; prints the answer as sent', async () => {
            rig = new Rig();
            const body = '{"source":"main","items":[{"name":"orders","label":"orders","type":"table"}],"total":1}';
            rig.on('GET', '/objects', body);
            const r = await rig.run('data-explorer objects --q ord --namespace public --page 2 --size 10 --json');
            const q = rig.callsTo('/objects')[0].query;
            expect(Object.fromEntries(q)).toEqual({ source: 'main', q: 'ord', namespace: 'public', page: '2', size: '10' });
            expect(r.stdout).toEqual([body]);
            await rig.run('data-explorer objects order items --json');
            expect(Object.fromEntries(rig.callsTo('/objects')[1].query)).toEqual({ source: 'main', q: 'order items', page: '1', size: '50' });
        });

        it('a cursor source is walked by cursor, never by page; the cursor is the exact text', async () => {
            rig = new Rig({ sources: [makeSource({ name: 'cache', terms: { object: 'key', field: 'field' }, capabilities: { ...ALL_CAPABILITIES, browse: 'cursor' } })] });
            rig.on('GET', '/objects', { source: 'cache', items: [{ name: 'k', label: 'k', type: 'string' }], nextCursor: '18446744073709551615' });
            const r = await rig.run('data-explorer objects --cursor 18446744073709551615 --size 20 --json');
            expect(Object.fromEntries(rig.callsTo('/objects')[0].query)).toEqual({ source: 'cache', size: '20', cursor: '18446744073709551615' });
            expect(rig.json(r).nextCursor).toBe('18446744073709551615');
            await rig.run('data-explorer objects --json');
            expect(rig.callsTo('/objects')[1].query.has('page')).toBeFalse();
            const human = await rig.run('data-explorer objects');
            expect(human.output).toContain('more: --cursor 18446744073709551615');
            expect(human.output).toContain('key');
        });

        it('--all follows every page and says how many; --max-rows caps it', async () => {
            rig = new Rig();
            const all = Array.from({ length: 5 }, (_, i) => ({ name: `t${i}`, label: `t${i}`, type: 'table' }));
            rig.on('GET', '/objects', (call) => {
                const page = Number(call.query.get('page'));
                const size = Number(call.query.get('size'));
                return json({ source: 'main', items: all.slice((page - 1) * size, page * size), total: 5 });
            });
            const r = await rig.run('data-explorer objects --all --size 2 --json');
            const body = rig.json(r);
            expect(body.items.map((o: any) => o.name)).toEqual(['t0', 't1', 't2', 't3', 't4']);
            expect(body.total).toBe(5);
            expect(body.capped).toBeFalse();
            expect(rig.callsTo('/objects').length).toBe(3);
            const capped = rig.json(await rig.run('data-explorer objects --all --size 2 --max-rows 3 --json'));
            expect(capped.items.length).toBe(3);
            expect(capped.capped).toBeTrue();
            expect(capped.total).toBe(5);
        });

        it('--all over a cursor source follows nextCursor', async () => {
            rig = new Rig({ sources: [makeSource({ name: 'cache', terms: { object: 'key', field: 'field' }, capabilities: { ...ALL_CAPABILITIES, browse: 'cursor' } })] });
            rig.on('GET', '/objects', (call) => {
                const c = call.query.get('cursor');
                return json(c === null ? { source: 'cache', items: [{ name: 'a', label: 'a', type: 's' }], nextCursor: '7' } : { source: 'cache', items: [{ name: 'b', label: 'b', type: 's' }] });
            });
            const body = rig.json(await rig.run('data-explorer objects --all --json'));
            expect(body.items.map((o: any) => o.name)).toEqual(['a', 'b']);
            expect(body.capped).toBeFalse();
            expect(rig.callsTo('/objects')[1].query.get('cursor')).toBe('7');
        });

        it('ndjson is one item per line; human output is a table with a count', async () => {
            rig = new Rig();
            rig.on('GET', '/objects', { source: 'main', items: [{ name: 'a', label: 'a', type: 'table', rows: 1200 }, { name: 'b', label: 'b', type: 'view' }], total: 2 });
            const nd = await rig.run('data-explorer objects --output ndjson');
            expect(nd.stdout.map((l) => JSON.parse(l).name)).toEqual(['a', 'b']);
            const human = await rig.run('data-explorer objects');
            expect(human.tables[0].headers).toEqual(['name', 'type', 'rows']);
            expect(human.tables[0].rows[0]).toEqual(['a', 'table', '1,200']);
            expect(human.output).toContain('2 tables');
        });

        it('an empty list and control characters in names', async () => {
            rig = new Rig();
            rig.on('GET', '/objects', { source: 'main', items: [], total: 0 });
            expect((await rig.run('data-explorer objects --q zz')).output).toContain('No tables match "zz".');
            rig.on('GET', '/objects', { source: 'main', items: [{ name: 'evil\x1b[2J\x07', label: 'x', type: 'table\x1b[0m' }], total: 1 });
            const human = await rig.run('data-explorer objects');
            expect(human.output).not.toMatch(NO_ESC);
            expect(human.output).not.toContain('\x07');
        });

        it('not supported: by the source, by an older server, by a server without the route', async () => {
            rig = new Rig({ sources: [makeSource({ capabilities: { ...ALL_CAPABILITIES, objects: false } })] });
            const a = rig.json(await rig.run('data-explorer objects --json'));
            expect(a.errorCode).toBe('not_supported');
            expect(a.error).toContain("source 'main'");
            expect(rig.callsTo('/objects').length).toBe(0);
            rig = new Rig({ sources: [makeOldSource()] });
            expect(rig.json(await rig.run('data-explorer objects --json')).error).toContain('older than this plugin');
            rig = new Rig();
            rig.on('GET', '/objects', json({ error: 'Not found' }, 404));
            expect(rig.json(await rig.run('data-explorer objects --json')).errorCode).toBe('not_supported');
        });
    });

    describe('schema (the route every server has)', () => {
        const body = '{"source":"main","tables":[{"name":"orders","type":"table","columns":[{"name":"id","type":"int","nullable":false,"primaryKey":true}]},{"name":"users","type":"view","columns":[]}]}';

        it('--json prints the schema as sent, works on an older server, and one object is filtered here', async () => {
            rig = new Rig({ sources: [makeOldSource()] });
            rig.on('GET', '/schema', body);
            const all = await rig.run('data-explorer schema --json');
            expect(all.stdout).toEqual([body]);
            expect(rig.callsTo('/schema')[0].query.get('source')).toBe('main');
            const one = rig.json(await rig.run('data-explorer schema ORDERS --json'));
            expect(one.tables.map((t: any) => t.name)).toEqual(['orders']);
            expect(rig.json(await rig.run('data-explorer schema nope --json')).errorCode).toBe('unknown_object');
        });

        it('shows a table of objects, or the columns of one', async () => {
            rig = new Rig();
            rig.on('GET', '/schema', body);
            const list = await rig.run('data-explorer schema');
            expect(list.tables[0].rows).toEqual([['orders', 'table', '1'], ['users', 'view', '0']]);
            const one = await rig.run('data-explorer schema orders');
            expect(one.tables[0].rows).toEqual([['id', 'int', 'no', 'primary']]);
        });
    });

    describe('describe and count', () => {
        it('describe sends the object as one name (spaces, quotes, dots) and prints the answer as sent', async () => {
            rig = new Rig();
            const body = '{"source":"main","object":{"name":"order items","label":"order items","type":"table"},"fields":[],"indexes":[],"references":[],"properties":[]}';
            rig.on('GET', '/objects/describe', body);
            const r = await rig.run('data-explorer describe order items --json');
            expect(r.stdout).toEqual([body]);
            expect(rig.callsTo('/objects/describe')[0].query.get('object')).toBe('order items');
            await rig.run(`data-explorer describe ${quoteShellWord('a."b"; DROP')} --json`);
            expect(rig.callsTo('/objects/describe')[1].query.get('object')).toBe('a."b"; DROP');
        });

        it('human describe shows fields, indexes, references, properties and the sample', async () => {
            rig = new Rig();
            rig.on('GET', '/objects/describe', {
                source: 'main',
                object: { name: 'orders', label: 'orders', type: 'table' },
                fields: [{ name: 'id', type: 'int', key: 'primary', nullable: false }, { name: 'cid', type: 'int', key: 'foreign', references: { object: 'customers', field: 'id' }, masked: true }],
                indexes: [{ name: 'pk', fields: ['id'], unique: true, primary: true }],
                references: [{ name: 'fk', fields: ['cid'], object: 'customers', referencedFields: ['id'] }],
                properties: [{ name: 'rows', value: '24' }],
                sample: { columns: ['id'], rows: [[1]], rowCount: 1, truncated: false, executionTime: 1 },
            });
            const r = await rig.run('data-explorer describe orders');
            expect(r.tables[0].headers).toEqual(['column', 'type', 'key', 'nullable', 'default', 'masked']);
            expect(r.tables[0].rows[1][2]).toBe('foreign -> customers.id');
            expect(r.output).toContain('Indexes:');
            expect(r.output).toContain('References:');
            expect(r.output).toContain('rows: 24');
            expect(r.output).toContain('Sample:');
        });

        it('an unknown object keeps its code (not mistaken for an older server)', async () => {
            rig = new Rig();
            rig.on('GET', '/objects/describe', json({ error: "Unknown object: 'x'", errorCode: 'unknown_object' }, 404));
            const body = rig.json(await rig.run('data-explorer describe x --json'));
            expect(body).toEqual({ success: false, error: "Unknown object: 'x'", errorCode: 'unknown_object' });
        });

        it('count: raw answer, human text with "about" for an estimate, nouns by source kind', async () => {
            rig = new Rig();
            const body = '{"source":"main","object":"orders","count":1204,"estimated":false}';
            rig.on('POST', '/objects/count', body);
            const r = await rig.run('data-explorer count orders --json');
            expect(r.stdout).toEqual([body]);
            expect(rig.callsTo('/objects/count')[0].body).toEqual({ source: 'main', object: 'orders' });
            expect((await rig.run('data-explorer count orders')).output).toBe('1,204 rows');
            rig.on('POST', '/objects/count', { source: 'main', object: 'orders', count: 9000, estimated: true });
            expect((await rig.run('data-explorer count orders')).output).toBe('about 9,000 rows');
        });

        it('count and describe are not supported where the capability is missing', async () => {
            rig = new Rig({ sources: [makeSource({ capabilities: { ...ALL_CAPABILITIES, count: false, describe: false } })] });
            expect(rig.json(await rig.run('data-explorer count x --json')).errorCode).toBe('not_supported');
            expect(rig.json(await rig.run('data-explorer describe x --json')).errorCode).toBe('not_supported');
            expect(rig.calls.filter((c) => c.path !== '/sources').length).toBe(0);
        });
    });

    describe('browse', () => {
        const answer = (rows: unknown[], extra: object = {}) => ({
            success: true, source: 'main', error: null, columns: ['id', 'name'], columnTypes: ['bigint', 'text'], rows, rowCount: rows.length, truncated: false, executionTime: 2, page: 1, size: 2, total: 5, ...extra,
        });

        it('sends the request as asked and prints the answer byte for byte (a 64-bit id stays a string)', async () => {
            rig = new Rig();
            const body = '{"success":true,"source":"main","error":null,"columns":["id"],"columnTypes":["bigint"],"rows":[["9007199254740993"]],"rowCount":1,"truncated":false,"executionTime":1,"page":1,"size":2,"total":5}';
            rig.on('POST', '/objects/browse', body);
            const r = await rig.run('data-explorer browse orders --page 3 --size 2 --sort created:desc --request-id 0042 --json');
            expect(rig.callsTo('/objects/browse')[0].body).toEqual({ source: 'main', object: 'orders', page: 3, size: 2, sort: { field: 'created', descending: true }, requestId: '0042' });
            expect(r.stdout).toEqual([body]);
            expect(r.data.rows[0][0]).toBe('9007199254740993');
            await rig.run('data-explorer browse orders --sort created:asc --json');
            expect(rig.callsTo('/objects/browse')[1].body.sort).toEqual({ field: 'created' });
            expect(typeof rig.callsTo('/objects/browse')[1].body.requestId).toBe('string');
        });

        it('--fields keeps those fields (array and document rows) and refuses a field that is not there', async () => {
            rig = new Rig();
            rig.on('POST', '/objects/browse', answer([[1, 'a'], [2, 'b']]));
            const body = rig.json(await rig.run('data-explorer browse orders --fields name --json'));
            expect(body.columns).toEqual(['name']);
            expect(body.columnTypes).toEqual(['text']);
            expect(body.rows).toEqual([['a'], ['b']]);
            const bad = rig.json(await rig.run('data-explorer browse orders --fields nope --json'));
            expect(bad.errorCode).toBe('unknown_field');
            expect(bad.available).toEqual(['id', 'name']);
            rig.on('POST', '/objects/browse', answer([{ id: 1, name: 'a' }], { columns: null, columnTypes: undefined }));
            expect(rig.json(await rig.run('data-explorer browse orders --fields id --json')).rows).toEqual([{ id: 1 }]);
        });

        it('--all follows pages into one answer and --max-rows caps it', async () => {
            rig = new Rig();
            const rows = [[1, 'a'], [2, 'b'], [3, 'c'], [4, 'd'], [5, 'e']];
            rig.on('POST', '/objects/browse', (call) => {
                const { page, size } = call.body;
                return json(answer(rows.slice((page - 1) * size, page * size), { page, size }));
            });
            const body = rig.json(await rig.run('data-explorer browse orders --all --size 2 --json'));
            expect(body.rows.length).toBe(5);
            expect(body.rowCount).toBe(5);
            expect(body.capped).toBeFalse();
            expect(body.pages).toBe(3);
            expect(body.page).toBeUndefined();
            const capped = rig.json(await rig.run('data-explorer browse orders --all --size 2 --max-rows 3 --json'));
            expect(capped.rows).toEqual(rows.slice(0, 3));
            expect(capped.capped).toBeTrue();
            expect(capped.truncated).toBeTrue();
        });

        it('--all over a cursor source follows nextCursor and gives it back when capped', async () => {
            rig = new Rig({ sources: [makeSource({ name: 'cache', terms: { object: 'key', field: 'field' }, capabilities: { ...ALL_CAPABILITIES, browse: 'cursor', browseSort: false } })] });
            rig.on('POST', '/objects/browse', (call) => {
                const c = call.body.cursor;
                return json(answer([[c ?? 'first', 'x']], { page: undefined, total: undefined, nextCursor: c === undefined ? '10' : c === '10' ? '20' : undefined }));
            });
            const full = rig.json(await rig.run('data-explorer browse k --all --json'));
            expect(full.rows.length).toBe(3);
            expect(full.nextCursor).toBeUndefined();
            expect(rig.callsTo('/objects/browse')[0].body.page).toBeUndefined();
            const capped = rig.json(await rig.run('data-explorer browse k --all --max-rows 2 --json'));
            expect(capped.rows.length).toBe(2);
            expect(capped.nextCursor).toBe('20');
            expect(capped.capped).toBeTrue();
        });

        it('a sort on a source that cannot sort, and browse on one that cannot browse, are not supported', async () => {
            rig = new Rig({ sources: [makeSource({ capabilities: { ...ALL_CAPABILITIES, browseSort: false } })] });
            expect(rig.json(await rig.run('data-explorer browse t --sort id --json')).errorCode).toBe('not_supported');
            rig = new Rig({ sources: [makeSource({ capabilities: { ...ALL_CAPABILITIES, browse: false } })] });
            expect(rig.json(await rig.run('data-explorer browse t --json')).errorCode).toBe('not_supported');
        });

        it('ndjson is one row object per line, csv is a header and rows, human is a table with where you are', async () => {
            rig = new Rig();
            rig.on('POST', '/objects/browse', answer([[1, 'a'], [2, 'b']]));
            const nd = await rig.run('data-explorer browse orders --output ndjson');
            expect(nd.stdout).toEqual(['{"id":1,"name":"a"}', '{"id":2,"name":"b"}']);
            expect((await rig.run('data-explorer browse orders --output csv')).stdout).toEqual(['id,name\n1,a\n2,b']);
            const human = await rig.run('data-explorer browse orders');
            expect(human.tables[0].headers).toEqual(['id', 'name']);
            expect(human.output).toContain('page 1 of 3, 5 rows in total (more: --page 2)');
        });

        it('a source that does not allow exports refuses machine output but still shows a table', async () => {
            rig = new Rig({ sources: [makeSource({ canExport: false })] });
            rig.on('POST', '/objects/browse', answer([[1, 'a']]));
            expect(rig.json(await rig.run('data-explorer browse orders --json')).errorCode).toBe('forbidden');
            expect(rig.callsTo('/objects/browse').length).toBe(0);
            expect((await rig.run('data-explorer browse orders')).exitCode).toBe(0);
        });

        it('Ctrl+C: the call is aborted, the server is told to stop that run, and the command fails as cancelled', async () => {
            rig = new Rig();
            rig.on('POST', '/objects/browse', hang);
            rig.on('POST', '/cancel', () => new Response(null, { status: 204 }));
            const pending = rig.run('data-explorer browse orders --request-id run-1 --json');
            await tick();
            rig.lastContext.onAbort.next();
            const r = await pending;
            expect(rig.json(r)).toEqual({ success: false, error: 'Cancelled.', errorCode: 'cancelled' });
            expect(r.exitCode).toBe(1);
            await tick();
            expect(rig.callsTo('/cancel')[0].body).toEqual({ requestId: 'run-1' });
        });
    });
});
