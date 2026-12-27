import { FakeConsole, makeSource, settle } from './fake-console';

const RESULT = { success: true, source: 'main', language: 'sql', defaultOutputFormat: 'table', executionTime: 3, columns: ['id', 'name'], columnTypes: ['integer', 'text'], rows: [[1, 'Ada']], rowCount: 1, truncated: false, error: null };
const CONFIRMATION = {
    ...RESULT,
    success: false,
    columns: null,
    rows: [],
    rowCount: 0,
    error: 'Confirmation required',
    errorCode: 'confirmation_required',
    confirmation: { token: 'tok-7', statements: [{ statement: 'DELETE FROM users WHERE old = 1;', kind: 'delete', object: 'users', estimatedRows: 12 }] },
};

type Answer = { body?: unknown; exit?: number };

/** The full-screen console with a context that can run commands: `srv:data <path> ... --json` answers like the server. */
function consoleOverCommand(handlers: Record<string, (line: string) => Answer>): { fc: FakeConsole; lines: string[] } {
    const fc = new FakeConsole();
    const lines: string[] = [];
    const ctx: any = fc.context;
    const services = ctx.services;
    ctx.services = {
        get: (token: unknown) =>
            token === 'cli-server-manager'
                ? { connections: new Map([['srv', { connected: true, commands: [{ command: 'data', processors: ['sources', 'query', 'objects', 'describe', 'browse', 'count', 'explain', 'export'].map((command) => ({ command })) }] }]]) }
                : services.get(token),
    };
    ctx.run = async (line: string) => {
        lines.push(line);
        const path = /^srv:data (\w+)/.exec(line)?.[1] ?? '';
        const answer = handlers[path]?.(line) ?? { body: { error: `no handler for ${path}`, errorCode: 'bad_request' }, exit: 1 };
        const text = JSON.stringify(answer.body, null, 2);
        return { exitCode: answer.exit ?? 0, output: answer.exit ? `${text}\nProcess exited with code ${answer.exit}` : text };
    };
    return { fc, lines };
}

describe('the full-screen console over the server data command', () => {
    it('opens on the server\'s sources, runs a read and shows its rows; no REST route is called; Esc leaves', async () => {
        const { fc, lines } = consoleOverCommand({
            sources: () => ({ body: [makeSource()] }),
            query: () => ({ body: RESULT }),
        });
        await fc.processor.processCommand({ command: 'data', args: {} } as any, fc.context);
        expect(lines[0]).toBe('srv:data sources --json');
        expect(fc.plain()).toContain('main');

        await fc.type('SELECT id, name FROM users;');
        await settle();
        const query = lines.find((l) => l.includes(' query '))!;
        expect(query).toContain("srv:data query main 'SELECT id, name FROM users;'");
        expect(query.endsWith('--json')).toBeTrue();
        expect(query).toMatch(/--request-id=/);
        expect(fc.plain()).toContain('ROW 1 | Ada');
        expect(fc.calls.length).toBe(0);

        await fc.key('\x1b');
        expect(fc.exited).toBeTrue();
    });

    it('a write shows the confirmation (exit 2, statements, estimate) and runs with --confirm only after y', async () => {
        const { fc, lines } = consoleOverCommand({
            sources: () => ({ body: [makeSource()] }),
            query: (line) => (line.includes('--confirm=') ? { body: { ...RESULT, columns: null, rows: [], rowCount: 0, affectedRows: 12 } } : { body: CONFIRMATION, exit: 2 }),
        });
        await fc.processor.processCommand({ command: 'data', args: {} } as any, fc.context);
        const done = fc.type('DELETE FROM users WHERE old = 1;');
        await settle();
        const text = fc.plain();
        expect(text).toContain('DELETE users: DELETE FROM users WHERE old = 1;');
        expect(text).toContain('(about 12 rows)');
        expect(text).toContain('Run? (y/N)');
        expect(lines.filter((l) => l.includes(' query ')).length).toBe(1);

        await fc.key('y');
        await done;
        const queries = lines.filter((l) => l.includes(' query '));
        expect(queries.length).toBe(2);
        expect(queries[1]).toContain("--confirm='tok-7'".replace(/'/g, '')) ;
        expect(queries[1]).not.toContain('--yes');
        expect(fc.calls.length).toBe(0);
    });

    it('no on the question runs nothing', async () => {
        const { fc, lines } = consoleOverCommand({
            sources: () => ({ body: [makeSource()] }),
            query: () => ({ body: CONFIRMATION, exit: 2 }),
        });
        await fc.processor.processCommand({ command: 'data', args: {} } as any, fc.context);
        const done = fc.type('DELETE FROM users WHERE old = 1;');
        await settle();
        await fc.key('n');
        await done;
        expect(lines.filter((l) => l.includes(' query ')).length).toBe(1);
    });
});
