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
        // the command line, under every prompt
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
    }
    /** The prompt itself is on top (not the placeholder that holds the keyboard while its code loads). */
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
    resize(cols: number, rows: number): void {
        this.cols = cols;
        this.rows = rows;
        this.terminal.resize(cols, rows);
        this.top.onResize?.(cols, rows);
    }
    async cursorX(): Promise<number> {
        await new Promise<void>((r) => this.terminal.write('', r));
        return this.terminal.buffer.active.cursorX;
    }
}

async function until(test: () => boolean): Promise<void> {
    for (let i = 0; i < 400 && !test(); i++) await new Promise((r) => setTimeout(r, 5));
}

const UP = '\x1b[A';
const DOWN = '\x1b[B';
const RIGHT = '\x1b[C';
const LEFT = '\x1b[D';
const SHIFT_RIGHT = '\x1b[1;2C';
const PAGE_UP = '\x1b[5~';
const PAGE_DOWN = '\x1b[6~';
const HOME = '\x1b[H';
const END = '\x1b[F';

describe('the value prompts (number, slider, date, line, password)', () => {
    let host: ScreenHost;
    let reader: CliInputReader;

    const open = (cols = 80, rows = 24) => {
        host = new ScreenHost(cols, rows);
        reader = new CliInputReader(host);
    };
    const row = async (start: string) =>
        (await host.screen()).find((l) => l.startsWith(start)) ?? '';

    afterEach(() => host.terminal.dispose());

    describe('readNumber', () => {
        it('steps with the arrows within min and max and shows the error row past the limit', async () => {
            open();
            const result = reader.readNumber('Count:', { default: 5, step: 5, max: 12 });
            await until(() => host.ready);
            await host.key(UP);
            expect(await row('? Count')).toContain('10');
            await host.key(UP);
            const screen = await host.screen();
            expect(screen.find((l) => l.startsWith('? Count'))).toContain('10');
            expect(screen.find((l) => l.startsWith('? Count'))).not.toContain('15');
            expect(screen.some((l) => l.includes('✕') && l.includes('at most 12'))).toBeTrue();
            await host.key('\r');
            expect(await result).toBe(10);
        });

        it('draws the slider track with the knob at round(42/100 x (width-1))', async () => {
            open();
            const result = reader.readNumber('Level:', { min: 0, max: 100, default: 42, slider: true });
            await until(() => host.ready);
            const track = async () => (await host.screen()).find((l) => l.includes('●')) ?? '';
            let line = await track();
            expect(line.indexOf('●')).toBe(2 + Math.round(0.42 * 39));
            expect(line.trimEnd().endsWith('42')).toBeTrue();
            await host.key(END);
            line = await track();
            expect(line.indexOf('●')).toBe(2 + 39);
            expect(line.trimEnd().endsWith('100')).toBeTrue();
            await host.key(HOME);
            expect(await row('? Level')).toContain('0');
            await host.key(SHIFT_RIGHT);
            expect((await track()).trimEnd().endsWith('10')).toBeTrue();
            await host.key(RIGHT);
            expect((await track()).trimEnd().endsWith('11')).toBeTrue();
            await host.key(PAGE_UP);
            expect((await track()).trimEnd().endsWith('21')).toBeTrue();
            await host.key(PAGE_DOWN);
            await host.key(LEFT);
            await host.key('\r');
            expect(await result).toBe(10);
        });

        it('keeps the track inside a narrow terminal', async () => {
            open(30);
            reader.readNumber('Level:', { min: 0, max: 100, default: 100, slider: true });
            await until(() => host.ready);
            const line = (await host.screen()).find((l) => l.includes('●')) ?? '';
            expect(line.indexOf('●')).toBe(2 + 17);
        });
    });

    describe('readDate', () => {
        const start = async (options: any = {}) => {
            const result = reader.readDate('Day:', options);
            await until(() => host.ready);
            return { result };
        };

        it('moves one day across a month end with the right arrow', async () => {
            open();
            const { result } = await start({ default: '2024-01-31' });
            await host.key(RIGHT);
            expect(await row('? Day')).toContain('2024-02-01');
            await host.key(DOWN);
            expect(await row('? Day')).toContain('2024-02-08');
            await host.key(UP);
            await host.key(LEFT);
            await host.key('\r');
            expect(await result).toBe('2024-01-31');
        });

        it('moves one month with PageDown and clamps 31 Jan to the end of February', async () => {
            open();
            const { result } = await start({ default: '2024-01-31' });
            await host.key(PAGE_DOWN);
            expect(await row('? Day')).toContain('2024-02-29');
            await host.key(PAGE_UP);
            await host.key(PAGE_UP);
            await host.key('\r');
            expect(await result).toBe('2023-12-29');
        });

        it('t picks today', async () => {
            open();
            const { result } = await start({ default: '2001-01-01' });
            await host.key('t');
            await host.key('\r');
            const now = new Date();
            const pad = (n: number) => String(n).padStart(2, '0');
            expect(await result).toBe(`${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`);
        });

        it('refuses a day before min and shows the error row', async () => {
            open();
            const { result } = await start({ default: '2024-01-10', min: '2024-01-10' });
            await host.key(LEFT);
            expect(await row('? Day')).toContain('2024-01-10');
            expect((await host.screen()).some((l) => l.includes('✕') && l.includes('before 2024-01-10'))).toBeTrue();
            await host.key('\r');
            expect(await result).toBe('2024-01-10');
        });

        it('draws the month grid, and none when the terminal has fewer than 12 rows', async () => {
            open(80, 24);
            await start({ default: '2024-01-31' });
            let screen = await host.screen();
            expect(screen.some((l) => l.includes('Mo Tu We Th Fr Sa Su'))).toBeTrue();
            expect(screen.some((l) => l.includes('January 2024'))).toBeTrue();
            host.terminal.dispose();
            open(80, 10);
            await start({ default: '2024-01-31' });
            screen = await host.screen();
            expect(screen.some((l) => l.includes('Mo Tu We Th Fr Sa Su'))).toBeFalse();
            await host.key(RIGHT);
            expect(await row('? Day')).toContain('2024-02-01');
        });

        it('follows a typed date with the grid and leaves nothing behind when answered', async () => {
            open();
            const { result } = await start();
            await host.type('2023-03-05');
            expect((await host.screen()).some((l) => l.includes('March 2023'))).toBeTrue();
            await host.key('\r');
            expect(await result).toBe('2023-03-05');
            const screen = await host.screen();
            expect(screen.some((l) => l.includes('Mo Tu'))).toBeFalse();
            expect(screen[screen.length - 1]).toContain('✔ Day  2023-03-05');
        });
    });

    describe('readLine', () => {
        it('shows the best starting match as ghost text and Tab accepts it', async () => {
            open();
            const result = reader.readLine('Cmd: ', { suggestions: ['deploy', 'delete'] });
            await until(() => host.ready);
            await host.type('de');
            expect(await row('? Cmd')).toBe('? Cmd: deploy');
            expect(await host.cursorX()).toBe('? Cmd: de'.length);
            await host.key('\t');
            expect(await host.cursorX()).toBe('? Cmd: deploy'.length);
            await host.key('\r');
            expect(await result).toBe('deploy');
        });

        it('matches case-insensitively and accepts with the right arrow at the end', async () => {
            open();
            const result = reader.readLine('Cmd: ', { suggestions: ['Deploy'] });
            await until(() => host.ready);
            await host.type('dep');
            await host.key(RIGHT);
            await host.key('\r');
            expect(await result).toBe('Deploy');
        });

        it('ignores an async answer for an older value', async () => {
            open();
            const pending: { value: string; resolve: (v: string[]) => void }[] = [];
            reader.readLine('Cmd: ', {
                suggestions: (value) => new Promise<string[]>((resolve) => pending.push({ value, resolve })),
            });
            await until(() => host.ready);
            await host.type('de');
            expect(pending.map((p) => p.value)).toEqual(['d', 'de']);
            pending[1].resolve(['deploy']);
            await new Promise((r) => setTimeout(r, 10));
            expect(await row('? Cmd')).toBe('? Cmd: deploy');
            await host.key('\x7f');
            await host.key('e');
            pending[2].resolve(['deploy']);
            pending[3].resolve(['deploy']);
            pending[0].resolve(['dx']);
            await new Promise((r) => setTimeout(r, 10));
            expect(await row('? Cmd')).toBe('? Cmd: deploy');
            expect(await row('? Cmd')).not.toContain('dx');
        });

        it('validateOnType shows and clears the error row, Enter still refuses', async () => {
            open();
            const result = reader.readLine('Name: ', {
                validateOnType: true,
                validate: (v) => (v.length < 3 ? 'Too short' : null),
            });
            await until(() => host.ready);
            await host.key('a');
            expect((await host.screen()).some((l) => l.includes('✕ Too short'))).toBeTrue();
            await host.key('\r');
            expect(host.prompts).toBe(1);
            await host.type('bc');
            expect((await host.screen()).some((l) => l.includes('Too short'))).toBeFalse();
            await host.key('\r');
            expect(await result).toBe('abc');
        });

        it('maxLength refuses the 4th character and shows 3/3 in the hint', async () => {
            open();
            const result = reader.readLine('Code: ', { maxLength: 3 });
            await until(() => host.ready);
            await host.type('abcd');
            const screen = await host.screen();
            expect(screen.find((l) => l.startsWith('? Code'))).toBe('? Code: abc');
            expect(screen.some((l) => l.includes('esc to cancel') && l.trimEnd().endsWith('3/3'))).toBeTrue();
            await host.key('\r');
            expect(await result).toBe('abc');
        });

        it('keeps the cursor on the right cell after wide characters', async () => {
            open();
            reader.readLine('Name: ');
            await until(() => host.ready);
            const base = await host.cursorX();
            await host.type('日本');
            expect(await host.cursorX()).toBe(base + 4);
            await host.key(LEFT);
            expect(await host.cursorX()).toBe(base + 2);
            await host.key('x');
            expect(await host.cursorX()).toBe(base + 3);
            await host.key(RIGHT);
            expect(await host.cursorX()).toBe(base + 5);
        });
    });

    describe('readPassword', () => {
        it('Ctrl+R shows and hides the text, and the answered line stays masked', async () => {
            open();
            const result = reader.readPassword('Password: ', { reveal: true });
            await until(() => host.ready);
            await host.type('secret');
            expect(await row('? Password')).not.toContain('secret');
            expect((await host.screen()).some((l) => l.includes('ctrl+r show'))).toBeTrue();
            await host.key('\x12');
            expect(await row('? Password')).toContain('secret');
            expect((await host.screen()).some((l) => l.includes('ctrl+r hide'))).toBeTrue();
            await host.key('\x12');
            expect(await row('? Password')).not.toContain('secret');
            await host.key('\x12');
            await host.key('\r');
            expect(await result).toBe('secret');
            const screen = await host.screen();
            expect(screen[screen.length - 1]).toBe('✔ Password  ••••');
            expect(screen.some((l) => l.includes('secret'))).toBeFalse();
        });

        it('does not treat Ctrl+R as text without the reveal option', async () => {
            open();
            const result = reader.readPassword('Password: ');
            await until(() => host.ready);
            await host.type('ab');
            await host.key('\x12');
            await host.key('\r');
            expect(await result).toBe('ab');
        });

        it('validate refuses with its message and accepts a fixed value', async () => {
            open();
            const result = reader.readPassword('Password: ', {
                validate: (v) => (v.length < 4 ? 'Too short' : null),
            });
            await until(() => host.ready);
            await host.type('ab');
            await host.key('\r');
            expect(host.prompts).toBe(1);
            expect((await host.screen()).some((l) => l.includes('✕ Too short'))).toBeTrue();
            await host.type('cd');
            expect((await host.screen()).some((l) => l.includes('Too short'))).toBeFalse();
            await host.key('\r');
            expect(await result).toBe('abcd');
        });
    });

    describe('wrapping and resizing', () => {
        it('at 40 columns a 60-character line keeps the hint below the input and answers on one row', async () => {
            open(40);
            const result = reader.readLine('Name: ');
            await until(() => host.ready);
            const text = 'x'.repeat(60);
            await host.type(text);
            const screen = await host.screen();
            const hint = screen.findIndex((l) => l.includes('esc to cancel'));
            const last = screen.findIndex((l) => l.includes('xxxx') && l.length < 40 && !l.startsWith('?'));
            expect(hint).toBeGreaterThan(-1);
            expect(hint).toBeGreaterThan(screen.length - 2 - 1 > last ? last : 0);
            expect(screen.slice(0, hint).join('').replace(/\s|\?|Name:/g, '')).toBe(text);
            await host.key('\r');
            await result;
            const done = await host.screen();
            expect(done.length).toBe(1 + Math.floor(done.join('').length / 40));
            expect(done[0].startsWith('✔ Name')).toBeTrue();
        });

        it('an error row at 80 columns, resized to 40x10, cancels into exactly one cancelled line', async () => {
            open(80, 24);
            const result = reader.readNumber('Count:', { max: 5 });
            await until(() => host.ready);
            await host.key('9');
            await host.key('\r');
            expect((await host.screen()).some((l) => l.includes('✕ Value must be at most 5'))).toBeTrue();
            host.resize(40, 10);
            host.top.handleKeyEvent(new KeyboardEvent('keydown', { code: 'Escape' }));
            expect(await result).toBeNull();
            const screen = await host.screen();
            expect(screen.length).toBe(1);
            expect(screen[0]).toMatch(/^✕ Count {2}cancelled$/);
        });
    });

    describe('small terminals and wide characters', () => {
        it('the date grid hides below 24x12 and comes back when the terminal grows', async () => {
            open(80, 24);
            const result = reader.readDate('Day:', { default: '2024-01-31' });
            await until(() => host.ready);
            const grid = async () => (await host.screen()).some((l) => l.includes('Mo Tu We Th Fr Sa Su'));
            expect(await grid()).toBeTrue();
            host.resize(80, 10);
            expect(await grid()).toBeFalse();
            host.resize(80, 24);
            expect(await grid()).toBeTrue();
            host.resize(20, 24);
            expect(await grid()).toBeFalse();
            host.resize(80, 24);
            await host.key('\r');
            expect(await result).toBe('2024-01-31');
        });

        it('the placeholder cursor and the revealed password cursor count cells', async () => {
            open();
            reader.readLine('Name: ', { placeholder: '日本語' });
            await until(() => host.ready);
            const screen = await host.screen();
            expect(screen[0]).toBe('? Name: 日本語');
            expect(await host.cursorX()).toBe('? Name: '.length);
            host.terminal.dispose();
            open();
            reader.readPassword('Pw: ', { reveal: true });
            await until(() => host.ready);
            const base = await host.cursorX();
            await host.type('日本');
            expect(await host.cursorX()).toBe(base + 2);
            await host.key('\x12');
            expect(await host.cursorX()).toBe(base + 4);
        });
    });
});
