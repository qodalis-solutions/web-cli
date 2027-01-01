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
    currentPid?: number;
}) {
    const written: string[] = [];
    const errors: string[] = [];
    const intervals: Array<{ cleared: boolean }> = [];
    const registry =
        options.registry === false
            ? undefined
            : { list: () => options.processes ?? [], kill: options.kill ?? (() => true), currentPid: options.currentPid };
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

        describe('review fixes', () => {
            const strip = (t: string) => t.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '');
            const lastScreen = (written: string[]) => strip(written[written.length - 1]);

            it('C1: htop does not list itself, and the first row is selected', async () => {
                const { context, written } = fakeContext({
                    processes: [running(1, 'htop'), running(7, 'sleep 60')],
                    currentPid: 1,
                });
                const htop = new CliHtopCommandProcessor();
                await htop.processCommand({} as never, context);
                const screen = lastScreen(written);
                expect(screen).toContain('sleep 60');
                expect(screen).toContain('1 running');
                expect(screen).not.toMatch(/\bhtop +command/);
                expect(screen).toMatch(/▌ +7 +sleep 60/);
                htop.onDispose(context);
            });

            it('C2: a completed process with a non-zero exit code is failed', async () => {
                const { context, written } = fakeContext({
                    processes: [{ ...running(7, 'pkg add x'), status: 'completed', exitCode: 1, endTime: Date.now() }],
                });
                const htop = new CliHtopCommandProcessor();
                await htop.processCommand({} as never, context);
                expect(lastScreen(written)).toContain('failed');
                expect(lastScreen(written)).toContain('exit 1');
                htop.onDispose(context);
            });

            it('C6: Ctrl+C leaves htop from the list, the filter and the logs view', async () => {
                for (const setup of [[], ['/'], ['l']]) {
                    const { context, htop } = await (async () => {
                        const f = fakeContext({
                            services: [{ name: 'ticker', type: 'daemon', status: 'running', executionMode: 'main-thread' }],
                        });
                        const h = new CliHtopCommandProcessor();
                        await h.processCommand({} as never, f.context);
                        return { context: f.context as any, htop: h };
                    })();
                    for (const key of setup) await htop.onData(key, context);
                    await htop.onData('\x03', context);
                    expect(context.exitFullScreenMode).withContext(setup.join('')).toHaveBeenCalled();
                }
            });

            it('C10: a key that does not apply says so on the details line', async () => {
                const { context, written } = fakeContext({ processes: [{ ...running(7, 'done-cmd'), status: 'completed', exitCode: 0 }] });
                const htop = new CliHtopCommandProcessor();
                await htop.processCommand({} as never, context);
                await htop.onData('k', context);
                expect(lastScreen(written)).toContain('Kill applies to a running process');
                await htop.onData('s', context);
                expect(lastScreen(written)).toContain('Start applies to a stopped service');
                await htop.onData('t', context);
                expect(lastScreen(written)).toContain('Stop and Restart apply to services');
                htop.onDispose(context);
            });

            it('C10: k on a service without a PID stops the service', async () => {
                const stop = jasmine.createSpy('stop').and.resolveTo();
                const kill = jasmine.createSpy('kill').and.returnValue(true);
                const f = fakeContext({
                    kill,
                    services: [{ name: 'ticker', type: 'daemon', status: 'running', executionMode: 'main-thread' }],
                });
                (f.context.backgroundServices as any).stop = stop;
                const htop = new CliHtopCommandProcessor();
                await htop.processCommand({} as never, f.context);
                await htop.onData('k', f.context);
                expect(stop).toHaveBeenCalledWith('ticker');
                expect(kill).not.toHaveBeenCalled();
                htop.onDispose(f.context);
            });

            it('C9: moving up inside the window does not move the window', async () => {
                const services = Array.from({ length: 40 }, (_, i) => ({ name: `svc${String(i + 1).padStart(2, '0')}`, type: 'daemon', status: 'running', executionMode: 'main-thread', pid: i + 1 }) as any);
                const { context, written, htop } = await (async () => {
                    const f = fakeContext({ services });
                    const h = new CliHtopCommandProcessor();
                    await h.processCommand({} as never, f.context);
                    return { ...f, htop: h };
                })();
                await htop.onData('G', context);
                const first = () => lastScreen(written).match(/svc\d\d/)![0];
                const top = first();
                await htop.onData('\x1b[A', context);
                await htop.onData('\x1b[A', context);
                await htop.onData('\x1b[A', context);
                expect(first()).toBe(top);
                htop.onDispose(context);
            });

            it('C12: a failing draw in the timer shows one message and does not throw', async () => {
                const f = fakeContext({ processes: [running(7, 'sleep 60')] });
                let tick: () => void = () => undefined;
                (f.context as any).createInterval = (cb: () => void) => {
                    tick = cb;
                    return { clear: () => undefined, setDelay: () => undefined };
                };
                const htop = new CliHtopCommandProcessor();
                await htop.processCommand({} as never, f.context);
                const write = f.context.terminal.write;
                let fail = true;
                (f.context.terminal as any).write = (d: string) => {
                    if (fail) throw new Error('boom');
                    write(d);
                };
                expect(() => { tick(); tick(); tick(); }).not.toThrow();
                fail = false;
                tick();
                const screen = f.written[f.written.length - 1].replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '');
                expect(screen.match(/Render failed/g)?.length).toBe(1);
                htop.onDispose(f.context);
            });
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
