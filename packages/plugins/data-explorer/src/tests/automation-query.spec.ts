import { quoteShellWord, ICliCommandProcessor, CliProcessCommand, ICliExecutionContext } from '@qodalis/cli-core';
import { Rig, hang, json, makeSource, tick } from './automation-rig';
import { ALL_CAPABILITIES } from './fake-console';

/** The answer of a query as a server sends it: big integers and decimals are strings, `columnTypes` names them. */
const BIG_BODY =
    '{"success":true,"source":"main","language":"sql","defaultOutputFormat":"table","executionTime":3,"columns":["id","price","name"],"columnTypes":["bigint","decimal","text"],"rows":[["9007199254740993","12.50","Ada"]],"rowCount":1,"truncated":false,"error":null}';

const CONFIRMATION = {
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
    confirmation: { statements: [{ statement: 'DELETE FROM users WHERE id = 5', kind: 'delete', object: 'users', estimatedRows: 1 }] },
};

describe('data query, explain, cancel, export', () => {
    let rig: Rig;
    afterEach(() => rig?.dispose());

    describe('query', () => {
        it('--json prints exactly the server answer and nothing else; values untouched; the caller gets the parsed object', async () => {
            rig = new Rig();
            rig.on('POST', '/execute', BIG_BODY);
            const r = await rig.run('data query "SELECT id, price, name FROM t" --json');
            expect(r.stdout).toEqual([BIG_BODY]);
            expect(r.stderr).toEqual([]);
            expect(r.exitCode).toBe(0);
            expect(r.data.rows[0]).toEqual(['9007199254740993', '12.50', 'Ada']);
            expect(r.stdout.join('')).not.toMatch(/\x1b/);
            expect(rig.callsTo('/execute')[0].body).toEqual(jasmine.objectContaining({ source: 'main', query: 'SELECT id, price, name FROM t' }));
            expect(typeof rig.callsTo('/execute')[0].body.requestId).toBe('string');
        });

        it('a NULL is an empty field in captured output (a command substitution)', async () => {
            rig = new Rig();
            rig.on('POST', '/execute', '{"success":true,"source":"main","executionTime":1,"columns":["id","name"],"rows":[[1,null]],"rowCount":1,"truncated":false,"error":null}');
            rig.harness.registerProcessor({ command: 'echo', description: 'prints its arguments', acceptsRawInput: true, processCommand: async (cmd: any, ctx: any) => ctx.writer.writeln(String(cmd.value ?? '')) } as any);
            const text = (await rig.run('echo $(data query "SELECT id, name FROM t")')).output;
            expect(text).toContain('id');
            expect(text).not.toContain('NULL');
            expect(text).not.toMatch(/\x1b/);
        });

        it('keeps several result sets, messages and columnTypes as sent', async () => {
            rig = new Rig();
            const body = '{"success":true,"source":"main","executionTime":1,"columns":["a"],"rows":[[1]],"rowCount":1,"truncated":false,"results":[{"columns":["a"],"columnTypes":["integer"],"rows":[[1]],"rowCount":1,"truncated":false,"statement":"SELECT 1 AS a","executionTime":1},{"columns":["b"],"rows":[["x"]],"rowCount":1,"truncated":false,"statement":"SELECT \'x\' AS b","executionTime":1}],"messages":["NOTICE: hi"],"error":null}';
            rig.on('POST', '/execute', body);
            const r = await rig.run('data query "SELECT 1 AS a; SELECT 2" --json');
            expect(r.stdout).toEqual([body]);
            const human = await rig.run('data query "SELECT 1 AS a; SELECT 2"');
            expect(human.tables.length).toBe(2);
            expect(human.output).toContain('NOTICE: hi');
            const nd = rig.json(await rig.run('data query "x" --output ndjson'));
            expect(nd.errorCode).toBe('usage');
            const csv = await rig.run('data query "x" --output csv');
            expect(csv.stdout).toEqual(['a\n1\n\nb\nx']);
        });

        it('--output ndjson prints one row object per line (duplicate column names made unique) and csv prints rows', async () => {
            rig = new Rig();
            rig.on('POST', '/execute', { success: true, source: 'main', executionTime: 1, columns: ['id', 'id', 'n'], rows: [[1, 2, 'a'], [3, 4, 'b']], rowCount: 2, truncated: false, error: null });
            expect((await rig.run('data query "q" --output ndjson')).stdout).toEqual(['{"id":1,"id_2":2,"n":"a"}', '{"id":3,"id_2":4,"n":"b"}']);
            expect((await rig.run('data query "q" --output csv')).stdout).toEqual(['id,id,n\n1,2,a\n3,4,b']);
            rig.on('POST', '/execute', { success: true, source: 'docs', executionTime: 1, columns: null, rows: [{ a: 1 }, { b: 'x' }], rowCount: 2, truncated: false, error: null });
            expect((await rig.run('data query "q" --output ndjson')).stdout).toEqual(['{"a":1}', '{"b":"x"}']);
        });

        it('the human view is a table with the control characters of values removed; JSON keeps the data JSON-escaped', async () => {
            rig = new Rig();
            const body = JSON.stringify({ success: true, source: 'main', executionTime: 1, columns: ['v'], rows: [['a\x1b[2Jb\x07'], ['c\u009bd']], rowCount: 2, truncated: false, error: null });
            rig.on('POST', '/execute', body);
            const human = await rig.run('data query "q"');
            expect(human.output).not.toMatch(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/);
            expect(human.tables[0].rows[0][0]).toBe('a[2Jb');
            const j = await rig.run('data query "q" --json');
            expect(j.stdout[0]).not.toMatch(/[\x00-\x1f\x7f-\x9f]/);
            expect(j.data.rows[0][0]).toBe('a\x1b[2Jb\x07');
            expect(JSON.parse(j.stdout[0])).toEqual(JSON.parse(body));
        });

        it('sends a Mongo, Redis or Elasticsearch query untouched, newlines and quotes included', async () => {
            rig = new Rig({ sources: [makeSource({ name: 'docs', language: 'json' as any, readOnly: true })] });
            rig.on('POST', '/execute', BIG_BODY);
            const queries = [
                '{\n  "find": "users",\n  "filter": { "age": { "$gt": 21 }, "name": "O\'Brien" }\n}',
                'db.users.find({ $or: [{ a: 1 }, { b: "x y" }] }).limit(5)',
                'SET greeting "hello world"',
                'GET /orders/_search\n{ "query": { "match_all": {} } }',
                'a|b>c;d && e $HOME `x` $(y) {a,b}',
                '-- note\nSELECT 1',
            ];
            for (const q of queries) {
                await rig.run(`data query ${quoteShellWord(q)} --json`);
                const sent = rig.callsTo('/execute').pop()!.body.query;
                expect(sent).withContext(q).toBe(q);
            }
        });

        it('typed parameters reach the server as typed, a 64-bit integer with every digit', async () => {
            rig = new Rig();
            rig.on('POST', '/execute', BIG_BODY);
            await rig.run(
                `data query "q" --param n:number=9007199254740993 --param b:bool=true --param z:null --param ids:json=[1,2] --param t=text --param s:text=5 --json`,
            );
            const text = (rig.callsTo('/execute')[0] as any).rawBody as string;
            expect(text).toContain('"parameters":{"n":"9007199254740993","b":true,"z":null,"ids":[1,2],"t":"text","s":"5"}');
            expect(text).toContain('"parameterTypes":{"n":"integer","b":"boolean","z":"null","ids":"json","s":"text"}');
            await rig.run(`data query "q" --params '{"id":5,"k":"v"}' --json`);
            expect(((rig.callsTo('/execute')[1] as any).rawBody as string)).toContain('"parameters":{"id":5,"k":"v"}');
            await rig.run(`data query "q" --params '{"id":5,"k":"v"}' --param id:number=6 --json`);
            expect(rig.callsTo('/execute')[2].body.parameters).toEqual({ id: 6, k: 'v' });
            const bad = rig.json(await rig.run(`data query "q" --param n:number=abc --json`));
            expect(bad.errorCode).toBe('usage');
            expect(rig.callsTo('/execute').length).toBe(3);
        });

        it('takes the text from --file, from piped input, or the words; not from two places', async () => {
            rig = new Rig();
            rig.on('POST', '/execute', BIG_BODY);
            rig.fs.files.set('/home/q.sql', 'SELECT 1\nFROM dual');
            await rig.run('data query --file q.sql --json');
            expect(rig.callsTo('/execute')[0].body.query).toBe('SELECT 1\nFROM dual');
            const both = rig.json(await rig.run('data query "SELECT 2" --file q.sql --json'));
            expect(both.errorCode).toBe('usage');
            const missing = rig.json(await rig.run('data query --file nope.sql --json'));
            expect(missing.errorCode).toBe('file_not_found');
            const none = rig.json(await rig.run('data query --json'));
            expect(none.errorCode).toBe('usage');

            const emitter = (command: string, value: unknown): ICliCommandProcessor => ({
                command,
                description: 'Emits a value for the pipe',
                async processCommand(_c: CliProcessCommand, ctx: ICliExecutionContext) {
                    ctx.process.output(value);
                },
            });
            rig.harness.registerProcessor(emitter('emit', 'SELECT piped'));
            rig.harness.registerProcessor(emitter('emitobj', { query: 'SELECT obj' }));
            await rig.run('emit | data query --json');
            expect(rig.callsTo('/execute').pop()!.body.query).toBe('SELECT piped');
            await rig.run('emitobj | data query --json');
            expect(rig.callsTo('/execute').pop()!.body.query).toBe('SELECT obj');
        });

        it('--file needs the files plugin', async () => {
            rig = new Rig({ files: false });
            const r = rig.json(await rig.run('data query --file q.sql --json'));
            expect(r.errorCode).toBe('files_unavailable');
        });

        it('--statement, --request-id; confirmWrites only for a source that can write', async () => {
            rig = new Rig({ sources: [makeSource({ readOnly: true })] });
            rig.on('POST', '/execute', BIG_BODY);
            await rig.run('data query "q" --statement 2 --request-id 00042 --json');
            expect(rig.callsTo('/execute')[0].body).toEqual({ source: 'main', query: 'q', requestId: '00042', statement: 2 });
            await rig.run('data query "q" --statement all --json');
            expect(rig.callsTo('/execute')[1].body.statement).toBe('all');
            expect(rig.json(await rig.run('data query "q" --statement x --json')).errorCode).toBe('usage');
            rig.on('GET', '/sources', [makeSource({ readOnly: false })]);
            await rig.run('data query "q" --json');
            expect(rig.callsTo('/execute')[2].body.confirmWrites).toBe(true);
        });

        it('--max-rows keeps the first rows of each set and marks the answer truncated', async () => {
            rig = new Rig();
            rig.on('POST', '/execute', { success: true, source: 'main', executionTime: 1, columns: ['a'], rows: [[1], [2], [3]], rowCount: 3, truncated: false, error: null });
            const r = await rig.run('data query "q" --max-rows 2 --json');
            expect(r.data.rows).toEqual([[1], [2]]);
            expect(r.data.truncated).toBeTrue();
            expect(r.data.rowCount).toBe(3);
        });

        it('a source that does not allow exports refuses machine output, not the table', async () => {
            rig = new Rig({ sources: [makeSource({ canExport: false })] });
            rig.on('POST', '/execute', BIG_BODY);
            expect(rig.json(await rig.run('data query "q" --json')).errorCode).toBe('forbidden');
            expect(rig.json(await rig.run('data query "q" --output csv')).errorCode).toBe('forbidden');
            expect((await rig.run('data query "q"')).exitCode).toBe(0);
        });
    });

    describe('the write confirmation', () => {
        beforeEach(() => {
            rig = new Rig();
        });

        const askThenRun = (call: { body: any }) => (call.body.confirmed ? json({ ...CONFIRMATION, success: true, errorCode: undefined, error: null, confirmation: undefined, rowCount: 0, affectedRows: 1 }) : json(CONFIRMATION));

        it('a script without --yes stops: the server body as JSON, exit status 2, one call, nobody asked', async () => {
            rig.on('POST', '/execute', json(CONFIRMATION));
            const r = await rig.run('data query "DELETE FROM users WHERE id = 5" --json');
            expect(rig.json(r)).toEqual(CONFIRMATION);
            expect(r.exitCode).toBe(2);
            expect(rig.callsTo('/execute').length).toBe(1);
            expect(rig.callsTo('/execute')[0].body.confirmWrites).toBe(true);
            expect(rig.prompts).toEqual([]);
        });

        it('human output of that stop shows what would change and how to go on', async () => {
            rig.on('POST', '/execute', json(CONFIRMATION));
            const r = await rig.run('data query "DELETE FROM users WHERE id = 5"');
            expect(r.stderr.join('\n')).toContain('run it again with --yes');
            expect(r.output).toContain('DELETE users: DELETE FROM users WHERE id = 5 (about 1 rows)');
            expect(r.exitCode).toBe(2);
            expect(rig.prompts).toEqual([]);
        });

        it('with --yes the command sends the same request again with confirmed', async () => {
            rig.on('POST', '/execute', askThenRun);
            const r = await rig.run('data query "DELETE FROM users WHERE id = 5" --yes --json');
            expect(rig.callsTo('/execute').length).toBe(2);
            expect(rig.callsTo('/execute')[0].body.confirmed).toBeUndefined();
            expect(rig.callsTo('/execute')[1].body).toEqual({ ...rig.callsTo('/execute')[0].body, confirmed: true });
            expect(rig.json(r).affectedRows).toBe(1);
            expect(r.exitCode).toBe(0);
            expect(rig.prompts).toEqual([]);
        });

        it('at the prompt without --yes a person is asked: yes runs it, no does not', async () => {
            rig.on('POST', '/execute', askThenRun);
            rig.interactive = true;
            rig.harness.setReaderResponses(true);
            const yes = await rig.run('data query "DELETE FROM users WHERE id = 5"');
            expect(rig.prompts).toEqual(['readConfirm']);
            expect(rig.callsTo('/execute').length).toBe(2);
            expect(yes.exitCode).toBe(0);
            expect(yes.output).toContain('This will change data:');
            rig.calls.length = 0;
            rig.harness.setReaderResponses(false);
            const no = await rig.run('data query "DELETE FROM users WHERE id = 5"');
            expect(rig.callsTo('/execute').length).toBe(1);
            expect(no.stderr.join('\n')).toContain('Not run.');
            expect(no.exitCode).toBe(1);
        });

        it('at the prompt with --json nobody is asked either (a question would not be data)', async () => {
            rig.on('POST', '/execute', json(CONFIRMATION));
            rig.interactive = true;
            const r = await rig.run('data query "DELETE FROM users WHERE id = 5" --json');
            expect(rig.json(r).errorCode).toBe('confirmation_required');
            expect(r.exitCode).toBe(2);
            expect(rig.prompts).toEqual([]);
        });
    });

    describe('every refusal has its message and its code', () => {
        const refusal = (code: string, error: string) => ({ success: false, source: 'main', language: 'sql', defaultOutputFormat: 'table', executionTime: 0, columns: null, rows: [], rowCount: 0, truncated: false, error, errorCode: code });

        const cases: [string, string, string][] = [
            ['read_only', 'This source is read-only', 'The source is read-only: This source is read-only'],
            ['object_not_allowed', "The object 'secrets' is not allowed", "The object 'secrets' is not allowed"],
            ['masked_column', 'Column ssn is masked', 'Rewrite the query in a simpler form'],
            ['single_statement', 'Only one statement', 'this operation takes one statement'],
            ['query_too_long', 'The query is longer than 100000 characters', 'longer than 100000'],
            ['timeout', 'The query timed out', 'took too long and was stopped'],
            ['cancelled', 'The query was cancelled', 'The query was cancelled'],
            ['missing_parameter', 'Parameter @id is missing', 'give it with --param name=value'],
            ['not_supported', 'Not supported here', 'Not supported here'],
            ['unknown_source', "Unknown data source: 'x'", "Unknown data source: 'x'"],
        ];
        for (const [code, error, human] of cases) {
            it(`${code}: JSON is the server's body, a person reads the reason`, async () => {
                rig = new Rig();
                const body = refusal(code, error);
                rig.on('POST', '/execute', json(body));
                const j = await rig.run('data query "q" --json');
                expect(rig.json(j)).toEqual(body);
                expect(j.exitCode).toBe(1);
                const h = await rig.run('data query "q"');
                expect(h.stderr.join('\n') + h.output).toContain(human);
                expect(h.exitCode).toBe(1);
            });
        }

        for (const code of ['masked_column', 'object_not_allowed']) {
            it(`${code}: the server's message, then one hint line; JSON adds nothing`, async () => {
                rig = new Rig();
                const body = refusal(code, 'Refused by the policy');
                rig.on('POST', '/execute', json(body));
                const h = await rig.run('data query "q"');
                const text = h.stderr.join('\n') + h.output;
                expect(text).toContain('Refused by the policy');
                expect(text).toContain('This source restricts what may be read. Rewrite the query in a simpler form (name the columns, add AS before aliases), or ask an administrator.');
                expect(text.split('This source restricts').length).toBe(2);
                const j = await rig.run('data query "q" --json');
                expect(rig.json(j)).toEqual(body);
                expect(j.output + j.stderr.join('')).not.toContain('restricts');
            });
        }

        const statusCases: [number, string, string, string][] = [
            [403, 'forbidden', 'forbidden: missing permission data:read', 'forbidden: missing permission data:read'],
            [429, 'rate_limited', 'Too many queries', 'Too many queries'],
            [409, 'duplicate_request', 'A request with that id is running', 'A request with that id is running'],
            [401, 'unauthorized', 'unauthorized', 'Not signed in to the server'],
        ];
        for (const [status, code, error, human] of statusCases) {
            it(`HTTP ${status} is ${code}: { success: false, error, errorCode }`, async () => {
                rig = new Rig();
                rig.on('POST', '/execute', json({ error, ...(status === 403 || status === 401 || status === 429 ? {} : { errorCode: code }) }, status));
                const j = await rig.run('data query "q" --json');
                expect(rig.json(j)).toEqual({ success: false, error, errorCode: code });
                const h = await rig.run('data query "q"');
                expect(h.stderr.join('\n')).toContain(human);
            });
        }

        it('a failure after some statements finished still shows the finished ones and keeps them in the JSON', async () => {
            rig = new Rig();
            const body = { ...refusal('read_only', 'second statement refused'), results: [{ columns: ['a'], rows: [[1]], rowCount: 1, truncated: false, statement: 'SELECT 1 AS a', executionTime: 1 }] };
            rig.on('POST', '/execute', json(body));
            expect(rig.json(await rig.run('data query "q" --json'))).toEqual(body);
            const h = await rig.run('data query "q"');
            expect(h.tables.length).toBe(1);
            expect(h.stderr.join('\n')).toContain('second statement refused');
        });

        it('an older server (404 on /execute) and a dropped connection', async () => {
            rig = new Rig();
            expect(rig.json(await rig.run('data query "q" --json')).errorCode).toBe('not_supported');
            rig.on('POST', '/execute', () => {
                throw new TypeError('Failed to fetch');
            });
            expect(rig.json(await rig.run('data query "q" --json')).errorCode).toBe('connection_failed');
        });
    });

    describe('Ctrl+C and cancel', () => {
        it('aborting a run cancels it on the server by the request id', async () => {
            rig = new Rig();
            rig.on('POST', '/execute', hang);
            rig.on('POST', '/cancel', () => new Response(null, { status: 204 }));
            const pending = rig.run('data query "SELECT sleep" --request-id my-run --json');
            await tick();
            expect(rig.callsTo('/execute')[0].signal?.aborted).toBeFalse();
            rig.lastContext.onAbort.next();
            const r = await pending;
            expect(rig.callsTo('/execute')[0].signal?.aborted).toBeTrue();
            expect(rig.json(r).errorCode).toBe('cancelled');
            expect(r.exitCode).toBe(1);
            await tick();
            expect(rig.callsTo('/cancel').length).toBe(1);
            expect(rig.callsTo('/cancel')[0].body).toEqual({ requestId: 'my-run' });
        });

        it('a person sees "Cancelled." and the prompt comes back', async () => {
            rig = new Rig();
            rig.on('POST', '/execute', hang);
            rig.on('POST', '/cancel', () => new Response(null, { status: 204 }));
            const pending = rig.run('data query "SELECT sleep"');
            await tick();
            rig.lastContext.onAbort.next();
            const r = await pending;
            expect(r.stderr.join('\n')).toContain('Cancelled.');
            expect(r.exitCode).toBe(1);
        });

        it('cancel <requestId> stops a run: 204 is success, an unknown id is unknown_request', async () => {
            rig = new Rig();
            rig.on('POST', '/cancel', () => new Response(null, { status: 204 }));
            const ok = await rig.run('data cancel 0042 --json');
            expect(rig.json(ok)).toEqual({ success: true, requestId: '0042', cancelled: true });
            expect(rig.callsTo('/cancel')[0].body).toEqual({ requestId: '0042' });
            rig.on('POST', '/cancel', json({ error: 'No running request has that id.' }, 404));
            const unknown = rig.json(await rig.run('data cancel nope --json'));
            expect(unknown).toEqual({ success: false, error: 'No running request has that id.', errorCode: 'unknown_request', requestId: 'nope' });
            rig.on('POST', '/cancel', json({ error: 'Not found' }, 404));
            expect(rig.json(await rig.run('data cancel nope --json')).errorCode).toBe('not_supported');
            expect(rig.json(await rig.run('data cancel --json')).errorCode).toBe('usage');
            expect((await rig.run('data cancel 1')).stderr.join('')).toContain('older than this plugin');
        });
    });

    describe('explain', () => {
        const plan = '{"source":"main","format":"tree","plan":{"label":"Seq Scan","detail":"on users","cost":1.5,"rows":10,"children":[{"label":"Filter","children":[]}]},"raw":[{"Plan":{}}]}';

        it('prints the plan as sent; a person gets a tree', async () => {
            rig = new Rig();
            rig.on('POST', '/explain', plan);
            const j = await rig.run('data explain "SELECT * FROM users" --param id:number=1 --json');
            expect(j.stdout).toEqual([plan]);
            expect(rig.callsTo('/explain')[0].body).toEqual(jasmine.objectContaining({ source: 'main', query: 'SELECT * FROM users', parameters: { id: 1 } }));
            const h = await rig.run('data explain "SELECT * FROM users"');
            expect(h.stdout).toEqual(['Seq Scan  on users  (cost=1.5, rows=10)', '  Filter']);
        });

        it('is not supported where the capability is missing; a refusal keeps its code', async () => {
            rig = new Rig({ sources: [makeSource({ capabilities: { ...ALL_CAPABILITIES, explain: false } })] });
            expect(rig.json(await rig.run('data explain "q" --json')).errorCode).toBe('not_supported');
            rig = new Rig();
            rig.on('POST', '/explain', json({ success: false, source: 'main', error: 'Only one statement', errorCode: 'single_statement' }));
            expect(rig.json(await rig.run('data explain "a; b" --json')).errorCode).toBe('single_statement');
            rig.on('POST', '/explain', json({ error: 'too long', errorCode: 'query_too_long' }, 413));
            expect(rig.json(await rig.run('data explain "q" --json'))).toEqual({ success: false, error: 'too long', errorCode: 'query_too_long' });
        });
    });

    describe('export', () => {
        const csvBytes = (n: number): string => '﻿id,name\r\n' + Array.from({ length: n }, (_, i) => `${i},n${i}`).join('\r\n') + '\r\n';
        const csvAnswer = (n: number, max = 100000): Response =>
            new Response(csvBytes(n), { headers: { 'Content-Type': 'text/csv', 'Content-Disposition': 'attachment; filename="main-20261226-120000.csv"', 'X-Qd-Export-Max-Rows': String(max) } });

        it('writes to the virtual file system with --out and says what it wrote', async () => {
            rig = new Rig();
            rig.on('POST', '/export', () => csvAnswer(3));
            const r = await rig.run('data export "SELECT * FROM t" --format csv --out users.csv --json');
            expect(rig.json(r)).toEqual({ success: true, format: 'csv', rows: 3, maxRows: 100000, limitReached: false, out: 'users.csv' });
            expect(rig.fs.files.get('/home/users.csv')).toBe(csvBytes(3));
            expect(rig.callsTo('/export')[0].body).toEqual(jasmine.objectContaining({ source: 'main', query: 'SELECT * FROM t', format: 'csv' }));
            const human = await rig.run('data export "q" --format csv --out /x/u.csv');
            expect(human.output).toContain('3 rows exported to /x/u.csv');
        });

        it('says when the server stopped at its row limit', async () => {
            rig = new Rig();
            rig.on('POST', '/export', () => csvAnswer(3, 3));
            const r = rig.json(await rig.run('data export "q" --format csv --out a.csv --json'));
            expect(r.limitReached).toBeTrue();
            const human = await rig.run('data export "q" --format csv --out a.csv');
            expect(human.stderr.join('\n')).toContain('reached the limit of 3 rows');
        });

        it('exports a whole object, and the format defaults to json', async () => {
            rig = new Rig();
            rig.on('POST', '/export', () => new Response('[{"a":1},{"a":2}]', { headers: { 'Content-Type': 'application/json', 'Content-Disposition': 'attachment; filename="x.json"' } }));
            const r = rig.json(await rig.run('data export --object orders --out o.json --json'));
            expect(rig.callsTo('/export')[0].body).toEqual({ source: 'main', object: 'orders', format: 'json', requestId: jasmine.any(String) });
            expect(r.rows).toBe(2);
            expect(rig.fs.files.get('/home/o.json')).toBe('[{"a":1},{"a":2}]');
        });

        it('--stdout prints the data; with --json it is wrapped with the summary', async () => {
            rig = new Rig();
            rig.on('POST', '/export', () => new Response('{"a":1}\n{"a":2}\n', { headers: { 'Content-Type': 'application/x-ndjson', 'Content-Disposition': 'attachment; filename="x.ndjson"' } }));
            const human = await rig.run('data export "q" --format ndjson --stdout');
            expect(human.stdout).toEqual(['{"a":1}\n{"a":2}']);
            const j = rig.json(await rig.run('data export "q" --format ndjson --stdout --json'));
            expect(j.content).toBe('{"a":1}\n{"a":2}\n');
            expect(j.rows).toBe(2);
            const nd = await rig.run('data export "q" --format ndjson --stdout --output ndjson');
            expect(nd.stdout.length).toBe(2);
        });

        it('with neither --out nor --stdout the host downloads it', async () => {
            rig = new Rig();
            rig.on('POST', '/export', () => csvAnswer(2));
            const r = rig.json(await rig.run('data export "q" --format csv --json'));
            expect(r.download).toBe('main-20261226-120000.csv');
            expect(rig.downloads[0].name).toBe('main-20261226-120000.csv');
            rig.dispose();
            rig = new Rig({ transfer: false });
            rig.on('POST', '/export', () => csvAnswer(2));
            expect(rig.json(await rig.run('data export "q" --format csv --json')).errorCode).toBe('files_unavailable');
        });

        it('refuses wrong input before asking the server', async () => {
            rig = new Rig();
            for (const line of [
                'data export --json',
                'data export "q" --object t --json',
                'data export "q" --format xml --json',
                'data export "q" --out a --stdout --json',
            ]) {
                expect(rig.json(await rig.run(line)).errorCode).withContext(line).toBe('usage');
            }
            expect(rig.callsTo('/export').length).toBe(0);
        });

        it('a refusal the server answers with JSON is a failure with its code, not a file', async () => {
            rig = new Rig();
            rig.on('POST', '/export', json({ success: false, error: 'Only a query that reads can be exported', errorCode: 'not_supported' }));
            const r = await rig.run('data export "DELETE FROM t" --format csv --out a.csv --json');
            expect(rig.json(r)).toEqual({ success: false, error: 'Only a query that reads can be exported', errorCode: 'not_supported' });
            expect(rig.fs.files.size).toBe(0);
            rig.on('POST', '/export', json({ error: 'forbidden: missing permission data:export' }, 403));
            expect(rig.json(await rig.run('data export "q" --out a.csv --json')).errorCode).toBe('forbidden');
        });

        it('is not supported where the source cannot export or does not allow it', async () => {
            rig = new Rig({ sources: [makeSource({ capabilities: { ...ALL_CAPABILITIES, export: false } })] });
            expect(rig.json(await rig.run('data export "q" --json')).errorCode).toBe('not_supported');
            rig = new Rig({ sources: [makeSource({ canExport: false })] });
            expect(rig.json(await rig.run('data export "q" --json')).errorCode).toBe('forbidden');
        });
    });

    describe('the console without a sub-command', () => {
        it('does not open in a script, a pipe or $(...): it fails at once', async () => {
            rig = new Rig();
            const r = await rig.run('data');
            expect(r.exitCode).toBe(1);
            expect(r.stderr.join('\n')).toContain('interactive console');
            expect(rig.calls.length).toBe(0);
            expect(rig.prompts).toEqual([]);
        });
    });
});
