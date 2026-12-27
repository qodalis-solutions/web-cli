import { Rig, json, makeSource } from './automation-rig';
import { makeOldSource } from './fake-console';
import { classifyQuery } from '../lib/automation/write-guard';
import { csvCell, neutralizeFormula } from '../lib/formatters/cell';
import { splitJsonObject } from '../lib/automation/params';
import { RawJson } from '../lib/raw-json';

const UUID = '6f9619ff-8b86-4d11-b42d-00c04fc964ff';

const STATEMENT = { statement: 'DELETE FROM users WHERE id = 5', kind: 'delete', object: 'users', estimatedRows: 1 };

/** The server's answer to a write that needs confirmation (the token contract). */
const confirmation = (token: string) => ({
    success: false,
    source: 'main',
    language: 'sql',
    defaultOutputFormat: 'table',
    executionTime: 0,
    columns: null,
    rows: [],
    rowCount: 0,
    truncated: false,
    error: 'This request changes data and needs confirmation',
    errorCode: 'confirmation_required',
    confirmation: { token, statements: [STATEMENT] },
});

const DONE = { success: true, source: 'main', executionTime: 1, columns: null, rows: [], rowCount: 0, truncated: false, affectedRows: 1, error: null };

/** A server that enforces the contract: only the token of its own answer runs the request. */
function enforcing() {
    let issued = 0;
    let last = '';
    return (call: { body: any }) => {
        // Single use: the token of the last answer runs the request, anything else gets a new confirmation
        if (call.body.confirmationToken !== undefined && call.body.confirmationToken === last) {
            last = '';
            return json(DONE);
        }
        last = `tok-${++issued}`;
        return json(confirmation(last));
    };
}

describe('data-explorer review fixes', () => {
    let rig: Rig;
    afterEach(() => rig?.dispose());

    describe('the confirmation token (I6)', () => {
        beforeEach(() => {
            rig = new Rig();
        });

        it('--yes sends the second call with the token of the answer and the identical request; never `confirmed` alone', async () => {
            rig.on('POST', '/execute', enforcing());
            const r = await rig.run('data-explorer query "DELETE FROM users WHERE id = 5" --yes --json');
            const [first, second] = rig.callsTo('/execute');
            expect(rig.callsTo('/execute').length).toBe(2);
            expect(first.body.confirmationToken).toBeUndefined();
            expect(second.body).toEqual({ ...first.body, confirmationToken: 'tok-1' });
            expect(second.body.confirmed).toBeUndefined();
            expect(rig.json(r).affectedRows).toBe(1);
            expect(r.exitCode).toBe(0);
        });

        it('a script without --yes stops with exit 2 and the server\'s answer (the token included), asking nobody', async () => {
            rig.on('POST', '/execute', enforcing());
            const r = await rig.run('data-explorer query "DELETE FROM users WHERE id = 5" --json');
            expect(r.exitCode).toBe(2);
            expect(rig.json(r)).toEqual(confirmation('tok-1'));
            expect(rig.callsTo('/execute').length).toBe(1);
            expect(rig.prompts).toEqual([]);
        });

        it('a person at the prompt sees the details and is asked; yes sends the token, no sends nothing more', async () => {
            rig.on('POST', '/execute', enforcing());
            rig.interactive = true;
            rig.harness.setReaderResponses(true);
            const yes = await rig.run('data-explorer query "DELETE FROM users WHERE id = 5"');
            expect(yes.output).toContain('DELETE users: DELETE FROM users WHERE id = 5');
            expect(rig.callsTo('/execute')[1].body.confirmationToken).toBe('tok-1');
            expect(yes.exitCode).toBe(0);
            rig.calls.length = 0;
            rig.harness.setReaderResponses(false);
            const no = await rig.run('data-explorer query "DELETE FROM users WHERE id = 5"');
            expect(rig.callsTo('/execute').length).toBe(1);
            expect(no.exitCode).toBe(1);
        });

        it('a token the server does not accept is not retried in a loop: the answer is reported, exit 2', async () => {
            rig.on('POST', '/execute', () => json(confirmation('always-new')));
            const r = await rig.run('data-explorer query "DELETE FROM users WHERE id = 5" --yes --json');
            expect(rig.callsTo('/execute').length).toBe(2);
            expect(r.exitCode).toBe(2);
            expect(rig.json(r).errorCode).toBe('confirmation_required');
        });

        it('saved run goes through the same token flow', async () => {
            rig.on('GET', `/saved-queries/${UUID}`, { id: UUID, name: 'purge', source: 'main', language: 'sql', query: 'DELETE FROM users WHERE id = 5', shared: false, version: 1 });
            rig.on('POST', '/execute', enforcing());
            const stopped = await rig.run(`data-explorer saved run ${UUID} --json`);
            expect(stopped.exitCode).toBe(2);
            const done = await rig.run(`data-explorer saved run ${UUID} --yes --json`);
            const calls = rig.callsTo('/execute');
            expect(calls[calls.length - 1].body.confirmationToken).toBe('tok-2');
            expect(done.exitCode).toBe(0);
        });
    });

    describe('a server that does not preview writes (I6)', () => {
        beforeEach(() => {
            rig = new Rig({ sources: [makeOldSource()] });
            // An older server ignores confirmWrites and runs whatever it gets
            rig.on('POST', '/execute', json(DONE));
        });

        it('a statement that is not clearly a read needs --yes BEFORE anything is sent (exit 2, says so)', async () => {
            const r = await rig.run('data-explorer query "DELETE FROM users WHERE id = 5" --json');
            expect(r.exitCode).toBe(2);
            expect(rig.callsTo('/execute').length).toBe(0);
            const answer = rig.json(r);
            expect(answer.errorCode).toBe('confirmation_required');
            expect(answer.error).toContain('does not preview writes');
            const human = await rig.run('data-explorer query "DELETE FROM users WHERE id = 5"');
            expect(human.exitCode).toBe(2);
            expect(human.stderr.join('\n')).toContain('does not preview writes');
            expect(rig.callsTo('/execute').length).toBe(0);
        });

        it('--yes sends it; a clear read is sent without --yes', async () => {
            expect((await rig.run('data-explorer query "DELETE FROM users" --yes --json')).exitCode).toBe(0);
            expect(rig.callsTo('/execute').length).toBe(1);
            expect((await rig.run('data-explorer query "SELECT 1" --json')).exitCode).toBe(0);
            expect(rig.callsTo('/execute').length).toBe(2);
        });

        it('a person is asked before anything is sent: yes sends, no sends nothing', async () => {
            rig.interactive = true;
            rig.harness.setReaderResponses(false);
            const no = await rig.run('data-explorer query "DROP TABLE users"');
            expect(rig.callsTo('/execute').length).toBe(0);
            expect(rig.prompts).toEqual(['readConfirm']);
            expect(no.output + no.stderr.join('\n')).toContain('does not preview writes');
            expect(no.exitCode).toBe(1);
            rig.harness.setReaderResponses(true);
            const yes = await rig.run('data-explorer query "DROP TABLE users"');
            expect(rig.callsTo('/execute').length).toBe(1);
            expect(yes.exitCode).toBe(0);
        });

        it('saved run is guarded the same way', async () => {
            rig.on('GET', `/saved-queries/${UUID}`, { id: UUID, name: 'purge', source: 'main', language: 'sql', query: 'UPDATE users SET a = 1', shared: false, version: 1 });
            const stopped = await rig.run(`data-explorer saved run ${UUID} --json`);
            expect(stopped.exitCode).toBe(2);
            expect(rig.callsTo('/execute').length).toBe(0);
            expect((await rig.run(`data-explorer saved run ${UUID} --yes --json`)).exitCode).toBe(0);
            expect(rig.callsTo('/execute').length).toBe(1);
        });

        it('a read-only source and a server that sends capabilities are not guarded here (the server decides)', async () => {
            rig = new Rig({ sources: [makeOldSource({ readOnly: true })] });
            rig.on('POST', '/execute', json({ success: false, error: 'read only', errorCode: 'read_only' }));
            expect(rig.json(await rig.run('data-explorer query "DELETE FROM x" --json')).errorCode).toBe('read_only');
            expect(rig.callsTo('/execute').length).toBe(1);
        });
    });

    describe('the conservative classifier', () => {
        const read = (text: string, language = 'sql') => expect(classifyQuery(text, language)).withContext(text).toBe('read');
        const write = (text: string, language = 'sql') => expect(classifyQuery(text, language)).withContext(text).toBe('write');

        it('SQL: clear reads only', () => {
            ['SELECT 1', ' select * from t where a = \'DELETE\'', 'SHOW TABLES', 'DESCRIBE users', 'EXPLAIN SELECT 1', '(SELECT 1) UNION (SELECT 2)', '-- c\nSELECT 1;', 'SELECT 1; SELECT 2', 'WITH a AS (SELECT 1) SELECT * FROM a', 'VALUES (1)'].forEach((q) => read(q));
            [
                'DELETE FROM t', 'update t set a = 1', 'INSERT INTO t VALUES (1)', 'DROP TABLE t', 'TRUNCATE t', 'CALL p()', 'EXEC p', 'SET x = 1',
                'SELECT 1; DROP TABLE t', '/* SELECT */ DELETE FROM t', 'SELECT * INTO copy FROM t', 'SELECT * FROM t FOR UPDATE',
                'EXPLAIN ANALYZE DELETE FROM t', 'WITH d AS (DELETE FROM t RETURNING *) SELECT * FROM d', 'SELECT \'unterminated', '/* unterminated SELECT 1', 'PRAGMA writable_schema = 1', '',
            ].forEach((q) => (q === '' ? read(q) : write(q)));
        });

        it('SQL: words inside strings and comments do not decide', () => {
            read("SELECT 'DROP TABLE t; DELETE'");
            read('SELECT "delete" FROM t -- delete everything');
            write("SELECT 1; /* ; */ DELETE FROM t -- 'x'");
        });

        it('other languages: anything that is not clearly a read is a write', () => {
            read('{ "status": "active" }', 'json');
            read('{"find":"users","filter":{}}', 'json');
            read('[{"$match":{"a":1}},{"$group":{"_id":1}}]', 'json');
            write('{"delete":"users","deletes":[]}', 'json');
            write('[{"$match":{}},{"$out":"copy"}]', 'json');
            write('not json', 'json');
            read('GET user:1', 'redis');
            read('HGETALL h\nTTL k', 'redis');
            write('DEL user:1', 'redis');
            write('GET a\nSET a 1', 'redis');
            read('GET /idx/_search', 'elasticsearch');
            read('POST /idx/_search {"query":{"match_all":{}}}', 'elasticsearch');
            read('{"query":{"match_all":{}}}', 'elasticsearch');
            write('DELETE /idx', 'elasticsearch');
            write('POST /idx/_delete_by_query {"query":{}}', 'elasticsearch');
            read('query { users { id } }', 'graphql');
            write('mutation { drop }', 'graphql');
            read('db.users.find({})', 'shell');
            write('db.users.deleteMany({})', 'shell');
            write('SELECT 1', 'cobol');
            expect(classifyQuery('SELECT 1', undefined)).toBe('write');
        });
    });

    describe('saved queries are matched by exact name only (I7)', () => {
        const list = (names: string[]) => ({ items: names.map((name, i) => ({ id: `id${i}`, name, source: 'main', language: 'sql', query: 'DELETE FROM x', shared: false, ownerName: 'o', version: 1 })), total: names.length });
        beforeEach(() => {
            rig = new Rig();
            rig.on('POST', '/execute', json(DONE));
            rig.on('DELETE', '/saved-queries/id0', json({ success: true }));
        });
        const notAnId = (ref: string) => rig.on('GET', `/saved-queries/${encodeURIComponent(ref)}`, json({ error: 'Unknown saved query.' }, 404));

        it('delete: a name that merely contains the text deletes nothing and lists the similar names', async () => {
            notAnId('user');
            rig.on('GET', '/saved-queries', list(['active users']));
            const r = await rig.run('data-explorer saved delete user --yes --json');
            expect(rig.json(r).errorCode).toBe('not_found');
            expect(rig.json(r).error).toContain('"active users"');
            expect(rig.calls.some((c) => c.method === 'DELETE')).toBeFalse();
            expect(r.exitCode).toBe(1);
        });

        it('run and update: the same, nothing runs or changes', async () => {
            notAnId('cleanup');
            rig.on('GET', '/saved-queries', list(['cleanup old orders']));
            const run = await rig.run('data-explorer saved run cleanup --yes --json');
            expect(rig.json(run).errorCode).toBe('not_found');
            expect(rig.callsTo('/execute').length).toBe(0);
            const update = await rig.run('data-explorer saved update cleanup "SELECT 1" --json');
            expect(rig.json(update).errorCode).toBe('not_found');
            expect(rig.calls.some((c) => c.method === 'PUT')).toBeFalse();
        });

        it('the same-case exact name wins over a different-case one, then any case; several exact ones are listed, none acted on', async () => {
            notAnId('report');
            rig.on('GET', '/saved-queries', list(['Report', 'report', 'report 2']));
            expect(rig.json(await rig.run('data-explorer saved show report --json')).id).toBe('id1');
            rig.on('GET', '/saved-queries', list(['Report', 'REPORT']));
            expect(rig.json(await rig.run('data-explorer saved show report --json')).errorCode).toBe('ambiguous');
            const ambiguous = await rig.run('data-explorer saved delete report --yes --json');
            expect(rig.json(ambiguous).error).toContain('"Report", "REPORT"');
            expect(rig.calls.some((c) => c.method === 'DELETE')).toBeFalse();
            rig.on('GET', '/saved-queries', list(['REPORT']));
            expect(rig.json(await rig.run('data-explorer saved show report --json')).id).toBe('id0');
        });

        it('an exact match among many similar ones is found (the pages are followed)', async () => {
            notAnId('q1');
            const all = Array.from({ length: 150 }, (_, i) => `q1 ${i}`);
            all.push('q1');
            rig.on('GET', '/saved-queries', (call) => {
                const page = Number(call.query.get('page'));
                const size = Number(call.query.get('size'));
                return json({ items: list(all).items.slice((page - 1) * size, page * size), total: all.length });
            });
            expect(rig.json(await rig.run('data-explorer saved show q1 --json')).name).toBe('q1');
        });
    });

    describe('--output csv does not hand a spreadsheet a formula (Minor)', () => {
        const rows = { success: true, source: 'main', executionTime: 1, columns: ['a', 'b'], rows: [['=1+1', '-5'], ['@SUM(A1)', '+x']], rowCount: 2, truncated: false, error: null };

        it('prefixes a quote to text that starts with = + - @ tab or CR; numbers and plain numeric text stay', async () => {
            rig = new Rig();
            rig.on('POST', '/execute', rows);
            const r = await rig.run('data-explorer query "SELECT 1" --output csv');
            expect(r.stdout.join('\n')).toBe("a,b\n'=1+1,-5\n'@SUM(A1),'+x");
        });

        it('--raw turns it off', async () => {
            rig = new Rig();
            rig.on('POST', '/execute', rows);
            const r = await rig.run('data-explorer query "SELECT 1" --output csv --raw');
            expect(r.stdout.join('\n')).toBe('a,b\n=1+1,-5\n@SUM(A1),+x');
        });

        it('the cell helpers', () => {
            expect(neutralizeFormula('=A1')).toBe("'=A1");
            expect(neutralizeFormula('\tx')).toBe("'\tx");
            expect(neutralizeFormula('-12.5')).toBe('-12.5');
            expect(neutralizeFormula('ok')).toBe('ok');
            expect(csvCell(-5)).toBe('-5');
            expect(csvCell('=x', true)).toBe('=x');
            expect(csvCell('=x,y')).toBe('"\'=x,y"');
        });
    });

    describe('parameters keep their digits when merged (Minor)', () => {
        it('splitJsonObject keeps each member as written', () => {
            const parts = splitJsonObject('{ "id": 9007199254740993, "s": "a,}b", "o": {"k": [1, {"x": "}"}]}, "n": null }');
            expect(Object.keys(parts)).toEqual(['id', 's', 'o', 'n']);
            expect(parts['id'] instanceof RawJson && parts['id'].text).toBe('9007199254740993');
            expect(parts['s'].text).toBe('"a,}b"');
            expect(parts['o'].text).toBe('{"k": [1, {"x": "}"}]}');
            expect(parts['n'].text).toBe('null');
            expect(splitJsonObject('{}')).toEqual({});
            expect(() => splitJsonObject('[1]')).toThrowError(/JSON object/);
        });

        it('saved run --params and query --params with --param send the 64-bit integer as written', async () => {
            rig = new Rig();
            rig.on('POST', '/execute', json(DONE));
            rig.on('GET', `/saved-queries/${UUID}`, { id: UUID, name: 'q', source: 'main', language: 'sql', query: 'SELECT @id, @b', shared: false, version: 1, parameters: { b: 1 } });
            await rig.run(`data-explorer saved run ${UUID} --params '{"id":9007199254740993}' --json`);
            expect((rig.callsTo('/execute')[0] as any).rawBody).toContain('"id":9007199254740993');
            await rig.run(`data-explorer query "SELECT @id" --params '{"id":9007199254740993}' --param b:number=2 --json`);
            expect((rig.callsTo('/execute')[1] as any).rawBody).toContain('"id":9007199254740993');
        });
    });

    describe('json mode is one line (Minor)', () => {
        it('a server answer that spans several lines is printed as one JSON line', async () => {
            rig = new Rig();
            rig.on('POST', '/execute', '{\n  "success": true,\n  "source": "main",\n  "executionTime": 1,\n  "columns": ["a"],\n  "rows": [[1]],\n  "rowCount": 1,\n  "truncated": false,\n  "error": null\n}');
            const r = await rig.run('data-explorer query "SELECT 1" --json');
            expect(r.stdout.length).toBe(1);
            expect(JSON.parse(r.stdout[0]).rows).toEqual([[1]]);
        });
    });

    describe('options the host registered globally are not unknown options (to check)', () => {
        it('a global parameter that does not consume the option leaves it alone', async () => {
            rig = new Rig();
            rig.harness.executor.registerGlobalParameter({
                parameter: { name: 'trace', aliases: ['tr'], type: 'boolean', description: 't', required: false },
                handle: async () => false,
            });
            const ok = await rig.run('data-explorer sources --trace --json');
            expect(rig.json(ok).errorCode).toBeUndefined();
            const unknown = rig.json(await rig.run('data-explorer sources --nonsense --json'));
            expect(unknown.errorCode).toBe('usage');
        });
    });
});

describe('write guard holes (N2, N3)', () => {
    const kind = (t: string, l = 'sql') => classifyQuery(t, l);
    it('MySQL executable comments are code', () => {
        expect(kind('/*! DELETE FROM orders */')).toBe('write');
        expect(kind('SELECT 1; /*! DROP TABLE t */')).toBe('write');
        expect(kind('SELECT /*!50000 1 */ 1')).toBe('write');
        expect(kind('SELECT /*+ MAX_EXECUTION_TIME(10) */ 1; DELETE FROM t')).toBe('write');
        expect(kind('SELECT /* plain */ 1')).toBe('read');
    });
    it('a text of comments only is not sent at all', async () => {
        const rig = new Rig({ sources: [makeOldSource()] });
        try {
            rig.on('POST', '/execute', json(DONE));
            const r = await rig.run('data-explorer query "-- nothing" --yes --json');
            expect(rig.json(r).errorCode).toBe('usage');
            expect(rig.callsTo('/execute').length).toBe(0);
        } finally {
            rig.dispose();
        }
    });
    it('the Mongo shell: one read chain only', () => {
        expect(kind('db.c.find({}).forEach(d => db.c.deleteOne(d))', 'shell')).toBe('write');
        expect(kind('db.c.find({}).sort({a:1}).limit(5)', 'shell')).toBe('read');
        expect(kind('db.c.find({}); db.c.drop()', 'shell')).toBe('write');
        expect(kind('db.c.aggregate([{$out:"x"}])', 'shell')).toBe('write');
        expect(kind('db.c.find({}).map(x => x)', 'shell')).toBe('write');
        expect(kind('db.c.countDocuments({a:1})', 'shell')).toBe('read');
    });
});

describe('calling data-explorer from code with run() (review)', () => {
    let rig: Rig;
    afterEach(() => rig?.dispose());

    it('the bare console is refused in a run: it never opens', async () => {
        rig = new Rig();
        const result = await rig.harness.run('data-explorer');
        expect(result.exitCode).not.toBe(0);
        expect(result.output).toContain('interactive console');
    });

    it('the object form with the full command path as an array', async () => {
        rig = new Rig();
        rig.on('POST', '/execute', json(DONE));
        const result = await rig.harness.run({ command: ['data-explorer', 'query'], args: ['SELECT 1'], options: { json: true } });
        expect(result.exitCode).toBe(0);
        expect((result.data as any).success).toBeTrue();
        const unknown = await rig.harness.run({ command: ['data-explorer', 'quary'], args: ['SELECT 1'] });
        expect(unknown.exitCode).toBe(127);
        expect(unknown.error?.message).toContain('quary');
    });

    it('a query with the token flow through run()', async () => {
        rig = new Rig();
        rig.on('POST', '/execute', enforcing());
        const stopped = await rig.harness.run({ command: ['data-explorer', 'query'], args: ['DELETE FROM users WHERE id = 5'], options: { json: true } });
        expect(stopped.exitCode).toBe(2);
        expect(stopped.error?.code).toBe('confirmation_required');
        const done = await rig.harness.run({ command: ['data-explorer', 'query'], args: ['DELETE FROM users WHERE id = 5'], options: { json: true, yes: true } });
        expect(done.exitCode).toBe(0);
    });
});
