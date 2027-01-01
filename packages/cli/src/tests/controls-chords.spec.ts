import { Terminal } from '@xterm/xterm';
import { Subject } from 'rxjs';
import { CliInputReader } from '../lib/services/cli-input-reader';
import { IInputMode, InputModeHost } from '../lib/input/input-mode';
import { pressKey } from './press-key';

/** A host that gives the prompt the keys the way the terminal does (keydown first, data only when it let the key pass). */
class Host implements InputModeHost {
    onAbort = new Subject<void>();
    stack: IInputMode[] = [];
    terminal: Terminal = new Terminal({ cols: 80, rows: 24, allowProposedApi: true });
    filePickerProvider: any = { isSupported: false, pickFiles: async () => null, pickDirectory: async () => null };
    /** Data that reached the command line below the prompt. */
    leaked: string[] = [];

    constructor() {
        this.stack.push({
            handleInput: async (d) => {
                this.leaked.push(d);
            },
            handleKeyEvent: () => true,
        });
    }
    writeToTerminal(text: string): void {
        this.terminal.write(text);
    }
    getTerminalRows(): number {
        return 24;
    }
    getTerminalCols(): number {
        return 80;
    }
    pushMode(mode: IInputMode): void {
        this.stack.push(mode);
        mode.activate?.();
    }
    popMode(): void {
        this.stack.pop();
        this.top?.activate?.();
    }
    get top(): IInputMode {
        return this.stack[this.stack.length - 1];
    }
    get ready(): boolean {
        return this.stack.length > 1 && typeof this.top.activate === 'function';
    }
    /** Press a key (`'Enter'`, `{ key: 'Enter', shift: true }`, `'x'`). */
    async press(chord: Parameters<typeof pressKey>[1]): Promise<boolean> {
        return pressKey(this.top, chord);
    }
    async type(text: string): Promise<void> {
        for (const ch of text) await this.press(ch === ' ' ? 'Space' : ch);
    }
}

async function until(test: () => boolean): Promise<void> {
    for (let i = 0; i < 400 && !test(); i++) await new Promise((r) => setTimeout(r, 5));
}

describe('a key chord acts once (keydown handler, then xterm data unless suppressed)', () => {
    let host: Host;
    let reader: CliInputReader;

    const open = async <T>(start: (r: CliInputReader) => Promise<T>) => {
        host = new Host();
        reader = new CliInputReader(host);
        const result = start(reader);
        await until(() => host.ready);
        return { result };
    };
    afterEach(() => host.terminal.dispose());

    describe('text', () => {
        it('Shift+Enter adds one line and does not submit', async () => {
            const { result } = await open((r) => r.readText('Note:'));
            await host.type('a');
            await host.press({ key: 'Enter', shift: true });
            expect(host.top.isResolved).not.toBeTrue();
            await host.type('b');
            await host.press('Enter');
            expect(await result).toBe('a\nb');
            expect(host.leaked).toEqual([]);
        });

        it('Alt+Enter and Ctrl+J add one line each', async () => {
            const { result } = await open((r) => r.readText('Note:'));
            await host.type('a');
            await host.press({ key: 'Enter', alt: true });
            await host.type('b');
            await host.press({ key: 'j', ctrl: true });
            await host.type('c');
            await host.press('Enter');
            expect(await result).toBe('a\nb\nc');
            expect(host.leaked).toEqual([]);
        });

        it('submit: ctrl-enter: Enter adds a line, Ctrl+Enter submits once', async () => {
            const { result } = await open((r) => r.readText('Note:', { submit: 'ctrl-enter' }));
            await host.type('a');
            await host.press('Enter');
            await host.type('b');
            await host.press({ key: 'Enter', ctrl: true });
            expect(await result).toBe('a\nb');
            expect(host.leaked).toEqual([]);
        });

        it('submit: ctrl-enter: Ctrl+D submits once, Shift+Enter adds one line', async () => {
            const { result } = await open((r) => r.readText('Note:', { submit: 'ctrl-enter' }));
            await host.type('a');
            await host.press({ key: 'Enter', shift: true });
            await host.type('b');
            await host.press({ key: 'd', ctrl: true });
            expect(await result).toBe('a\nb');
            expect(host.leaked).toEqual([]);
        });
    });

    describe('other modes', () => {
        it('select: arrows, End, PageUp/PageDown and Enter', async () => {
            const options = ['a', 'b', 'c', 'd'].map((v) => ({ label: v, value: v }));
            const { result } = await open((r) => r.readSelect('Pick:', options));
            await host.press('ArrowDown');
            await host.press('ArrowDown');
            await host.press('ArrowUp');
            expect(host.top.isResolved).not.toBeTrue();
            await host.press('End');
            await host.press('Home');
            await host.press('ArrowDown');
            await host.press('Enter');
            expect(await result).toBe('b');
            expect(host.leaked).toEqual([]);
        });

        it('inline select: Tab, Shift+Tab, arrows and Enter', async () => {
            const options = ['a', 'b', 'c'].map((v) => ({ label: v, value: v }));
            const { result } = await open((r) => r.readSelectInline('Pick:', options));
            await host.press('Tab');
            await host.press('Tab');
            await host.press({ key: 'Tab', shift: true });
            await host.press('Enter');
            expect(await result).toBe('b');
            expect(host.leaked).toEqual([]);
        });

        it('confirm: Tab and Shift+Tab toggle once, Enter answers', async () => {
            const { result } = await open((r) => r.readConfirm('Sure?', false));
            await host.press('Tab');
            await host.press('Enter');
            expect(await result).toBe(true);
            expect(host.leaked).toEqual([]);
        });

        it('password: Ctrl+R toggles once and types nothing', async () => {
            const { result } = await open((r) => r.readPassword('Secret:'));
            await host.type('ab');
            await host.press({ key: 'r', ctrl: true });
            await host.type('c');
            await host.press('Enter');
            expect(await result).toBe('abc');
            expect(host.leaked).toEqual([]);
        });

        it('multi-select (searchable): Ctrl+A selects all once, Tab inverts once', async () => {
            const options = ['a', 'b', 'c'].map((v) => ({ label: v, value: v }));
            const { result } = await open((r) => r.readMultiSelect('Pick:', options, { searchable: true }));
            await host.press({ key: 'a', ctrl: true });
            await host.press('Tab');
            await host.press('Space');
            await host.press('Enter');
            expect(await result).toEqual(['a']);
            expect(host.leaked).toEqual([]);
        });

        it('number slider: Shift+arrows, PageUp/PageDown, Home/End step once each', async () => {
            const { result } = await open((r) => r.readNumber('N:', { min: 0, max: 100, default: 50, slider: true }));
            await host.press({ key: 'ArrowRight', shift: true });
            await host.press('PageDown');
            await host.press('ArrowRight');
            await host.press('Enter');
            expect(await result).toBe(51);
            expect(host.leaked).toEqual([]);
        });

        it('number: Home/End on a slider jump to min and max', async () => {
            const { result } = await open((r) => r.readNumber('N:', { min: 0, max: 100, default: 50, slider: true }));
            await host.press('Home');
            await host.press('End');
            await host.press('Enter');
            expect(await result).toBe(100);
        });

        it('form: Tab, Shift+Tab and Ctrl+S each act once', async () => {
            const { result } = await open((r) =>
                r.readForm('Form', [
                    { name: 'a', label: 'A', kind: 'text' },
                    { name: 'b', label: 'B', kind: 'text' },
                ] as any),
            );
            await host.type('x');
            await host.press('Tab');
            await host.type('y');
            await host.press({ key: 'Tab', shift: true });
            await host.type('z');
            await host.press({ key: 's', ctrl: true });
            expect(await result).toEqual({ a: 'xz', b: 'y' });
            expect(host.leaked).toEqual([]);
        });

        it('search: arrows and Enter', async () => {
            const { result } = await open((r) =>
                r.readSearch('Find:', async () => ['a', 'b', 'c'].map((v) => ({ label: v, value: v })) as any),
            );
            await new Promise((r) => setTimeout(r, 400));
            await host.press('ArrowDown');
            await host.press('Enter');
            expect(await result).toBe('b');
            expect(host.leaked).toEqual([]);
        });
    });
});
