import { quoteShellWord, CliProcessCommand, ICliCommandProcessor, ICliExecutionContext } from '@qodalis/cli-core';
import { Rig, json, makeSource } from './automation-rig';

const OK = '{"success":true,"source":"main","executionTime":1,"columns":["id"],"columnTypes":["bigint"],"rows":[["9007199254740993"]],"rowCount":1,"truncated":false,"error":null}';

describe('data-explorer commands as seen by a script or another plugin', () => {
    let rig: Rig;
    afterEach(() => rig?.dispose());

    it('a failing command stops `&&` and its exit status is 1; a success lets the next run', async () => {
        rig = new Rig();
        let ran = 0;
        const marker: ICliCommandProcessor = {
            command: 'marker',
            description: 'Counts its runs',
            async processCommand() {
                ran++;
            },
        };
        rig.harness.registerProcessor(marker);
        rig.on('POST', '/execute', json({ success: false, source: 'main', error: 'nope', errorCode: 'read_only' }));
        const failed = await rig.run('data-explorer query "DELETE FROM t" --json && marker');
        expect(ran).toBe(0);
        expect(failed.exitCode).toBe(1);
        rig.on('POST', '/execute', OK);
        const passed = await rig.run('data-explorer query "SELECT 1" --json && marker');
        expect(ran).toBe(1);
        expect(passed.exitCode).toBe(0);
        const fallback = await rig.run('data-explorer query "x" --json || marker');
        expect(ran).toBe(1);
        expect(fallback.exitCode).toBe(0);
    });

    it('a plugin that runs the command reads the parsed answer and the status from the context, and the text from capture', async () => {
        rig = new Rig();
        rig.on('POST', '/execute', OK);
        const seen: { data?: any; exitCode?: number; captured?: string } = {};
        const caller: ICliCommandProcessor = {
            command: 'ai',
            description: 'Calls data-explorer like an AI plugin would',
            async processCommand(_c: CliProcessCommand, context: ICliExecutionContext) {
                const line = `data-explorer query ${quoteShellWord('SELECT "x" FROM t WHERE a = \'b\' AND c > $1')} --json`;
                await context.executor.executeCommand(line, context);
                seen.data = context.process.data;
                seen.exitCode = context.process.exitCode;
                seen.captured = await context.executor.capture!(line, context);
            },
        };
        rig.harness.registerProcessor(caller);
        await rig.run('ai');
        expect(seen.exitCode).toBe(0);
        expect(seen.data.rows[0][0]).toBe('9007199254740993');
        expect(seen.captured).toBe(OK);
        expect(rig.callsTo('/execute')[0].body.query).toBe('SELECT "x" FROM t WHERE a = \'b\' AND c > $1');
    });

    it('a plugin gets the failure the same way: status and the error object', async () => {
        rig = new Rig();
        rig.on('POST', '/execute', json({ success: false, source: 'main', error: 'x', errorCode: 'confirmation_required', confirmation: { statements: [] } }));
        const seen: { data?: any; exitCode?: number } = {};
        const caller: ICliCommandProcessor = {
            command: 'ai',
            description: 'Calls data-explorer like an AI plugin would',
            async processCommand(_c: CliProcessCommand, context: ICliExecutionContext) {
                await context.executor.executeCommand('data-explorer query "DELETE FROM t" --json', context);
                seen.data = context.process.data;
                seen.exitCode = context.process.exitCode;
            },
        };
        rig.harness.registerProcessor(caller);
        await rig.run('ai');
        expect(seen.exitCode).toBe(2);
        expect(seen.data.errorCode).toBe('confirmation_required');
        expect(rig.prompts).toEqual([]);
    });

    it('output piped into another command is the parsed answer (no colours, no banners)', async () => {
        rig = new Rig();
        rig.on('POST', '/execute', OK);
        let received: any;
        const sink: ICliCommandProcessor = {
            command: 'sink',
            description: 'Keeps what it is given',
            async processCommand(c: CliProcessCommand) {
                received = c.data;
            },
        };
        rig.harness.registerProcessor(sink);
        await rig.run('data-explorer query "SELECT 1" --json | sink');
        expect(received.rowCount).toBe(1);
        expect(received.rows[0][0]).toBe('9007199254740993');
    });

    it('nothing is ever asked in a script, whatever the command', async () => {
        rig = new Rig({ sources: [makeSource({ name: 'a' }), makeSource({ name: 'b' })] });
        rig.on('POST', '/execute', json({ success: false, source: 'a', error: 'x', errorCode: 'confirmation_required', confirmation: { statements: [] } }));
        rig.on('GET', '/saved-queries/x', { id: 'x', name: 'x', source: 'a', language: 'sql', query: 'DELETE FROM t', shared: false, version: 1 });
        for (const line of [
            'data-explorer objects',
            'data-explorer describe t',
            'data-explorer count t',
            'data-explorer browse t',
            'data-explorer query "SELECT 1"',
            'data-explorer query "DELETE FROM t" --source a',
            'data-explorer explain "SELECT 1"',
            'data-explorer export "SELECT 1"',
            'data-explorer saved list --source a',
            'data-explorer saved delete x',
            'data-explorer saved run x',
            'data-explorer',
        ]) {
            await rig.run(line);
            await rig.run(`${line} --json`);
        }
        expect(rig.prompts).toEqual([]);
    });

    it('a query with quotes, backslashes, dollars, braces and newlines is delivered exactly', async () => {
        rig = new Rig();
        rig.on('POST', '/execute', OK);
        const queries = [
            '{ "$regex": "\\\\d+\\\\.\\\\d" }',
            `db.a.find({ "$where": "this.x == 'a\\\\\\\\b'" })`,
            "SELECT 'it''s' AS \"q\", `col`, $1, ${x} FROM t -- c\n WHERE a<>b AND c|d",
            'GET /idx/_search\n{\n  "query": { "term": { "name": "O\'Brien" } }\n}',
            '  leading and trailing  ',
            'tab\there',
        ];
        for (const query of queries) {
            await rig.run(`data-explorer query ${quoteShellWord(query)} --json`);
            expect(rig.callsTo('/execute').pop()!.body.query).withContext(query).toBe(query);
        }
    });

    it('three commands run at once through run() with the object form: separate results, values verbatim', async () => {
        rig = new Rig();
        const statements = ['SELECT 1 -- "quoted" --json', "SELECT 'a b' FROM t", 'SELECT 3'];
        rig.on('POST', '/execute', (call) => {
            const rows = [[call.body.query]];
            return json({ success: true, source: 'main', executionTime: 1, columns: ['q'], columnTypes: ['text'], rows, rowCount: 1, truncated: false, error: null });
        });
        rig.on('GET', '/sources/main/schema', { success: false, error: 'nope', errorCode: 'unavailable' });
        const results = await Promise.all([
            ...statements.map((statement, i) =>
                rig.harness.run(
                    { command: 'data-explorer query', args: [statement], options: { json: true, source: 'main', 'request-id': i === 0 ? '0042' : `r${i}` } },
                    {},
                ),
            ),
        ]);
        results.forEach((result, i) => {
            expect(result.exitCode).withContext(String(i)).toBe(0);
            expect((result.data as any).rows[0][0]).toBe(statements[i]);
            expect(JSON.parse(result.output!)).toEqual(result.data as any);
        });
        expect(rig.callsTo('/execute').length).toBe(3);
        expect(rig.callsTo('/execute').map((c) => c.body.requestId)).toContain('0042');
        expect(rig.prompts).toEqual([]);
    });

    it('a data-explorer failure through run() gives the exit code and the error object', async () => {
        rig = new Rig();
        rig.on('POST', '/execute', json({ success: false, source: 'main', error: 'nope', errorCode: 'read_only' }));
        const result = await rig.harness.run({ command: 'data-explorer query', args: ['DELETE FROM t'], options: { json: true } });
        expect(result.exitCode).toBe(1);
        expect(result.error).toEqual({ message: 'nope', code: 'read_only' });
    });

    it('--file and --out go through core\'s file-system contract (the key the files plugin registers), also in a run()', async () => {
        rig = new Rig();
        rig.on('POST', '/execute', (call) => json({ success: true, source: 'main', executionTime: 1, columns: ['q'], columnTypes: ['text'], rows: [[call.body.query]], rowCount: 1, truncated: false, error: null }));
        await rig.fs.writeText('/home/q.sql', 'SELECT 1\nFROM dual');
        const read = await rig.harness.run({ command: 'data-explorer query', options: { file: 'q.sql', json: true } });
        expect(read.exitCode).toBe(0);
        expect(rig.callsTo('/execute')[0].body.query).toBe('SELECT 1\nFROM dual');
        rig.on('POST', '/export', () => new Response('a,b\r\n1,2\r\n', { headers: { 'Content-Type': 'text/csv' } }));
        const written = await rig.harness.run({ command: 'data-explorer export', args: ['SELECT 1'], options: { format: 'csv', out: 'out.csv', json: true } });
        expect(written.exitCode).toBe(0);
        expect(await rig.fs.readText('/home/out.csv')).toBe('a,b\r\n1,2\r\n');
        // typed errors become the command's own error codes
        const missing = await rig.harness.run({ command: 'data-explorer query', options: { file: 'nope.sql', json: true } });
        expect(missing.error?.code).toBe('file_not_found');
        const noParent = await rig.harness.run({ command: 'data-explorer export', args: ['SELECT 1'], options: { format: 'csv', out: '/no/dir/x.csv', json: true } });
        expect(noParent.error?.code).toBe('file_error');
    });
});
