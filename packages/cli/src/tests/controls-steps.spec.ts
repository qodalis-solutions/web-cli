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

describe('readSteps', () => {
    let host: ScreenHost;
    let reader: CliInputReader;

    const start = async (steps: any[]) => {
        host = new ScreenHost();
        reader = new CliInputReader(host);
        const result = reader.readSteps(steps);
        return { result };
    };
    const line = (name: string, title: string, extra: any = {}) => ({
        name,
        title,
        ask: (r: any, values: any) => r.readLine(`${title}: `, values[name] !== undefined ? { default: values[name] } : undefined),
        ...extra,
    });
    const waitPrompt = async (depth = 2) => {
        await until(() => host.depth === depth && host.ready);
    };
    afterEach(() => host.terminal.dispose());

    it('draws "Step 2 of 3 · Title" while a step is open and erases it when answered', async () => {
        const { result } = await start([line('a', 'Name'), line('b', 'Email'), line('c', 'Role')]);
        await waitPrompt();
        expect((await host.screen())[0]).toBe('Step 1 of 3 · Name');
        await host.type('ada');
        await host.key('\r');
        await until(() => host.depth === 1 || host.depth === 2);
        await new Promise((r) => setTimeout(r, 30));
        await waitPrompt();
        expect(await host.screen()).toEqual(['✔ Name  ada', 'Step 2 of 3 · Email', '? Email: ', '  enter to submit · esc to cancel']);
        await host.type('x');
        await host.key('\r');
        await new Promise((r) => setTimeout(r, 30));
        await waitPrompt();
        await host.type('admin');
        await host.key('\r');
        expect(await result).toEqual({ a: 'ada', b: 'x', c: 'admin' });
        expect(await host.screen()).toEqual(['✔ Name  ada', '✔ Email  x', '✔ Role  admin']);
    });

    it('null on step 2 re-asks step 1 with its old answer in values', async () => {
        const { result } = await start([line('a', 'Name'), line('b', 'Email')]);
        await waitPrompt();
        await host.type('ada');
        await host.key('\r');
        await new Promise((r) => setTimeout(r, 30));
        await waitPrompt();
        host.pressed({ code: 'Escape' });
        await new Promise((r) => setTimeout(r, 30));
        await waitPrompt();
        const screen = await host.screen();
        expect(screen).toEqual(['Step 1 of 2 · Name', '? Name: ada', '  enter to submit · esc to cancel']);
        await host.key('\r');
        await new Promise((r) => setTimeout(r, 30));
        await waitPrompt();
        await host.type('e');
        await host.key('\r');
        expect(await result).toEqual({ a: 'ada', b: 'e' });
    });

    it('null on step 1 resolves null', async () => {
        const { result } = await start([line('a', 'Name'), line('b', 'Email')]);
        await waitPrompt();
        host.pressed({ code: 'Escape' });
        expect(await result).toBeNull();
        const screen = await host.screen();
        expect(screen.some((l) => l.startsWith('Step'))).toBeFalse();
    });

    it('a step whose when is false is not counted or asked', async () => {
        const asked: string[] = [];
        const steps = [
            line('a', 'Name'),
            { ...line('b', 'Hidden'), when: () => false, ask: async () => (asked.push('b'), 'x') },
            line('c', 'Role'),
        ];
        const { result } = await start(steps);
        await waitPrompt();
        expect((await host.screen())[0]).toBe('Step 1 of 2 · Name');
        await host.type('q');
        await host.key('\r');
        await new Promise((r) => setTimeout(r, 30));
        await waitPrompt();
        expect((await host.screen()).some((l) => l === 'Step 2 of 2 · Role')).toBeTrue();
        await host.type('r');
        await host.key('\r');
        expect(await result).toEqual({ a: 'q', c: 'r' });
        expect(asked).toEqual([]);
    });

    it('the command abort while a step is open resolves null and stops asking', async () => {
        const asked: string[] = [];
        const steps = [
            { ...line('a', 'Name'), ask: (r: any) => (asked.push('a'), r.readLine('Name: ')) },
            { ...line('b', 'Email'), ask: async () => (asked.push('b'), 'x') },
        ];
        const { result } = await start(steps);
        await waitPrompt();
        host.onAbort.next();
        expect(await result).toBeNull();
        expect(asked).toEqual(['a']);
    });
    it('an answer of a step that is hidden after going back is removed from the result and from values', async () => {
        const seen: any[] = [];
        const steps = [
            line('a', 'A'),
            { ...line('b', 'B'), when: (v: any) => v['a'] === 'x' },
            { ...line('c', 'C'), ask: (r: any, values: any) => (seen.push({ ...values }), r.readLine('C: ')) },
        ];
        const { result } = await start(steps);
        await waitPrompt();
        await host.type('x');
        await host.key('\r');
        await new Promise((r) => setTimeout(r, 30));
        await waitPrompt();
        await host.type('b1');
        await host.key('\r');
        await new Promise((r) => setTimeout(r, 30));
        await waitPrompt();
        host.pressed({ code: 'Escape' });
        await new Promise((r) => setTimeout(r, 30));
        await waitPrompt();
        host.pressed({ code: 'Escape' });
        await new Promise((r) => setTimeout(r, 30));
        await waitPrompt();
        await host.key('\x15');
        await host.type('y');
        await host.key('\r');
        await new Promise((r) => setTimeout(r, 30));
        await waitPrompt();
        await host.type('c1');
        await host.key('\r');
        expect(await result).toEqual({ a: 'y', c: 'c1' });
        expect(seen[seen.length - 1]).toEqual({ a: 'y' });
    });

    it('the abort erases the "Step n of m" line', async () => {
        const { result } = await start([line('a', 'Name'), line('b', 'Email')]);
        await waitPrompt();
        host.onAbort.next();
        expect(await result).toBeNull();
        expect(await host.screen()).toEqual(['✕ Name  cancelled']);
    });
    it('a step that opens a form is not blocked by the one-prompt-at-a-time queue', async () => {
        const steps = [
            line('a', 'Name'),
            {
                name: 'f',
                title: 'Form',
                ask: (r: any) => r.readForm('User', [{ name: 'u', label: 'User', kind: 'text', default: 'ada' }]),
            },
        ];
        const { result } = await start(steps);
        await waitPrompt();
        await host.type('q');
        await host.key('\r');
        await new Promise((r) => setTimeout(r, 30));
        await waitPrompt();
        await host.key('\x13');
        expect(await result).toEqual({ a: 'q', f: { u: 'ada' } });
        expect(host.stack.length).toBe(1);
    });
});
