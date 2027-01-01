import {
    FakeConsole,
    json,
    makeOldSource,
    makeSource,
    settle,
} from './fake-console';
import { DataExplorerLanguage, DataExplorerOutputFormat } from '../lib/models/data-explorer-types';

const ESC_CLEAR = '\x1b[2J';
const BEL = '\x07';

function okResult(over: Record<string, unknown> = {}): Record<string, unknown> {
    return {
        success: true,
        source: 'main',
        language: 'sql',
        defaultOutputFormat: 'table',
        executionTime: 3,
        columns: ['n'],
        rows: [[1]],
        rowCount: 1,
        truncated: false,
        error: null,
        ...over,
    };
}

function objectsPage(from: number, count: number, total?: number, nextCursor?: string): Record<string, unknown> {
    return {
        source: 'main',
        items: Array.from({ length: count }, (_, i) => ({
            name: `t${from + i}`,
            label: `t${from + i}`,
            type: 'table',
            rows: 10 + i,
        })),
        ...(total !== undefined ? { total } : {}),
        ...(nextCursor ? { nextCursor } : {}),
    };
}

function noControls(text: string): void {
    expect(text).not.toContain(ESC_CLEAR);
    expect(text).not.toContain(BEL);
}

describe('data explorer workbench commands', () => {
    let fc: FakeConsole;

    beforeEach(() => {
        fc = new FakeConsole();
    });

    // ── \objects ─────────────────────────────────────────────────

    describe('\\objects', () => {
        it('lists a page source one page at a time, forward and back', async () => {
            fc.on('GET', '/objects', (call) => {
                const page = Number(call.query.get('page'));
                return json(objectsPage((page - 1) * 50, page === 3 ? 20 : 50, 120));
            });
            await fc.open();

            const done = fc.type('\\objects');
            await settle();
            expect(fc.plain()).toContain('t0 | table | 10');
            expect(fc.plain()).toContain('120 tables');
            expect(fc.plain()).toContain('page 1 of 3');
            expect(fc.plain()).toContain('n next, p previous, q stop');
            expect(fc.callsTo('/objects')[0].query.get('size')).toBe('50');

            await fc.key('n');
            expect(fc.callsTo('/objects')[1].query.get('page')).toBe('2');
            expect(fc.plain()).toContain('page 2 of 3');

            await fc.key('p');
            expect(fc.callsTo('/objects')[2].query.get('page')).toBe('1');

            await fc.key('q');
            await done;
            expect(fc.callsTo('/objects').length).toBe(3);
        });

        it('stops at the last page for next and does not page before the first', async () => {
            fc.on('GET', '/objects', json(objectsPage(0, 2, 2)));
            await fc.open();
            await fc.type('\\objects');
            // one page only: no paging mode, the command already returned
            expect(fc.plain()).not.toContain('n next');
            expect(fc.callsTo('/objects').length).toBe(1);
        });

        it('passes the filter as q', async () => {
            fc.on('GET', '/objects', (call) => json(objectsPage(0, 1, 1)));
            await fc.open();
            await fc.type('\\objects user');
            expect(fc.callsTo('/objects')[0].query.get('q')).toBe('user');
        });

        it('pages a cursor source with the cursors, back to the earlier one', async () => {
            fc.on('GET', '/objects', (call) => {
                const cursor = call.query.get('cursor');
                if (!cursor) return json(objectsPage(0, 50, undefined, 'c1'));
                if (cursor === 'c1') return json(objectsPage(50, 5));
                return undefined;
            });
            await fc.open([
                makeSource({
                    language: DataExplorerLanguage.Redis,
                    terms: { object: 'key', field: 'field' },
                    capabilities: { ...makeSource().capabilities, browse: 'cursor' },
                }),
            ]);

            const done = fc.type('\\objects');
            await settle();
            expect(fc.callsTo('/objects')[0].query.has('cursor')).toBeFalse();
            expect(fc.callsTo('/objects')[0].query.has('page')).toBeFalse();
            expect(fc.plain()).toContain('50 keys on this page');

            await fc.key('n');
            expect(fc.callsTo('/objects')[1].query.get('cursor')).toBe('c1');

            await fc.key('p');
            expect(fc.callsTo('/objects')[2].query.has('cursor')).toBeFalse();

            await fc.key('\x1b'); // Escape stops
            await done;
        });

        it('leaves paging mode on Ctrl+C without leaving the console', async () => {
            fc.on('GET', '/objects', json(objectsPage(0, 50, 120)));
            await fc.open();
            const done = fc.type('\\objects');
            await settle();
            await fc.key('\x03');
            await done;
            expect(fc.exited).toBeFalse();
            expect(fc.callsTo('/objects').length).toBe(1);
        });

        it('cancels a page being fetched with Ctrl+C (browse) and stays in the console', async () => {
            fc.on('POST', '/objects/browse', (call) => new Promise<Response>((_, reject) => {
                call.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
            }));
            await fc.open();
            const done = fc.type('\\browse users');
            await settle();
            await fc.processor.onData('\x03', fc.context);
            await done;
            expect(fc.out).toContain('Cancelled');
            expect(fc.callsTo('/cancel')[0].body.requestId).toBe(fc.callsTo('/objects/browse')[0].body.requestId);
            expect(fc.exited).toBeFalse();
        });

        it('says so when the source cannot list objects', async () => {
            fc.on('GET', '/objects', json(objectsPage(0, 1, 1)));
            await fc.open([makeSource({ capabilities: { ...makeSource().capabilities, objects: false } })]);
            await fc.type('\\objects');
            expect(fc.plain()).toContain('\\objects is not supported by this source.');
            expect(fc.callsTo('/objects').length).toBe(0);
        });

        it('says so on an older server, without calling the route', async () => {
            await fc.open([makeOldSource()]);
            await fc.type('\\objects');
            expect(fc.plain()).toContain('\\objects is not supported by this server');
            expect(fc.callsTo('/objects').length).toBe(0);
        });

        it('says so when a route answers 404 although the source claims it', async () => {
            await fc.open();
            await fc.type('\\objects');
            expect(fc.plain()).toContain('\\objects is not supported');
        });

        it('strips control characters from object names', async () => {
            fc.on('GET', '/objects', json({
                source: 'main',
                items: [{ name: `evil${ESC_CLEAR}${BEL}name`, label: 'x', type: 'ta\x1b[31mble' }],
                total: 1,
            }));
            await fc.open();
            await fc.type('\\objects');
            expect(fc.plain()).toContain('evil[2Jname');
            noControls(fc.text());
            expect(fc.text()).not.toContain('\x1b[31m');
        });

        it('uses the source terms for its nouns', async () => {
            fc.on('GET', '/objects', json(objectsPage(0, 3, 3)));
            await fc.open([makeSource({ terms: { object: 'collection', field: 'field' }, language: DataExplorerLanguage.Json })]);
            await fc.type('\\objects');
            expect(fc.plain()).toContain('3 collections');
        });

        it('falls back to nouns by language for older servers', async () => {
            await fc.open([makeOldSource({ language: DataExplorerLanguage.Redis })]);
            await fc.type('\\help');
            expect(fc.plain()).toContain('\\describe <key>');
        });
    });

    // ── \schema keeps working ────────────────────────────────────

    describe('\\schema', () => {
        it('uses /objects without an argument on a workbench server', async () => {
            fc.on('GET', '/objects', json(objectsPage(0, 2, 2)));
            await fc.open();
            await fc.type('\\schema');
            expect(fc.callsTo('/objects').length).toBe(1);
            expect(fc.callsTo('/schema').length).toBe(0);
        });

        it('uses /objects/describe with an argument', async () => {
            fc.on('GET', '/objects/describe', json({
                source: 'main',
                object: { name: 'users', label: 'users', type: 'table' },
                fields: [{ name: 'id', type: 'int', key: 'primary' }],
                indexes: [],
                references: [],
                properties: [],
            }));
            await fc.open();
            await fc.type('\\schema users');
            expect(fc.callsTo('/objects/describe')[0].query.get('object')).toBe('users');
        });

        it('does what it did before on an older server', async () => {
            fc.on('GET', '/schema', json({
                source: 'main',
                tables: [{ name: 'users', type: 'table', columns: [{ name: 'id', type: 'int', nullable: false, primaryKey: true }] }],
            }));
            await fc.open([makeOldSource()]);
            await fc.type('\\schema');
            expect(fc.callsTo('/schema').length).toBe(1);
            expect(fc.plain()).toContain('users (table, 1 column)');
            expect(fc.plain()).toContain('1 table found');
            await fc.type('\\schema users');
            expect(fc.plain()).toContain('id');
        });

        it('strips control characters in the older schema output', async () => {
            fc.on('GET', '/schema', json({
                source: 'main',
                tables: [{ name: `t${ESC_CLEAR}`, type: 'table', columns: [{ name: `c${BEL}`, type: 'int', nullable: false, primaryKey: false }] }],
            }));
            await fc.open([makeOldSource()]);
            await fc.type('\\schema');
            noControls(fc.text());
        });
    });

    // ── \describe ────────────────────────────────────────────────

    describe('\\describe', () => {
        const details = {
            source: 'main',
            object: { name: 'orders', label: 'orders', type: 'table' },
            fields: [
                { name: 'id', type: 'int', key: 'primary', nullable: false },
                { name: 'user_id', type: 'int', key: 'foreign', nullable: true, references: { object: 'users', field: 'id' }, default: '0' },
                { name: 'secret', type: 'text', masked: true },
            ],
            indexes: [{ name: 'orders_pk', fields: ['id'], unique: true, primary: true, type: 'btree' }],
            references: [{ name: 'fk_user', fields: ['user_id'], object: 'users', referencedFields: ['id'] }],
            properties: [{ name: 'rows', value: '1204' }],
        };

        it('shows fields, indexes, references and properties', async () => {
            fc.on('GET', '/objects/describe', json(details));
            await fc.open();
            await fc.type('\\describe orders');
            const text = fc.plain();
            expect(fc.callsTo('/objects/describe')[0].query.get('object')).toBe('orders');
            expect(text).toContain('orders (table):');
            expect(text).toContain('TABLE column | type | key | nullable | default | masked');
            expect(text).toContain('ROW id | int | primary | no |  | ');
            expect(text).toContain('foreign -> users.id');
            expect(text).toContain('masked');
            expect(text).toContain('Indexes:');
            expect(text).toContain('ROW orders_pk | id | yes | yes | btree');
            expect(text).toContain('References:');
            expect(text).toContain('fk_user | user_id | users (id)');
            expect(text).toContain('Properties:');
            expect(text).toContain('rows: 1204');
        });

        it('leaves out the sections that are empty', async () => {
            fc.on('GET', '/objects/describe', json({ ...details, indexes: [], references: [], properties: [] }));
            await fc.open();
            await fc.type('\\describe orders');
            expect(fc.plain()).not.toContain('Indexes:');
            expect(fc.plain()).not.toContain('References:');
            expect(fc.plain()).not.toContain('Properties:');
        });

        it('keeps a quoted name with spaces whole', async () => {
            fc.on('GET', '/objects/describe', json(details));
            await fc.open();
            await fc.type('\\describe "order items"');
            expect(fc.callsTo('/objects/describe')[0].query.get('object')).toBe('order items');
        });

        it('shows an unknown object as an error', async () => {
            fc.on('GET', '/objects/describe', json({ error: 'Unknown object', errorCode: 'unknown_object' }, 404));
            await fc.open();
            await fc.type('\\describe nope');
            expect(fc.plain()).toContain('ERROR: Unknown object');
        });

        it('is not supported without the capability or on an older server', async () => {
            await fc.open([makeSource({ capabilities: { ...makeSource().capabilities, describe: false } })]);
            await fc.type('\\describe orders');
            expect(fc.plain()).toContain('\\describe is not supported by this source.');
            expect(fc.callsTo('/objects/describe').length).toBe(0);

            const old = new FakeConsole();
            await old.open([makeOldSource()]);
            await old.type('\\describe orders');
            expect(old.plain()).toContain('\\describe is not supported by this server');
            expect(old.callsTo('/objects/describe').length).toBe(0);
        });

        it('strips control characters from names, types, defaults and properties', async () => {
            fc.on('GET', '/objects/describe', json({
                ...details,
                object: { name: `o${ESC_CLEAR}`, label: 'o', type: 'table' },
                fields: [{ name: `f${ESC_CLEAR}`, type: `t${BEL}`, default: `d${ESC_CLEAR}` }],
                properties: [{ name: `p${BEL}`, value: `v${ESC_CLEAR}` }],
            }));
            await fc.open();
            await fc.type('\\describe o');
            noControls(fc.text());
        });
    });

    // ── \browse ──────────────────────────────────────────────────

    describe('\\browse', () => {
        function browsePage(page: number, total: number): Record<string, unknown> {
            return okResult({ page, size: 50, total, rows: [[page, 'x']], columns: ['id', 'name'] });
        }

        it('pages a page source with "page 2 of 3" and a total', async () => {
            fc.on('POST', '/objects/browse', (call) => json(browsePage(call.body.page, 120)));
            await fc.open();

            const done = fc.type('\\browse users');
            await settle();
            const first = fc.callsTo('/objects/browse')[0].body;
            expect(first.object).toBe('users');
            expect(first.page).toBe(1);
            expect(first.size).toBe(50);
            expect(first.source).toBe('main');
            expect(first.requestId).toBeTruthy();
            expect(fc.plain()).toContain('page 1 of 3');
            expect(fc.plain()).toContain('120 tables in total');
            expect(fc.plain()).toContain('TABLE id | name');

            await fc.key('n');
            expect(fc.callsTo('/objects/browse')[1].body.page).toBe(2);
            expect(fc.plain()).toContain('page 2 of 3');
            await fc.key('p');
            expect(fc.callsTo('/objects/browse')[2].body.page).toBe(1);
            await fc.key('q');
            await done;
        });

        it('sends the sort', async () => {
            fc.on('POST', '/objects/browse', json(browsePage(1, 3)));
            await fc.open();
            await fc.type('\\browse "order items" sort total desc');
            const body = fc.callsTo('/objects/browse')[0].body;
            expect(body.object).toBe('order items');
            expect(body.sort).toEqual({ field: 'total', descending: true });
        });

        it('sorts ascending by default', async () => {
            fc.on('POST', '/objects/browse', json(browsePage(1, 3)));
            await fc.open();
            await fc.type('\\browse users sort name');
            expect(fc.callsTo('/objects/browse')[0].body.sort).toEqual({ field: 'name', descending: false });
        });

        it('says when a source cannot sort and pages unsorted', async () => {
            fc.on('POST', '/objects/browse', json(browsePage(1, 3)));
            await fc.open([makeSource({ capabilities: { ...makeSource().capabilities, browseSort: false } })]);
            await fc.type('\\browse users sort name');
            expect(fc.plain()).toContain('Sorting is not supported by this source');
            expect(fc.callsTo('/objects/browse')[0].body.sort).toBeUndefined();
        });

        it('pages a cursor source with next and previous', async () => {
            fc.on('POST', '/objects/browse', (call) => {
                const cursor = call.body.cursor;
                if (!cursor) return json(okResult({ size: 50, nextCursor: 'c1', columns: ['field', 'value'], rows: [['a', 1]] }));
                return json(okResult({ size: 50, columns: ['field', 'value'], rows: [['b', 2]] }));
            });
            await fc.open([
                makeSource({
                    language: DataExplorerLanguage.Redis,
                    terms: { object: 'key', field: 'field' },
                    capabilities: { ...makeSource().capabilities, browse: 'cursor', browseSort: false },
                }),
            ]);
            const done = fc.type('\\browse user:1');
            await settle();
            expect(fc.callsTo('/objects/browse')[0].body.cursor).toBeUndefined();
            expect(fc.callsTo('/objects/browse')[0].body.page).toBeUndefined();
            await fc.key('n');
            expect(fc.callsTo('/objects/browse')[1].body.cursor).toBe('c1');
            await fc.key('p');
            expect(fc.callsTo('/objects/browse')[2].body.cursor).toBeUndefined();
            await fc.key('q');
            await done;
        });

        it('uses the current output format', async () => {
            fc.on('POST', '/objects/browse', json(okResult({ size: 50, total: 1, columns: ['a'], rows: [[1]] })));
            await fc.open();
            await fc.type('\\format csv');
            fc.clearOutput();
            await fc.type('\\browse users');
            expect(fc.plain()).toContain('a\n1');
        });

        it('is not supported without the capability or on an older server', async () => {
            await fc.open([makeSource({ capabilities: { ...makeSource().capabilities, browse: false } })]);
            await fc.type('\\browse users');
            expect(fc.plain()).toContain('\\browse is not supported by this source.');
            expect(fc.callsTo('/objects/browse').length).toBe(0);

            const old = new FakeConsole();
            await old.open([makeOldSource()]);
            await old.type('\\browse users');
            expect(old.plain()).toContain('not supported by this server');
            expect(old.callsTo('/objects/browse').length).toBe(0);
        });
    });

    // ── \count ───────────────────────────────────────────────────

    describe('\\count', () => {
        it('prints the count with the kind noun', async () => {
            fc.on('POST', '/objects/count', json({ source: 'main', object: 'users', count: 1204, estimated: false }));
            await fc.open();
            await fc.type('\\count users');
            expect(fc.callsTo('/objects/count')[0].body).toEqual({ source: 'main', object: 'users' });
            expect(fc.plain()).toContain('1,204 rows');
        });

        it('says "about" when estimated', async () => {
            fc.on('POST', '/objects/count', json({ source: 'main', object: 'users', count: 1204, estimated: true }));
            await fc.open();
            await fc.type('\\count users');
            expect(fc.plain()).toContain('about 1,204 rows');
        });

        it('counts documents of a collection', async () => {
            fc.on('POST', '/objects/count', json({ source: 'main', object: 'u', count: 7, estimated: false }));
            await fc.open([makeSource({ terms: { object: 'collection', field: 'field' }, language: DataExplorerLanguage.Json })]);
            await fc.type('\\count u');
            expect(fc.plain()).toContain('7 documents');
        });

        it('is not supported without the capability or on an older server', async () => {
            await fc.open([makeSource({ capabilities: { ...makeSource().capabilities, count: false } })]);
            await fc.type('\\count users');
            expect(fc.plain()).toContain('\\count is not supported by this source.');
            expect(fc.callsTo('/objects/count').length).toBe(0);

            const old = new FakeConsole();
            await old.open([makeOldSource()]);
            await old.type('\\count users');
            expect(old.plain()).toContain('not supported by this server');
            expect(old.callsTo('/objects/count').length).toBe(0);
        });
    });

    // ── \explain ─────────────────────────────────────────────────

    describe('\\explain', () => {
        const tree = {
            source: 'main',
            format: 'tree',
            plan: {
                label: 'Sort',
                detail: 'by name',
                cost: 12.5,
                rows: 100,
                children: [{ label: 'Seq Scan', detail: 'on users', rows: 100, children: [{ label: 'Leaf', children: [] }] }],
            },
            raw: {},
        };

        it('explains the text after it as an indented tree', async () => {
            fc.on('POST', '/explain', json(tree));
            await fc.open();
            await fc.type('\\explain SELECT * FROM users;');
            const body = fc.callsTo('/explain')[0].body;
            expect(body.query).toBe('SELECT * FROM users;');
            expect(body.source).toBe('main');
            expect(body.requestId).toBeTruthy();
            expect(fc.out).toContain('Sort  by name  (cost=12.5, rows=100)');
            expect(fc.out).toContain('  Seq Scan  on users  (rows=100)');
            expect(fc.out).toContain('    Leaf');
        });

        it('explains the last query when nothing follows', async () => {
            fc.on('POST', '/explain', json(tree));
            fc.on('POST', '/execute', json(okResult()));
            await fc.open();
            await fc.type('SELECT 7;');
            await fc.type('\\explain');
            expect(fc.callsTo('/explain')[0].body.query).toBe('SELECT 7;');
        });

        it('says there is nothing to explain before a query ran', async () => {
            fc.on('POST', '/explain', json(tree));
            await fc.open();
            await fc.type('\\explain');
            expect(fc.plain()).toContain('No query to explain');
            expect(fc.callsTo('/explain').length).toBe(0);
        });

        it('prints a text plan as it is', async () => {
            fc.on('POST', '/explain', json({ source: 'main', format: 'text', text: 'line one\n  line two', raw: {} }));
            await fc.open();
            await fc.type('\\explain GET /x/_search');
            expect(fc.out).toContain('line one');
            expect(fc.out).toContain('  line two');
        });

        it('shows a refusal', async () => {
            fc.on('POST', '/explain', json({ success: false, source: 'main', error: 'Writes cannot be explained', errorCode: 'read_only' }));
            await fc.open();
            await fc.type('\\explain DELETE FROM t;');
            expect(fc.plain()).toContain('ERROR: Writes cannot be explained');
        });

        it('strips control characters from plan labels, details and text', async () => {
            fc.on('POST', '/explain', json({
                source: 'main',
                format: 'tree',
                plan: { label: `L${ESC_CLEAR}`, detail: `D${BEL}`, children: [] },
                raw: {},
            }));
            await fc.open();
            await fc.type('\\explain SELECT 1;');
            noControls(fc.text());
            fc.clearOutput();
            fc.handlers.length = 0;
            fc.on('GET', '/sources', [makeSource()]);
            fc.on('POST', '/explain', json({ source: 'main', format: 'text', text: `T${ESC_CLEAR}${BEL}`, raw: {} }));
            await fc.type('\\explain SELECT 1;');
            noControls(fc.text());
        });

        it('is not supported without the capability or on an older server', async () => {
            await fc.open([makeSource({ capabilities: { ...makeSource().capabilities, explain: false } })]);
            await fc.type('\\explain SELECT 1;');
            expect(fc.plain()).toContain('\\explain is not supported by this source.');
            expect(fc.callsTo('/explain').length).toBe(0);

            const old = new FakeConsole();
            await old.open([makeOldSource()]);
            await old.type('\\explain SELECT 1;');
            expect(old.plain()).toContain('not supported by this server');
            expect(old.callsTo('/explain').length).toBe(0);
        });
    });

    // ── saved queries ────────────────────────────────────────────

    describe('saved queries', () => {
        const saved = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
            id: 'q1',
            name: 'top users',
            source: 'main',
            language: 'sql',
            query: 'SELECT * FROM users;',
            shared: false,
            ownerName: 'nick',
            ...over,
        });

        it('lists the saved queries with the shared mark and the owner', async () => {
            fc.on('GET', '/saved-queries', json({
                items: [saved(), saved({ id: 'q2', name: 'report', shared: true, ownerName: 'ann' })],
                total: 2,
            }));
            await fc.open();
            await fc.type('\\saved top');
            const call = fc.callsTo('/saved-queries')[0];
            expect(call.query.get('source')).toBe('main');
            expect(call.query.get('q')).toBe('top');
            expect(fc.plain()).toContain('TABLE name | shared | owner');
            expect(fc.plain()).toContain('ROW top users |  | nick');
            expect(fc.plain()).toContain('ROW report | shared | ann');
        });

        it('says when there are none', async () => {
            fc.on('GET', '/saved-queries', json({ items: [], total: 0 }));
            await fc.open();
            await fc.type('\\saved');
            expect(fc.plain()).toContain('No saved queries.');
        });

        it('saves the last query as a private one', async () => {
            fc.on('POST', '/execute', json(okResult()));
            fc.on('POST', '/saved-queries', json(saved(), 201));
            await fc.open();
            await fc.type('SELECT 5;');
            await fc.type('\\save "my query"');
            const body = fc.callsTo('/saved-queries', 'POST')[0].body;
            expect(body).toEqual({ name: 'my query', source: 'main', query: 'SELECT 5;', shared: false });
            expect(fc.plain()).toContain('Saved "my query".');
        });

        it('has nothing to save before a query ran', async () => {
            await fc.open();
            await fc.type('\\save x');
            expect(fc.plain()).toContain('No query to save');
            expect(fc.callsTo('/saved-queries').length).toBe(0);
        });

        it('shows a refusal of the store (a name that exists)', async () => {
            fc.on('POST', '/execute', json(okResult()));
            fc.on('POST', '/saved-queries', json({ error: 'A saved query with this name exists' }, 409));
            await fc.open();
            await fc.type('SELECT 5;');
            await fc.type('\\save dup');
            expect(fc.plain()).toContain('ERROR: A saved query with this name exists');
        });

        it('runs a saved read directly', async () => {
            fc.on('GET', '/saved-queries', json({ items: [saved()], total: 1 }));
            fc.on('POST', '/execute', json(okResult()));
            await fc.open();
            await fc.type('\\run top users');
            expect(fc.callsTo('/execute')[0].body.query).toBe('SELECT * FROM users;');
        });

        it('loads a saved query with parameters into the prompt without running it', async () => {
            fc.on('GET', '/saved-queries', json({
                items: [saved({ query: 'SELECT * FROM users WHERE id = @id;', parameters: { id: 1 } })],
                total: 1,
            }));
            fc.on('POST', '/execute', json(okResult()));
            await fc.open();
            await fc.type('\\run top users');
            expect(fc.callsTo('/execute').length).toBe(0);
            expect(fc.plain()).toContain('has parameters');
            expect(fc.plain()).toContain('SELECT * FROM users WHERE id = @id;');
            // Enter runs what is in the prompt
            await fc.processor.onData('\r', fc.context);
            expect(fc.callsTo('/execute')[0].body.query).toBe('SELECT * FROM users WHERE id = @id;');
        });

        it('loads a write on a writable source into the prompt without running it', async () => {
            fc.on('GET', '/saved-queries', json({
                items: [saved({ query: 'DELETE FROM users WHERE old = 1;' })],
                total: 1,
            }));
            fc.on('POST', '/execute', json(okResult()));
            await fc.open();
            await fc.type('\\run top users');
            expect(fc.callsTo('/execute').length).toBe(0);
            expect(fc.plain()).toContain('may write');
        });

        it('runs a write directly on a read-only source (the server refuses it)', async () => {
            fc.on('GET', '/saved-queries', json({ items: [saved({ query: 'DELETE FROM users;' })], total: 1 }));
            fc.on('POST', '/execute', json({ success: false, error: 'Read-only', errorCode: 'read_only' }));
            await fc.open([makeSource({ readOnly: true })]);
            await fc.type('\\run top users');
            expect(fc.callsTo('/execute').length).toBe(1);
        });

        it('deletes after a y/N question', async () => {
            fc.on('GET', '/saved-queries', json({ items: [saved()], total: 1 }));
            fc.on('DELETE', '/saved-queries/q1', new Response(null, { status: 204 }));
            await fc.open();
            const done = fc.type('\\unsave top users');
            await settle();
            expect(fc.plain()).toContain('Delete the saved query "top users"? (y/N)');
            expect(fc.callsTo('/saved-queries/q1').length).toBe(0);
            await fc.key('y');
            await done;
            expect(fc.callsTo('/saved-queries/q1', 'DELETE').length).toBe(1);
            expect(fc.plain()).toContain('Deleted "top users".');
        });

        it('does not delete on n or on any other key', async () => {
            fc.on('GET', '/saved-queries', json({ items: [saved()], total: 1 }));
            await fc.open();
            const done = fc.type('\\unsave top users');
            await settle();
            await fc.key('\r');
            await done;
            expect(fc.callsTo('/saved-queries/q1').length).toBe(0);
            expect(fc.plain()).toContain('Not deleted.');
        });

        it('asks to be more specific when a name matches several, and lists them', async () => {
            fc.on('GET', '/saved-queries', json({
                items: [saved({ id: 'q1', name: 'users a' }), saved({ id: 'q2', name: 'users b', shared: true, ownerName: 'ann' })],
                total: 2,
            }));
            fc.on('POST', '/execute', json(okResult()));
            await fc.open();
            await fc.type('\\run users');
            expect(fc.plain()).toContain('matches 2 saved queries; be more specific');
            expect(fc.plain()).toContain('users a');
            expect(fc.plain()).toContain('users b (shared, ann)');
            expect(fc.callsTo('/execute').length).toBe(0);
        });

        it('prefers the one exact name over longer names that contain it', async () => {
            fc.on('GET', '/saved-queries', json({
                items: [saved({ id: 'q1', name: 'users' }), saved({ id: 'q2', name: 'users by day' })],
                total: 2,
            }));
            fc.on('POST', '/execute', json(okResult()));
            await fc.open();
            await fc.type('\\run users');
            expect(fc.callsTo('/execute').length).toBe(1);
        });

        it('says when no saved query has the name', async () => {
            fc.on('GET', '/saved-queries', json({ items: [], total: 0 }));
            await fc.open();
            await fc.type('\\run nothing');
            expect(fc.plain()).toContain('No saved query named "nothing".');
        });

        it('is not supported without the capability or on an older server', async () => {
            await fc.open([makeSource({ capabilities: { ...makeSource().capabilities, savedQueries: false } })]);
            for (const command of ['\\saved', '\\save x', '\\run x', '\\unsave x']) {
                fc.clearOutput();
                await fc.type(command);
                expect(fc.plain()).toContain('is not supported by this source.');
            }
            expect(fc.callsTo('/saved-queries').length).toBe(0);

            const old = new FakeConsole();
            await old.open([makeOldSource()]);
            await old.type('\\saved');
            expect(old.plain()).toContain('\\saved is not supported by this server');
            expect(old.callsTo('/saved-queries').length).toBe(0);
        });

        it('strips control characters from names and owners', async () => {
            fc.on('GET', '/saved-queries', json({
                items: [saved({ name: `n${ESC_CLEAR}`, ownerName: `o${BEL}` })],
                total: 1,
            }));
            await fc.open();
            await fc.type('\\saved');
            noControls(fc.text());
        });
    });

    // ── \export ──────────────────────────────────────────────────

    describe('\\export', () => {
        function exportResponse(format: string, body: string, headers: Record<string, string> = {}): Response {
            const type = format === 'csv' ? 'text/csv' : format === 'json' ? 'application/json' : 'application/x-ndjson';
            return new Response(body, {
                status: 200,
                headers: {
                    'Content-Type': type,
                    'Content-Disposition': `attachment; filename="main-20261226-101010.${format}"`,
                    'X-Qd-Export-Max-Rows': '100000',
                    ...headers,
                },
            });
        }

        async function exportAfterQuery(format: string, response: Response, fileArg = ''): Promise<void> {
            fc.on('POST', '/execute', json(okResult()));
            fc.on('POST', '/export', response);
            await fc.open();
            await fc.type('SELECT 1;');
            await fc.type(`\\export ${format}${fileArg}`);
        }

        it('exports CSV: sends the last query, saves the file, prints the row count', async () => {
            await exportAfterQuery('csv', exportResponse('csv', '﻿id,name\r\n1,a\r\n2,"b\r\nc"\r\n'));
            const body = fc.callsTo('/export')[0].body;
            expect(body.query).toBe('SELECT 1;');
            expect(body.format).toBe('csv');
            expect(body.source).toBe('main');
            expect(fc.downloads.length).toBe(1);
            expect(fc.downloads[0].name).toBe('main-20261226-101010.csv');
            expect(await fc.downloads[0].blob.text()).toContain('id,name');
            expect(fc.plain()).toContain('2 rows exported to main-20261226-101010.csv');
        });

        it('exports JSON and NDJSON and counts their records', async () => {
            await exportAfterQuery('json', exportResponse('json', '[{"a":1},\n{"a":2},\n{"a":3}\n]\n'));
            expect(fc.plain()).toContain('3 rows exported');

            const nd = new FakeConsole();
            nd.on('POST', '/execute', json(okResult()));
            nd.on('POST', '/export', exportResponse('ndjson', '{"a":1}\n{"a":2}\n'));
            await nd.open();
            await nd.type('SELECT 1;');
            await nd.type('\\export ndjson');
            expect(nd.plain()).toContain('2 rows exported');
            expect(nd.downloads[0].name).toBe('main-20261226-101010.ndjson');
        });

        it('uses the file name the user gave, made safe', async () => {
            await exportAfterQuery('csv', exportResponse('csv', 'a\r\n1\r\n'), ' "../my:file"');
            expect(fc.downloads[0].name).toBe('__my_file.csv');
        });

        it('says when the export reached the limit', async () => {
            await exportAfterQuery('ndjson', exportResponse('ndjson', '{"a":1}\n{"a":2}\n', { 'X-Qd-Export-Max-Rows': '2' }));
            expect(fc.plain()).toContain('The export reached the limit of 2 rows; there may be more.');
        });

        it('does not say it when under the limit', async () => {
            await exportAfterQuery('ndjson', exportResponse('ndjson', '{"a":1}\n', { 'X-Qd-Export-Max-Rows': '2' }));
            expect(fc.plain()).not.toContain('reached the limit');
        });

        it('shows a JSON refusal as an error and saves nothing', async () => {
            await exportAfterQuery(
                'csv',
                new Response(JSON.stringify({ success: false, error: 'Export is not supported by this source', errorCode: 'not_supported' }), {
                    status: 200,
                    headers: { 'Content-Type': 'application/json' },
                }),
            );
            expect(fc.downloads.length).toBe(0);
            expect(fc.plain()).toContain('is not supported');
        });

        it('shows a refusal of the same kind when the format is json', async () => {
            await exportAfterQuery(
                'json',
                new Response(JSON.stringify({ success: false, error: 'Nope', errorCode: 'read_only' }), {
                    status: 200,
                    headers: { 'Content-Type': 'application/json' },
                }),
            );
            expect(fc.downloads.length).toBe(0);
            expect(fc.plain()).toContain('ERROR: Nope');
        });

        it('shows a 403 and saves nothing', async () => {
            await exportAfterQuery('csv', json({ error: 'Export is not allowed' }, 403));
            expect(fc.downloads.length).toBe(0);
            expect(fc.plain()).toContain('ERROR: Export is not allowed');
        });

        it('needs a format and a last query', async () => {
            fc.on('POST', '/export', exportResponse('csv', 'a\r\n'));
            await fc.open();
            await fc.type('\\export xml');
            expect(fc.plain()).toContain('Usage: \\export <csv|json|ndjson>');
            await fc.type('\\export csv');
            expect(fc.plain()).toContain('No query to export');
            expect(fc.callsTo('/export').length).toBe(0);
        });

        it('is not supported without the capability or on an older server', async () => {
            await fc.open([makeSource({ capabilities: { ...makeSource().capabilities, export: false } })]);
            await fc.type('\\export csv');
            expect(fc.plain()).toContain('\\export is not supported by this source.');
            expect(fc.callsTo('/export').length).toBe(0);

            const old = new FakeConsole();
            await old.open([makeOldSource()]);
            await old.type('\\export csv');
            expect(old.plain()).toContain('\\export is not supported by this server');
            expect(old.callsTo('/export').length).toBe(0);
        });
    });

    // ── running queries ──────────────────────────────────────────

    describe('running queries', () => {
        /** A handler that never answers until the request is aborted. */
        function hang(call: { signal?: AbortSignal | null }): Promise<Response> {
            return new Promise((_, reject) => {
                call.signal?.addEventListener('abort', () =>
                    reject(new DOMException('The operation was aborted.', 'AbortError')),
                );
            });
        }

        it('sends a request id and confirmWrites on a writable source', async () => {
            fc.on('POST', '/execute', json(okResult()));
            await fc.open();
            await fc.type('SELECT 1;');
            const body = fc.callsTo('/execute')[0].body;
            expect(body.requestId).toMatch(/^[0-9a-f-]{36}$/);
            expect(body.confirmWrites).toBeTrue();
            expect(body.confirmed).toBeUndefined();
        });

        it('does not send confirmWrites on a read-only source', async () => {
            fc.on('POST', '/execute', json(okResult()));
            await fc.open([makeSource({ readOnly: true })]);
            await fc.type('SELECT 1;');
            expect(fc.callsTo('/execute')[0].body.confirmWrites).toBeUndefined();
        });

        for (const [label, capabilities, expected] of [
            ['database', { cancel: 'database' }, 'Cancelled'],
            ['request', { cancel: 'request' }, 'Stopped waiting; the query may still be running on the source'],
        ] as const) {
            it(`Ctrl+C aborts the request and calls /cancel (${label})`, async () => {
                fc.on('POST', '/execute', hang);
                fc.on('POST', '/cancel', new Response(null, { status: 204 }));
                await fc.open([makeSource({ capabilities: { ...makeSource().capabilities, ...capabilities } })]);

                const running = fc.type('SELECT sleep();');
                await settle();
                const execute = fc.callsTo('/execute')[0];
                expect(execute.signal?.aborted).toBeFalse();

                await fc.processor.onData('\x03', fc.context);
                await running;
                await settle();

                expect(execute.signal?.aborted).toBeTrue();
                const cancel = fc.callsTo('/cancel')[0];
                expect(cancel.body.requestId).toBe(execute.body.requestId);
                expect(fc.out).toContain(expected);
                expect(fc.exited).toBeFalse();
            });
        }

        it('says "Stopped waiting" on an older server', async () => {
            fc.on('POST', '/execute', hang);
            await fc.open([makeOldSource()]);
            const running = fc.type('SELECT sleep();');
            await settle();
            await fc.processor.onData('\x03', fc.context);
            await running;
            expect(fc.plain()).toContain('Stopped waiting; the query may still be running on the source');
            expect(fc.exited).toBeFalse();
        });

        it('stops waiting even when the request does not honour the signal', async () => {
            fc.on('POST', '/execute', () => new Promise<Response>(() => undefined));
            await fc.open();
            const running = fc.type('SELECT sleep();');
            await settle();
            await fc.processor.onData('\x03', fc.context);
            await running;
            expect(fc.out).toContain('Cancelled');
        });

        it('stays in the console and runs the next query after a cancel', async () => {
            let first = true;
            fc.on('POST', '/execute', (call) => {
                if (first) {
                    first = false;
                    return hang(call);
                }
                return json(okResult({ rows: [[42]] }));
            });
            await fc.open();
            const running = fc.type('SELECT 1;');
            await settle();
            await fc.processor.onData('\x03', fc.context);
            await running;
            await fc.type('SELECT 2;');
            expect(fc.plain()).toContain('ROW 42');
            expect(fc.exited).toBeFalse();
        });

        it('ignores a /cancel failure', async () => {
            fc.on('POST', '/execute', hang);
            fc.on('POST', '/cancel', json({ error: 'Unknown request' }, 404));
            await fc.open();
            const running = fc.type('SELECT 1;');
            await settle();
            await fc.processor.onData('\x03', fc.context);
            await running;
            await settle();
            expect(fc.plain()).not.toContain('Unknown request');
        });

        it('Ctrl+C on an empty prompt with nothing running stays and says how to leave', async () => {
            await fc.open();
            await fc.processor.onData('\x03', fc.context);
            expect(fc.exited).toBeFalse();
            expect(fc.plain()).toContain('\\q or Esc to quit');
        });

        it('keeps today\'s Ctrl+C with text typed: it discards the input', async () => {
            await fc.open();
            await fc.processor.onData('SELECT', fc.context);
            await fc.processor.onData('\x03', fc.context);
            expect(fc.exited).toBeFalse();
        });

        it('shows a cancelled error answered by the server when this client did not cancel', async () => {
            fc.on('POST', '/execute', json({ success: false, error: 'The query was cancelled', errorCode: 'cancelled' }));
            await fc.open();
            await fc.type('SELECT 1;');
            expect(fc.plain()).toContain('ERROR: The query was cancelled');
        });
    });

    // ── write confirmation ───────────────────────────────────────

    describe('write confirmation', () => {
        const confirmation = {
            success: false,
            source: 'main',
            error: 'Confirmation required',
            errorCode: 'confirmation_required',
            confirmation: {
                statements: [
                    { statement: 'DELETE FROM users\nWHERE old = 1;', kind: 'delete', object: 'users', estimatedRows: 1204 },
                    { statement: 'DROP TABLE tmp;', kind: 'ddl' },
                ],
            },
        };

        it('shows the statements with the row estimate and resends with confirmed on y', async () => {
            let calls = 0;
            fc.on('POST', '/execute', () => (++calls === 1 ? json(confirmation) : json(okResult({ rows: [[0]] }))));
            await fc.open();

            const done = fc.type('DELETE FROM users WHERE old = 1;');
            await settle();
            const text = fc.plain();
            expect(text).toContain('DELETE users: DELETE FROM users');
            expect(text).toContain('(about 1,204 rows)');
            expect(text).toContain('DDL: DROP TABLE tmp;');
            expect(text).toContain('Run? (y/N)');
            expect(fc.callsTo('/execute').length).toBe(1);
            expect(fc.callsTo('/execute')[0].body.confirmWrites).toBeTrue();

            await fc.key('y');
            await done;
            expect(fc.callsTo('/execute').length).toBe(2);
            expect(fc.callsTo('/execute')[1].body.confirmed).toBeTrue();
            expect(fc.callsTo('/execute')[1].body.query).toBe('DELETE FROM users WHERE old = 1;');
            expect(fc.plain()).toContain('ROW 0');
        });

        it('resends with the token of the server\'s answer (never confirmed alone) when the server issues one', async () => {
            let calls = 0;
            const withToken = { ...confirmation, confirmation: { ...confirmation.confirmation, token: 'tok-9' } };
            fc.on('POST', '/execute', () => (++calls === 1 ? json(withToken) : json(okResult({ rows: [[0]] }))));
            await fc.open();
            const done = fc.type('DELETE FROM users WHERE old = 1;');
            await settle();
            await fc.key('y');
            await done;
            const second = fc.callsTo('/execute')[1].body;
            expect(second.confirmationToken).toBe('tok-9');
            expect(second.confirmed).toBeUndefined();
            expect(second.query).toBe('DELETE FROM users WHERE old = 1;');
        });

        it('does nothing on n', async () => {
            fc.on('POST', '/execute', json(confirmation));
            await fc.open();
            const done = fc.type('DELETE FROM users;');
            await settle();
            await fc.key('n');
            await done;
            expect(fc.callsTo('/execute').length).toBe(1);
            expect(fc.plain()).toContain('Not run.');
        });

        it('does nothing on Enter (the default is no)', async () => {
            fc.on('POST', '/execute', json(confirmation));
            await fc.open();
            const done = fc.type('DELETE FROM users;');
            await settle();
            await fc.key('\r');
            await done;
            expect(fc.callsTo('/execute').length).toBe(1);
        });

        it('strips control characters from the statements', async () => {
            fc.on('POST', '/execute', json({
                ...confirmation,
                confirmation: { statements: [{ statement: `DELETE${ESC_CLEAR}${BEL}`, kind: `de${BEL}lete`, object: `o${ESC_CLEAR}` }] },
            }));
            await fc.open();
            const done = fc.type('DELETE FROM o;');
            await settle();
            noControls(fc.text());
            await fc.key('n');
            await done;
        });
    });

    // ── result sets and values ───────────────────────────────────

    describe('results', () => {
        it('prints several result sets one after another with their statement, then the messages', async () => {
            fc.on('POST', '/execute', json(okResult({
                results: [
                    { columns: ['a'], rows: [[1]], rowCount: 1, truncated: false, statement: 'SELECT 1 AS a', executionTime: 1 },
                    { columns: ['b'], rows: [[2], [3]], rowCount: 2, truncated: false, statement: 'SELECT b\nFROM t', executionTime: 2 },
                ],
                messages: ['2 rows affected elsewhere'],
            })));
            await fc.open();
            await fc.type('SELECT 1 AS a; SELECT b FROM t;');
            const text = fc.plain();
            const first = text.indexOf('SELECT 1 AS a');
            const second = text.indexOf('SELECT b');
            expect(first).toBeGreaterThan(-1);
            expect(second).toBeGreaterThan(first);
            expect(text.indexOf('TABLE a')).toBeGreaterThan(first);
            expect(text.indexOf('TABLE b')).toBeGreaterThan(second);
            expect(text).toContain('1 row (1ms)');
            expect(text).toContain('2 rows (2ms)');
            expect(text.indexOf('2 rows affected elsewhere')).toBeGreaterThan(text.indexOf('2 rows (2ms)'));
        });

        it('shows an affected-rows set', async () => {
            fc.on('POST', '/execute', json(okResult({
                columns: [], rows: [], rowCount: 0, affectedRows: 3, results: [{ columns: [], rows: [], rowCount: 0, truncated: false, affectedRows: 3, executionTime: 1 }],
            })));
            await fc.open();
            await fc.type('UPDATE t SET a = 1;');
            expect(fc.plain()).toContain('3 rows affected');
        });

        it('keeps both columns when two are named id (table, csv, json)', async () => {
            fc.on('POST', '/execute', json(okResult({ columns: ['id', 'id'], rows: [[1, 2], [3, 4]], rowCount: 2 })));
            await fc.open();
            await fc.type('SELECT a.id, b.id FROM a JOIN b;');
            expect(fc.plain()).toContain('TABLE id | id');
            expect(fc.plain()).toContain('ROW 1 | 2');
            expect(fc.plain()).toContain('ROW 3 | 4');

            fc.clearOutput();
            await fc.type('\\format csv');
            await fc.type('SELECT a.id, b.id FROM a JOIN b;');
            expect(fc.out).toContain('id,id\n1,2\n3,4');

            fc.clearOutput();
            await fc.type('\\format json');
            await fc.type('SELECT a.id, b.id FROM a JOIN b;');
            expect(fc.out).toContain(JSON.stringify({ columns: ['id', 'id'], rows: [[1, 2], [3, 4]] }));
        });

        it('shows a binary value as <binary 4.2 KB>', async () => {
            fc.on('POST', '/execute', json(okResult({
                columns: ['data'],
                columnTypes: ['binary'],
                rows: [[{ $binary: 'AAAA', size: 4300 }]],
            })));
            await fc.open();
            await fc.type('SELECT data FROM files;');
            expect(fc.plain()).toContain('ROW <binary 4.2 KB>');
        });

        it('shows nulls as a muted NULL, empty strings empty, and cuts nested values to a compact JSON cell', async () => {
            const nested = { a: 'x'.repeat(100), b: [1, 2, 3] };
            fc.on('POST', '/execute', json(okResult({
                columns: ['n', 'doc', 'e'],
                rows: [[null, nested, '']],
            })));
            await fc.open();
            await fc.type('SELECT n, doc FROM t;');
            const row = fc.out.find((l) => l.startsWith('ROW '))!;
            const cells = row.slice(4).split(' | ');
            expect(cells[0]).toBe('NULL');
            expect(cells[2]).toBe('');
            const [raw] = fc.tableRows[fc.tableRows.length - 1];
            expect(raw[0]).toEqual({ text: 'NULL', style: 'muted', plain: '' });
            expect(raw[2]).toEqual({ text: '' });
            expect(cells[1].length).toBe(50);
            expect(cells[1].startsWith('{"a":"xxxx')).toBeTrue();
            expect(cells[1].endsWith('...')).toBeTrue();
        });

        it('strips control characters from cell values, column names, messages and executed query', async () => {
            fc.on('POST', '/execute', json(okResult({
                columns: [`c${ESC_CLEAR}`],
                rows: [[`v${ESC_CLEAR}${BEL}x`]],
                messages: [`note${ESC_CLEAR}${BEL}`],
                executedQuery: `SELECT${ESC_CLEAR}`,
            })));
            await fc.open();
            await fc.type('SELECT 1;');
            noControls(fc.text());
            expect(fc.plain()).toContain('v[2Jx');
        });

        it('strips control characters in csv and raw output too', async () => {
            fc.on('POST', '/execute', json(okResult({ columns: ['c'], rows: [[`v${ESC_CLEAR}${BEL}`]] })));
            await fc.open();
            await fc.type('\\format csv');
            await fc.type('SELECT 1;');
            noControls(fc.text());
            await fc.type('\\format raw');
            await fc.type('SELECT 1;');
            noControls(fc.text());
        });

        it('strips control characters from error messages and source names', async () => {
            fc.on('POST', '/execute', json({ success: false, error: `bad${ESC_CLEAR}${BEL}`, errorCode: 'x' }));
            await fc.open([makeSource({ name: `ma${BEL}in`, description: `d${ESC_CLEAR}` })]);
            await fc.type('SELECT 1;');
            noControls(fc.text());
        });
    });

    // ── \help ────────────────────────────────────────────────────

    describe('\\help', () => {
        it('lists every new command', async () => {
            await fc.open();
            await fc.type('\\help');
            const text = fc.plain();
            for (const usage of ['\\objects', '\\describe', '\\browse', '\\count', '\\explain', '\\saved', '\\save', '\\run', '\\unsave', '\\export']) {
                expect(text).toContain(usage);
            }
            expect(text).not.toContain('(not supported by this source)');
        });

        it('marks the commands a source cannot honour', async () => {
            await fc.open([
                makeSource({
                    capabilities: { ...makeSource().capabilities, explain: false, savedQueries: false, browse: false },
                }),
            ]);
            await fc.type('\\help');
            const lines = fc.plain().split('\n');
            expect(lines.find((l) => l.includes('\\explain'))).toContain('(not supported by this source)');
            expect(lines.find((l) => l.includes('\\browse'))).toContain('(not supported by this source)');
            expect(lines.find((l) => l.includes('\\saved'))).toContain('(not supported by this source)');
            expect(lines.find((l) => l.includes('\\objects'))).not.toContain('(not supported');
        });

        it('marks everything new on an older server', async () => {
            await fc.open([makeOldSource()]);
            await fc.type('\\help');
            const lines = fc.plain().split('\n');
            expect(lines.find((l) => l.includes('\\objects'))).toContain('(not supported by this source)');
            expect(lines.find((l) => l.includes('\\export'))).toContain('(not supported by this source)');
        });
    });

    // ── an older server keeps working ────────────────────────────

    describe('older server', () => {
        it('runs a query as before', async () => {
            fc.on('POST', '/execute', json(okResult({ rows: [[5]] })));
            await fc.open([makeOldSource()]);
            await fc.type('SELECT 5;');
            expect(fc.plain()).toContain('ROW 5');
            expect(fc.plain()).toContain('1 row (3ms)');
            expect(fc.callsTo('/execute')[0].body.source).toBe('main');
        });

        it('keeps the output format and history commands', async () => {
            await fc.open([makeOldSource({ defaultOutputFormat: DataExplorerOutputFormat.Json })]);
            await fc.type('\\format csv');
            expect(fc.plain()).toContain('Output format set to: csv');
        });
    });
});
