import { CliInputReader } from '../lib/services/cli-input-reader';
import { InputModeHost, IInputMode } from '../lib/input/input-mode';
import { NoopFilePickerProvider } from '../lib/services/file-picker';

class MockHost implements InputModeHost {
    pushedModes: IInputMode[] = [];
    terminal = { rows: 24, cols: 80, write: () => {} } as any;
    filePickerProvider = new NoopFilePickerProvider();
    writeToTerminal(): void {}
    getTerminalRows(): number { return 24; }
    getTerminalCols(): number { return 80; }
    pushMode(mode: IInputMode): void { this.pushedModes.push(mode); }
    popMode(): void { this.pushedModes.pop(); }
}

/** The heavier prompts load on first use: wait until one reached the host. */
async function settle(host: { pushedModes: unknown[] }): Promise<void> {
    for (let i = 0; i < 400 && host.pushedModes.length === 0; i++) {
        await new Promise((r) => setTimeout(r, 5));
    }
}

describe('Backward Compatibility', () => {
    let host: MockHost;
    let reader: CliInputReader;

    beforeEach(() => {
        host = new MockHost();
        reader = new CliInputReader(host);
    });

    it('readLine with just prompt (no options)', async () => {
        reader.readLine('Name: ');
        await settle(host);
        expect(host.pushedModes.length).toBe(1);
    });

    it('readSelect with 2 args (no selectOptions)', async () => {
        reader.readSelect('Pick:', [{ label: 'A', value: 'a' }]);
        await settle(host);
        expect(host.pushedModes.length).toBe(1);
    });

    it('readMultiSelect with 2 args', async () => {
        reader.readMultiSelect('Select:', [{ label: 'A', value: 'a' }]);
        await settle(host);
        expect(host.pushedModes.length).toBe(1);
    });

    it('readNumber with just prompt', async () => {
        reader.readNumber('Count:');
        await settle(host);
        expect(host.pushedModes.length).toBe(1);
    });

    it('readConfirm with just prompt', async () => {
        reader.readConfirm('Continue?');
        await settle(host);
        expect(host.pushedModes.length).toBe(1);
    });
});
