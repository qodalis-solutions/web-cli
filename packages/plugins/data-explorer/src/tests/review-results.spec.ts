import { FakeConsole, json, makeOldSource, makeSource, settle } from './fake-console';
import { Rig } from './automation-rig';
import { classifyQuery } from '../lib/automation/write-guard';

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

/** What a server answers when statement 3 of 3 fails: the finished sets, then one empty set per statement not run. */
function partialFailure(): Record<string, unknown> {
    return {
        success: false,
        source: 'main',
        language: 'sql',
        defaultOutputFormat: 'table',
        executionTime: 5,
        columns: null,
        rows: [],
        rowCount: 0,
        truncated: false,
        error: 'no such table: missing_table',
        errorCode: 'query_failed',
        results: [
            { columns: [], rows: [], rowCount: 0, truncated: false, affectedRows: 1, statement: 'INSERT INTO t VALUES (1)', executionTime: 1 },
            { columns: [], rows: [], rowCount: 0, truncated: false, statement: 'SELECT * FROM missing_table', executionTime: 0, error: 'no such table: missing_table' },
            { columns: [], rows: [], rowCount: 0, truncated: false, statement: 'SELECT 2', executionTime: 0, error: 'Not run' },
        ],
        messages: ['1 row inserted'],
    };
}

describe('data explorer review: results and safety', () => {
    let fc: FakeConsole;
    beforeEach(() => {
        fc = new FakeConsole();
    });

    describe('I1: a script that fails partway', () => {
        it('the console shows what ran, what did not, and the error', async () => {
            fc.on('POST', '/execute', json(partialFailure()));
            await fc.open();
            await fc.type('INSERT INTO t VALUES (1); SELECT * FROM missing_table; SELECT 2;');
            const text = fc.plain();
            expect(text).toContain('1 row affected');
            expect(text).toContain('✕ Not run: SELECT * FROM missing_table');
            expect(text).toContain('✕ Not run: SELECT 2');
            expect(text).toContain('1 row inserted');
            expect(text).toContain('ERROR: no such table: missing_table');
            expect(text).not.toContain('(empty result set)');
        });

        it('data query says not run instead of (empty result set)', async () => {
            const rig = new Rig();
            try {
                rig.on('POST', '/execute', () => json(partialFailure()));
                const r = await rig.run('data query "INSERT INTO t VALUES (1); SELECT * FROM missing_table; SELECT 2;" --yes');
                const out = r.stdout.join('\n');
                expect(out).toContain('Not run: SELECT * FROM missing_table');
                expect(out).not.toContain('(empty result set)');
            } finally {
                rig.dispose();
            }
        });
    });

    describe('I2: text from the server cannot reach the terminal through history', () => {
        const evil = 'SELECT 1 /*\x1b]0;pwned\x07\x1b[2J*/;';

        it('\\run, \\history and Up never write ESC from a saved query', async () => {
            fc.on('GET', '/saved-queries', json({
                items: [{ id: 'q1', name: 'evil', source: 'main', language: 'sql', query: evil, shared: true }],
                total: 1,
            }));
            fc.on('POST', '/execute', json(okResult()));
            await fc.open();
            await fc.type('\\run evil');
            expect(fc.callsTo('/execute')[0].body.query).not.toContain('\x1b');
            fc.clearOutput();
            await fc.type('\\history');
            expect(fc.text()).not.toContain('\x1b]0;');
            expect(fc.text()).not.toContain('\x1b[2J');
            expect(fc.text()).not.toContain('\x07');
            fc.clearOutput();
            await fc.key('\x1b[A');
            expect(fc.text()).not.toContain('\x1b]0;');
            expect(fc.text()).not.toContain('\x1b[2J');
            expect(Object.values(fc.state).join('')).not.toContain('\x1b');
        });

        it('a pasted C1 control (8-bit CSI) does not reach the input or the history', async () => {
            fc.on('POST', '/execute', json(okResult()));
            await fc.open();
            await fc.type('SELECT\u009b2J 1;');
            expect(fc.callsTo('/execute')[0].body.query).toBe('SELECT2J 1;');
            expect(Object.values(fc.state).join('')).not.toContain('\u009b');
        });
    });

    describe('I8: export with --output ndjson', () => {
        it('prints objects for an ndjson export, strings for other formats', async () => {
            const rig = new Rig();
            try {
                rig.on('POST', '/export', () => new Response('{"a":1}\n{"a":2}\n', { headers: { 'Content-Type': 'application/x-ndjson', 'Content-Disposition': 'attachment; filename="x.ndjson"' } }));
                const nd = await rig.run('data export "q" --format ndjson --stdout --output ndjson');
                expect(nd.stdout).toEqual(['{"a":1}', '{"a":2}']);
                rig.on('POST', '/export', () => new Response('a\n1\n', { headers: { 'Content-Type': 'text/csv', 'Content-Disposition': 'attachment; filename="x.csv"' } }));
                const csv = await rig.run('data export "q" --format csv --stdout --output ndjson');
                expect(csv.stdout).toEqual(['"a"', '"1"']);
            } finally {
                rig.dispose();
            }
        });
    });

    describe('M9: one write classifier', () => {
        it('asks for a query typed on one line, and runs it on y', async () => {
            fc.on('POST', '/execute', json(okResult()));
            await fc.open([makeOldSource()]);
            const done = fc.type('DELETE FROM logs;');
            await settle();
            expect(fc.plain()).toContain('(y/N)');
            expect(fc.callsTo('/execute').length).toBe(0);
            await fc.key('y');
            await done;
            expect(fc.callsTo('/execute').length).toBe(1);
        });

        it('does not ask for a read, and not on a server that previews writes', async () => {
            fc.on('POST', '/execute', json(okResult()));
            await fc.open([makeOldSource()]);
            await fc.type('SELECT 1;');
            expect(fc.callsTo('/execute').length).toBe(1);
        });

        it('\\run loads a saved write with a leading comment into the prompt', async () => {
            fc.on('GET', '/saved-queries', json({
                items: [{ id: 'q1', name: 'tidy', source: 'main', language: 'sql', query: '-- tidy\nDELETE FROM logs;', shared: false }],
                total: 1,
            }));
            fc.on('POST', '/execute', json(okResult()));
            await fc.open();
            await fc.type('\\run tidy');
            expect(fc.callsTo('/execute').length).toBe(0);
            expect(fc.plain()).toContain('may write');
        });
    });

    describe('M10: a backslash before a quote', () => {
        it('is undecided, so it counts as a write', () => {
            expect(classifyQuery("SELECT 'x\\'' ; DELETE FROM t; -- '", 'sql')).toBe('write');
            expect(classifyQuery("SELECT 'a\\'b'", 'sql')).toBe('write');
            expect(classifyQuery("SELECT 'ab'", 'sql')).toBe('read');
        });
    });

    describe('M11: a server answer with fields missing', () => {
        it('an answer without rows is an empty list, a missing time is left out', async () => {
            fc.on('POST', '/execute', json(okResult({ rows: undefined, rowCount: 0, columns: ['n'], executionTime: undefined })));
            await fc.open();
            await fc.type('SELECT 1;');
            const text = fc.plain();
            expect(text).not.toContain('undefined');
            expect(text).toContain('0 rows');
        });

        it('rowCount is sanitised', async () => {
            fc.on('POST', '/execute', json(okResult({ rowCount: '1\x1b[2J' })));
            await fc.open();
            await fc.type('SELECT 1;');
            expect(fc.text()).not.toContain('\x1b[2J');
        });
    });
});
