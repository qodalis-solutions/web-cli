import { FakeConsole, json, makeSource, settle } from './fake-console';
import { Screen } from './screen-emulator';

const ESC = '\x1b';
const LEFT = `${ESC}[D`;
const RIGHT = `${ESC}[C`;
const UP = `${ESC}[A`;
const DOWN = `${ESC}[B`;
const HOME = `${ESC}[H`;
const DELETE = `${ESC}[3~`;

function okResult(): Record<string, unknown> {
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
    };
}

describe('data explorer console editor', () => {
    let fc: FakeConsole;

    /** The screen as the bytes written so far draw it (80 columns unless said). */
    function screen(cols = 80): Screen {
        const s = new Screen(cols);
        for (const chunk of fc.raw) s.feed(chunk);
        return s;
    }

    /** The cursor as [row, column], the row counted from the last prompt row at or above the input's first row. */
    function at(s: Screen): [number, number] {
        const lines = s.lines();
        let top = lines.length - 1;
        // the input starts at the last line that begins with the first prompt ("main> " or "pg> ")
        for (let i = lines.length - 1; i >= 0; i--) {
            if (/^(main|pg)>/.test(lines[i])) {
                top = i;
                break;
            }
        }
        return [s.row - top, s.col];
    }

    /** Types without Enter (one chunk, as a paste or a key). */
    async function press(data: string): Promise<void> {
        await fc.processor.onData(data, fc.context);
    }

    beforeEach(() => {
        fc = new FakeConsole();
        fc.on('POST', '/execute', json(okResult()));
    });

    describe('long lines, wide characters and resize (I5)', () => {
        const long = 'SELECT ' + 'a'.repeat(143); // 150 characters, 156 columns with the prompt

        it('draws a long line over two rows and puts the cursor at its end', async () => {
            await fc.open();
            await press(long);
            const s = screen();
            expect(s.lines().slice(-2)).toEqual(['main> ' + long.slice(0, 74), long.slice(74)]);
            expect(at(s)).toEqual([1, 76]);
        });

        it('Home puts the cursor at the start of the first row', async () => {
            await fc.open();
            await press(long);
            await press(HOME);
            const s = screen();
            expect(at(s)).toEqual([0, 6]);
        });

        it('Backspace after Home and Right redraws the long line without leftovers', async () => {
            await fc.open();
            await press(long);
            await press(HOME);
            await press(RIGHT);
            await press('\x7f');
            const s = screen();
            const text = long.slice(1);
            expect(s.lines().slice(-2)).toEqual(['main> ' + text.slice(0, 74), text.slice(74)]);
            expect(at(s)).toEqual([0, 6]);
        });

        it('Up recalls a shorter entry and leaves none of the long line on screen', async () => {
            await fc.open();
            await fc.type('SELECT 1;');
            await press(long);
            await press(UP);
            const s = screen();
            const all = s.lines();
            // the entry is recalled in place of the long draft (the earlier run's output is above it)
            expect(all[all.length - 1]).toBe('main> SELECT 1;');
            expect(all.join('\n')).not.toContain('a'.repeat(20));
            expect(s.row).toBe(all.length - 1);
        });

        it('Enter on the first row of a long query runs it below the whole query', async () => {
            await fc.open();
            await press(long + ';');
            await press(HOME);
            await press('\r');
            await settle();
            const all = screen().lines();
            expect(all[0]).toBe('');
            const queryRows = all.filter((l) => l.startsWith('main> SELECT') || /^a+;$/.test(l));
            expect(queryRows.length).toBe(2);
            expect(all.indexOf('TABLE n')).toBeGreaterThan(all.indexOf(all.find((l) => /^a+;$/.test(l))!));
            expect(fc.callsTo('/execute')[0].body.query).toBe(long + ';');
        });

        it('a multi-line query: Enter on an upper line runs it below the last line (I4)', async () => {
            await fc.open();
            await press('SELECT *\nFROM t;');
            await press(UP);
            await press('\r');
            await settle();
            const text = screen().lines().join('\n');
            expect(text).toContain(' ...> FROM t;');
            const lines = screen().lines();
            expect(lines.indexOf('TABLE n')).toBeGreaterThan(lines.findIndex((l) => l.includes('FROM t')));
            expect(lines[lines.findIndex((l) => l.includes('FROM t'))]).toBe(' ...> FROM t;');
        });

        it('Ctrl+C on an upper line discards the query and starts a fresh prompt below it (I4)', async () => {
            await fc.open();
            await press('SELECT *\nFROM t');
            await press(UP);
            await press('\x03');
            const s = screen();
            const lines = s.lines();
            expect(lines[lines.length - 1]).toBe('main>');
            expect(lines.join('\n')).toContain('FROM t');
            expect(s.row).toBe(lines.length - 1);
            expect(fc.exited).toBeFalse();
        });

        it('counts wide characters as two columns', async () => {
            await fc.open();
            await press('日本語');
            let s = screen();
            expect(s.col).toBe(6 + 6);
            await press(LEFT);
            s = screen();
            expect(s.col).toBe(6 + 4);
        });

        it('redraws the whole input when the terminal is resized', async () => {
            await fc.open();
            await press('SELECT ' + 'a'.repeat(143));
            fc.raw.length = 0;
            (fc.context.terminal as any).cols = 40;
            fc.processor.onResize(40, 24, fc.context);
            const written = fc.raw.join('');
            // 156 columns over 40 = rows 0..3: the cursor sits on row 3 of the input
            expect(written.startsWith(`${ESC}[3A`)).toBeTrue();
            expect(written).toContain('a'.repeat(30));
        });
    });

    describe('keys', () => {
        it('turns a tab into four spaces (I6)', async () => {
            await fc.open();
            await press('SELECT\t1;');
            await press('\r');
            expect(fc.callsTo('/execute')[0].body.query).toBe('SELECT    1;');
        });

        it('Ctrl+C on an empty prompt only prints a hint; Esc on an empty prompt quits (M1)', async () => {
            await fc.open();
            await press('\x03');
            expect(fc.exited).toBeFalse();
            expect(fc.plain()).toContain('\\q or Esc to quit');
            await press(ESC);
            expect(fc.exited).toBeTrue();
        });

        it('Esc with text clears the input and stays (M1)', async () => {
            await fc.open();
            await press('SELECT 1');
            await press(ESC);
            expect(fc.exited).toBeFalse();
            const lines = screen().lines();
            expect(lines[lines.length - 1]).toBe('main>');
            await press('\r');
            expect(fc.callsTo('/execute').length).toBe(0);
        });

        it('keeps the unsent draft when history navigation returns to it (M3)', async () => {
            await fc.open();
            await fc.type('SELECT 1;');
            await press('draft');
            await press(UP);
            expect(screen().lines().pop()).toBe('main> SELECT 1;');
            await press(DOWN);
            const s = screen();
            expect(s.lines().pop()).toBe('main> draft');
            expect(s.col).toBe(11);
        });

        it('measures each prompt from what is drawn (M4)', async () => {
            await fc.open([makeSource({ name: 'pg' })]);
            await press('SELECT');
            await press('\r');
            await press('xy');
            await press(HOME);
            expect(screen().col).toBe(5);
            expect(screen().lines().pop()).toBe('...> xy');
        });

        it('Ctrl+U, Ctrl+K and Ctrl+W edit the line (M5)', async () => {
            await fc.open();
            await press('SELECT one two');
            await press('\x17'); // Ctrl+W: the word before the cursor
            expect(screen().lines().pop()).toBe('main> SELECT one');
            await press(HOME);
            await press(`${ESC}[1;5C`); // Ctrl+Right: past SELECT
            expect(screen().col).toBe(6 + 6);
            await press('\x0b'); // Ctrl+K: to the end of the line
            expect(screen().lines().pop()).toBe('main> SELECT');
            await press('\x15'); // Ctrl+U: to the start
            expect(screen().lines().pop()).toBe('main>');
        });

        it('Alt+B and Alt+F and Ctrl+Left move by words (M5)', async () => {
            await fc.open();
            await press('aa bb cc');
            await press(`${ESC}b`);
            expect(screen().col).toBe(6 + 6);
            await press(`${ESC}[1;5D`);
            expect(screen().col).toBe(6 + 3);
            await press(`${ESC}f`);
            expect(screen().col).toBe(6 + 5);
        });

        it('Left at column 0 goes to the end of the previous line and Right at the end to the next (M5)', async () => {
            await fc.open();
            await press('SELECT *\nFROM t');
            await press(HOME);
            await press(LEFT);
            let s = screen();
            expect(at(s)).toEqual([0, 6 + 8]);
            await press(RIGHT);
            s = screen();
            expect(at(s)).toEqual([1, 6]);
        });

        it('Delete removes the character under the cursor', async () => {
            await fc.open();
            await press('abc');
            await press(HOME);
            await press(DELETE);
            expect(screen().lines().pop()).toBe('main> bc');
        });
    });

    describe('when a statement is complete (I7)', () => {
        it('runs "SELECT 1; -- note"', async () => {
            await fc.open();
            await fc.type('SELECT 1; -- note');
            expect(fc.callsTo('/execute').length).toBe(1);
        });

        it('runs a CREATE PROCEDURE with BEGIN ... END once, whole', async () => {
            await fc.open();
            await fc.type('CREATE PROCEDURE p() BEGIN');
            await fc.type('SELECT 1;');
            expect(fc.callsTo('/execute').length).toBe(0);
            await fc.type('END;');
            expect(fc.callsTo('/execute').length).toBe(1);
            expect(fc.callsTo('/execute')[0].body.query).toBe('CREATE PROCEDURE p() BEGIN\nSELECT 1;\nEND;');
        });

        it('does not stop at a ; inside a string at the end of a line', async () => {
            await fc.open();
            await fc.type("INSERT INTO t VALUES ('a;");
            expect(fc.callsTo('/execute').length).toBe(0);
            await fc.type("b');");
            expect(fc.callsTo('/execute').length).toBe(1);
        });

        it('takes a line that starts with a block comment for a query, not a command', async () => {
            await fc.open();
            await fc.type('/* report */ SELECT 1;');
            expect(fc.callsTo('/execute').length).toBe(1);
            expect(fc.plain()).not.toContain('Unknown command');
        });

        it('Alt+Enter runs whatever is typed', async () => {
            await fc.open();
            await press('SELECT 1');
            await press(`${ESC}\r`);
            await settle();
            expect(fc.callsTo('/execute').length).toBe(1);
            expect(fc.callsTo('/execute')[0].body.query).toBe('SELECT 1');
        });
    });

    describe('keys typed while a query runs (M2)', () => {
        function deferred(): { handler: () => Promise<Response>; finish: () => void } {
            let finish!: () => void;
            const gate = new Promise<void>((resolve) => (finish = resolve));
            return { handler: () => gate.then(() => json(okResult())), finish };
        }

        it('keeps them and runs them when the query ends', async () => {
            const gate = deferred();
            fc.handlers.length = 0;
            let n = 0;
            fc.on('POST', '/execute', () => (n++ === 0 ? gate.handler() : json(okResult())));
            await fc.open();
            const first = fc.type('SELECT 1;');
            await settle();
            await press('SELECT 2;');
            await press('\r');
            expect(fc.callsTo('/execute').length).toBe(1);
            gate.finish();
            await first;
            await settle();
            expect(fc.callsTo('/execute').length).toBe(2);
            expect(fc.callsTo('/execute')[1].body.query).toBe('SELECT 2;');
        });

        it('Ctrl+C cancels the run and drops what was typed ahead', async () => {
            fc.handlers.length = 0;
            fc.on('POST', '/execute', (call) =>
                new Promise<Response>((_, reject) =>
                    call.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))),
                ),
            );
            await fc.open();
            const first = fc.type('SELECT 1;');
            await settle();
            await press('SELECT 2;');
            await press('\r');
            await press('\x03');
            await first;
            await settle();
            expect(fc.callsTo('/execute').length).toBe(1);
            expect(fc.exited).toBeFalse();
        });
    });

    describe('meta command arguments (M8)', () => {
        it('\\explain keeps the spacing of its text', async () => {
            fc.on('POST', '/explain', json({ source: 'main', format: 'text', text: 'plan' }));
            await fc.open();
            await fc.type("\\explain SELECT 'a  b'");
            expect(fc.callsTo('/explain')[0].body.query).toBe("SELECT 'a  b'");
        });
    });
});
