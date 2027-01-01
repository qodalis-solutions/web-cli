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

        describe('keys', () => {
            const strip = (t: string) => t.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '');
            const lastScreen = (written: string[]) => strip(written[written.length - 1]);

            async function open(options: Parameters<typeof fakeContext>[0] = {}) {
                const f = fakeContext({
                    processes: [running(7, 'sleep 60'), running(8, 'build')],
                    services: [{ name: 'ticker', type: 'daemon', status: 'stopped', executionMode: 'main-thread' }],
                    ...options,
                });
                const htop = new CliHtopCommandProcessor();
                await htop.processCommand({} as never, f.context);
                return { ...f, htop };
            }

            it('/ opens the filter, typing narrows the rows, Enter keeps it, Esc clears it', async () => {
                const { context, written, htop } = await open();
                await htop.onData('/', context);
                await htop.onData('b', context);
                await htop.onData('u', context);
                expect(lastScreen(written)).toContain('/ bu');
                expect(lastScreen(written)).not.toContain('sleep 60');
                await htop.onData('\r', context);
                expect(lastScreen(written)).toContain('filter: bu');
                await htop.onData('/', context);
                await htop.onData('\x1b', context);
                expect(lastScreen(written)).toContain('sleep 60');
                htop.onDispose(context);
            });

            it('o cycles the sort field and a toggles running only', async () => {
                const { context, written, htop } = await open();
                await htop.onData('o', context);
                expect(lastScreen(written)).toContain('o Sort: pid');
                await htop.onData('a', context);
                expect(lastScreen(written)).toContain('a Running');
                expect(lastScreen(written)).not.toContain('ticker  ');
                htop.onDispose(context);
            });

            it('shows the result of k on the details line', async () => {
                const { context, written, htop } = await open();
                await htop.onData('k', context);
                expect(lastScreen(written)).toContain('Killed 8 (build)');
                htop.onDispose(context);
            });

            it('l opens the logs of a service, q comes back', async () => {
                const { context, written, htop } = await open({ processes: [] });
                await htop.onData('l', context);
                expect(lastScreen(written)).toContain('Logs · ticker');
                expect(lastScreen(written)).toContain('No log entries');
                await htop.onData('q', context);
                expect(context.exitFullScreenMode).not.toHaveBeenCalled();
                expect(lastScreen(written)).toContain('ticker');
                expect(lastScreen(written)).not.toContain('Logs · ticker');
                htop.onDispose(context);
            });

            it('draws one line on a tiny terminal and still quits on q', async () => {
                const { context, written, htop } = await open();
                htop.onResize(18, 5, context);
                expect(lastScreen(written)).toContain('htop needs a larg');
                await htop.onData('q', context);
                expect(context.exitFullScreenMode).toHaveBeenCalled();
                htop.onDispose(context);
            });
        });
    });
});
