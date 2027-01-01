import { Terminal } from '@xterm/xterm';
import { Subject } from 'rxjs';
import { CliInputReader } from '../lib/services/cli-input-reader';
import { IInputMode, InputModeHost } from '../lib/input/input-mode';

/** A host on a real xterm.js terminal, so the specs read what is on the screen. */
class ScreenHost implements InputModeHost {
    onAbort = new Subject<void>();
    stack: IInputMode[] = [];
    terminal: Terminal;
    filePickerProvider: any = { isSupported: false, pickFiles: async () => null, pickDirectory: async () => null };

    constructor(private cols = 80, private rows = 24) {
        this.terminal = new Terminal({ cols, rows, allowProposedApi: true });
        this.stack.push({ handleInput: async () => undefined, handleKeyEvent: () => true });
    }
    writeToTerminal(text: string): void {
        this.terminal.write(text);
    }
    getTerminalRows(): number {
        return this.rows;
    }
    getTerminalCols(): number {
        return this.cols;
    }
    pushMode(mode: IInputMode): void {
        this.stack.push(mode);
        mode.activate?.();
    }
    popMode(): void {
        this.stack.pop();
        // the real host activates the mode that becomes current again
        this.top?.activate?.();
    }
    get ready(): boolean {
        return typeof this.top?.activate === 'function';
    }
    get prompts(): number {
        return this.stack.length - 1;
    }
    get top(): IInputMode {
        return this.stack[this.stack.length - 1];
    }
    async key(data: string): Promise<void> {
        await this.top.handleInput(data);
    }
    async type(text: string): Promise<void> {
        for (const ch of text) await this.key(ch);
    }
    /** A key the terminal reports as an event (Shift+Enter, Ctrl+Enter, Esc); `true` when it was left to `handleInput`. */
    pressed(init: { key?: string; code?: string; shiftKey?: boolean; ctrlKey?: boolean; altKey?: boolean }): boolean {
        return this.top.handleKeyEvent(init as KeyboardEvent);
    }
    get depth(): number {
        return this.stack.length;
    }
    async screen(): Promise<string[]> {
        await new Promise<void>((r) => this.terminal.write('', r));
        const lines: string[] = [];
        const buffer = this.terminal.buffer.active;
        for (let i = 0; i < buffer.length; i++) {
            const text = buffer.getLine(i)?.translateToString(true) ?? '';
            if (text.length > 0) lines.push(text);
        }
        return lines;
    }
    /** What the terminal shows now (not its scrollback). */
    async viewport(): Promise<string[]> {
        await new Promise<void>((r) => this.terminal.write('', r));
        const buffer = this.terminal.buffer.active;
        const lines: string[] = [];
        for (let i = 0; i < this.terminal.rows; i++) {
            lines.push(buffer.getLine(buffer.viewportY + i)?.translateToString(true) ?? '');
        }
        return lines.filter((l) => l.length > 0);
    }
    resize(cols: number, rows: number): void {
        this.cols = cols;
        this.rows = rows;
        this.terminal.resize(cols, rows);
        this.top.onResize?.(cols, rows);
    }
}

async function until(test: () => boolean): Promise<void> {
    for (let i = 0; i < 400 && !test(); i++) await new Promise((r) => setTimeout(r, 5));
}

const UP = '\x1b[A';
const DOWN = '\x1b[B';
const LEFT = '\x1b[D';
const RIGHT = '\x1b[C';
const SHIFT_TAB = '\x1b[Z';
const CTRL_S = '\x13';

const userFields = (): any[] => [
    { name: 'name', label: 'Name', kind: 'text', default: 'ada', help: 'The sign-in name' },
    { name: 'email', label: 'Email', kind: 'text', default: 'ada@example.com' },
    { name: 'role', label: 'Role', kind: 'select', options: [{ label: 'admin', value: 'admin' }, { label: 'user', value: 'user' }] },
    { name: 'active', label: 'Active', kind: 'confirm', default: true },
    {
        name: 'groups',
        label: 'Groups',
        kind: 'multiselect',
        default: ['finance', 'it'],
        options: [
            { label: 'finance', value: 'finance' },
            { label: 'it', value: 'it' },
            { label: 'sales', value: 'sales' },
        ],
    },
];

describe('readForm', () => {
    let host: ScreenHost;
    let reader: CliInputReader;

    const open = async (fields: any[], options?: any, cols = 80, rows = 24) => {
        host = new ScreenHost(cols, rows);
        reader = new CliInputReader(host);
        const result = reader.readForm('New user', fields, options);
        await until(() => host.ready);
        return { result };
    };
    const rowsOf = async (prefix = '') => (await host.screen()).map((l) => l.trimEnd()).filter((l) => l.startsWith(prefix));
    afterEach(() => host.terminal.dispose());

    it('draws the form as in the design (golden at 80 columns)', async () => {
        const { result } = await open(userFields());
        expect((await host.screen()).map((l) => l.trimEnd())).toEqual([
            '? New user',
            '  ❯ Name      ada',
            '    Email     ada@example.com',
            '    Role      ‹ admin ›',
            '    Active    Yes',
            '    Groups    finance, it (2)',
            '    [ Submit ]',
            '  The sign-in name',
            '  tab next · shift+tab back · enter next · ctrl+s submit · esc cancel',
        ]);
        host.pressed({ code: 'Escape' });
        await result;
    });

    it('Tab and Shift+Tab skip a field whose when is false, and it is absent from the result', async () => {
        const fields = [
            { name: 'a', label: 'A', kind: 'text' },
            { name: 'b', label: 'B', kind: 'text', when: (v: any) => v['a'] === 'show' },
            { name: 'c', label: 'C', kind: 'text' },
        ];
        const { result } = await open(fields);
        await host.type('no');
        expect((await rowsOf('    B')).length).toBe(0);
        await host.key('\t');
        await host.type('z');
        await host.key(SHIFT_TAB);
        await host.key('\x15');
        await host.type('show');
        expect((await rowsOf('    B')).length).toBe(1);
        await host.key('\x15');
        await host.type('x');
        await host.key(CTRL_S);
        expect(await result).toEqual({ a: 'x', c: 'z' });
    });

    it('typing edits the current text field', async () => {
        const { result } = await open([{ name: 'n', label: 'N', kind: 'text', default: 'ad' }]);
        await host.type('a');
        expect((await rowsOf('  ❯ N'))[0]).toBe('  ❯ N    ada');
        await host.key('\u007F');
        await host.key(LEFT);
        await host.type('X');
        await host.key(CTRL_S);
        expect(await result).toEqual({ n: 'aXd' });
    });

    it('←/→ cycle a select and a letter jumps to the option that starts with it', async () => {
        const options = [{ label: 'admin', value: 'a' }, { label: 'user', value: 'u' }, { label: 'guest', value: 'g' }];
        const { result } = await open([{ name: 'r', label: 'Role', kind: 'select', options }]);
        await host.key(RIGHT);
        expect((await rowsOf('  ❯ Role'))[0]).toContain('‹ user ›');
        await host.key(LEFT);
        await host.key(LEFT);
        expect((await rowsOf('  ❯ Role'))[0]).toContain('‹ guest ›');
        await host.type('a');
        expect((await rowsOf('  ❯ Role'))[0]).toContain('‹ admin ›');
        await host.key(CTRL_S);
        expect(await result).toEqual({ r: 'a' });
    });

    it('Space, y and n change a confirm; the result is a boolean', async () => {
        const { result } = await open([{ name: 'ok', label: 'Ok', kind: 'confirm', default: false }]);
        await host.key(' ');
        expect((await rowsOf('  ❯ Ok'))[0]).toContain('Yes');
        await host.type('n');
        expect((await rowsOf('  ❯ Ok'))[0]).toContain('No');
        await host.type('y');
        await host.key(CTRL_S);
        expect(await result).toEqual({ ok: true });
    });

    it('Space on a multiselect opens the list and the row then shows the new choice', async () => {
        const { result } = await open(userFields());
        for (let i = 0; i < 4; i++) await host.key('\t');
        await host.key(' ');
        await until(() => host.depth === 3 && host.ready);
        expect(host.depth).toBe(3);
        await host.key('\x1b[B');
        await host.key('\x1b[B');
        await host.key(' ');
        await host.key('\r');
        await until(() => host.depth === 2);
        const screen = await rowsOf();
        expect(screen.some((l) => l.includes('Groups    finance, it, sales (3)'))).toBeTrue();
        expect(screen.filter((l) => l.startsWith('✔')).length).toBe(0);
        expect(screen.filter((l) => l.startsWith('? New user')).length).toBe(1);
        expect(screen.filter((l) => l.includes('Groups')).length).toBe(1);
        await host.key(CTRL_S);
        expect((await result)?.['groups']).toEqual(['finance', 'it', 'sales']);
    });

    it('a textarea opens the text control and gives a string', async () => {
        const { result } = await open([{ name: 'note', label: 'Note', kind: 'textarea', default: 'one' }]);
        await host.key('\r');
        await until(() => host.depth === 3 && host.ready);
        await host.key('\x1b\r');
        await host.type('two');
        await host.key('\r');
        await until(() => host.depth === 2);
        expect((await rowsOf('  ❯ Note'))[0]).toContain('one (+1 line)');
        await host.key(CTRL_S);
        expect(await result).toEqual({ note: 'one\ntwo' });
    });

    it('Ctrl+S with an empty required field moves to it and shows "Name is required"', async () => {
        const fields = [
            { name: 'first', label: 'First', kind: 'text', default: 'x' },
            { name: 'name', label: 'Name', kind: 'text', required: true },
        ];
        const { result } = await open(fields);
        await host.key(CTRL_S);
        const screen = await rowsOf();
        expect(host.prompts).toBe(1);
        expect(screen.some((l) => l.startsWith('  ❯ Name'))).toBeTrue();
        const at = screen.findIndex((l) => l.startsWith('  ❯ Name'));
        expect(screen[at + 1]).toContain('✕ Name is required');
        await host.type('q');
        expect((await rowsOf()).some((l) => l.includes('is required'))).toBeFalse();
        await host.key(CTRL_S);
        expect(await result).toEqual({ first: 'x', name: 'q' });
    });

    it('validate(value, values) sees the other values', async () => {
        let seen: any;
        const fields = [
            { name: 'pw', label: 'Password', kind: 'password', default: 'abc' },
            {
                name: 'again',
                label: 'Again',
                kind: 'password',
                default: 'abd',
                validate: (v: unknown, values: Record<string, unknown>) => ((seen = values), v === values['pw'] ? null : 'Passwords differ'),
            },
        ];
        const { result } = await open(fields);
        await host.key(CTRL_S);
        expect(seen).toEqual({ pw: 'abc', again: 'abd' });
        expect((await rowsOf()).some((l) => l.includes('✕ Passwords differ'))).toBeTrue();
        await host.key('\u007F');
        await host.type('c');
        await host.key(CTRL_S);
        expect(await result).toEqual({ pw: 'abc', again: 'abc' });
    });

    it('passwords are masked in the row and in the answered line', async () => {
        const { result } = await open([
            { name: 'u', label: 'User', kind: 'text', default: 'ada' },
            { name: 'pw', label: 'Password', kind: 'password', default: 'secret' },
        ]);
        const row = (await rowsOf()).find((l) => l.includes('Password')) ?? '';
        expect(row).toContain('••••••');
        expect(row).not.toContain('secret');
        await host.key(CTRL_S);
        const answered = await host.screen();
        expect(answered.length).toBe(1);
        expect(answered[0]).toBe('✔ New user  User=ada, Password=••••');
        expect(await result).toEqual({ u: 'ada', pw: 'secret' });
    });

    it('Enter goes to the next field and submits on [ Submit ]', async () => {
        const { result } = await open([{ name: 'a', label: 'A', kind: 'text', default: '1' }, { name: 'b', label: 'B', kind: 'text', default: '2' }], { submitLabel: 'Create' });
        expect((await rowsOf()).some((l) => l.includes('[ Create ]'))).toBeTrue();
        await host.key('\r');
        await host.key('\r');
        expect(host.prompts).toBe(1);
        await host.key('\r');
        expect(await result).toEqual({ a: '1', b: '2' });
    });

    it('result types: number is a number, invalid numbers and dates are refused', async () => {
        const fields = [
            { name: 'n', label: 'Count', kind: 'number', default: 5, min: 1, max: 9 },
            { name: 'd', label: 'Day', kind: 'date', default: '2024-02-28' },
        ];
        const { result } = await open(fields);
        await host.key('\u007F');
        await host.type('12');
        await host.key(CTRL_S);
        expect((await rowsOf()).some((l) => l.includes('Value must be at most 9'))).toBeTrue();
        await host.key('\u007F');
        await host.key('\u007F');
        await host.type('7');
        await host.key('\t');
        await host.key('\x15');
        await host.type('2024-13-01');
        await host.key(CTRL_S);
        expect((await rowsOf()).some((l) => l.includes('Month must be between 1 and 12'))).toBeTrue();
        await host.key('\x15');
        await host.type('2024-02-29');
        await host.key(CTRL_S);
        expect(await result).toEqual({ n: 7, d: '2024-02-29' });
    });

    it('Esc resolves null and leaves one cancelled line', async () => {
        const { result } = await open(userFields());
        host.pressed({ code: 'Escape' });
        expect(await result).toBeNull();
        expect(await host.screen()).toEqual(['✕ New user  cancelled']);
    });

    it('the command abort while the multiselect is open resolves null and leaves one line', async () => {
        const { result } = await open(userFields());
        for (let i = 0; i < 4; i++) await host.key('\t');
        await host.key(' ');
        await until(() => host.depth === 3 && host.ready);
        host.onAbort.next();
        expect(await result).toBeNull();
        expect(host.prompts).toBe(0);
        expect((await host.screen()).filter((l) => l.startsWith('✕ New user')).length).toBe(1);
    });

    it('at 40x10 the form scrolls and the current field stays visible', async () => {
        const fields = Array.from({ length: 9 }, (_, i) => ({ name: `f${i}`, label: `Fld ${i}`, kind: 'text', default: `value ${i}` }));
        const { result } = await open(fields, undefined, 40, 10);
        for (let i = 0; i < 7; i++) await host.key(DOWN);
        const view = await host.viewport();
        expect(view.length).toBeLessThanOrEqual(10);
        expect(view.every((l) => l.length <= 40)).toBeTrue();
        expect(view.some((l) => l.startsWith('  ❯ Fld 7'))).toBeTrue();
        for (let i = 0; i < 7; i++) await host.key(UP);
        expect((await host.viewport()).some((l) => l.startsWith('  ❯ Fld 0'))).toBeTrue();
        host.resize(30, 8);
        const small = await host.viewport();
        expect(small.length).toBeLessThanOrEqual(8);
        expect(small.every((l) => l.length <= 30)).toBeTrue();
        host.pressed({ code: 'Escape' });
        await result;
    });

    it('wide characters keep the row inside the width', async () => {
        const { result } = await open([{ name: 'n', label: '名前', kind: 'text', default: '漢字'.repeat(20) }], undefined, 30);
        const view = await host.viewport();
        expect(view.every((l) => l.length <= 30)).toBeTrue();
        await host.key(CTRL_S);
        expect(await result).toEqual({ n: '漢字'.repeat(20) });
    });
    it('a child control on a 40x10 terminal leaves one form after it returns', async () => {
        const fields = [
            ...Array.from({ length: 6 }, (_, i) => ({ name: `f${i}`, label: `Fld ${i}`, kind: 'text', default: `v${i}` })),
            { name: 'g', label: 'Groups', kind: 'multiselect', default: ['a'], options: [{ label: 'a', value: 'a' }, { label: 'b', value: 'b' }] },
        ];
        const { result } = await open(fields, undefined, 40, 10);
        for (let i = 0; i < 6; i++) await host.key(DOWN);
        await host.key(' ');
        await until(() => host.depth === 3 && host.ready);
        await host.key(DOWN);
        await host.key(' ');
        await host.key('\r');
        await until(() => host.depth === 2);
        const screen = await host.screen();
        expect(screen.filter((l) => l.startsWith('? New user')).length).toBe(1);
        expect(screen.some((l) => l.startsWith('  ❯ Groups'))).toBeTrue();
        await host.key(CTRL_S);
        expect((await result)?.['g']).toEqual(['a', 'b']);
    });

    it('Esc while the child control loads cancels cleanly and no child opens afterwards', async () => {
        const { result } = await open(userFields());
        for (let i = 0; i < 4; i++) await host.key('\t');
        const opening = host.top.handleInput(' ');
        host.pressed({ code: 'Escape' });
        await opening;
        expect(await result).toBeNull();
        await new Promise((r) => setTimeout(r, 30));
        expect(host.depth).toBe(1);
        expect(await host.screen()).toEqual(['✕ New user  cancelled']);
    });

    it('a resize then Esc leaves one cancelled line', async () => {
        const fields = [{ name: 'a', label: 'A', kind: 'text', default: 'x'.repeat(60) }];
        const { result } = await open(fields);
        host.resize(40, 12);
        host.pressed({ code: 'Escape' });
        await result;
        expect(await host.screen()).toEqual(['✕ New user  cancelled']);
    });

    it('a newline in help or in an error message stays on one row', async () => {
        const fields = [{ name: 'a', label: 'A', kind: 'text', help: 'line1\nline2', validate: () => 'bad\nworse' }];
        const { result } = await open(fields);
        await host.key(CTRL_S);
        const screen = await host.screen();
        expect(screen.some((l) => l.includes('✕ bad worse'))).toBeTrue();
        host.pressed({ code: 'Escape' });
        await result;
        expect(await host.screen()).toEqual(['✕ New user  cancelled']);
    });

    it('the focus follows the field when a when() above it hides the field', async () => {
        const fields = [
            { name: 'note', label: 'Note', kind: 'text', when: (v: any) => v['name'] === '' },
            { name: 'name', label: 'Name', kind: 'text' },
        ];
        const { result } = await open(fields);
        await host.key('\t');
        await host.type('ab');
        expect((await rowsOf('  ❯ Name'))[0]).toBe('  ❯ Name    ab');
        await host.key('\r');
        expect(host.prompts).toBe(1);
        await host.key(CTRL_S);
        expect(await result).toEqual({ name: 'ab' });
    });

    it('a password cut never reaches the kill ring of a visible field', async () => {
        const fields = [
            { name: 'name', label: 'Name', kind: 'text' },
            { name: 'pw', label: 'Password', kind: 'password', default: 'secret' },
        ];
        const { result } = await open(fields);
        await host.key('\t');
        await host.key('\x15');
        await host.key(SHIFT_TAB);
        await host.key('\x19');
        await host.key(CTRL_S);
        expect(await result).toEqual({ name: '', pw: '' });
    });

    it('an error that a key cleared is no longer drawn', async () => {
        const fields = [{ name: 'a', label: 'A', kind: 'text', required: true }, { name: 'c', label: 'C', kind: 'confirm' }];
        const { result } = await open(fields);
        await host.key(CTRL_S);
        expect((await rowsOf()).some((l) => l.includes('A is required'))).toBeTrue();
        await host.key('\x1b[5~');
        expect((await rowsOf()).some((l) => l.includes('is required'))).toBeFalse();
        host.pressed({ code: 'Escape' });
        await result;
    });
});
