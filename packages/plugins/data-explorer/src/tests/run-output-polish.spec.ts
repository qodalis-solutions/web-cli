import { FakeConsole, json, settle } from './fake-console';
import { Rig } from './automation-rig';

function okResult(over: Record<string, unknown> = {}): Record<string, unknown> {
    return {
        success: true,
        source: 'main',
        language: 'sql',
        defaultOutputFormat: 'table',
        executionTime: 3,
        columns: ['n'],
        rows: [[1], [2]],
        rowCount: 2,
        truncated: false,
        error: null,
        ...over,
    };
}

const set = (statement: string, rows: number, extra: Record<string, unknown> = {}) => ({
    columns: ['n'],
    rows: Array.from({ length: rows }, (_, i) => [i]),
    rowCount: rows,
    truncated: false,
    statement,
    executionTime: 2,
    ...extra,
});

function failedScript(): Record<string, unknown> {
    const empty = { columns: [], rows: [], rowCount: 0, truncated: false, executionTime: 0 };
    return okResult({
        success: false,
        error: 'no such table: missing_table',
        errorCode: 'query_failed',
        results: [
            set('SELECT 1', 1),
            { ...empty, statement: '\nSELECT * FROM missing_table\nWHERE 1', error: 'no such table: missing_table' },
            { ...empty, statement: 'SELECT 2', error: 'Not run: an earlier statement failed' },
        ],
        messages: [],
    });
}

describe('data explorer run output polish (#272)', () => {
    let fc: FakeConsole;
    beforeEach(() => {
        fc = new FakeConsole();
    });

    describe('one footer per result', () => {
        it('a single result set prints no second total line (console)', async () => {
            fc.on('POST', '/execute', json(okResult({ messages: ['2 rows'] })));
            await fc.open();
            await fc.type('SELECT n FROM t;');
            const lines = fc.plain().split('\n').filter((l) => /^2 rows\b/.test(l.trim()));
            expect(lines.length).toBe(1);
            expect(lines[0]).toContain('(');
        });

        it('a single result set prints no second total line (data query)', async () => {
            const rig = new Rig();
            try {
                rig.on('POST', '/execute', () => json(okResult({ messages: ['2 rows'] })));
                const r = await rig.run('data query "SELECT n FROM t" --yes');
                const lines = r.stdout.join('\n').split('\n').filter((l) => /^2 rows\b/.test(l.trim()));
                expect(lines.length).toBe(1);
            } finally {
                rig.dispose();
            }
        });

        it('several result sets still end with the total, singular for one row', async () => {
            fc.on('POST', '/execute', json(okResult({
                results: [set('SELECT 1', 1, { rowCount: 1 }), set('SELECT 0', 0, { columns: ['n'], rows: [[0]], rowCount: 1 })],
                messages: ['2 rows'],
            })));
            await fc.open();
            await fc.type('SELECT 1; SELECT 0;');
            expect(fc.plain().split('\n').some((l) => l.trim() === '2 rows')).toBeTrue();
        });

        it('a total of one row reads "1 row", not "1 rows"', async () => {
            fc.on('POST', '/execute', json(okResult({
                results: [set('SELECT 1', 1), set('SELECT 0', 0, { columns: ['n'], rows: [], rowCount: 0 })],
                messages: ['1 rows'],
            })));
            await fc.open();
            await fc.type('SELECT 1; SELECT 0;');
            expect(fc.plain()).not.toContain('1 rows');
            expect(fc.plain().split('\n').some((l) => l.trim() === '1 row')).toBeTrue();
        });
    });

    describe('failed and not-run statements', () => {
        it('the console says Failed for the failing statement and Not run for the later ones', async () => {
            fc.on('POST', '/execute', json(failedScript()));
            await fc.open();
            await fc.type('SELECT 1; SELECT * FROM missing_table; SELECT 2;');
            const text = fc.plain();
            expect(text).toContain('✕ Failed: SELECT * FROM missing_table');
            expect(text).not.toContain('Not run: SELECT * FROM missing_table');
            expect(text).toContain('✕ Not run: SELECT 2');
        });

        it('data query says the same', async () => {
            const rig = new Rig();
            try {
                rig.on('POST', '/execute', () => json(failedScript()));
                const r = await rig.run('data query "SELECT 1; SELECT * FROM missing_table; SELECT 2;" --yes');
                const out = r.stdout.join('\n');
                expect(out).toContain('✕ Failed: SELECT * FROM missing_table');
                expect(out).toContain('✕ Not run: SELECT 2');
            } finally {
                rig.dispose();
            }
        });
    });

    describe('\\history', () => {
        it('lists a multi-line query on one line and still prefills the original text', async () => {
            fc.on('POST', '/execute', json(okResult()));
            fc.state['history:main'] = ['SELECT a,\n   b\nFROM   t;'];
            await fc.open();
            fc.searchAnswers = ['0'];
            await fc.type('\\history');
            expect(fc.searches[0].options.map((o: any) => o.label)).toEqual(['SELECT a, b FROM t;']);
            await fc.processor.onData('\r', fc.context);
            await settle();
            expect(fc.callsTo('/execute')[0].body.query).toBe('SELECT a,\n   b\nFROM   t;');
        });
    });
});
