import { Terminal } from '@xterm/xterm';
import { Subject } from 'rxjs';
import { CliInputReader } from '../lib/services/cli-input-reader';
import { IInputMode, InputModeHost } from '../lib/input/input-mode';
import { pressKey } from './press-key';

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


const sectioned = (): any[] => [
    { name: 'name', label: 'Name', kind: 'text', default: 'ada', section: 'Account' },
    { name: 'email', label: 'Email', kind: 'text', section: 'Account' },
    { name: 'role', label: 'Role', kind: 'select', section: 'Access', options: [{ label: 'admin', value: 'admin' }, { label: 'user', value: 'user' }] },
    { name: 'active', label: 'Active', kind: 'confirm', default: true, section: 'Access' },
    { name: 'note', label: 'Note', kind: 'text', required: true, section: 'Notes' },
];

describe('readForm sections as tabs', () => {
    let host: ScreenHost;
    let reader: CliInputReader;

    const open = async (fields: any[], options?: any, cols = 80, rows = 24) => {
        host = new ScreenHost(cols, rows);
        reader = new CliInputReader(host);
        const result = reader.readForm('New user', fields, options);
        await until(() => host.ready);
        return { result };
    };
    const lines = async () => (await host.screen()).map((l) => l.trimEnd());
    const press = (chord: any) => pressKey(host.top, chord);
    afterEach(() => host.terminal.dispose());

    it('draws the tab row under the title (golden)', async () => {
        const { result } = await open(sectioned());
        expect(await lines()).toEqual([
            '? New user',
            '  Account   Access   Notes',
            '  ❯ Name      ada',
            '    Email',
            '    [ Submit ]',
            '  tab next · pgdn section · ctrl+s submit · esc cancel',
        ]);
        host.pressed({ code: 'Escape' });
        await result;
    });

    it('Ctrl+→ / Ctrl+← and PageDown / PageUp switch section and wrap', async () => {
        const { result } = await open(sectioned());
        await press({ key: 'ArrowRight', ctrl: true });
        expect((await lines())[2]).toBe('  ❯ Role      ‹ admin ›');
        await press({ key: 'PageDown' });
        expect((await lines())[2]).toBe('  ❯ Note');
        await press({ key: 'PageDown' });
        expect((await lines())[2]).toBe('  ❯ Name      ada');
        await press({ key: 'ArrowLeft', ctrl: true });
        expect((await lines())[2]).toBe('  ❯ Note');
        await press({ key: 'PageUp' });
        expect((await lines())[2]).toBe('  ❯ Role      ‹ admin ›');
        host.pressed({ code: 'Escape' });
        await result;
    });

    it('Tab from the last field of a section lands on the first of the next; Shift+Tab goes back', async () => {
        const { result } = await open(sectioned());
        await press('Tab');
        await press('Tab');
        expect((await lines())[2]).toBe('  ❯ Role      ‹ admin ›');
        await press({ key: 'Tab', shift: true });
        expect((await lines())[3]).toBe('  ❯ Email');
        expect((await lines())[1]).toBe('  Account   Access   Notes');
        host.pressed({ code: 'Escape' });
        await result;
    });

    it('Ctrl+S with an invalid field in another section switches to it, shows the error and marks the tab', async () => {
        const { result } = await open(sectioned());
        await press({ key: 's', ctrl: true });
        const shown = await lines();
        expect(shown[1]).toBe('  Account   Access   Notes !');
        expect(shown[2]).toBe('  ❯ Note');
        expect(shown[3]).toBe('  ✕ Note is required');
        await press({ key: 'x' });
        expect((await lines())[1]).toBe('  Account   Access   Notes');
        await press({ key: 's', ctrl: true });
        expect(await result).toEqual({ name: 'ada', email: '', role: 'admin', active: true, note: 'x' });
    });

    it('the mark stays until the field validates', async () => {
        const { result } = await open(sectioned());
        await press({ key: 's', ctrl: true });
        await press({ key: 'PageUp' });
        expect((await lines())[1]).toBe('  Account   Access   Notes !');
        await press({ key: 'PageDown' });
        await press({ key: 'x' });
        expect((await lines())[1]).toBe('  Account   Access   Notes');
        host.pressed({ code: 'Escape' });
        await result;
    });

    it('marks every section with an invalid field and starts at the first of them', async () => {
        const fields = sectioned();
        fields[0].required = true;
        fields[0].default = '';
        const { result } = await open(fields);
        await press({ key: 'PageDown' });
        await press({ key: 's', ctrl: true });
        const shown = await lines();
        expect(shown[1]).toBe('  Account !   Access   Notes !');
        expect(shown[2]).toBe('  ❯ Name');
        host.pressed({ code: 'Escape' });
        await result;
    });

    it('a section whose fields are all hidden is absent', async () => {
        const fields = sectioned();
        fields[4].when = (v: any) => v['name'] === 'show';
        const { result } = await open(fields);
        expect((await lines())[1]).toBe('  Account   Access');
        await press({ key: 'ArrowRight', ctrl: true });
        await press({ key: 'ArrowRight', ctrl: true });
        expect((await lines())[2]).toBe('  ❯ Name      ada');
        host.pressed({ code: 'Escape' });
        await result;
    });

    it('fields without a section are under General, or under generalLabel', async () => {
        const fields = [{ name: 'a', label: 'A', kind: 'text' }, { name: 'b', label: 'B', kind: 'text', section: 'More' }];
        let { result } = await open(fields);
        expect((await lines())[1]).toBe('  General   More');
        host.pressed({ code: 'Escape' });
        await result;
        host.terminal.dispose();
        ({ result } = await open(fields, { generalLabel: 'Basics' }));
        expect((await lines())[1]).toBe('  Basics   More');
        host.pressed({ code: 'Escape' });
        await result;
    });

    it('the result holds the fields of every section, in declared order', async () => {
        const fields = sectioned();
        // declared out of order: the second Account field comes after an Access one
        const mixed = [fields[0], fields[2], fields[1], fields[3], { ...fields[4], required: false }];
        const { result } = await open(mixed);
        await press({ key: 's', ctrl: true });
        expect(Object.keys((await result) as any)).toEqual(['name', 'role', 'email', 'active', 'note']);
    });

    it('Ctrl+arrows and PageUp/PageDown change nothing in a form without sections', async () => {
        const { result } = await open([{ name: 'a', label: 'A', kind: 'text', default: 'q' }]);
        const before = await lines();
        await press({ key: 'ArrowRight', ctrl: true });
        await press({ key: 'PageDown' });
        expect(await lines()).toEqual(before);
        host.pressed({ code: 'Escape' });
        await result;
    });

    it('a resize to 40x10 leaves no stray rows and no wrap', async () => {
        const { result } = await open(sectioned(), undefined, 80, 24);
        host.resize(40, 10);
        const shown = await lines();
        expect(shown.length).toBeLessThanOrEqual(10);
        expect(shown[1]).toBe('  Account   Access   Notes');
        expect(shown.filter((l) => l.includes('Account')).length).toBe(1);
        host.pressed({ code: 'Escape' });
        await result;
    });
    it('F1: many sections at 40 columns scroll the section row with ‹ and ›, the current always shown', async () => {
        const names = ['Account', 'Access', 'Notes', 'Permissions', 'Advanced'];
        const fields = names.map((n) => ({ name: n.toLowerCase(), label: n, kind: 'text', section: n, required: n === 'Account' }));
        const { result } = await open(fields, undefined, 40, 24);
        let row = (await lines())[1];
        expect(row).toContain('Account');
        expect(row).toContain('›');
        expect(row).not.toContain('‹');
        expect(row.length).toBeLessThanOrEqual(39);
        await press({ key: 's', ctrl: true }); // Account is invalid: marked
        await press({ key: 'PageUp' }); // wraps to Advanced
        row = (await lines())[1];
        expect(row).toContain('Advanced');
        expect(row).toContain('‹!'); // the marked section is out of sight
        expect(row).not.toContain('›');
        expect(row.length).toBeLessThanOrEqual(39);
        host.pressed({ code: 'Escape' });
        await result;
    });

    it('F2: ↓ from the last field of a section goes to [ Submit ], then to the next section\'s first field; ↑ goes back the same way', async () => {
        const { result } = await open(sectioned());
        await press('ArrowDown'); // Email
        await press('ArrowDown'); // [ Submit ] of Account
        let shown = await lines();
        expect(shown[1]).toBe('  Account   Access   Notes');
        expect(shown.some((l) => l.startsWith('  ❯ [ Submit ]'))).toBeTrue();
        await press('ArrowDown'); // Role
        expect((await lines())[2]).toBe('  ❯ Role      ‹ admin ›');
        await press('ArrowUp'); // back on Account's [ Submit ]
        shown = await lines();
        expect(shown.some((l) => l.startsWith('  ❯ [ Submit ]'))).toBeTrue();
        expect(shown[2]).toBe('    Name      ada');
        await press('ArrowUp');
        expect((await lines())[3]).toBe('  ❯ Email');
        host.pressed({ code: 'Escape' });
        await result;
    });

    it('F4: when the current field hides itself the nearest shown section and field stay current', async () => {
        const fields = [
            { name: 'c', label: 'Cee', kind: 'text', section: 'One' },
            { name: 'd', label: 'Dee', kind: 'text', section: 'Mid' },
            { name: 'b', label: 'Bee', kind: 'text', section: 'Two', when: (v: any) => v['b'] !== 'gone' },
        ];
        const { result } = await open(fields);
        await press({ key: 'PageUp' }); // Two
        await press({ key: 'g' });
        await press({ key: 'o' });
        await press({ key: 'n' });
        await press({ key: 'e' });
        const shown = await lines();
        expect(shown[1]).toBe('  One   Mid');
        expect(shown.some((l) => l.includes('Dee'))).toBeTrue();
        expect(shown.some((l) => l.includes('[ Submit ]'))).toBeTrue();
        await press({ key: 'PageUp' }); // from the fallback section, one back
        expect((await lines()).some((l) => l.includes('Cee'))).toBeTrue();
        host.pressed({ code: 'Escape' });
        await result;
    });

    it('F5: a key in one field validates only that field, not every marked one', async () => {
        let calls = 0;
        const fields = [
            { name: 'a', label: 'A', kind: 'text', section: 'One', validate: (v: any) => ((calls += 1), v === 'ok' ? null : 'A is wrong') },
            { name: 'b', label: 'B', kind: 'text', section: 'Two' },
        ];
        const { result } = await open(fields);
        await press({ key: 's', ctrl: true }); // a is invalid and marked
        const afterSubmit = calls;
        await press({ key: 'PageDown' });
        await press({ key: 'x' });
        await press({ key: 'y' });
        expect(calls).toBe(afterSubmit);
        await press({ key: 'PageUp' });
        await press({ key: 'o' });
        expect(calls).toBeGreaterThan(afterSubmit);
        host.pressed({ code: 'Escape' });
        await result;
    });

    it('F6: at 6 rows the form stays inside the terminal: nothing is pushed into the scrollback', async () => {
        const helped = sectioned().map((f) => ({ ...f, help: `About ${f.label}` }));
        const { result } = await open(helped, undefined, 80, 6);
        await press({ key: 's', ctrl: true }); // an error row too
        for (let i = 0; i < 6; i++) await press('Tab');
        await press({ key: 'PageDown' });
        expect((await host.viewport()).length).toBeLessThanOrEqual(6);
        expect((await host.screen()).length).toBeLessThanOrEqual(6);
        host.pressed({ code: 'Escape' });
        await result;
    });
});
