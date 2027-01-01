import { Subject } from 'rxjs';
import { CliInputReader, loadMode } from '../lib/services/cli-input-reader';
import { InputModeHost, IInputMode } from '../lib/input/input-mode';
import { NoopFilePickerProvider } from '../lib/services/file-picker';

class MockHost implements InputModeHost {
    onAbort = new Subject<void>();
    written: string[] = [];
    pushedModes: IInputMode[] = [];
    terminal = {
        rows: 24,
        cols: 80,
        write: (s: string) => this.written.push(s),
    } as any;
    filePickerProvider = new NoopFilePickerProvider();

    writeToTerminal(text: string): void { this.written.push(text); }
    getTerminalRows(): number { return 24; }
    getTerminalCols(): number { return 80; }
    pushMode(mode: IInputMode): void {
        this.pushedModes.push(mode);
        mode.activate?.();
    }
    popMode(): void { this.pushedModes.pop(); }
}


/** The heavier prompts load on first use: wait until one reached the host (or a file prompt aborted at once). */
async function settle(host: MockHost, written = false): Promise<void> {
    for (let i = 0; i < 400; i++) {
        if (host.pushedModes.some((m) => m.constructor.name !== 'LoadingMode') || (written && host.written.length > 0)) return;
        await new Promise((r) => setTimeout(r, 5));
    }
}

describe('CliInputReader', () => {
    let host: MockHost;
    let reader: CliInputReader;

    beforeEach(() => {
        host = new MockHost();
        reader = new CliInputReader(host);
    });

    it('should push LineInputMode for readLine', async () => {
        reader.readLine('Name: ');
        await settle(host);
        expect(host.pushedModes.length).toBe(1);
        expect(host.written.some(s => s.includes('Name: '))).toBe(true);
    });

    it('should push PasswordInputMode for readPassword', async () => {
        reader.readPassword('Password: ');
        await settle(host);
        expect(host.pushedModes.length).toBe(1);
    });

    it('should push ConfirmInputMode for readConfirm', async () => {
        reader.readConfirm('Continue?');
        await settle(host);
        expect(host.pushedModes.length).toBe(1);
    });

    it('should reject readSelect with empty options', async () => {
        await expectAsync(reader.readSelect('Pick:', [])).toBeRejectedWithError('readSelect requires at least one option');
    });

    it('should push SelectInputMode for readSelect', async () => {
        const options = [{ label: 'A', value: 'a' }, { label: 'B', value: 'b' }];
        reader.readSelect('Pick:', options);
        await settle(host);
        expect(host.pushedModes.length).toBe(1);
    });

    it('should push SelectInputMode with onChange', async () => {
        const options = [{ label: 'A', value: 'a' }];
        const onChange = jasmine.createSpy('onChange');
        reader.readSelect('Pick:', options, { onChange });
        await settle(host);
        expect(host.pushedModes.length).toBe(1);
    });

    it('should push InlineSelectInputMode', async () => {
        const options = [{ label: 'A', value: 'a' }];
        reader.readSelectInline('Size:', options);
        await settle(host);
        expect(host.pushedModes.length).toBe(1);
    });

    it('should push MultiSelectInputMode', async () => {
        const options = [{ label: 'A', value: 'a' }];
        reader.readMultiSelect('Select:', options);
        await settle(host);
        expect(host.pushedModes.length).toBe(1);
    });

    it('should push NumberInputMode', async () => {
        reader.readNumber('Count:');
        await settle(host);
        expect(host.pushedModes.length).toBe(1);
    });

    it('should push DateInputMode', async () => {
        reader.readDate('Date:');
        await settle(host);
        expect(host.pushedModes.length).toBe(1);
    });

    it('should push FileInputMode for readFile', async () => {
        reader.readFile('Select file:');
        await settle(host, true);
        // FileInputMode is pushed, but NoopFilePickerProvider triggers
        // immediate abort (isSupported=false), which pops the mode.
        // Verify the mode was at least created and pushed.
        expect(host.pushedModes.length).toBe(0); // already popped after abort
        expect(host.written.some(s => s.includes('Select file:'))).toBe(true);
    });

    // Backward compat: old 2-arg calls still work
    it('readLine with just prompt works', async () => {
        reader.readLine('Name: ');
        await settle(host);
        expect(host.pushedModes.length).toBe(1);
    });

    it('readSelect with 2 args works', async () => {
        const options = [{ label: 'A', value: 'a' }];
        reader.readSelect('Pick:', options);
        await settle(host);
        expect(host.pushedModes.length).toBe(1);
    });

    describe('when a prompt cannot be loaded', () => {
        it('loadMode rejects with a clear message and keeps the cause', async () => {
            const offline = new Error('Failed to fetch dynamically imported module');
            const failure = await loadMode('select', () => Promise.reject(offline)).catch((e) => e);
            expect(failure.message).toBe('Could not load the select prompt. Check the connection and try again.');
            expect(failure.cause).toBe(offline);
        });

        it('a reader rejects, pushes nothing, and the next prompt works', async () => {
            const original = reader.loaders.number;
            reader.loaders.number = () => Promise.reject(new Error('offline'));
            await expectAsync(reader.readNumber('Count:')).toBeRejectedWithError(
                'Could not load the number prompt. Check the connection and try again.',
            );
            expect(host.pushedModes.length).toBe(0);

            reader.loaders.number = original;
            reader.readNumber('Count:');
            await settle(host);
            expect(host.pushedModes.length).toBe(1);
        });
    });

    describe('Ctrl+C while a prompt loads', () => {
        it('resolves null (abort wins) when the load then fails', async () => {
            let fail!: (e: Error) => void;
            reader.loaders.select = () => new Promise((_, reject) => (fail = reject));

            const result = reader.readSelect('Pick:', [{ label: 'A', value: 'a' }]);
            host.onAbort.next();
            fail(new Error('offline'));

            expect(await result).toBeNull();
            expect(host.pushedModes.length).toBe(0);
        });

        it('resolves null, pushes no mode, and keeps the stack clean', async () => {
            let release!: (m: unknown) => void;
            const held = new Promise((resolve) => (release = resolve));
            const real = await import('../lib/input/modes/select-input-mode');
            reader.loaders.select = () => held as Promise<typeof real>;

            const result = reader.readSelect('Pick:', [{ label: 'A', value: 'a' }]);
            host.onAbort.next();
            release(real);

            expect(await result).toBeNull();
            expect(host.pushedModes.length).toBe(0);

            // The next prompt is the normal one: it gets the keys
            reader.readLine('Name: ');
            await settle(host);
            expect(host.pushedModes.length).toBe(1);
        });
    });
});
