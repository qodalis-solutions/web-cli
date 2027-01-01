import { Terminal } from '@xterm/xterm';
import { Subject } from 'rxjs';
import { CliInputReader } from '../lib/services/cli-input-reader';
import { IInputMode, InputModeHost } from '../lib/input/input-mode';
import { CliThemeCommandProcessor } from '../lib/processors/theme/cli-theme-command-processor';

/** A host on a real xterm.js terminal with the real reader, so `theme import` reads through the real control. */
class Host implements InputModeHost {
    onAbort = new Subject<void>();
    stack: IInputMode[] = [{ handleInput: async () => undefined, handleKeyEvent: () => true }];
    terminal = new Terminal({ cols: 100, rows: 30, allowProposedApi: true });
    filePickerProvider: any = { isSupported: false, pickFiles: async () => null, pickDirectory: async () => null };
    writeToTerminal(text: string): void {
        this.terminal.write(text);
    }
    getTerminalRows(): number {
        return 30;
    }
    getTerminalCols(): number {
        return 100;
    }
    pushMode(mode: IInputMode): void {
        this.stack.push(mode);
        mode.activate?.();
    }
    popMode(): void {
        this.stack.pop();
        this.top?.activate?.();
    }
    get ready(): boolean {
        return typeof this.top?.activate === 'function';
    }
    get top(): IInputMode {
        return this.stack[this.stack.length - 1];
    }
}

async function until(test: () => boolean): Promise<void> {
    for (let i = 0; i < 400 && !test(); i++) await new Promise((r) => setTimeout(r, 5));
}

describe('theme import', () => {
    let host: Host;
    afterEach(() => host.terminal.dispose());

    const start = () => {
        host = new Host();
        const messages = { ok: [] as string[], err: [] as string[], warn: [] as string[] };
        const state: Record<string, unknown> = {};
        const context: any = {
            reader: new CliInputReader(host),
            terminal: { options: {} },
            writer: {
                writeln: () => undefined,
                writeSuccess: (t: string) => messages.ok.push(t),
                writeError: (t: string) => messages.err.push(t),
                writeWarning: (t: string) => messages.warn.push(t),
            },
            state: { updateState: (v: Record<string, unknown>) => Object.assign(state, v), persist: async () => undefined },
        };
        const importer = new CliThemeCommandProcessor().processors!.find((p) => p.command === 'import')!;
        const done = importer.processCommand!({ command: 'import', args: {}, data: {} } as any, context);
        return { done, messages, state };
    };

    it('a multi-line paste arrives whole as one answer and Ctrl+Enter imports it', async () => {
        const { done, messages, state } = start();
        await until(() => host.ready);
        const json = JSON.stringify({ background: '#101010', foreground: '#eeeeee', red: '#ff0000' }, null, 2);
        await host.top.handleInput(json); // the whole paste, newlines included
        expect(host.top.handleKeyEvent({ key: 'Enter', ctrlKey: true } as KeyboardEvent)).toBeFalse();
        await done;
        expect(messages.err).toEqual([]);
        expect(messages.ok).toEqual(['Custom theme imported and applied']);
        expect((state['customOptions'] as any).background).toBe('#101010');
        expect((state['customOptions'] as any).red).toBe('#ff0000');
    });

    it('Esc cancels with the old message and imports nothing', async () => {
        const { done, messages, state } = start();
        await until(() => host.ready);
        host.top.handleKeyEvent({ key: 'Escape', code: 'Escape' } as KeyboardEvent);
        await done;
        expect(messages.warn).toEqual(['Import cancelled - no input']);
        expect(state['customOptions']).toBeUndefined();
    });
});
