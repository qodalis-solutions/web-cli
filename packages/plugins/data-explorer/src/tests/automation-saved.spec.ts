import { Rig, json, makeSource } from './automation-rig';
import { ALL_CAPABILITIES, makeOldSource } from './fake-console';

const UUID = '6f9619ff-8b86-4d11-b42d-00c04fc964ff';

function saved(over: Record<string, unknown> = {}): Record<string, unknown> {
    return {
        id: UUID,
        name: 'active users',
        description: 'Users that are active',
        source: 'main',
        language: 'sql',
        query: 'SELECT * FROM users WHERE active = 1',
        shared: false,
        ownerId: 'u1',
        ownerName: 'root',
        createdAt: '2026-12-26T10:00:00.000Z',
        updatedAt: '2026-12-26T10:00:00.000Z',
        version: 3,
        ...over,
    };
}

const RUN_OK = '{"success":true,"source":"main","executionTime":1,"columns":["id"],"columnTypes":["bigint"],"rows":[["9007199254740993"]],"rowCount":1,"truncated":false,"error":null}';

describe('data-explorer saved', () => {
    let rig: Rig;
    afterEach(() => rig?.dispose());

    describe('list', () => {
        it('asks for scope, filter, source, page and size and prints the answer as sent', async () => {
            rig = new Rig();
            const body = JSON.stringify({ items: [saved()], total: 1 });
            rig.on('GET', '/saved-queries', body);
            const r = await rig.run('data-explorer saved list active --source main --scope mine --page 2 --size 5 --json');
            expect(Object.fromEntries(rig.callsTo('/saved-queries')[0].query)).toEqual({ scope: 'mine', source: 'main', q: 'active', page: '2', size: '5' });
            expect(r.stdout).toEqual([body]);
            expect(r.exitCode).toBe(0);
        });

        it('without --source lists every source; `saved` alone is the list; scope defaults to all', async () => {
            rig = new Rig({ sources: [makeSource({ name: 'a' }), makeSource({ name: 'b' })] });
            rig.on('GET', '/saved-queries', { items: [saved(), saved({ id: 'x', name: 'other', source: null, shared: true })], total: 2 });
            const r = await rig.run('data-explorer saved');
            expect(Object.fromEntries(rig.callsTo('/saved-queries')[0].query)).toEqual({ scope: 'all', page: '1', size: '20' });
            expect(r.tables[0].headers).toEqual(['name', 'source', 'shared', 'owner', 'updated']);
            expect(r.tables[0].rows[1][1]).toBe('(any source)');
            expect(r.output).toContain('2 saved queries');
            expect(rig.json(await rig.run('data-explorer saved list --json')).total).toBe(2);
        });

        it('--all follows the pages; --max-rows caps', async () => {
            rig = new Rig();
            const all = Array.from({ length: 5 }, (_, i) => saved({ id: `id${i}`, name: `q${i}` }));
            rig.on('GET', '/saved-queries', (call) => {
                const page = Number(call.query.get('page'));
                const size = Number(call.query.get('size'));
                return json({ items: all.slice((page - 1) * size, page * size), total: 5 });
            });
            const full = rig.json(await rig.run('data-explorer saved list --all --size 2 --json'));
            expect(full.items.length).toBe(5);
            expect(full.capped).toBeFalse();
            const capped = rig.json(await rig.run('data-explorer saved list --all --size 2 --max-rows 3 --json'));
            expect(capped.items.length).toBe(3);
            expect(capped.capped).toBeTrue();
        });

        it('says saved queries are not supported by the source, by an older server, or by a server without a store', async () => {
            rig = new Rig({ sources: [makeSource({ capabilities: { ...ALL_CAPABILITIES, savedQueries: false } })] });
            expect(rig.json(await rig.run('data-explorer saved list --source main --json')).errorCode).toBe('not_supported');
            rig = new Rig({ sources: [makeOldSource()] });
            expect(rig.json(await rig.run('data-explorer saved list --source main --json')).errorCode).toBe('not_supported');
            rig = new Rig();
            rig.on('GET', '/saved-queries', json({ error: 'Saved queries are not available on this server.' }, 404));
            const r = rig.json(await rig.run('data-explorer saved list --json'));
            expect(r.errorCode).toBe('not_supported');
            expect(r.error).toContain('older than this plugin');
        });

        it('control characters in names and owners never reach the terminal', async () => {
            rig = new Rig();
            rig.on('GET', '/saved-queries', { items: [saved({ name: 'evil\x1b[2J', ownerName: 'o\x07' })], total: 1 });
            const r = await rig.run('data-explorer saved list');
            expect(r.output).not.toMatch(/[\x00-\x08\x0b-\x1f\x7f]/);
        });
    });

    describe('show', () => {
        it('by id: one GET, the record as sent', async () => {
            rig = new Rig();
            const body = JSON.stringify(saved());
            rig.on('GET', `/saved-queries/${UUID}`, body);
            const r = await rig.run(`data-explorer saved show ${UUID} --json`);
            expect(r.stdout).toEqual([body]);
            expect(rig.callsTo('/saved-queries').length).toBe(0);
            const human = await rig.run(`data-explorer saved show ${UUID}`);
            expect(human.output).toContain('active users');
            expect(human.output).toContain('SELECT * FROM users WHERE active = 1');
            expect(human.output).toContain('version');
        });

        it('by name: the id lookup is a 404, then the exact name wins over names that contain it', async () => {
            rig = new Rig();
            rig.on('GET', '/saved-queries/active%20users', json({ error: 'Unknown saved query.' }, 404));
            rig.on('GET', '/saved-queries', { items: [saved({ id: 'a', name: 'active users 2' }), saved({ id: 'b', name: 'Active Users' })], total: 2 });
            const r = rig.json(await rig.run('data-explorer saved show active users --json'));
            expect(r.id).toBe('b');
        });

        it('a part of a name is never enough: it is offered as similar, not acted on; several exact names are listed and none chosen', async () => {
            rig = new Rig();
            rig.on('GET', '/saved-queries', { items: [saved({ id: 'a', name: 'nightly report' })], total: 1 });
            rig.on('GET', '/saved-queries/night', json({ error: 'Unknown saved query.' }, 404));
            const similar = rig.json(await rig.run('data-explorer saved show night --json'));
            expect(similar.errorCode).toBe('not_found');
            expect(similar.error).toContain('"nightly report"');
            expect(similar.similar.map((m: any) => m.id)).toEqual(['a']);
            rig.on('GET', '/saved-queries', { items: [saved({ id: 'a', name: 'report', ownerName: 'ada' }), saved({ id: 'b', name: 'report', shared: true, ownerName: 'bob' })], total: 2 });
            rig.on('GET', '/saved-queries/report', json({ error: 'Unknown saved query.' }, 404));
            const ambiguous = rig.json(await rig.run('data-explorer saved show report --json'));
            expect(ambiguous.errorCode).toBe('ambiguous');
            expect(ambiguous.matches.map((m: any) => m.id)).toEqual(['a', 'b']);
            rig.on('GET', '/saved-queries', { items: [], total: 0 });
            rig.on('GET', '/saved-queries/nothing', json({ error: 'Unknown saved query.' }, 404));
            expect(rig.json(await rig.run('data-explorer saved show nothing --json')).errorCode).toBe('not_found');
            expect((await rig.run('data-explorer saved show nothing')).stderr.join('\n')).toContain('No saved query named "nothing".');
        });

        it('needs a name or id', async () => {
            rig = new Rig();
            expect(rig.json(await rig.run('data-explorer saved show --json')).errorCode).toBe('usage');
        });
    });

    describe('save', () => {
        it('creates a private query on the source with the text, description and parameters', async () => {
            rig = new Rig();
            const created = saved({ name: 'q1', shared: false });
            rig.on('POST', '/saved-queries', json(created, 201));
            const r = await rig.run(`data-explorer saved save q1 "SELECT 1" --description "one" --param id:number=5 --json`);
            expect(rig.callsTo('/saved-queries')[0].body).toEqual({ name: 'q1', description: 'one', source: 'main', query: 'SELECT 1', parameters: { id: 5 }, shared: false });
            expect(rig.json(r).id).toBe(UUID);
            const human = await rig.run('data-explorer saved save q1 "SELECT 1"');
            expect(human.output).toContain('Saved "q1"');
        });

        it('--shared shares it; --any-source with --language saves it for every source of the language', async () => {
            rig = new Rig();
            rig.on('POST', '/saved-queries', json(saved(), 201));
            await rig.run('data-explorer saved save q1 "SELECT 1" --shared --json');
            expect(rig.callsTo('/saved-queries')[0].body.shared).toBe(true);
            await rig.run('data-explorer saved save q2 "SELECT 2" --any-source --language sql --json');
            expect(rig.callsTo('/saved-queries')[1].body).toEqual({ name: 'q2', source: null, language: 'sql', query: 'SELECT 2', shared: false });
            expect(rig.json(await rig.run('data-explorer saved save q3 "SELECT 3" --any-source --json')).errorCode).toBe('usage');
        });

        it('takes the text from --file, and refuses a missing name or text', async () => {
            rig = new Rig();
            rig.on('POST', '/saved-queries', json(saved(), 201));
            rig.fs.files.set('/home/q.sql', 'SELECT 9');
            await rig.run('data-explorer saved save q1 --file q.sql --json');
            expect(rig.callsTo('/saved-queries')[0].body.query).toBe('SELECT 9');
            expect(rig.json(await rig.run('data-explorer saved save --json')).errorCode).toBe('usage');
            expect(rig.json(await rig.run('data-explorer saved save q1 --json')).errorCode).toBe('usage');
        });

        it('a refusal keeps its code: sharing without data:manage is forbidden, a bad field is bad_request', async () => {
            rig = new Rig();
            rig.on('POST', '/saved-queries', json({ error: 'forbidden: sharing a saved query needs permission data:manage', errorCode: 'forbidden' }, 403));
            expect(rig.json(await rig.run('data-explorer saved save q "SELECT 1" --shared --json')).errorCode).toBe('forbidden');
            rig.on('POST', '/saved-queries', json({ error: '"name" must be 1 to 120 characters.' }, 400));
            const r = rig.json(await rig.run('data-explorer saved save q "SELECT 1" --json'));
            expect(r).toEqual({ success: false, error: '"name" must be 1 to 120 characters.', errorCode: 'bad_request' });
        });
    });

    describe('update', () => {
        beforeEach(() => {
            rig = new Rig();
            rig.on('GET', `/saved-queries/${UUID}`, saved({ parameters: { id: 1 } }));
        });

        it('reads the current record and sends it back with only what was passed changed, at the version it read', async () => {
            rig.on('PUT', `/saved-queries/${UUID}`, saved({ query: 'SELECT 2', version: 4 }));
            const r = await rig.run(`data-explorer saved update ${UUID} "SELECT 2" --json`);
            expect(rig.callsTo(`/saved-queries/${UUID}`, 'PUT')[0].body).toEqual({
                name: 'active users',
                description: 'Users that are active',
                source: 'main',
                query: 'SELECT 2',
                parameters: { id: 1 },
                shared: false,
                version: 3,
            });
            expect(rig.json(r).version).toBe(4);
        });

        it('--name, --description, --shared/--no-shared, --clear-params, --param, --version', async () => {
            rig.on('PUT', `/saved-queries/${UUID}`, saved());
            await rig.run(`data-explorer saved update ${UUID} --name renamed --description "new" --shared --clear-params --version 7 --json`);
            expect(rig.callsTo(`/saved-queries/${UUID}`, 'PUT')[0].body).toEqual({ name: 'renamed', description: 'new', source: 'main', query: 'SELECT * FROM users WHERE active = 1', shared: true, version: 7 });
            rig.on('GET', `/saved-queries/${UUID}`, saved({ shared: true }));
            await rig.run(`data-explorer saved update ${UUID} --no-shared --param id:number=9 --json`);
            const body = rig.callsTo(`/saved-queries/${UUID}`, 'PUT')[1].body;
            expect(body.shared).toBe(false);
            expect(body.parameters).toEqual({ id: 9 });
        });

        it('a changed record is version_conflict, with the current one for the caller', async () => {
            const current = saved({ version: 5 });
            rig.on('PUT', `/saved-queries/${UUID}`, json({ error: 'The saved query was changed by someone else.', errorCode: 'version_conflict', current }, 409));
            const r = await rig.run(`data-explorer saved update ${UUID} "SELECT 2" --version 3 --json`);
            expect(rig.json(r)).toEqual({ success: false, error: 'The saved query was changed by someone else.', errorCode: 'version_conflict', current });
            expect(r.exitCode).toBe(1);
            const h = await rig.run(`data-explorer saved update ${UUID} "SELECT 2"`);
            expect(h.stderr.join('\n')).toContain('changed by someone else');
        });

        it('needs a name or id; a missing query is not_found', async () => {
            expect(rig.json(await rig.run('data-explorer saved update --json')).errorCode).toBe('usage');
            rig.on('GET', '/saved-queries/ghost', json({ error: 'Unknown saved query.' }, 404));
            rig.on('GET', '/saved-queries', { items: [], total: 0 });
            expect(rig.json(await rig.run('data-explorer saved update ghost "SELECT 1" --json')).errorCode).toBe('not_found');
        });
    });

    describe('delete', () => {
        beforeEach(() => {
            rig = new Rig();
            rig.on('GET', `/saved-queries/${UUID}`, saved());
            rig.on('DELETE', `/saved-queries/${UUID}`, () => new Response(null, { status: 204 }));
        });

        it('a script without --yes stops with confirmation_required (status 2) and deletes nothing', async () => {
            const r = await rig.run(`data-explorer saved delete ${UUID} --json`);
            expect(rig.json(r).errorCode).toBe('confirmation_required');
            expect(r.exitCode).toBe(2);
            expect(rig.callsTo(`/saved-queries/${UUID}`, 'DELETE').length).toBe(0);
            expect(rig.prompts).toEqual([]);
        });

        it('--yes deletes', async () => {
            const r = await rig.run(`data-explorer saved delete ${UUID} --yes --json`);
            expect(rig.json(r)).toEqual({ success: true, id: UUID, name: 'active users', deleted: true });
            expect(rig.callsTo(`/saved-queries/${UUID}`, 'DELETE').length).toBe(1);
        });

        it('at the prompt a person is asked', async () => {
            rig.interactive = true;
            rig.harness.setReaderResponses(false);
            const no = await rig.run(`data-explorer saved delete ${UUID}`);
            expect(rig.prompts).toEqual(['readConfirm']);
            expect(no.exitCode).toBe(1);
            expect(rig.callsTo(`/saved-queries/${UUID}`, 'DELETE').length).toBe(0);
            rig.harness.setReaderResponses(true);
            const yes = await rig.run(`data-explorer saved delete ${UUID}`);
            expect(yes.output).toContain('Deleted "active users".');
            expect(rig.callsTo(`/saved-queries/${UUID}`, 'DELETE').length).toBe(1);
        });

        it('a shared query of someone else is forbidden', async () => {
            rig.on('DELETE', `/saved-queries/${UUID}`, json({ error: 'forbidden: deleting a shared saved query needs permission data:manage', errorCode: 'forbidden' }, 403));
            expect(rig.json(await rig.run(`data-explorer saved delete ${UUID} --yes --json`)).errorCode).toBe('forbidden');
        });
    });

    describe('run', () => {
        beforeEach(() => {
            rig = new Rig({ sources: [makeSource({ name: 'main' }), makeSource({ name: 'other', readOnly: true })] });
            rig.on('POST', '/execute', RUN_OK);
        });

        it('runs the saved text on the source it was saved for, with the saved parameters; the answer as sent', async () => {
            rig.on('GET', `/saved-queries/${UUID}`, saved({ parameters: { id: 1, k: 'v' } }));
            const r = await rig.run(`data-explorer saved run ${UUID} --json`);
            expect(r.stdout).toEqual([RUN_OK]);
            expect(rig.callsTo('/execute')[0].body).toEqual(jasmine.objectContaining({ source: 'main', query: 'SELECT * FROM users WHERE active = 1', parameters: { id: 1, k: 'v' } }));
        });

        it('--param wins over the saved parameter of the same name; --params too', async () => {
            rig.on('GET', `/saved-queries/${UUID}`, saved({ parameters: { id: 1, k: 'v' } }));
            await rig.run(`data-explorer saved run ${UUID} --param id:number=7 --json`);
            expect(rig.callsTo('/execute')[0].body.parameters).toEqual({ id: 7, k: 'v' });
            await rig.run(`data-explorer saved run ${UUID} --params '{"k":"w"}' --json`);
            expect(rig.callsTo('/execute')[1].body.parameters).toEqual({ id: 1, k: 'w' });
        });

        it('finds it by name, and --source overrides where it runs', async () => {
            rig.on('GET', '/saved-queries/nightly', json({ error: 'Unknown saved query.' }, 404));
            rig.on('GET', '/saved-queries', { items: [saved({ id: 'n1', name: 'nightly', source: null })], total: 1 });
            await rig.run('data-explorer saved run nightly --source other --json');
            expect(rig.callsTo('/execute')[0].body.source).toBe('other');
            const noSource = rig.json(await rig.run('data-explorer saved run nightly --json'));
            expect(noSource.errorCode).toBe('source_required');
        });

        it('a query saved for a source the server no longer has fails clearly', async () => {
            rig.on('GET', `/saved-queries/${UUID}`, saved({ source: 'gone' }));
            const r = rig.json(await rig.run(`data-explorer saved run ${UUID} --json`));
            expect(r.errorCode).toBe('unknown_source');
            expect(rig.callsTo('/execute').length).toBe(0);
        });

        it('a write goes through the same confirmation: without --yes a script stops, with it the query runs', async () => {
            rig.on('GET', `/saved-queries/${UUID}`, saved({ query: 'DELETE FROM users' }));
            rig.on('POST', '/execute', (call) =>
                call.body.confirmed
                    ? json({ success: true, source: 'main', executionTime: 1, columns: null, rows: [], rowCount: 0, truncated: false, affectedRows: 3, error: null })
                    : json({ success: false, source: 'main', error: 'needs confirmation', errorCode: 'confirmation_required', confirmation: { statements: [{ statement: 'DELETE FROM users', kind: 'delete' }] } }),
            );
            const stopped = await rig.run(`data-explorer saved run ${UUID} --json`);
            expect(rig.json(stopped).errorCode).toBe('confirmation_required');
            expect(stopped.exitCode).toBe(2);
            const done = await rig.run(`data-explorer saved run ${UUID} --yes --json`);
            expect(rig.json(done).affectedRows).toBe(3);
        });

        it('the human view is a table; the saved query is not run by a person who cannot see it (404)', async () => {
            rig.on('GET', `/saved-queries/${UUID}`, saved());
            const h = await rig.run(`data-explorer saved run ${UUID}`);
            expect(h.tables[0].headers).toEqual(['id']);
            rig.on('GET', `/saved-queries/${UUID}`, json({ error: 'Unknown saved query.' }, 404));
            rig.on('GET', '/saved-queries', { items: [], total: 0 });
            expect(rig.json(await rig.run(`data-explorer saved run ${UUID} --json`)).errorCode).toBe('not_found');
        });
    });
});
