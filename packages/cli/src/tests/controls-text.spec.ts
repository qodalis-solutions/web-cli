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

describe('readText (multi-line text)', () => {
    let host: ScreenHost;
    let reader: CliInputReader;

    const open = async (options?: any, cols = 80, rows = 24) => {
        host = new ScreenHost(cols, rows);
        reader = new CliInputReader(host);
        const result = reader.readText('Note:', options);
        await until(() => host.ready);
        return { result };
    };
    afterEach(() => host.terminal.dispose());

    it('Enter submits', async () => {
        const { result } = await open();
        await host.type('hello');
        await host.key('\r');
        expect(await result).toBe('hello');
        expect(host.prompts).toBe(0);
        expect(await host.screen()).toEqual(['✔ Note  hello']);
    });

    it('Shift+Enter, Alt+Enter and Ctrl+J add a line', async () => {
        const { result } = await open();
        await host.type('a');
        expect(host.pressed({ key: 'Enter', shiftKey: true })).toBeFalse();
        await host.type('b');
        await host.key('\x1b\r');
        await host.type('c');
        await host.key('\n');
        await host.type('d');
        const screen = await host.screen();
        expect(screen.filter((l) => l.startsWith('  ❯ ') || l.startsWith('  │ ')).map((l) => l.trimEnd())).toEqual(['  ❯ a', '  │ b', '  │ c', '  │ d']);
        await host.key('\r');
        expect(await result).toBe('a\nb\nc\nd');
    });

    it('submit: ctrl-enter swaps them: Enter adds a line, Ctrl+Enter and Ctrl+D submit', async () => {
        let { result } = await open({ submit: 'ctrl-enter' });
        await host.type('a');
        await host.key('\r');
        await host.type('b');
        expect(host.prompts).toBe(1);
        expect(host.pressed({ key: 'Enter', ctrlKey: true })).toBeFalse();
        expect(await result).toBe('a\nb');
        host.terminal.dispose();

        ({ result } = await open({ submit: 'ctrl-enter' }));
        await host.type('x');
        await host.key('\r');
        await host.type('y');
        await host.key('\x04');
        expect(await result).toBe('x\ny');
    });

    it('a paste keeps its newlines and drops control characters', async () => {
        const { result } = await open();
        await host.key('a\nb\nc');
        let screen = await host.screen();
        expect(screen.filter((l) => l.startsWith('  ❯ ') || l.startsWith('  │ ')).map((l) => l.trimEnd())).toEqual(['  ❯ a', '  │ b', '  │ c']);
        await host.key('\r');
        expect(await result).toBe('a\nb\nc');

        const second = reader.readText('Again:');
        await until(() => host.ready);
        await host.key('x\x01y\x07\r\nz\x1b[Aw');
        await host.key('\r');
        expect(await second).toBe('xy\nzw');
        screen = await host.screen();
        expect(screen.some((l) => l.includes('\x1b'))).toBeFalse();
    });

    it('up and down move between lines and keep the column', async () => {
        const { result } = await open();
        await host.key('abcd\nxy\nabcd');
        await host.key(UP);
        await host.key(UP);
        await host.type('Z');
        await host.key(DOWN);
        await host.type('Q');
        await host.key('\r');
        expect(await result).toBe('abcdZ\nxyQ\nabcd');
    });

    it('left at the start of a line goes to the end of the previous one, backspace joins the lines', async () => {
        const { result } = await open();
        await host.key('ab\ncd');
        await host.key('\x01');
        await host.key(LEFT);
        await host.type('X');
        await host.key('\x1b[C');
        await host.key('\u007F');
        await host.key('\u007F');
        await host.key('\r');
        expect(await result).toBe('abcd');
    });

    it('12 lines with maxLines: 5 show five rows and "↑ 7 more"', async () => {
        const { result } = await open({ maxLines: 5 });
        await host.key(Array.from({ length: 12 }, (_, i) => `line${i + 1}`).join('\n'));
        let screen = await host.screen();
        expect(screen.filter((l) => l.startsWith('  ❯ ') || l.startsWith('  │ ')).length).toBe(5);
        expect(screen.some((l) => l.includes('↑ 7 more'))).toBeTrue();
        expect(screen.some((l) => l.includes('line12'))).toBeTrue();
        for (let i = 0; i < 11; i++) await host.key(UP);
        screen = await host.screen();
        expect(screen.some((l) => l.includes('↓ 7 more'))).toBeTrue();
        expect(screen.some((l) => l.includes('↑'))).toBeFalse();
        await host.key('\x1b');
        expect(host.prompts).toBe(1);
        host.pressed({ code: 'Escape' });
        expect(await result).toBeNull();
    });

    it('the answered line is the first line cut, then (+2 lines)', async () => {
        const { result } = await open();
        await host.key('first\nsecond\nthird');
        await host.key('\r');
        expect(await result).toBe('first\nsecond\nthird');
        expect(await host.screen()).toEqual(['✔ Note  first (+2 lines)']);
    });

    it('a long first line is cut but keeps the (+n lines) suffix on one row', async () => {
        const { result } = await open(undefined, 30);
        await host.key('x'.repeat(60) + '\nb\nc');
        await host.key('\r');
        await result;
        const screen = await host.screen();
        expect(screen.length).toBe(1);
        expect(screen[0]).withContext(screen[0]).toMatch(/\(\+2 lines\)$/);
    });

    it('validate refuses with its message and the error clears on the next key', async () => {
        const { result } = await open({ validate: (v: string) => (v.length < 3 ? 'Too short' : null) });
        await host.type('ab');
        await host.key('\r');
        expect(host.prompts).toBe(1);
        expect((await host.screen()).some((l) => l.includes('✕ Too short'))).toBeTrue();
        await host.type('c');
        expect((await host.screen()).some((l) => l.includes('Too short'))).toBeFalse();
        await host.key('\r');
        expect(await result).toBe('abc');
    });

    it('default and placeholder', async () => {
        let { result } = await open({ default: 'one\ntwo' });
        await host.type('!');
        await host.key('\r');
        expect(await result).toBe('one\ntwo!');
        host.terminal.dispose();

        ({ result } = await open({ placeholder: 'Write here' }));
        expect((await host.screen()).some((l) => l.includes('Write here'))).toBeTrue();
        host.pressed({ code: 'Escape' });
        expect(await result).toBeNull();
    });

    it('Esc cancels: one "cancelled" line, nothing else left', async () => {
        const { result } = await open();
        await host.key('a\nb');
        host.pressed({ code: 'Escape' });
        expect(await result).toBeNull();
        expect(await host.screen()).toEqual(['✕ Note  cancelled']);
    });

    it('the command abort while it is open resolves null and erases the rows', async () => {
        const { result } = await open();
        await host.key('a\nb');
        host.onAbort.next();
        expect(await result).toBeNull();
        expect(await host.screen()).toEqual(['✕ Note  cancelled']);
    });

    it('wide characters keep the row inside the width and the answered text intact', async () => {
        const { result } = await open(undefined, 20);
        await host.key('漢字漢字漢字漢字漢字漢字');
        const screen = await host.screen();
        expect(screen.filter((l) => l.startsWith('  ❯ ')).length).toBe(1);
        await host.key('\r');
        expect(await result).toBe('漢字漢字漢字漢字漢字漢字');
    });

    it('a resize to 40x10 keeps every row on one line', async () => {
        const { result } = await open({ maxLines: 10 });
        await host.key(Array.from({ length: 15 }, (_, i) => `a fairly long line number ${i} of the text`).join('\n'));
        host.resize(40, 10);
        const screen = await host.viewport();
        expect(screen.length).toBeLessThanOrEqual(10);
        expect(screen.every((l) => l.length <= 40)).toBeTrue();
        expect(screen[0].startsWith('? Note')).toBeTrue();
        host.pressed({ code: 'Escape' });
        await result;
    });
    it('a resize then Esc leaves one cancelled line', async () => {
        const { result } = await open();
        await host.key('x'.repeat(60) + '\n' + 'y'.repeat(60));
        await host.screen();
        host.resize(40, 12);
        const during = await host.screen();
        host.pressed({ code: 'Escape' });
        await result;
        expect(await host.screen()).withContext(JSON.stringify(during)).toEqual(['✕ Note  cancelled']);
    });

    it('a newline in the validate message stays on one row', async () => {
        const { result } = await open({ validate: () => 'bad\nworse' });
        await host.type('a');
        await host.key('\r');
        expect((await host.screen()).some((l) => l.includes('✕ bad worse'))).toBeTrue();
        host.pressed({ code: 'Escape' });
        await result;
        expect(await host.screen()).toEqual(['✕ Note  cancelled']);
    });

    it('a paste is cut to 10,000 lines with an error row', async () => {
        const { result } = await open();
        await host.key('x\n'.repeat(12000));
        expect((await host.screen()).some((l) => l.includes('Pasted text was cut to 10,000 lines'))).toBeTrue();
        await host.key('\r');
        const value = (await result) as string;
        expect(value.split('\n').length).toBe(10000);
    });

    it('a wide character under the cursor at the right edge keeps the row inside the width', async () => {
        const { result } = await open(undefined, 30);
        await host.key('a'.repeat(27) + '漢字');
        await host.key(LEFT);
        const row = (await host.viewport()).find((l) => l.startsWith('  ❯ ')) ?? '';
        expect(row.length).toBeLessThanOrEqual(29);
        expect(row).not.toContain('…');
        host.pressed({ code: 'Escape' });
        await result;
    });
});
