import { FakeConsole, json, makeSource, settle } from './fake-console';

const ESC = '\x1b';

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

const saved = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
    id: 'q1',
    name: 'orders-of',
    source: 'main',
    language: 'sql',
    query: 'SELECT * FROM orders WHERE customer = @id AND who = @who;',
    shared: false,
    ownerName: 'nick',
    ...over,
});

describe('data explorer review: the new controls', () => {
    let fc: FakeConsole;
    beforeEach(() => {
        fc = new FakeConsole();
    });

    describe('I3: parameters of a saved query', () => {
        it('\\run asks for them with a form, the saved values as defaults, and runs with the answers', async () => {
            fc.on('GET', '/saved-queries', json({ items: [saved({ parameters: { id: 42, who: 'ann' } })], total: 1 }));
            fc.on('POST', '/execute', json(okResult()));
            await fc.open();
            fc.formAnswers = [{ id: 7, who: 'bob' }];
            await fc.type('\\run orders-of');
            expect(fc.forms.length).toBe(1);
            expect(fc.forms[0].title).toBe('Parameters of orders-of');
            const fields = fc.forms[0].fields;
            expect(fields.map((f: any) => [f.name, f.kind, f.default])).toEqual([
                ['id', 'number', 42],
                ['who', 'text', 'ann'],
            ]);
            const call = fc.callsTo('/execute')[0];
            expect(call.body.parameters).toEqual({ id: 7, who: 'bob' });
            expect(call.body.query).toBe('SELECT * FROM orders WHERE customer = @id AND who = @who;');
        });

        it('a parameter without a default is required', async () => {
            fc.on('GET', '/saved-queries', json({ items: [saved({ parameters: { id: null } })], total: 1 }));
            await fc.open();
            fc.formAnswers = [null];
            await fc.type('\\run orders-of');
            expect(fc.forms[0].fields[0].required).toBeTrue();
        });

        it('cancelling the form runs nothing and gives the prompt back with working keys', async () => {
            fc.on('GET', '/saved-queries', json({ items: [saved({ parameters: { id: 42 } })], total: 1 }));
            fc.on('POST', '/execute', json(okResult()));
            await fc.open();
            fc.formAnswers = [null];
            await fc.type('\\run orders-of');
            expect(fc.callsTo('/execute').length).toBe(0);
            expect(fc.plain()).toContain('Not run');
            await fc.type('SELECT 1;');
            expect(fc.callsTo('/execute').length).toBe(1);
        });

        it('a missing_parameter error points to \\run', async () => {
            fc.on('POST', '/execute', json({ success: false, error: 'Missing parameter @id', errorCode: 'missing_parameter' }));
            await fc.open();
            await fc.type('SELECT @id;');
            expect(fc.plain()).toContain('\\run');
        });
    });

    describe('M6: \\use prefills the template', () => {
        const templates = [{ name: 'top', description: 'Top rows', query: 'SELECT * FROM t\nLIMIT 10;' }];

        it('prints the description and puts the query in the prompt', async () => {
            await fc.open([makeSource({ templates })]);
            await fc.type('\\use top');
            expect(fc.plain()).toContain('Top rows');
            fc.on('POST', '/execute', json(okResult()));
            await fc.processor.onData('\r', fc.context);
            await settle();
            expect(fc.callsTo('/execute')[0].body.query).toBe('SELECT * FROM t\nLIMIT 10;');
        });

        it('without a name asks with a select over the templates', async () => {
            await fc.open([makeSource({ templates })]);
            fc.selectAnswers = ['top'];
            await fc.type('\\use');
            expect(fc.selects.length).toBe(1);
            expect(fc.selects[0].options.map((o: any) => o.value)).toEqual(['top']);
            fc.on('POST', '/execute', json(okResult()));
            await fc.processor.onData('\r', fc.context);
            await settle();
            expect(fc.callsTo('/execute')[0].body.query).toBe('SELECT * FROM t\nLIMIT 10;');
        });
    });

    describe('M7: search over history and saved queries', () => {
        it('\\history searches the entries newest first and prefills the choice', async () => {
            fc.on('POST', '/execute', json(okResult()));
            await fc.open();
            await fc.type('SELECT 1;');
            await fc.type('SELECT 2;');
            fc.searchAnswers = ['0'];
            await fc.type('\\history');
            expect(fc.searches[0].prompt).toBe('History');
            expect(fc.searches[0].options.map((o: any) => o.label)).toEqual(['SELECT 2;', 'SELECT 1;']);
            await fc.processor.onData('\r', fc.context);
            await settle();
            expect(fc.callsTo('/execute')[2].body.query).toBe('SELECT 1;');
        });

        it('Esc in the search returns to the prompt without a prefill', async () => {
            fc.on('POST', '/execute', json(okResult()));
            await fc.open();
            await fc.type('SELECT 1;');
            fc.searchAnswers = [null];
            await fc.type('\\history');
            await fc.processor.onData('\r', fc.context);
            await settle();
            expect(fc.callsTo('/execute').length).toBe(1);
        });

        it('history entries from the server are cleaned before they are listed', async () => {
            fc.state['history:main'] = ['SELECT 1 /*\x1b[2J*/;'];
            await fc.open();
            fc.searchAnswers = [null];
            await fc.type('\\history');
            expect(JSON.stringify(fc.searches[0].options)).not.toContain('\\u001b');
        });

        it('\\run without a name searches the saved names and runs the choice', async () => {
            fc.on('GET', '/saved-queries', json({ items: [saved({ query: 'SELECT 5;' })], total: 1 }));
            fc.on('POST', '/execute', json(okResult()));
            await fc.open();
            fc.searchAnswers = ['q1'];
            await fc.type('\\run');
            expect(fc.searches[0].prompt).toBe('Saved query');
            expect(fc.searches[0].options.map((o: any) => o.label)).toEqual(['orders-of']);
            expect(fc.callsTo('/execute')[0].body.query).toBe('SELECT 5;');
        });
    });

    describe('M12: a long text value does not turn the table into records', () => {
        it('truncates text columns and leaves numbers whole', async () => {
            fc.on('POST', '/execute', json(okResult({ columns: ['id', 'note'], columnTypes: ['integer', 'text'], rows: [[1, 'x'.repeat(2000)]] })));
            await fc.open();
            await fc.type('SELECT 1;');
            const [id, note] = fc.tableColumns[0];
            expect(note.truncate).toBe('end');
            expect(note.minWidth).toBeGreaterThan(5);
            expect(id.truncate).toBeUndefined();
        });
    });

    describe('M14: the name of an exported file', () => {
        async function exported(disposition: string): Promise<string> {
            fc.on('POST', '/execute', json(okResult()));
            fc.on('POST', '/export', new Response('id\r\n1\r\n', { status: 200, headers: { 'Content-Type': 'text/csv', 'Content-Disposition': disposition } }));
            await fc.open();
            await fc.type('SELECT 1;');
            await fc.type('\\export csv');
            return fc.downloads[0].name;
        }

        it('decodes a percent-encoded filename*', async () => {
            expect(await exported("attachment; filename*=UTF-8''a%20b.csv")).toBe('a b.csv');
        });

        it('strips path separators and control characters', async () => {
            const name = await exported("attachment; filename*=UTF-8''..%2F..%2Fevil%0A%1B.csv");
            expect(name).toBe('evil.csv');
        });
    });
});
