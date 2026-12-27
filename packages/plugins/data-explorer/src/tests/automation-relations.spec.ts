import { Rig, json, makeSource } from './automation-rig';
import { ALL_CAPABILITIES, makeOldSource } from './fake-console';
import { dotQuote, mermaidName, toDot, toMermaid } from '../lib/automation/diagram';

const CAPS = { ...ALL_CAPABILITIES, relations: true, access: true };
const source = (overrides = {}) => makeSource({ capabilities: CAPS, ...overrides });

const relations = (extra: object = {}) => ({
    source: 'main',
    truncated: false,
    objects: [
        { name: 'customers', namespace: 'public', label: 'customers', type: 'table', fields: [
            { name: 'id', type: 'integer', nullable: false, key: 'primary' },
            { name: 'name', type: 'text', nullable: false },
        ] },
        { name: 'order items', namespace: 'public', label: 'order items', type: 'table', fields: [
            { name: 'id', type: 'integer', nullable: false, key: 'primary' },
            { name: 'order_id', type: 'integer', nullable: true, key: 'foreign' },
            { name: 'sku', type: 'text', nullable: true },
        ] },
        { name: 'sales.orders', namespace: 'sales', label: 'orders', type: 'table', fields: [
            { name: 'id', type: 'integer', nullable: false, key: 'primary' },
            { name: 'customer_id', type: 'integer', nullable: false, key: 'foreign' },
            { name: 'total', type: 'numeric(10,2)', nullable: false },
            { name: 'placed_at', type: 'timestamp with time zone', nullable: true },
        ] },
    ],
    relations: [
        { name: 'items_fkey', from: { object: 'order items', fields: ['order_id'] }, to: { object: 'sales.orders', fields: ['id'] }, onDelete: 'cascade', onUpdate: 'no action' },
        { from: { object: 'sales.orders', fields: ['customer_id'] }, to: { object: 'customers', fields: ['id'] } },
    ],
    ...extra,
});

describe('data-explorer relations', () => {
    let rig: Rig;
    afterEach(() => rig?.dispose());

    it('--json prints the server answer byte for byte (with total, and without it on an older server)', async () => {
        rig = new Rig({ sources: [source()] });
        const withTotal = JSON.stringify(relations({ total: 3 }));
        rig.on('GET', '/relations', withTotal);
        const a = await rig.run('data-explorer relations --json');
        expect(a.stdout).toEqual([withTotal]);
        expect(a.exitCode).toBe(0);
        expect(a.data.total).toBe(3);
        const old = JSON.stringify(relations());
        rig.on('GET', '/relations', old);
        const b = await rig.run('data-explorer relations --json');
        expect(b.stdout).toEqual([old]);
        expect(b.data.total).toBeUndefined();
        expect(rig.prompts).toEqual([]);
    });

    it('sends the source, namespace, q (also the first word) and limit', async () => {
        rig = new Rig({ sources: [source()] });
        rig.on('GET', '/relations', relations());
        await rig.run('data-explorer relations --namespace sales --q ord --limit 20 --json');
        const q = rig.callsTo('/relations')[0].query;
        expect([q.get('source'), q.get('namespace'), q.get('q'), q.get('limit')]).toEqual(['main', 'sales', 'ord', '20']);
        await rig.run('data-explorer relations cust --json');
        expect(rig.callsTo('/relations')[1].query.get('q')).toBe('cust');
        expect(rig.callsTo('/relations')[1].query.has('limit')).toBeFalse();
    });

    it('prints a table of relations and a count line', async () => {
        rig = new Rig({ sources: [source()] });
        rig.on('GET', '/relations', relations({ total: 3 }));
        const r = await rig.run('data-explorer relations');
        expect(r.tables[0].headers).toEqual(['from', 'to', 'rule']);
        expect(r.tables[0].rows).toEqual([
            ['order items.order_id', 'sales.orders.id', 'on delete cascade, on update no action'],
            ['sales.orders.customer_id', 'customers.id', ''],
        ]);
        expect(r.output).toContain('3 tables, 2 relations');
        expect(r.exitCode).toBe(0);
    });

    it('says "first N of M" when truncated, and without a number on a server that sends no total', async () => {
        rig = new Rig({ sources: [source()] });
        rig.on('GET', '/relations', relations({ truncated: true, total: 1200 }));
        const a = await rig.run('data-explorer relations --limit 3');
        expect(a.output).toContain('first 3 of 1,200 tables, 2 relations');
        expect(a.output).toContain('--limit');
        rig.on('GET', '/relations', relations({ truncated: true }));
        const b = await rig.run('data-explorer relations --limit 3');
        expect(b.output).toContain('first 3 tables (there are more), 2 relations');
        expect(b.output).not.toContain(' of ');
        expect(rig.calls.filter((c) => c.path === '/objects').length).toBe(0);
    });

    it('one relation and one table are singular; none prints only the count', async () => {
        rig = new Rig({ sources: [source()] });
        rig.on('GET', '/relations', { source: 'main', truncated: false, total: 1, objects: [relations().objects[0]], relations: [] });
        const r = await rig.run('data-explorer relations');
        expect(r.tables.length).toBe(0);
        expect(r.output).toContain('1 table, 0 relations');
        rig.on('GET', '/relations', { ...relations(), relations: [relations().relations[1]], objects: [relations().objects[0]] });
        expect((await rig.run('data-explorer relations')).output).toContain('1 table, 1 relation');
    });

    it('--format mermaid prints an erDiagram, only that', async () => {
        rig = new Rig({ sources: [source()] });
        rig.on('GET', '/relations', relations());
        const r = await rig.run('data-explorer relations --format mermaid');
        expect(r.stdout.join('\n')).toBe([
            'erDiagram',
            '    customers {',
            '        integer id PK',
            '    }',
            '    "order items" {',
            '        integer id PK',
            '        integer order_id FK',
            '    }',
            '    "sales.orders" {',
            '        integer id PK',
            '        integer customer_id FK',
            '    }',
            '    "order items" }o--o| "sales.orders" : "order_id -> id"',
            '    "sales.orders" }o--|| customers : "customer_id -> id"',
        ].join('\n'));
        expect(r.tables.length).toBe(0);
    });

    it('--format dot prints a Graphviz graph', async () => {
        rig = new Rig({ sources: [source()] });
        rig.on('GET', '/relations', relations({ truncated: true, total: 9 }));
        const r = await rig.run('data-explorer relations --format dot');
        const text = r.stdout.join('\n');
        expect(text.startsWith('// first 3 of 9 objects\ndigraph relations {')).toBeTrue();
        expect(text).toContain('"order items" [label="order items\\l  order_id (FK)\\l"];'.replace('  ', '').replace('order items\\lorder_id', 'order items\\lid (PK)\\lorder_id'));
        expect(text).toContain('"order items" -> "sales.orders" [label="order_id -> id"];');
        expect(text.trim().endsWith('}')).toBeTrue();
    });

    it('--format is for people: bad values and a machine mode are usage errors, nothing is sent', async () => {
        rig = new Rig({ sources: [source()] });
        rig.on('GET', '/relations', relations());
        const bad = rig.json(await rig.run('data-explorer relations --format svg --json'));
        expect(bad.errorCode).toBe('usage');
        expect(bad.error).toContain('table, mermaid, dot');
        const mix = await rig.run('data-explorer relations --format mermaid --json');
        expect(rig.json(mix).errorCode).toBe('usage');
        expect(mix.exitCode).toBe(1);
        expect((await rig.run('data-explorer relations --limit 0 --json')).exitCode).toBe(1);
        expect((await rig.run('data-explorer relations --limit 501 --json')).exitCode).toBe(1);
        expect(rig.callsTo('/relations').length).toBe(0);
    });

    it('--output ndjson prints one relation per line', async () => {
        rig = new Rig({ sources: [source()] });
        rig.on('GET', '/relations', relations());
        const r = await rig.run('data-explorer relations --output ndjson');
        expect(r.stdout.length).toBe(2);
        expect(JSON.parse(r.stdout[0]).from.object).toBe('order items');
    });

    it('is not supported by the source, an older server, or a server without the route', async () => {
        rig = new Rig({ sources: [source({ capabilities: { ...CAPS, relations: false } })] });
        const a = rig.json(await rig.run('data-explorer relations --json'));
        expect(a.errorCode).toBe('not_supported');
        expect(a.error).toContain("source 'main'");
        expect(rig.callsTo('/relations').length).toBe(0);
        rig = new Rig({ sources: [makeOldSource()] });
        expect(rig.json(await rig.run('data-explorer relations --json')).error).toContain('older than this plugin');
        rig = new Rig({ sources: [source()] });
        rig.on('GET', '/relations', json({ error: 'Not found' }, 404));
        const c = await rig.run('data-explorer relations --json');
        expect(rig.json(c).errorCode).toBe('not_supported');
        expect(c.exitCode).toBe(1);
        const human = await rig.run('data-explorer relations');
        expect(human.stderr.join('\n')).toContain('not supported');
    });

    it("the server's own refusals keep their codes (400 not_supported, 403, 404 unknown_source, 429)", async () => {
        rig = new Rig({ sources: [source()] });
        rig.on('GET', '/relations', json({ error: 'This source cannot list relations', errorCode: 'not_supported' }, 400));
        expect(rig.json(await rig.run('data-explorer relations --json')).errorCode).toBe('not_supported');
        rig.on('GET', '/relations', json({ error: 'forbidden' }, 403));
        expect(rig.json(await rig.run('data-explorer relations --json')).errorCode).toBe('forbidden');
        rig.on('GET', '/relations', json({ error: 'Unknown source', errorCode: 'unknown_source' }, 404));
        expect(rig.json(await rig.run('data-explorer relations --json')).errorCode).toBe('unknown_source');
        rig.on('GET', '/relations', json({ error: 'slow down' }, 429));
        expect(rig.json(await rig.run('data-explorer relations --json')).errorCode).toBe('rate_limited');
    });

    it('hostile names are written as plain text in every format', async () => {
        rig = new Rig({ sources: [source()] });
        const evil = { name: 'evil\x1b[2J\x07', type: 'table', fields: [{ name: 'a\x1b[0m', type: 't', key: 'primary' }] };
        rig.on('GET', '/relations', { source: 'main', truncated: false, objects: [evil], relations: [{ from: { object: evil.name, fields: ['a\x1b[0m'] }, to: { object: evil.name, fields: ['a\x1b[0m'] } }] });
        for (const format of ['table', 'mermaid', 'dot']) {
            const r = await rig.run(`data-explorer relations --format ${format}`);
            expect(r.output).not.toMatch(/\x1b/);
            expect(r.output).not.toContain('\x07');
        }
    });
});

describe('diagram texts', () => {
    const base = { truncated: false, total: undefined as number | undefined };

    it('Mermaid: bare names stay bare, anything else is quoted with the quote escaped', () => {
        expect(mermaidName('orders')).toBe('orders');
        expect(mermaidName('order_items-2')).toBe('order_items-2');
        expect(mermaidName('order items')).toBe('"order items"');
        expect(mermaidName('sales.orders')).toBe('"sales.orders"');
        expect(mermaidName('1st')).toBe('"1st"');
        expect(mermaidName('say "hi"')).toBe('"say #quot;hi#quot;"');
        expect(mermaidName('ünï')).toBe('"ünï"');
        expect(mermaidName('line\nbreak')).toBe('"line break"');
    });

    it('Mermaid: types and field names are single words; keys are PK, FK, UK; unrelated plain fields are left out', () => {
        const text = toMermaid({
            ...base,
            objects: [{ name: 'a b', type: 'table', fields: [
                { name: 'id', type: 'timestamp with time zone', key: 'primary' },
                { name: 'my col', type: 'numeric(12,2)', key: 'unique' },
                { name: '9x', type: '', key: 'foreign' },
                { name: 'plain', type: 'text' },
            ] }],
            relations: [],
        });
        expect(text).toBe([
            'erDiagram',
            '    "a b" {',
            '        timestamp_with_time_zone id PK',
            '        numeric(12_2) my_col UK',
            '        unknown _9x FK',
            '    }',
        ].join('\n'));
    });

    it('Mermaid: a label with a quote is escaped and an object without key fields is a bare line', () => {
        const text = toMermaid({
            ...base,
            objects: [{ name: 'p', type: 'table', fields: [{ name: 'x', type: 'int' }] }, { name: 'q"q', type: 'table', fields: [] }],
            relations: [{ from: { object: 'p', fields: ['a"b', 'c'] }, to: { object: 'q"q', fields: ['d'] } }],
        });
        expect(text).toContain('    p\n');
        expect(text).toContain('    "q#quot;q"\n');
        expect(text).toContain('p }o--|| "q#quot;q" : "a#quot;b, c -> d"');
    });

    it('Mermaid and DOT carry a comment when the list is cut', () => {
        const objects = [{ name: 'p', type: 'table', fields: [] }];
        expect(toMermaid({ objects, relations: [], truncated: true, total: 40 })).toContain('%% first 1 of 40 objects');
        expect(toMermaid({ objects, relations: [], truncated: true })).toContain('%% first 1 objects');
        expect(toDot({ objects, relations: [], truncated: true, total: 40 }).split('\n')[0]).toBe('// first 1 of 40 objects');
    });

    it('DOT: names with quotes, backslashes and line breaks are escaped', () => {
        expect(dotQuote('a "b" \\ c\nd')).toBe('"a \\"b\\" \\\\ c d"');
        const text = toDot({
            ...base,
            objects: [{ name: 'we"ird\\name', type: 'table', fields: [{ name: 'k"', type: 'int', key: 'primary' }] }, { name: 'other', type: 'table', fields: [] }],
            relations: [{ from: { object: 'we"ird\\name', fields: ['k"'] }, to: { object: 'other', fields: ['id'] } }],
        });
        expect(text).toContain('"we\\"ird\\\\name" [label="we\\"ird\\\\name\\lk\\" (PK)\\l"];');
        expect(text).toContain('"we\\"ird\\\\name" -> "other" [label="k\\" -> id"];');
        expect(text).toContain('"other" [label="other\\l"];');
    });
});

const access = (extra: object = {}) => ({
    source: 'main',
    account: { name: 'app_ro', host: '%', database: 'shop' },
    roles: ['readers'],
    server: { product: 'MySQL', version: '8.4.0' },
    readOnlySource: true,
    summary: { read: 'some', write: 'none', ddl: 'no', admin: 'no' },
    objects: { items: [{ object: 'customers', privileges: ['select'] }, { object: 'orders', namespace: 'sales', privileges: ['select', 'insert'] }], total: 120 },
    notes: ['The source is read-only here although the account may write.'],
    ...extra,
});

describe('data-explorer access', () => {
    let rig: Rig;
    afterEach(() => rig?.dispose());

    it('--json prints the answer byte for byte, with and without grantsHidden', async () => {
        rig = new Rig({ sources: [source()] });
        const hidden = JSON.stringify(access({ grantsHidden: true }));
        rig.on('GET', '/access', hidden);
        const a = await rig.run('data-explorer access --json');
        expect(a.stdout).toEqual([hidden]);
        expect(a.data.grantsHidden).toBeTrue();
        const old = JSON.stringify(access());
        rig.on('GET', '/access', old);
        expect((await rig.run('data-explorer access --json')).stdout).toEqual([old]);
        expect(rig.prompts).toEqual([]);
    });

    it('sends source, q (also the first word), page, size and refresh', async () => {
        rig = new Rig({ sources: [source()] });
        rig.on('GET', '/access', access());
        await rig.run('data-explorer access --q ord --page 2 --size 20 --refresh --json');
        const q = rig.callsTo('/access')[0].query;
        expect([q.get('source'), q.get('q'), q.get('page'), q.get('size'), q.get('refresh')]).toEqual(['main', 'ord', '2', '20', 'true']);
        await rig.run('data-explorer access cust --json');
        const q2 = rig.callsTo('/access')[1].query;
        expect(q2.get('q')).toBe('cust');
        expect(q2.has('refresh')).toBeFalse();
        expect(q2.has('page')).toBeFalse();
    });

    it('human output: account, server, summary, the two layers, notes, privileges table and paging hint', async () => {
        rig = new Rig({ sources: [source()] });
        rig.on('GET', '/access', access({ grants: ["GRANT SELECT ON `shop`.* TO `app_ro`@`%`"] }));
        const r = await rig.run('data-explorer access --size 50');
        expect(r.output).toContain('app_ro (host %, database shop)');
        expect(r.output).toContain('readers');
        expect(r.output).toContain('MySQL 8.4.0');
        expect(r.tables[0].headers).toEqual(['read', 'write', 'ddl', 'admin']);
        expect(r.tables[0].rows[0]).toEqual(['some', 'none', 'no', 'no']);
        expect(r.output).toContain('Layers');
        expect(r.output).toContain('read-only');
        expect(r.output).toContain('The source is read-only here although the account may write.');
        expect(r.tables[1].headers).toEqual(['namespace', 'table', 'privileges']);
        expect(r.tables[1].rows[1]).toEqual(['sales', 'orders', 'select, insert']);
        expect(r.output).toContain('120 tables');
        expect(r.output).toContain('more: --page 2');
        expect(r.output).toContain('GRANT SELECT ON `shop`.* TO `app_ro`@`%`');
        expect(r.output).not.toContain('hidden');
        expect(r.exitCode).toBe(0);
    });

    it('says the grants are hidden only when the server says so; an older server says nothing', async () => {
        rig = new Rig({ sources: [source()] });
        rig.on('GET', '/access', access({ roles: undefined, grantsHidden: true }));
        const hidden = await rig.run('data-explorer access');
        expect(hidden.output).toContain('hidden');
        expect(hidden.output).toContain('data:manage');
        rig.on('GET', '/access', access({ roles: undefined }));
        const none = await rig.run('data-explorer access');
        expect(none.output).not.toContain('hidden');
        expect(none.output).not.toContain('Grants');
        rig.on('GET', '/access', access({ grantsHidden: true, grants: ['GRANT x'] }));
        const both = await rig.run('data-explorer access');
        expect(both.output).toContain('GRANT x');
        expect(both.output).not.toContain('hidden');
    });

    it('a source without per-object rights (Redis) shows the summary and the grants', async () => {
        rig = new Rig({ sources: [source()] });
        rig.on('GET', '/access', {
            source: 'main', account: { name: 'default', superuser: true }, server: { product: 'Redis', version: '7.4.12' }, readOnlySource: false,
            summary: { read: 'all', write: 'all', ddl: 'no', admin: 'yes' }, objects: { items: [], total: 0 },
            grants: ['flags: on', 'keys: ~*'], notes: ['Redis has no per-object list.'],
        });
        const r = await rig.run('data-explorer access');
        expect(r.output).toContain('default (superuser)');
        expect(r.output).toContain('no privileges on any listed object');
        expect(r.output).toContain('keys: ~*');
        expect(r.tables.length).toBe(1);
    });

    it('--output ndjson prints the per-object rows, one per line', async () => {
        rig = new Rig({ sources: [source()] });
        rig.on('GET', '/access', access());
        const r = await rig.run('data-explorer access --output ndjson');
        expect(r.stdout.map((l) => JSON.parse(l).object)).toEqual(['customers', 'orders']);
    });

    it('usage errors send nothing; unsupported source, older server and missing route are not_supported', async () => {
        rig = new Rig({ sources: [source()] });
        rig.on('GET', '/access', access());
        expect(rig.json(await rig.run('data-explorer access --size 101 --json')).errorCode).toBe('usage');
        expect(rig.json(await rig.run('data-explorer access --page 0 --json')).errorCode).toBe('usage');
        expect(rig.json(await rig.run('data-explorer access --refresh=maybe --json')).errorCode).toBe('usage');
        expect(rig.callsTo('/access').length).toBe(0);
        rig.on('GET', '/access', json({ error: 'Not found' }, 404));
        const miss = await rig.run('data-explorer access --json');
        expect(rig.json(miss).errorCode).toBe('not_supported');
        expect(miss.exitCode).toBe(1);
        rig = new Rig({ sources: [source({ capabilities: { ...CAPS, access: false } })] });
        expect(rig.json(await rig.run('data-explorer access --json')).error).toContain("source 'main'");
        rig = new Rig({ sources: [makeOldSource()] });
        expect(rig.json(await rig.run('data-explorer access --json')).error).toContain('older than this plugin');
    });

    it('forbidden and rate limited keep their codes and say so in words', async () => {
        rig = new Rig({ sources: [source()] });
        rig.on('GET', '/access', json({ error: 'forbidden: data:query' }, 403));
        const r = await rig.run('data-explorer access');
        expect(r.exitCode).toBe(1);
        expect(r.stderr.join('\n')).toContain('forbidden');
        rig.on('GET', '/access', json({ error: 'Too many' }, 429));
        expect((await rig.run('data-explorer access')).stderr.join('\n')).toContain('Too many queries');
    });

    it('both commands are listed in help --json with examples and JSON support', async () => {
        rig = new Rig({ sources: [source()] });
        const tree = rig.harness.registry.describe({ locale: 'en', includeHidden: true });
        const flat = (cs: any[]): any[] => cs.flatMap((c) => [c, ...flat(c.commands)]);
        for (const name of ['data relations', 'data access']) {
            const c = flat(tree).find((x) => x.path.join(' ') === name);
            expect(c).withContext(name).toBeTruthy();
            expect(c.examples.length).toBeGreaterThan(1);
            expect(c.structuredOutput).toBeTrue();
        }
    });
});
