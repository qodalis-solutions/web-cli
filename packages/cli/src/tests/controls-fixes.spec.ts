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
    escape(): void {
        this.top.handleKeyEvent(new KeyboardEvent('keydown', { code: 'Escape' }));
    }
    resize(cols: number, rows: number): void {
        this.cols = cols;
        this.rows = rows;
        this.terminal.resize(cols, rows);
        this.top.onResize?.(cols, rows);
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
}

async function until(test: () => boolean): Promise<void> {
    for (let i = 0; i < 400 && !test(); i++) await new Promise((r) => setTimeout(r, 5));
}

const DOWN = '\x1b[B';
const RIGHT = '\x1b[C';
const LEFT = '\x1b[D';
const PAGE_UP = '\x1b[5~';
const PAGE_DOWN = '\x1b[6~';

describe('review fixes for pickers and value prompts', () => {
    let host: ScreenHost;
    let reader: CliInputReader;

    const open = (cols = 80, rows = 24) => {
        host = new ScreenHost(cols, rows);
        reader = new CliInputReader(host);
    };
    const opened = async () => until(() => host.ready);
    const options = (n: number) => Array.from({ length: n }, (_, i) => ({ label: `Option ${i + 1}`, value: `o${i + 1}` }));

    afterEach(() => host.terminal.dispose());

    describe('a wrapped question row on a width resize', () => {
        const question = 'Which environment should this deployment go to first';
        const cases: [string, () => Promise<unknown>][] = [
            ['readSelect', () => reader.readSelect(question, options(3))],
            ['readMultiSelect', () => reader.readMultiSelect(question, options(3))],
            ['readSelectInline', () => reader.readSelectInline(question, [{ label: 'A', value: 'a' }, { label: 'B', value: 'b' }])],
        ];
        for (const [name, start] of cases) {
            it(`${name}: resize to 40x10 then cancel leaves one cancelled line`, async () => {
                open(80, 24);
                const result = start();
                await opened();
                host.resize(40, 10);
                host.escape();
                expect(await result).toBeNull();
                const screen = await host.screen();
                expect(screen.length).toBe(1);
                expect(screen[0]).toMatch(/^✕ Which environment .*cancelled|^✕ Which environment/);
            });
        }
    });

    describe('PageUp and PageDown move the window one page', () => {
        for (const [name, start] of [
            ['readSelect', () => reader.readSelect('Pick:', options(42))],
            ['readMultiSelect', () => reader.readMultiSelect('Pick:', options(42))],
        ] as [string, () => Promise<unknown>][]) {
            it(`${name}: 42 options in a 7-row window`, async () => {
                open(80, 11);
                start();
                await opened();
                const range = async () => (await host.screen()).find((l) => /\d+–\d+ of 42/.test(l))?.match(/\d+–\d+ of 42/)?.[0];
                expect(await range()).toBe('1–7 of 42');
                await host.key(PAGE_DOWN);
                expect(await range()).toBe('8–14 of 42');
                await host.key(PAGE_DOWN);
                expect(await range()).toBe('15–21 of 42');
                await host.key(PAGE_UP);
                await host.key(PAGE_UP);
                expect(await range()).toBe('1–7 of 42');
                for (let i = 0; i < 8; i++) await host.key(PAGE_DOWN);
                expect(await range()).toBe('36–42 of 42');
            });
        }
    });

    describe('No matches and the window of a grouped list', () => {
        it('shows No matches when every match is disabled', async () => {
            open();
            reader.readSelect('Pick:', [{ label: 'Alpha', value: 'a' }, { label: 'Zed', value: 'z', disabled: true }], { searchable: true });
            await opened();
            await host.type('z');
            expect((await host.screen()).some((l) => l.includes('No matches'))).toBeTrue();
        });

        for (const [name, start] of [
            ['readSelect', (o: any[]) => reader.readSelect('Pick:', o)],
            ['readMultiSelect', (o: any[]) => reader.readMultiSelect('Pick:', o)],
        ] as [string, (o: any[]) => Promise<unknown>][]) {
            it(`${name}: three groups of six never scroll a 40x10 terminal`, async () => {
                open(40, 10);
                const grouped = ['X', 'Y', 'Z'].flatMap((g) =>
                    Array.from({ length: 6 }, (_, i) => ({ label: `${g}${i + 1}`, value: `${g}${i + 1}`, group: `Group ${g}` })));
                start(grouped);
                await opened();
                for (let i = 0; i < 20; i++) await host.key(DOWN);
                expect(host.terminal.buffer.active.baseY).toBe(0);
                expect((await host.screen()).length).toBeLessThanOrEqual(10);
            });
        }
    });

    describe('date arrows on invalid text', () => {
        it('start from the last valid date, not from today', async () => {
            open();
            const result = reader.readDate('Day:', { default: '2024-05-10' });
            await opened();
            await host.key('-');
            await host.key(RIGHT);
            await host.key('\r');
            expect(await result).toBe('2024-05-11');
        });

        it('start from the nearest limit when today is outside min/max, with no error', async () => {
            open();
            const result = reader.readDate('Day:', { min: '2099-01-01', max: '2099-12-31' });
            await opened();
            await host.key(RIGHT);
            expect((await host.screen()).some((l) => l.includes('✕'))).toBeFalse();
            await host.key('\r');
            expect(await result).toBe('2099-01-01');
        });

        it('never jumps outside max', async () => {
            open();
            const result = reader.readDate('Day:', { default: '2024-05-10', max: '2024-05-10' });
            await opened();
            await host.key(RIGHT);
            expect((await host.screen()).some((l) => l.includes('✕') && l.includes('after 2024-05-10'))).toBeTrue();
            await host.key('\r');
            expect(await result).toBe('2024-05-10');
        });
    });

    describe('line', () => {
        it('cuts a placeholder longer than the row so the hint does not overwrite it', async () => {
            open(40, 24);
            reader.readLine('URL: ', { placeholder: 'https://example.com/a/very/long/path/to/something' });
            await opened();
            const screen = await host.screen();
            expect(screen[0].startsWith('? URL: https://')).toBeTrue();
            expect(screen[0].length).toBeLessThan(40);
            expect(screen[0].endsWith('…')).toBeTrue();
            expect(screen.length).toBe(2);
            expect(screen[1]).toContain('esc to cancel');
        });

        it('ignores Tab when there are no suggestions', async () => {
            open();
            const result = reader.readLine('Name: ');
            await opened();
            await host.type('a');
            await host.key('\t');
            await host.type('b');
            await host.key('\r');
            expect(await result).toBe('ab');
        });
    });
});
