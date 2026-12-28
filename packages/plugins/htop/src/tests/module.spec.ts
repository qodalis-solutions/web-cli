import {
    ICliBackgroundServiceInfo,
    ICliExecutionContext,
    ICliProcessEntry,
    ICliProcessRegistry_TOKEN,
    isLazyCommand,
} from '@qodalis/cli-core';
import { CliTestHarness } from '@qodalis/cli-testing';
import { htopModule } from '../lib/module';
import { CliHtopCommandProcessor } from '../lib/processors';

/** A context for a full-screen command: records what is written to the terminal and the full-screen calls. */
function fakeContext(options: {
    processes?: ICliProcessEntry[];
    services?: ICliBackgroundServiceInfo[];
    registry?: boolean;
    kill?: (pid: number) => boolean;
}) {
    const written: string[] = [];
    const errors: string[] = [];
    const intervals: Array<{ cleared: boolean }> = [];
    const registry =
        options.registry === false
            ? undefined
            : { list: () => options.processes ?? [], kill: options.kill ?? (() => true) };
    const context = {
        terminal: { cols: 100, rows: 30, write: (d: string) => written.push(d) },
        services: { get: (t: string) => (t === ICliProcessRegistry_TOKEN ? registry : undefined) },
        writer: { writeError: (m: string) => errors.push(m) },
        backgroundServices: { list: () => options.services ?? [], getLogs: () => [] },
        enterFullScreenMode: jasmine.createSpy('enterFullScreenMode'),
        exitFullScreenMode: jasmine.createSpy('exitFullScreenMode'),
        createInterval: () => {
            const handle = { cleared: false, clear: () => (handle.cleared = true), setDelay: () => undefined };
            intervals.push(handle);
            return handle;
        },
    } as unknown as ICliExecutionContext & { enterFullScreenMode: jasmine.Spy; exitFullScreenMode: jasmine.Spy };
    return { context, written, errors, intervals };
}

const running = (pid: number, name: string): ICliProcessEntry => ({
    pid,
    name,
    type: 'command',
    command: name,
    startTime: Date.now(),
    status: 'running',
});

describe('htopModule', () => {
    let harness: CliTestHarness;

    beforeEach(() => {
        harness = new CliTestHarness();
        harness.registerProcessors(htopModule.processors ?? []);
    });

    it('is named after the package', () => {
        expect(htopModule.name).toBe('@qodalis/cli-htop');
    });

    it('offers exactly the htop command', () => {
        expect((htopModule.processors ?? []).map((p) => p.command)).toEqual(['htop']);
    });

    it('registers the command as a stub that loads on first use', () => {
        for (const processor of htopModule.processors ?? []) {
            expect(isLazyCommand(processor)).withContext(processor.command).toBeTrue();
        }
    });

    it('replaces the stub with the real command after the first use', async () => {
        const stub = harness.registry.findProcessor('htop', [])!;
        const real = await harness.registry.resolveProcessor(stub);
        expect(real).toBeInstanceOf(CliHtopCommandProcessor);
        expect(isLazyCommand(harness.registry.findProcessor('htop', [])!)).toBeFalse();
    });

    it('declares well-formed keys', () => {
        const keys = new CliHtopCommandProcessor().controls?.keys ?? [];
        expect(keys.length).toBeGreaterThan(0);
        for (const key of keys) {
            expect(key.label).toBeTruthy();
            expect(key.data).toBeTruthy();
        }
        expect(new Set(keys.map((k) => k.label)).size).toBe(keys.length);
    });

    describe('running', () => {
        it('shows the processes of the registry in full-screen mode', async () => {
            const { context, written } = fakeContext({ processes: [running(7, 'sleep 60')] });
            const htop = new CliHtopCommandProcessor();
            await htop.processCommand({} as never, context);
            expect(context.enterFullScreenMode).toHaveBeenCalledWith(htop);
            expect(written.join('')).toContain('sleep 60');
            htop.onDispose(context);
        });

        it('lists the background services next to the processes', async () => {
            const { context, written } = fakeContext({
                services: [{ name: 'uptime-tracker', type: 'daemon', status: 'running', executionMode: 'main-thread' }],
            });
            const htop = new CliHtopCommandProcessor();
            await htop.processCommand({} as never, context);
            expect(written.join('')).toContain('uptime-tracker');
            htop.onDispose(context);
        });

        it('says so when the CLI has no process registry', async () => {
            const { context, errors } = fakeContext({ registry: false });
            await new CliHtopCommandProcessor().processCommand({} as never, context);
            expect(errors).toEqual(['Process registry not available']);
            expect(context.enterFullScreenMode).not.toHaveBeenCalled();
        });

        it('q leaves the full-screen mode', async () => {
            const { context } = fakeContext({});
            const htop = new CliHtopCommandProcessor();
            await htop.processCommand({} as never, context);
            await htop.onData('q', context);
            expect(context.exitFullScreenMode).toHaveBeenCalled();
            htop.onDispose(context);
        });

        it('k kills the selected running process through the registry', async () => {
            const kill = jasmine.createSpy('kill').and.returnValue(true);
            const { context } = fakeContext({ processes: [running(7, 'sleep 60')], kill });
            const htop = new CliHtopCommandProcessor();
            await htop.processCommand({} as never, context);
            await htop.onData('k', context);
            expect(kill).toHaveBeenCalledWith(7);
            htop.onDispose(context);
        });
    });
});
