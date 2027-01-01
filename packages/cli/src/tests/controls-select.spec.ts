import { Terminal } from '@xterm/xterm';
import { Subject } from 'rxjs';
import { CliInputReader } from '../lib/services/cli-input-reader';
import { IInputMode, InputModeHost } from '../lib/input/input-mode';

/** A host on a real xterm.js terminal, so the specs read what is on the screen. */
class ScreenHost implements InputModeHost {
    onAbort = new Subject<void>();
    written: string[] = [];
    stack: IInputMode[] = [];
    terminal: Terminal;
    filePickerProvider: any = { isSupported: false, pickFiles: async () => null, pickDirectory: async () => null };

    constructor(private cols: number, private rows = 24) {
        this.terminal = new Terminal({ cols, rows, allowProposedApi: true });
        const write = this.terminal.write.bind(this.terminal);
        (this.terminal as any).write = (data: string, cb?: () => void) => {
            this.written.push(data);
            write(data, cb);
        };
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
    get top(): IInputMode {
        return this.stack[this.stack.length - 1];
    }
    async key(data: string): Promise<void> {
        await this.top.handleInput(data);
    }
    async keys(...data: string[]): Promise<void> {
        for (const d of data) await this.key(d);
    }
    async escape(): Promise<void> {
        this.top.handleKeyEvent(new KeyboardEvent('keydown', { code: 'Escape' }));
    }
    /** The non-empty rows of the screen, trimmed on the right. */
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
    /** The cell of the first row that the text `needle` starts at, and the row's text. */
    async columnOf(needle: string): Promise<number[]> {
        const lines = await this.screen();
        return lines.map((l) => l.indexOf(needle));
    }
}

async function until(test: () => boolean): Promise<void> {
    for (let i = 0; i < 400 && !test(); i++) await new Promise((r) => setTimeout(r, 5));
}

const UP = '\x1b[A';
const DOWN = '\x1b[B';
const RIGHT = '\x1b[C';
const LEFT = '\x1b[D';
const HOME = '\x1b[H';
const END = '\x1b[F';
const PAGE_UP = '\x1b[5~';
const PAGE_DOWN = '\x1b[6~';

const numbered = (n: number) =>
    Array.from({ length: n }, (_, i) => ({ label: `Item ${i + 1}`, value: `v${i + 1}` }));

describe('select, multi-select, inline select and confirm (D1)', () => {
    let host: ScreenHost;
    let reader: CliInputReader;

    const open = (cols = 80, rows = 24) => {
        host = new ScreenHost(cols, rows);
        reader = new CliInputReader(host);
    };
    // The prompt's chunk loads first: a placeholder mode holds the keyboard until the real one is on top
    const ready = () => until(() => host.stack.length > 0 && host.top.constructor.name.endsWith('InputMode'));

    afterEach(() => host.terminal.dispose());

    describe('readSelect', () => {
        it('shows the window of a longer list as `a–b of n` above the hint, and PageDown moves a page', async () => {
            open();
            reader.readSelect('Pick:', numbered(42), { pageSize: 7 });
            await ready();
            let lines = await host.screen();
            expect(lines[0]).toBe('? Pick');
            expect(lines[lines.length - 2]).toBe('  1–7 of 42');
            expect(lines[lines.length - 1]).toBe('  ↑/↓ navigate · enter to select · esc to cancel');
            expect(lines.filter((l) => l.includes('Item')).length).toBe(7);
            await host.key(PAGE_DOWN);
            lines = await host.screen();
            expect(lines[lines.length - 2]).toBe('  8–14 of 42');
            expect(lines.some((l) => l.startsWith('  ❯ Item 8'))).toBeTrue();
            await host.key(PAGE_UP);
            lines = await host.screen();
            expect(lines[lines.length - 2]).toBe('  1–7 of 42');
        });

        it('has no range row when the list fits the window', async () => {
            open();
            reader.readSelect('Pick:', numbered(5), { pageSize: 7 });
            await ready();
            const lines = await host.screen();
            expect(lines.some((l) => / of \d+$/.test(l))).toBeFalse();
        });

        it('Home and End go to the first and the last option', async () => {
            open();
            const result = reader.readSelect('Pick:', numbered(42), { pageSize: 7 });
            await ready();
            await host.key(END);
            let lines = await host.screen();
            expect(lines[lines.length - 2]).toBe('  36–42 of 42');
            expect(lines.some((l) => l.startsWith('  ❯ Item 42'))).toBeTrue();
            await host.key(HOME);
            lines = await host.screen();
            expect(lines[lines.length - 2]).toBe('  1–7 of 42');
            await host.key(END);
            await host.key('\r');
            expect(await result).toBe('v42');
        });

        it('PageDown stops at the last option and PageUp at the first', async () => {
            open();
            const result = reader.readSelect('Pick:', numbered(10), { pageSize: 4 });
            await ready();
            await host.keys(PAGE_UP, PAGE_DOWN, PAGE_DOWN, PAGE_DOWN, PAGE_DOWN);
            await host.key('\r');
            expect(await result).toBe('v10');
        });

        it('a filter underlines the match (SGR 4), shows `/ text` on the question row and `No matches`', async () => {
            open();
            reader.readSelect('Pick:', [{ label: 'Apple', value: 'a' }, { label: 'Banana', value: 'b' }], { searchable: true });
            await ready();
            await host.keys('p', 'p');
            expect(await host.screen()).toContain('? Pick  / pp');
            expect(host.written.join('')).toContain('A\x1b[4mpp\x1b[0m');
            expect(host.written.join('')).not.toContain('\x1b[33m');
            await host.keys('z');
            const lines = await host.screen();
            expect(lines).toContain('  No matches');
            expect(lines.filter((l) => l.includes('Apple') || l.includes('Banana')).length).toBe(0);
        });

        it('with 500 options and a filter every match is reachable with ↓ only', async () => {
            open(80, 14);
            const options = Array.from({ length: 500 }, (_, i) => ({ label: `row ${i}`, value: `${i}` }));
            const result = reader.readSelect('Pick:', options, { searchable: true });
            await ready();
            await host.key('7');
            // 7, 17, 27, ..., 70-79, 107, ... : count the matches
            const matches = options.filter((o) => o.label.includes('7')).length;
            const seen = new Set<string>();
            for (let i = 0; i < matches; i++) {
                const lines = await host.screen();
                const current = lines.find((l) => l.startsWith('  ❯ '))!;
                seen.add(current);
                await host.key(DOWN);
            }
            expect(seen.size).toBe(matches);
            // the window never holds more rows than the terminal can show
            expect((await host.screen()).length).toBeLessThanOrEqual(14);
            await host.key('\r');
            expect(await result).toBe('7');
        });

        it('a default behind a disabled option is highlighted', async () => {
            open();
            const result = reader.readSelect(
                'Pick:',
                [{ label: 'A', value: 'a', disabled: true }, { label: 'B', value: 'b' }, { label: 'C', value: 'c' }],
                { default: 'c' },
            );
            await ready();
            await host.key('\r');
            expect(await result).toBe('c');
        });

        it('pasted text is a filter, control characters are dropped', async () => {
            open();
            const result = reader.readSelect('Pick:', [{ label: 'Alpha', value: 'a' }, { label: 'Beta', value: 'b' }], {
                searchable: true,
            });
            await ready();
            await host.key('be\u0007t\u0001');
            expect(await host.screen()).toContain('? Pick  / bet');
            await host.key('\r');
            expect(await result).toBe('b');
        });

        it('CJK labels keep the columns aligned', async () => {
            open();
            reader.readSelect('Pick:', [{ label: '日本語', value: 'a' }, { label: 'abc', value: 'b' }]);
            await ready();
            const lines = await host.screen();
            expect(lines).toContain('  ❯ 日本語');
            expect(lines).toContain('    abc');
        });

        it('a shrunk terminal redraws the window within the new height', async () => {
            open(60, 20);
            reader.readSelect('Pick:', numbered(40));
            await ready();
            host.terminal.resize(60, 10);
            (host as any).rows = 10;
            host.top.onResize?.(60, 10);
            const lines = await host.screen();
            expect(lines.filter((l) => l.includes('Item')).length).toBeLessThanOrEqual(6);
            expect(lines.some((l) => l.startsWith('  ❯ Item 1'))).toBeTrue();
        });
    });

    describe('readMultiSelect', () => {
        const fruit = () => [
            { label: 'Apple', value: 'a' },
            { label: 'Banana', value: 'b' },
            { label: 'Cherry', value: 'c' },
            { label: 'Date', value: 'd' },
        ];

        it('shows `n selected` and the range in a long list', async () => {
            open();
            reader.readMultiSelect('Tags:', numbered(42), { pageSize: 7 });
            await ready();
            let lines = await host.screen();
            expect(lines[lines.length - 2]).toBe('  0 selected · 1–7 of 42');
            await host.keys(' ', DOWN, ' ', DOWN, ' ');
            lines = await host.screen();
            expect(lines[lines.length - 2]).toBe('  3 selected · 1–7 of 42');
            await host.key(PAGE_DOWN);
            lines = await host.screen();
            expect(lines[lines.length - 2]).toBe('  3 selected · 8–14 of 42');
        });

        it('`a` toggles all enabled options and `i` inverts them', async () => {
            open();
            const result = reader.readMultiSelect('Tags:', fruit());
            await ready();
            await host.key('a');
            expect((await host.screen()).some((l) => l.includes('4 selected'))).toBeTrue();
            await host.keys(' '); // uncheck Apple
            await host.key('i');
            expect((await host.screen()).some((l) => l.includes('1 selected'))).toBeTrue();
            await host.key('\r');
            expect(await result).toEqual(['a']);
        });

        it('`a` acts on the visible options only', async () => {
            open();
            const result = reader.readMultiSelect('Tags:', fruit(), { searchable: true });
            await ready();
            await host.keys('e', '\x01'); // Apple, Cherry, Date contain "e"... Banana does not
            await host.key('\r');
            expect(await result).toEqual(['a', 'c', 'd']);
        });

        it('with searchable, a and i are typed into the filter; Ctrl+A and Tab toggle and invert', async () => {
            open();
            const result = reader.readMultiSelect('Tags:', fruit(), { searchable: true });
            await ready();
            await host.key('a');
            expect(await host.screen()).toContain('? Tags  / a');
            await host.key('i');
            expect(await host.screen()).toContain('? Tags  / ai');
            await host.keys('\u007F', '\u007F', '\x01', '\t');
            await host.key('\r');
            expect(await result).toEqual([]);
        });

        it('Enter below `min` shows `Select at least 2` above the hint; the next key clears it', async () => {
            open();
            const result = reader.readMultiSelect('Tags:', fruit(), { min: 2 });
            await ready();
            await host.keys(' ', '\r');
            let lines = await host.screen();
            expect(lines[lines.length - 2]).toBe('  ✕ Select at least 2');
            expect(lines[lines.length - 1]).toContain('esc to cancel');
            await host.keys(DOWN);
            lines = await host.screen();
            expect(lines.some((l) => l.includes('Select at least'))).toBeFalse();
            await host.keys(' ', '\r');
            expect(await result).toEqual(['a', 'b']);
        });

        it('checking beyond `max` shows `Select at most 3` and does not check', async () => {
            open();
            const result = reader.readMultiSelect('Tags:', fruit(), { max: 3 });
            await ready();
            await host.keys(' ', DOWN, ' ', DOWN, ' ', DOWN, ' ');
            const lines = await host.screen();
            expect(lines[lines.length - 2]).toBe('  ✕ Select at most 3');
            expect(lines.some((l) => l.includes('3 selected'))).toBeTrue();
            await host.key('\r');
            expect(await result).toEqual(['a', 'b', 'c']);
        });

        it('`a` past `max` is refused as a whole', async () => {
            open();
            reader.readMultiSelect('Tags:', fruit(), { max: 3 });
            await ready();
            await host.key('a');
            const lines = await host.screen();
            expect(lines).toContain('  ✕ Select at most 3');
            expect(lines.some((l) => l.includes('0 selected'))).toBeTrue();
        });

        it('the underline, Home and End work here too', async () => {
            open();
            const result = reader.readMultiSelect('Tags:', numbered(30), { pageSize: 5, searchable: true });
            await ready();
            await host.key('1');
            expect(host.written.join('')).toContain('Item \x1b[4m1\x1b[0m');
            await host.key('\u007F');
            await host.key(END);
            await host.key(' ');
            await host.key('\r');
            expect(await result).toEqual(['v30']);
        });
    });

    describe('readSelectInline', () => {
        it('moves with ←/→ and Tab, Shift+Tab goes back', async () => {
            open();
            const result = reader.readSelectInline('Size:', [
                { label: 'S', value: 's' },
                { label: 'M', value: 'm' },
                { label: 'L', value: 'l' },
            ]);
            await ready();
            await host.keys('\t', '\t', '\x1b[Z', RIGHT, LEFT);
            await host.key('\r');
            expect(await result).toBe('m');
        });

        it('is cut with … at 20 columns and stays on one row', async () => {
            open(20);
            reader.readSelectInline('Size:', [{ label: 'A very long option label', value: 'x' }, { label: 'B', value: 'b' }]);
            await ready();
            const lines = await host.screen();
            expect(lines[0].endsWith('…')).toBeTrue();
            expect(lines[0].length).toBeLessThanOrEqual(19);
            expect(lines.length).toBe(2);
        });

        it('measures wide labels in cells', async () => {
            open(30);
            reader.readSelectInline('Pick:', [
                { label: '日本語日本語', value: 'a' },
                { label: '日本語日本語', value: 'b' },
                { label: '日本語日本語', value: 'c' },
            ]);
            await ready();
            const lines = await host.screen();
            expect(lines.length).toBe(2);
            expect(lines[0]).toContain('▸');
            expect(lines[0]).not.toContain('…');
        });
    });

    describe('readConfirm', () => {
        it('is drawn as `? Question  ❯ Yes   No`, the hint below', async () => {
            open();
            reader.readConfirm('Continue?', true);
            await ready();
            const lines = await host.screen();
            expect(lines[0]).toBe('? Continue?  ❯ Yes   No');
            expect(lines[1]).toBe('  ←/→ navigate · y/n · enter to select · esc to cancel');
        });

        it('defaultValue selects the starting choice', async () => {
            open();
            const result = reader.readConfirm('Continue?', false);
            await ready();
            expect((await host.screen())[0]).toBe('? Continue?  Yes   ❯ No');
            await host.key('\r');
            expect(await result).toBe(false);
            expect(await host.screen()).toEqual(['✔ Continue?  No']);
        });

        it('y and n answer at once', async () => {
            open();
            const yes = reader.readConfirm('Go?');
            await ready();
            await host.key('y');
            expect(await yes).toBe(true);
            expect(await host.screen()).toEqual(['✔ Go?  Yes']);
            host.terminal.reset();
            const no = reader.readConfirm('Go?', true);
            await ready();
            await host.key('N');
            expect(await no).toBe(false);
        });

        it('←/→ and Tab move, Enter takes the current one', async () => {
            open();
            const result = reader.readConfirm('Go?', false);
            await ready();
            await host.key(LEFT);
            expect((await host.screen())[0]).toBe('? Go?  ❯ Yes   No');
            await host.key(RIGHT);
            expect((await host.screen())[0]).toBe('? Go?  Yes   ❯ No');
            await host.key('\t');
            expect((await host.screen())[0]).toBe('? Go?  ❯ Yes   No');
            await host.key('\r');
            expect(await result).toBe(true);
        });

        it('other keys do nothing', async () => {
            open();
            const result = reader.readConfirm('Go?', true);
            await ready();
            await host.keys('x', '5', UP);
            await host.key('\r');
            expect(await result).toBe(true);
        });

        it('Esc cancels', async () => {
            open();
            const result = reader.readConfirm('Go?');
            await ready();
            await host.escape();
            expect(await result).toBeNull();
            expect(await host.screen()).toEqual(['✕ Go?  cancelled']);
        });
    });

    describe('a resize with an error row open', () => {
        it('multi-select: 80 columns to 40×10, then cancelled, leaves one ✕ line', async () => {
            open(80, 24);
            const result = reader.readMultiSelect('A long question for the tags', numbered(30), { min: 2 });
            await ready();
            await host.keys(' ', '\r');
            expect((await host.screen()).some((l) => l.includes('Select at least 2'))).toBeTrue();
            host.terminal.resize(40, 10);
            (host as any).cols = 40;
            (host as any).rows = 10;
            host.top.onResize?.(40, 10);
            await host.escape();
            expect(await result).toBeNull();
            const lines = await host.screen();
            expect(lines.length).toBe(1);
            expect(lines[0]).toMatch(/^✕ A long question/);
        });

        it('confirm: resized to 40×10, then cancelled, leaves one ✕ line', async () => {
            open(80, 24);
            const result = reader.readConfirm('Delete everything in this folder now?');
            await ready();
            host.terminal.resize(40, 10);
            (host as any).cols = 40;
            (host as any).rows = 10;
            host.top.onResize?.(40, 10);
            await host.escape();
            expect(await result).toBeNull();
            const lines = await host.screen();
            expect(lines.length).withContext(JSON.stringify(lines)).toBe(1);
            expect(lines[0]).toMatch(/^✕ Delete everything/);
        });
    });
});
