import { ICliCommandProcessor } from '@qodalis/cli-core';
import { CliEngine } from '../lib/engine/cli-engine';
import { overlayChunks } from '../lib/input/command-line-mode';

const pkg: ICliCommandProcessor = {
    command: 'pkg',
    description: 'Packages',
    processCommand: async () => {},
    processors: [
        {
            command: 'add',
            description: 'Add a package',
            processCommand: async () => {},
        },
    ],
};

const waiter: ICliCommandProcessor = {
    command: 'wait-for-ctrl-c',
    description: 'Waits',
    processCommand: async (_c, context) => {
        await new Promise<void>((resolve) => {
            const sub = context.onAbort.subscribe(() => {
                sub.unsubscribe();
                resolve();
            });
        });
    },
};

const until = async (condition: () => boolean, what: string) => {
    const deadline = Date.now() + 3000;
    while (!condition()) {
        if (Date.now() > deadline) throw new Error(`Timed out: ${what}`);
        await new Promise((r) => setTimeout(r, 10));
    }
};
const pause = () => new Promise((r) => setTimeout(r, 60));

describe('history search and command palette keys', () => {
    const realChunks = overlayChunks.suggestions;
    let container: HTMLElement;
    let engine: CliEngine | undefined;
    let textarea: HTMLTextAreaElement;

    const context = () => engine!.getContext();
    const dialog = () =>
        container.querySelector('[role=dialog]') as HTMLElement | null;
    const rows = () =>
        Array.from(container.querySelectorAll('[role=option]')).map(
            (r) => r.firstElementChild!.textContent,
        );
    const press = (
        code: string,
        init: KeyboardEventInit = {},
        target: EventTarget = textarea,
    ) => {
        const event = new KeyboardEvent('keydown', {
            code,
            key: code.replace('Key', '').toLowerCase(),
            bubbles: true,
            cancelable: true,
            ...init,
        });
        target.dispatchEvent(event);
        return event;
    };
    const filter = (text: string) => {
        const input = dialog()!.querySelector('input')!;
        input.value = text;
        input.dispatchEvent(new Event('input', { bubbles: true }));
    };
    const pickerKey = (key: string) =>
        dialog()!
            .querySelector('input')!
            .dispatchEvent(
                new KeyboardEvent('keydown', {
                    key,
                    bubbles: true,
                    cancelable: true,
                }),
            );

    beforeEach(async () => {
        localStorage.clear();
        container = document.createElement('div');
        container.style.cssText = 'width:800px;height:400px;position:relative';
        document.body.appendChild(container);
        engine = new CliEngine(container, { welcome: false });
        engine.registerModule({
            apiVersion: 3,
            name: 'picker-test',
            processors: [pkg, waiter],
        });
        await engine.start();
        await context().commandHistory.setHistory([
            'echo one',
            'pkg add x',
            'ls',
        ]);
        textarea = container.querySelector('textarea')!;
        engine.getTerminal().focus();
    });

    afterEach(() => {
        overlayChunks.suggestions = realChunks;
        engine?.destroy();
        engine = undefined;
        container.remove();
    });

    it('Ctrl+R opens the history, newest first; Enter puts the entry on the line without running it', async () => {
        const e = press('KeyR', { ctrlKey: true });
        expect(e.defaultPrevented).toBeTrue();
        await until(() => !!dialog(), 'the picker');
        expect(dialog()!.getAttribute('aria-label')).toBe('History');
        expect(rows()).toEqual(['ls', 'pkg add x', 'echo one']);
        filter('echo');
        expect(rows()).toEqual(['echo one']);
        pickerKey('Enter');
        expect(dialog()).toBeNull();
        expect(context().lineBuffer.text).toBe('echo one');
        expect(context().commandHistory.getHistory().length).toBe(3);
        expect(textarea.ownerDocument.activeElement).toBe(textarea);
    });

    it('Ctrl+K on an empty line opens the commands; accepting leaves the name and a space', async () => {
        const e = press('KeyK', { ctrlKey: true });
        expect(e.defaultPrevented).toBeTrue();
        await until(() => !!dialog(), 'the palette');
        expect(dialog()!.getAttribute('aria-label')).toBe('Commands');
        filter('pkg add');
        pickerKey('Enter');
        expect(context().lineBuffer.text).toBe('pkg add ');
        expect(dialog()).toBeNull();
    });

    it('Cmd+K does the same', async () => {
        const e = press('KeyK', { metaKey: true });
        expect(e.defaultPrevented).toBeTrue();
        await until(() => !!dialog(), 'the palette');
        expect(dialog()!.getAttribute('aria-label')).toBe('Commands');
    });

    it('Ctrl+K with text still deletes to the end and opens nothing', async () => {
        context().lineBuffer.setText('echo hello');
        context().lineBuffer.cursorPosition = 4;
        const e = press('KeyK', { ctrlKey: true });
        // the browser default was stopped before 3.7 too
        expect(e.defaultPrevented).toBeTrue();
        engine!.getTerminal().input('\u000b', true);
        await pause();
        expect(context().lineBuffer.text).toBe('echo');
        expect(dialog()).toBeNull();
    });

    it('opens nothing while a command runs', async () => {
        engine!.getTerminal().input('wait-for-ctrl-c', true);
        await pause();
        engine!.getTerminal().input('\r', true);
        await until(() => context().isExecuting, 'the command');
        press('KeyR', { ctrlKey: true });
        await pause();
        expect(dialog()).toBeNull();
        context().interrupt!();
    });

    it('opens nothing while an input prompt is active', async () => {
        void context().reader.readLine('Name: ');
        await pause();
        press('KeyR', { ctrlKey: true });
        await pause();
        expect(dialog()).toBeNull();
        context().interrupt!();
    });

    it('Ctrl+R with the picker open moves to the next row', async () => {
        press('KeyR', { ctrlKey: true });
        await until(() => !!dialog(), 'the picker');
        const selected = () =>
            Array.from(container.querySelectorAll('[role=option]')).findIndex(
                (r) => r.getAttribute('aria-selected') === 'true',
            );
        expect(selected()).toBe(0);
        dialog()!
            .querySelector('input')!
            .dispatchEvent(
                new KeyboardEvent('keydown', {
                    key: 'r',
                    code: 'KeyR',
                    ctrlKey: true,
                    bubbles: true,
                    cancelable: true,
                }),
            );
        expect(selected()).toBe(1);
    });

    it('Esc closes and leaves the line as it was', async () => {
        context().lineBuffer.setText('abc');
        press('KeyR', { ctrlKey: true });
        await until(() => !!dialog(), 'the picker');
        pickerKey('Escape');
        expect(dialog()).toBeNull();
        expect(context().lineBuffer.text).toBe('abc');
    });

    it('closes when a command starts', async () => {
        press('KeyR', { ctrlKey: true });
        await until(() => !!dialog(), 'the picker');
        void engine!.execute('ls');
        await until(() => !dialog(), 'the picker to close');
    });

    it('closes and leaves nothing when the engine is destroyed', async () => {
        press('KeyR', { ctrlKey: true });
        await until(() => !!dialog(), 'the picker');
        engine!.destroy();
        engine = undefined;
        expect(document.querySelector('.qd-picker')).toBeNull();
    });

    it('does nothing, and throws nothing, when the chunk cannot load', async () => {
        overlayChunks.suggestions = () => Promise.reject(new Error('offline'));
        press('KeyR', { ctrlKey: true });
        await pause();
        expect(dialog()).toBeNull();
    });

    it('Ctrl+Shift+R and Ctrl+Shift+K open nothing (M6)', async () => {
        press('KeyR', { ctrlKey: true, shiftKey: true });
        press('KeyK', { ctrlKey: true, shiftKey: true });
        await pause();
        expect(dialog()).toBeNull();
    });

    it('Ctrl+K with text is not handled by the mode (M10)', () => {
        context().lineBuffer.setText('echo hello');
        const mode = (context() as any).modeStack[0];
        const e = new KeyboardEvent('keydown', {
            code: 'KeyK',
            ctrlKey: true,
        });
        expect(mode.handleKeyEvent(e)).toBeTrue();
    });

    it('turns newlines and tabs into one space each when an entry is accepted (M5)', async () => {
        await context().commandHistory.setHistory(['a\tb', 'echo a\necho b']);
        press('KeyR', { ctrlKey: true });
        await until(() => !!dialog(), 'the picker');
        pickerKey('Enter');
        expect(context().lineBuffer.text).toBe('echo a echo b');
        press('KeyR', { ctrlKey: true });
        await until(() => !!dialog(), 'the picker');
        pickerKey('ArrowDown');
        pickerKey('Enter');
        expect(context().lineBuffer.text).toBe('a b');
    });

    it('opens nothing while a command started from code runs (I3)', async () => {
        void engine!.execute('wait-for-ctrl-c');
        await until(() => context().isExecuting, 'the command');
        press('KeyR', { ctrlKey: true });
        press('KeyK', { ctrlKey: true });
        await pause();
        expect(dialog()).toBeNull();
        context().interrupt!();
    });

    it('opens no suggestion popover while a command started from code runs (I3)', async () => {
        void engine!.execute('wait-for-ctrl-c');
        await until(() => context().isExecuting, 'the command');
        engine!.getTerminal().input('p', true);
        await new Promise((r) => setTimeout(r, 400));
        expect(
            container.querySelector('[role=listbox][data-visible]'),
        ).toBeNull();
        context().interrupt!();
    });

    it('draws no ghost text behind the picker (M9)', async () => {
        press('KeyR', { ctrlKey: true });
        await until(() => !!dialog(), 'the picker');
        const mode = (context() as any).modeStack[0];
        expect(mode.suggest.hasSelection).toBeTrue();
        pickerKey('Escape');
        expect(mode.suggest.hasSelection).toBeFalse();
    });

    it('after the overlay chunk failed to load, Ctrl+R and Ctrl+K are left to the terminal (E8)', async () => {
        overlayChunks.suggestions = () => Promise.reject(new Error('offline'));
        const mode = (context() as any).modeStack[0];
        const key = (code: string) => mode.handleKeyEvent(new KeyboardEvent('keydown', { code, key: code.replace('Key', '').toLowerCase(), ctrlKey: true, cancelable: true }));
        // the first press has to try the chunk; it is swallowed
        expect(key('KeyR')).toBeFalse();
        await pause();
        expect(key('KeyR')).not.toBeFalse();
        expect(key('KeyK')).not.toBeFalse();
    });

    it('Ctrl+R and Ctrl+K work again once a later Tab has loaded the overlay code (X5)', async () => {
        overlayChunks.suggestions = () => Promise.reject(new Error('offline'));
        const mode = (context() as any).modeStack[0];
        const key = (code: string) => mode.handleKeyEvent(new KeyboardEvent('keydown', { code, key: code.replace('Key', '').toLowerCase(), ctrlKey: true, cancelable: true }));
        key('KeyR');
        await pause();
        expect(key('KeyR')).not.toBeFalse();
        overlayChunks.suggestions = realChunks;
        await mode.handleInput('\t');
        expect(mode.suggest).toBeDefined();
        expect(key('KeyR')).toBeFalse();
        await until(() => !!dialog(), 'the picker');
    });

    it('Ctrl+R still opens the picker after a failed load, a later load and a deactivate (X5b)', async () => {
        overlayChunks.suggestions = () => Promise.reject(new Error('offline'));
        const mode = (context() as any).modeStack[0];
        const key = (code: string) => mode.handleKeyEvent(new KeyboardEvent('keydown', { code, key: code.replace('Key', '').toLowerCase(), ctrlKey: true, cancelable: true }));
        key('KeyR');
        await pause();
        overlayChunks.suggestions = realChunks;
        await mode.handleInput('\t');
        // a question pushes a mode: this one is deactivated and its overlay is cleared
        mode.deactivate();
        expect(mode.suggest).toBeUndefined();
        expect(key('KeyR')).toBeFalse();
        await until(() => !!dialog(), 'the picker');
    });
});
