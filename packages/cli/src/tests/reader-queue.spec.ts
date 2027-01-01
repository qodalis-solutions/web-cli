import { Terminal } from '@xterm/xterm';
import { Subject } from 'rxjs';
import { CliInputReader } from '../lib/services/cli-input-reader';
import { IInputMode, InputModeHost } from '../lib/input/input-mode';

/** A host on a real xterm.js terminal, so the specs read what is on the screen. */
class ScreenHost implements InputModeHost {
    onAbort = new Subject<void>();
    stack: IInputMode[] = [];
    commandLine: string[] = [];
    terminal: Terminal;
    filePickerProvider: any = { isSupported: false, pickFiles: async () => null, pickDirectory: async () => null };

    constructor(private cols = 80, private rows = 24) {
        this.terminal = new Terminal({ cols, rows, allowProposedApi: true });
        this.stack.push({ handleInput: async (d: string) => void this.commandLine.push(d), handleKeyEvent: () => true });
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
    pushed: string[] = [];
    pushMode(mode: IInputMode): void {
        this.pushed.push(mode.constructor.name);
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

describe('the reader opens one prompt at a time', () => {
    let host: ScreenHost;
    let reader: CliInputReader;
    beforeEach(() => {
        host = new ScreenHost();
        reader = new CliInputReader(host);
    });
    afterEach(() => host.terminal.dispose());

    /** The chunk of a prompt arrives after `ms`. */
    const slow = (name: 'line' | 'confirm', ms = 40) => {
        const real = reader.loaders[name] as () => Promise<any>;
        (reader.loaders as any)[name] = () => new Promise((resolve) => setTimeout(() => resolve(real()), ms));
    };
    const settle = async () => {
        await until(() => host.ready);
    };

    it('two prompts started without awaiting are answered in turn and the stack ends empty', async () => {
        const a = reader.readLine('A: ');
        const b = reader.readConfirm('B? ');
        await settle();
        expect(host.stack.length).toBe(2);
        await host.type('x');
        await host.key('\r');
        expect(await a).toBe('x');
        await until(() => host.stack.length === 2 && host.ready);
        await host.key('y');
        expect(await b).toBeTrue();
        expect(host.stack.length).toBe(1);
    });

    it('the command abort resolves the open prompt and every queued one with null', async () => {
        const a = reader.readLine('A: ');
        const b = reader.readLine('B: ');
        const c = reader.readConfirm('C? ');
        await settle();
        host.onAbort.next();
        expect(await Promise.all([a, b, c])).toEqual([null, null, null]);
        expect(host.stack.length).toBe(1);
        expect(host.onAbort.observed).toBeFalse();
    });

    it('keys typed while the first prompt loads that belong to the next one reach it', async () => {
        slow('line');
        const first = reader.readLine('A: ');
        const second = reader.readLine('B: ');
        await until(() => host.top.constructor.name === 'LoadingMode');
        await host.type('ab');
        await host.key('\r');
        await host.type('cd');
        await host.key('\r');
        expect(await first).toBe('ab');
        expect(await second).toBe('cd');
        expect(host.stack.length).toBe(1);
    });

    it('typed-ahead keys are dropped when the command aborts', async () => {
        slow('line');
        const first = reader.readLine('A: ');
        await until(() => host.top.constructor.name === 'LoadingMode');
        await host.type('ab');
        await host.key('\r');
        await host.type('cd');
        expect(await first).toBe('ab');
        host.onAbort.next();
        const next = reader.readLine('B: ');
        await settle();
        await host.key('\r');
        expect(await next).toBe('');
    });

    it('no placeholder is pushed when the chunk is already loaded', async () => {
        const first = reader.readLine('A: ');
        await settle();
        await host.key('\r');
        await first;
        host.pushed.length = 0;
        const second = reader.readLine('B: ');
        await settle();
        expect(host.pushed).toEqual(['LineInputMode']);
        await host.key('\r');
        await second;
    });

    it('a mode that resolves inside activate leaves no abort subscription behind', async () => {
        host.filePickerProvider = { isSupported: false, pickFiles: async () => null, pickDirectory: async () => null };
        expect(await reader.readFile('File: ')).toBeNull();
        expect(host.onAbort.observed).toBeFalse();
        host.onAbort.next();
    });
    it('keys typed while the steps code loads reach the first step (a password), not the command line', async () => {
        const real = reader.loaders.steps;
        let loading = false;
        reader.loaders.steps = () => {
            loading = true;
            return new Promise((resolve) => setTimeout(() => resolve(real()), 60));
        };
        const result = reader.readSteps([
            { name: 'pw', title: 'Password', ask: (r: any) => r.readPassword('Password: ') },
        ]);
        await until(() => loading);
        await host.type('secret');
        await host.key('\r');
        expect(await result).toEqual({ pw: 'secret' });
        expect(host.commandLine).toEqual([]);
        expect(host.stack.length).toBe(1);
    });

    it('Esc or the abort while the steps code loads resolves null and asks nothing', async () => {
        const real = reader.loaders.steps;
        reader.loaders.steps = () => new Promise((resolve) => setTimeout(() => resolve(real()), 40));
        const asked: string[] = [];
        const steps = [{ name: 'a', title: 'A', ask: async () => (asked.push('a'), 'x') }];
        let loading = false;
        reader.loaders.steps = () => {
            loading = true;
            return new Promise((resolve) => setTimeout(() => resolve(real()), 60));
        };
        const first = reader.readSteps(steps);
        await until(() => loading);
        host.pressed({ code: 'Escape' } as any);
        expect(await first).toBeNull();
        loading = false;
        await new Promise((r) => setTimeout(r, 80));
        const second = reader.readSteps(steps);
        await until(() => loading);
        host.onAbort.next();
        expect(await second).toBeNull();
        expect(asked).toEqual([]);
        expect(host.stack.length).toBe(1);
    });
});
