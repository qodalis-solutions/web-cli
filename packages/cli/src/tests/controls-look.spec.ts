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
    files: any[] | null = [{ name: 'a.txt', size: 1 }];
    filePickerProvider: any = {
        isSupported: true,
        pickFiles: async () => this.files,
        pickDirectory: async () => null,
    };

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
}

async function until(test: () => boolean): Promise<void> {
    for (let i = 0; i < 400 && !test(); i++) await new Promise((r) => setTimeout(r, 5));
}

describe('the look of every prompt (D0)', () => {
    let host: ScreenHost;
    let reader: CliInputReader;

    const open = (cols = 80) => {
        host = new ScreenHost(cols);
        reader = new CliInputReader(host);
    };

    afterEach(() => host.terminal.dispose());

    interface Case {
        name: string;
        start: () => Promise<unknown>;
        answer: () => Promise<void>;
        answered: string;
    }

    const cases = (): Case[] => [
        {
            name: 'readLine',
            start: () => reader.readLine('Name: '),
            answer: async () => {
                await host.key('a');
                await host.key('d');
                await host.key('a');
                await host.key('\r');
            },
            answered: '✔ Name  ada',
        },
        {
            name: 'readPassword',
            start: () => reader.readPassword('Password: '),
            answer: async () => {
                await host.key('s');
                await host.key('3');
                await host.key('\r');
            },
            answered: '✔ Password  ••••',
        },
        {
            name: 'readConfirm',
            start: () => reader.readConfirm('Continue?'),
            answer: async () => {
                await host.key('y');
                await host.key('\r');
            },
            answered: '✔ Continue?  Yes',
        },
        {
            name: 'readSelect',
            start: () => reader.readSelect('Pick:', [{ label: 'Alpha', value: 'a' }, { label: 'Beta', value: 'b' }]),
            answer: async () => {
                await host.key('\x1b[B');
                await host.key('\r');
            },
            answered: '✔ Pick  Beta',
        },
        {
            name: 'readSelectInline',
            start: () => reader.readSelectInline('Size:', [{ label: 'S', value: 's' }, { label: 'M', value: 'm' }]),
            answer: async () => {
                await host.key('\x1b[C');
                await host.key('\r');
            },
            answered: '✔ Size  M',
        },
        {
            name: 'readMultiSelect',
            start: () => reader.readMultiSelect('Tags:', [{ label: 'x', value: 'x' }, { label: 'y', value: 'y' }]),
            answer: async () => {
                await host.key(' ');
                await host.key('\x1b[B');
                await host.key(' ');
                await host.key('\r');
            },
            answered: '✔ Tags  x, y',
        },
        {
            name: 'readNumber',
            start: () => reader.readNumber('Count:', { min: 1, max: 99 }),
            answer: async () => {
                await host.key('4');
                await host.key('2');
                await host.key('\r');
            },
            answered: '✔ Count  42',
        },
        {
            name: 'readDate',
            start: () => reader.readDate('Day:'),
            answer: async () => {
                for (const ch of '2024-02-29') await host.key(ch);
                await host.key('\r');
            },
            answered: '✔ Day  2024-02-29',
        },
        {
            name: 'readFile',
            start: () => reader.readFile('Upload:'),
            answer: async () => {
                await until(() => host.stack.length === 0);
            },
            answered: '✔ Upload  a.txt',
        },
    ];

    for (const c of cases()) {
        it(`${c.name}: answered leaves one ✔ line and nothing else`, async () => {
            open();
            const current = cases().find((x) => x.name === c.name)!;
            const result = current.start();
            await until(() => host.stack.length > 0 || c.name === 'readFile');
            await current.answer();
            await result;
            const lines = await host.screen();
            expect(lines).toEqual([current.answered]);
            expect(host.stack.length).toBe(0);
        });
    }

    for (const c of cases().filter((x) => x.name !== 'readFile')) {
        it(`${c.name}: cancelled leaves one ✕ line and nothing else`, async () => {
            open();
            const result = cases().find((x) => x.name === c.name)!.start();
            await until(() => host.stack.length > 0);
            await host.escape();
            expect(await result).toBeNull();
            const lines = await host.screen();
            expect(lines.length).toBe(1);
            expect(lines[0]).toMatch(/^✕ .+ {2}cancelled$/);
            expect(host.written.join('')).toContain('\x1b[2m✕\x1b[0m');
        });
    }

    it('readFile: a cancelled picker leaves one ✕ line', async () => {
        open();
        host.files = null;
        const result = reader.readFile('Upload:');
        expect(await result).toBeNull();
        expect(await host.screen()).toEqual(['✕ Upload  cancelled']);
    });

    it('readFile: more than two files are counted', async () => {
        open();
        host.files = [1, 2, 3].map((n) => ({ name: `f${n}`, size: 1 }));
        await reader.readFile('Upload:');
        expect(await host.screen()).toEqual(['✔ Upload  3 files']);
    });

    it('the answered line is green ✔ and cyan answer; the question has the cyan ? while open', async () => {
        open();
        const result = reader.readLine('Name: ');
        await until(() => host.stack.length > 0);
        expect(host.written.join('')).toContain('\x1b[36m?\x1b[0m Name: ');
        await host.key('a');
        await host.key('\r');
        await result;
        expect(host.written.join('')).toContain('\x1b[32m✔\x1b[0m Name  \x1b[36ma\x1b[0m');
    });

    it('a hint is the last row while a prompt is open, dim, with · between items', async () => {
        open();
        reader.readSelect('Pick:', [{ label: 'A', value: 'a' }]);
        await until(() => host.stack.length > 0);
        const lines = await host.screen();
        expect(lines[0]).toBe('? Pick');
        expect(lines[lines.length - 1]).toBe('  ↑/↓ navigate · enter to select · esc to cancel');
    });

    it('a validation error is one row directly above the hint and goes away on the next key', async () => {
        open();
        const result = reader.readLine('Name: ', { validate: (v) => (v.length < 3 ? 'Too short' : null) });
        await until(() => host.stack.length > 0);
        await host.key('a');
        await host.key('\r');
        let lines = await host.screen();
        expect(lines).toEqual(['? Name: a', '  ✕ Too short', '  enter to submit · esc to cancel']);
        await host.key('b');
        lines = await host.screen();
        expect(lines).toEqual(['? Name: ab', '  enter to submit · esc to cancel']);
        await host.key('c');
        await host.key('\r');
        await result;
        expect(await host.screen()).toEqual(['✔ Name  abc']);
    });

    it('at 30 columns a long answer is cut and the answered line is one row', async () => {
        open(30);
        const result = reader.readLine('Name: ');
        await until(() => host.stack.length > 0);
        for (const ch of 'x'.repeat(24)) await host.key(ch);
        await host.key('\r');
        await result;
        const lines = await host.screen();
        expect(lines.length).toBe(1);
        expect(lines[0].endsWith('…')).toBeTrue();
        expect(lines[0].length).toBeLessThanOrEqual(29);
    });

    it('a CJK answer is cut by cells, not characters', async () => {
        open(30);
        const result = reader.readSelect('Pick:', [{ label: '日本語'.repeat(8), value: 'a' }]);
        await until(() => host.stack.length > 0);
        await host.key('\r');
        await result;
        const lines = await host.screen();
        expect(lines.length).toBe(1);
        expect(lines[0].startsWith('✔ Pick  日本語')).toBeTrue();
        expect(lines[0].endsWith('…')).toBeTrue();
    });

    it('a prompt aborted while its chunk loads resolves null and writes nothing', async () => {
        open();
        const real = await import('../lib/input/modes/line-input-mode');
        let release!: (m: typeof real) => void;
        reader.loaders.line = () => new Promise<typeof real>((resolve) => (release = resolve));
        const result = reader.readLine('Name: ');
        host.onAbort.next();
        release(real);
        expect(await result).toBeNull();
        expect(host.written).toEqual([]);
        expect(host.stack.length).toBe(0);
    });

    for (const name of ['line', 'password', 'confirm'] as const) {
        it(`${name} is loaded once for two prompts`, async () => {
            open();
            const first = await reader.loaders[name]();
            const second = await reader.loaders[name]();
            expect(second).toBe(first);
        });
    }
});
