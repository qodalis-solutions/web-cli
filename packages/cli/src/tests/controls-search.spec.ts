import { Terminal } from '@xterm/xterm';
import { Subject } from 'rxjs';
import { CliSelectOption } from '@qodalis/cli-core';
import { CliInputReader } from '../lib/services/cli-input-reader';
import { IInputMode, InputModeHost } from '../lib/input/input-mode';

/** A host on a real xterm.js terminal; `clock` is true while Jasmine's clock is installed (xterm then needs ticks to flush). */
class ScreenHost implements InputModeHost {
    onAbort = new Subject<void>();
    stack: IInputMode[] = [];
    terminal: Terminal;
    clock = false;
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
    pressed(init: { key?: string; code?: string; ctrlKey?: boolean }): boolean {
        return this.top.handleKeyEvent(init as KeyboardEvent);
    }
    async screen(): Promise<string[]> {
        let done = false;
        this.terminal.write('', () => (done = true));
        for (let i = 0; i < 200 && !done; i++) {
            if (this.clock) jasmine.clock().tick(1);
            await new Promise<void>((r) => (this.clock ? queueMicrotask(r) : setTimeout(r, 1)));
        }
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
const flush = async () => {
    for (let i = 0; i < 10; i++) await Promise.resolve();
};

const DOWN = '\x1b[B';
const opts = (...labels: string[]): CliSelectOption[] => labels.map((l) => ({ label: l, value: l.toLowerCase() }));

describe('readSearch (search select)', () => {
    let host: ScreenHost;
    let reader: CliInputReader;

    const open = async (source: any, options?: any, cols = 80, rows = 24) => {
        host = new ScreenHost(cols, rows);
        reader = new CliInputReader(host);
        const result = reader.readSearch('City:', source, options);
        await until(() => host.ready);
        jasmine.clock().install();
        host.clock = true;
        await flush();
        return { result };
    };
    /** Advance the fake clock and let the promises the source returned settle. */
    const advance = async (ms: number) => {
        jasmine.clock().tick(ms);
        await flush();
        jasmine.clock().tick(5);
        await flush();
    };
    afterEach(() => {
        host.clock = false;
        jasmine.clock().uninstall();
        host.terminal.dispose();
    });

    it('asks the source for the empty query at once, then once for fast typing after the debounce', async () => {
        const calls: string[] = [];
        const { result } = await open((q: string) => (calls.push(q), opts('Paris', 'Porto')));
        await flush();
        expect(calls).toEqual(['']);
        await host.type('por');
        await advance(100);
        expect(calls).toEqual(['']);
        await advance(60);
        expect(calls).toEqual(['', 'por']);
        host.pressed({ code: 'Escape' });
        host.pressed({ code: 'Escape' });
        expect(await result).toBeNull();
    });

    it('lists the results and Enter returns the highlighted value', async () => {
        const { result } = await open(() => opts('Paris', 'Porto', 'Prague'));
        await flush();
        await advance(0);
        const screen = await host.screen();
        expect(screen[0]).toBe('? City');
        expect(screen.some((l) => l.startsWith('  ❯ Paris'))).toBeTrue();
        expect(screen.some((l) => l.includes('Porto'))).toBeTrue();
        await host.key(DOWN);
        await host.key('\r');
        expect(await result).toBe('porto');
        expect(await host.screen()).toEqual(['✔ City  Porto']);
    });

    it('shows "Searching…" while a call is pending and "No matches" when it answers nothing', async () => {
        let answer!: (v: CliSelectOption[]) => void;
        const { result } = await open(() => new Promise<CliSelectOption[]>((r) => (answer = r)));
        await flush();
        expect((await host.screen()).some((l) => l.includes('Searching…'))).toBeTrue();
        answer([]);
        await advance(0);
        const screen = await host.screen();
        expect(screen.some((l) => l.includes('Searching…'))).toBeFalse();
        expect(screen.some((l) => l.includes('No matches'))).toBeTrue();
        host.pressed({ code: 'Escape' });
        expect(await result).toBeNull();
    });

    it('a newer query aborts the older call and its late answer is dropped', async () => {
        const pending: { query: string; signal: AbortSignal; answer: (v: CliSelectOption[]) => void }[] = [];
        const { result } = await open(
            (query: string, signal: AbortSignal) =>
                new Promise<CliSelectOption[]>((answer) => pending.push({ query, signal, answer })),
            { default: 'a' },
        );
        await flush();
        expect(pending.map((p) => p.query)).toEqual(['a']);
        await host.type('b');
        await advance(160);
        expect(pending.map((p) => p.query)).toEqual(['a', 'ab']);
        expect(pending[0].signal.aborted).toBeTrue();
        expect(pending[1].signal.aborted).toBeFalse();
        pending[1].answer(opts('Fresh'));
        await advance(0);
        pending[0].answer(opts('Stale'));
        await advance(0);
        const screen = await host.screen();
        expect(screen.some((l) => l.includes('Fresh'))).toBeTrue();
        expect(screen.some((l) => l.includes('Stale'))).toBeFalse();
        host.pressed({ code: 'Escape' });
        host.pressed({ code: 'Escape' });
        await result;
    });

    it('minChars: "Type 2 more characters" until there are enough, and no call before', async () => {
        const calls: string[] = [];
        const { result } = await open((q: string) => (calls.push(q), opts('Paris')), { minChars: 2 });
        await flush();
        expect(calls).toEqual([]);
        expect((await host.screen()).some((l) => l.includes('Type 2 more characters'))).toBeTrue();
        await host.type('p');
        expect((await host.screen()).some((l) => l.includes('Type 1 more character') && !l.includes('characters'))).toBeTrue();
        await host.type('a');
        await advance(160);
        expect(calls).toEqual(['pa']);
        expect((await host.screen()).some((l) => l.includes('Paris'))).toBeTrue();
        host.pressed({ code: 'Escape' });
        host.pressed({ code: 'Escape' });
        await result;
    });

    it('a rejected source shows its message and keeps the old results', async () => {
        let fail = false;
        const { result } = await open(() => (fail ? Promise.reject(new Error('Server is down')) : opts('Paris')));
        await advance(0);
        fail = true;
        await host.type('x');
        await advance(160);
        const screen = await host.screen();
        expect(screen.some((l) => l.includes('✕ Server is down'))).toBeTrue();
        expect(screen.some((l) => l.includes('Paris'))).toBeTrue();
        host.pressed({ code: 'Escape' });
        host.pressed({ code: 'Escape' });
        await result;
    });

    it('allowCustom returns the typed text when Enter is pressed on no match', async () => {
        const { result } = await open(() => [], { allowCustom: true });
        await host.type('Zurich');
        await advance(160);
        await host.key('\r');
        expect(await result).toBe('Zurich');
        expect(await host.screen()).toEqual(['✔ City  Zurich']);
    });

    it('without allowCustom Enter on no match does nothing', async () => {
        const { result } = await open(() => []);
        await host.type('Zurich');
        await advance(160);
        await host.key('\r');
        expect(host.prompts).toBe(1);
        host.pressed({ code: 'Escape' });
        host.pressed({ code: 'Escape' });
        expect(await result).toBeNull();
    });

    it('Esc clears the query first, then cancels', async () => {
        const calls: string[] = [];
        const { result } = await open((q: string) => (calls.push(q), opts('Paris')));
        await host.type('pa');
        await advance(160);
        expect(host.pressed({ code: 'Escape' })).toBeFalse();
        expect(host.prompts).toBe(1);
        await advance(160);
        expect(calls[calls.length - 1]).toBe('');
        expect(host.pressed({ code: 'Escape' })).toBeFalse();
        expect(await result).toBeNull();
        expect(await host.screen()).toEqual(['✕ City  cancelled']);
    });

    it('the command abort while a call is pending resolves null and aborts the signal', async () => {
        let signal!: AbortSignal;
        const { result } = await open((_q: string, s: AbortSignal) => {
            signal = s;
            return new Promise<CliSelectOption[]>(() => undefined);
        });
        await flush();
        host.onAbort.next();
        expect(await result).toBeNull();
        expect(signal.aborted).toBeTrue();
        expect(await host.screen()).toEqual(['✕ City  cancelled']);
    });

    it('pasted text is one query with control characters dropped', async () => {
        const calls: string[] = [];
        const { result } = await open((q: string) => (calls.push(q), []));
        await host.key('pa\r\nris\x07');
        await advance(160);
        expect(calls[calls.length - 1]).toBe('paris');
        host.pressed({ code: 'Escape' });
        host.pressed({ code: 'Escape' });
        await result;
    });

    it('500 results: every one is reachable with the down arrow and the range row follows', async () => {
        const { result } = await open(() => opts(...Array.from({ length: 500 }, (_, i) => `City ${i + 1}`)));
        await advance(0);
        let screen = await host.screen();
        expect(screen.some((l) => /1–\d+ of 500/.test(l))).toBeTrue();
        for (let i = 0; i < 499; i++) await host.key(DOWN);
        screen = await host.screen();
        expect(screen.some((l) => l.startsWith('  ❯ City 500'))).toBeTrue();
        expect(screen.some((l) => /–500 of 500/.test(l))).toBeTrue();
        await host.key('\r');
        expect(await result).toBe('city 500');
    });

    it('at 40x10 every row stays on one line and the list fits', async () => {
        const { result } = await open(() => opts(...Array.from({ length: 50 }, (_, i) => `A rather long city name ${i + 1}`)), undefined, 40, 10);
        await advance(0);
        const screen = await host.screen();
        expect(screen.length).toBeLessThanOrEqual(10);
        expect(screen.every((l) => l.length <= 40)).toBeTrue();
        host.pressed({ code: 'Escape' });
        await result;
    });
    it('Ctrl+C with a query clears it first, like Esc', async () => {
        const { result } = await open(() => opts('Paris'));
        await host.type('pa');
        expect(host.pressed({ code: 'KeyC', ctrlKey: true } as any)).toBeFalse();
        expect(host.prompts).toBe(1);
        expect(host.pressed({ code: 'KeyC', ctrlKey: true } as any)).toBeFalse();
        expect(await result).toBeNull();
    });

    it('a newline in a label or in the rejected message stays on one row', async () => {
        let fail = false;
        const { result } = await open(() => (fail ? Promise.reject(new Error('Request failed\n502 Bad Gateway')) : [{ label: 'Pa\nris', value: 'p', description: 'd\r\ne' }]));
        await advance(0);
        fail = true;
        await host.type('x');
        await advance(160);
        const screen = await host.screen();
        expect(screen.some((l) => l.includes('✕ Request failed 502 Bad Gateway'))).toBeTrue();
        expect(screen.some((l) => l.includes('Pa ris'))).toBeTrue();
        host.pressed({ code: 'Escape' });
        host.pressed({ code: 'Escape' });
        await result;
        expect(await host.screen()).toEqual(['✕ City  cancelled']);
    });

    it('a long query scrolls so its end stays visible', async () => {
        const { result } = await open(() => [], undefined, 40, 12);
        await host.type('a'.repeat(45) + 'END');
        const row = (await host.screen()).find((l) => l.includes('/')) ?? '';
        expect(row).toContain('END');
        expect(row.length).toBeLessThanOrEqual(39);
        host.pressed({ code: 'Escape' });
        host.pressed({ code: 'Escape' });
        await result;
    });

    it('a resize then Esc leaves one cancelled line', async () => {
        const { result } = await open(() => opts(...Array.from({ length: 30 }, (_, i) => `A fairly long city name number ${i + 1} in the list`)));
        await advance(0);
        (host as any).cols = 40;
        host.terminal.resize(40, 24);
        host.top.onResize?.(40, 24);
        host.pressed({ code: 'Escape' });
        await result;
        expect(await host.screen()).toEqual(['✕ City  cancelled']);
    });
});
