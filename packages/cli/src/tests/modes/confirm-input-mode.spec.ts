import { InputModeHost } from '../../lib/input/input-mode';
import { ConfirmInputMode } from '../../lib/input/modes/confirm-input-mode';

class MockHost implements InputModeHost {
    written: string[] = [];
    modePushed = false;
    modePopped = false;
    terminal = { rows: 24, cols: 80, write: (s: string) => this.written.push(s) } as any;
    filePickerProvider = { isSupported: false, pickFiles: async () => null, pickDirectory: async () => null } as any;

    writeToTerminal(text: string): void { this.written.push(text); }
    getTerminalRows(): number { return 24; }
    getTerminalCols(): number { return 80; }
    pushMode(): void { this.modePushed = true; }
    popMode(): void { this.modePopped = true; }
}

describe('ConfirmInputMode', () => {
    let host: MockHost;
    let resolved: boolean | null | undefined;

    function makeMode(promptText: string, defaultValue?: boolean): ConfirmInputMode {
        resolved = undefined;
        return new ConfirmInputMode(host as any, (val) => { resolved = val; }, promptText, defaultValue);
    }

    beforeEach(() => {
        host = new MockHost();
    });

    const plain = () => host.written.join('').replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '');

    it('draws the question and both choices, the default one marked', () => {
        const mode = makeMode('Continue?', true);
        mode.activate();
        expect(plain()).toContain('? Continue?  ❯ Yes   No');
    });

    it('marks No when the default is false, and when no default is given', () => {
        makeMode('Delete?', false).activate();
        expect(plain()).toContain('? Delete?  Yes   ❯ No');
        host.written = [];
        makeMode('Delete?').activate();
        expect(plain()).toContain('? Delete?  Yes   ❯ No');
    });

    it('takes the default with Enter and echoes it', async () => {
        const mode = makeMode('Enable?', true);
        mode.activate();
        host.written = [];
        await mode.handleInput('\r');
        expect(resolved).toBe(true);
        expect(plain()).toContain('✔ Enable?  Yes');
    });

    it('answers at once on y or n, in any case', async () => {
        for (const [key, expected] of [['y', true], ['Y', true], ['n', false], ['N', false]] as const) {
            host.modePopped = false;
            const mode = makeMode('Continue?', !expected);
            mode.activate();
            await mode.handleInput(key);
            expect(resolved).toBe(expected);
            expect(host.modePopped).toBe(true);
        }
    });

    it('moves with the arrows and Tab, and Enter takes the current choice', async () => {
        const mode = makeMode('Continue?', false);
        mode.activate();
        await mode.handleInput('\x1b[D');
        await mode.handleInput('\x1b[C');
        await mode.handleInput('\t');
        await mode.handleInput('\r');
        expect(resolved).toBe(true);
    });

    it('ignores other keys', async () => {
        const mode = makeMode('Continue?', true);
        mode.activate();
        await mode.handleInput('x');
        await mode.handleInput('5');
        await mode.handleInput('\x1b[A');
        await mode.handleInput('\r');
        expect(resolved).toBe(true);
    });

    it('should abort on Ctrl+C', () => {
        const mode = makeMode('Continue?');
        mode.activate();
        const event = new KeyboardEvent('keydown', { code: 'KeyC', ctrlKey: true });
        mode.handleKeyEvent(event);
        expect(resolved).toBeNull();
        expect(host.modePopped).toBe(true);
    });
});
