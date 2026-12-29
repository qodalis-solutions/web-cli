import { CliModuleRegistry, ICliModule } from '@qodalis/cli-core';
import { CliPackageRestorer } from '../lib/services/cli-installed-packages-restore';

const w = window as any;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const context: any = { services: { get: () => undefined }, logger: { info: () => {}, error: () => {}, warn: () => {} } };

class TestRestorer extends CliPackageRestorer {
    queue(inject: () => Promise<void>, signal?: AbortSignal): Promise<void> {
        return this.withOwnRegistry(inject, signal);
    }
}

const restorerFor = (registry: CliModuleRegistry, packages: string[] = []) => {
    const manager: any = {
        getPackages: async () => packages.map((name) => ({ name, version: '1', url: name })),
        QODALIS_COMMAND_PREFIX: '@x/cli-',
    };
    const loader: any = { getSources: () => [], getSourceUrl: () => undefined };
    const restorer = new TestRestorer(loader, manager);
    restorer.attach({} as any, registry);
    return { restorer, loader };
};

describe('the page-wide injection queue', () => {
    let before: unknown;
    beforeEach(() => {
        before = w.__cliModuleRegistry;
    });
    afterEach(() => {
        w.__cliModuleRegistry = before;
    });

    it('never injects a queued install whose command was aborted, and runs the next one', async () => {
        const { restorer } = restorerFor(new CliModuleRegistry());
        let release!: () => void;
        const gate = new Promise<void>((r) => (release = r));
        const running = restorer.queue(() => gate);
        await wait(5);
        const aborted = new AbortController();
        const skipped = jasmine.createSpy('skipped').and.resolveTo();
        const queued = restorer.queue(skipped, aborted.signal);
        const next = jasmine.createSpy('next').and.resolveTo();
        const after = restorer.queue(next);

        aborted.abort();
        // answered at once, while the first job still runs
        await expectAsync(queued).toBeRejectedWith(jasmine.objectContaining({ name: 'AbortError' }));
        expect(next).not.toHaveBeenCalled();

        release();
        await Promise.all([running, after]);
        expect(skipped).not.toHaveBeenCalled();
        expect(next).toHaveBeenCalledTimes(1);
    });

    it('rejects a job whose signal was aborted before it was queued', async () => {
        const { restorer } = restorerFor(new CliModuleRegistry());
        const signal = AbortSignal.abort();
        const inject = jasmine.createSpy('inject').and.resolveTo();

        await expectAsync(restorer.queue(inject, signal)).toBeRejectedWith(jasmine.objectContaining({ name: 'AbortError' }));
        expect(inject).not.toHaveBeenCalled();
    });

    it('cancels the queued jobs of a disposed restorer and leaves the other engines', async () => {
        const first = restorerFor(new CliModuleRegistry()).restorer;
        const second = restorerFor(new CliModuleRegistry()).restorer;
        let release!: () => void;
        const gate = new Promise<void>((r) => (release = r));
        const running = first.queue(() => gate);
        await wait(5); // it is running now
        const cancelled = jasmine.createSpy('cancelled').and.resolveTo();
        const other = jasmine.createSpy('other').and.resolveTo();
        const queued = first.queue(cancelled);
        const ofOther = second.queue(other);

        first.dispose();
        await expectAsync(queued).toBeRejectedWith(jasmine.objectContaining({ name: 'AbortError' }));
        release();
        await Promise.all([running, ofOther]);

        expect(cancelled).not.toHaveBeenCalled();
        expect(other).toHaveBeenCalledTimes(1);
    });

    it('releases the page registry at once when the command is aborted during the settle wait', async () => {
        const registry = new CliModuleRegistry();
        registry.onModuleBoot(() => new Promise<void>(() => {})); // the registration never settles
        const other = new CliModuleRegistry();
        w.__cliModuleRegistry = other;
        const { restorer } = restorerFor(registry);
        const controller = new AbortController();

        const job = restorer.queue(async () => {
            void w.__cliModuleRegistry.register({ name: 'slow', apiVersion: 3 } as ICliModule);
        }, controller.signal);
        await wait(30);
        expect(w.__cliModuleRegistry).toBe(registry); // held for the bundle
        const abortedAt = Date.now();
        controller.abort();
        await job;

        expect(Date.now() - abortedAt).toBeLessThan(100); // not the 200 ms settle limit
        expect(w.__cliModuleRegistry).toBe(other);
    });

    it('stops restoring saved packages once the engine is destroyed', async () => {
        const { restorer, loader } = restorerFor(new CliModuleRegistry(), ['pkg-a', 'pkg-b']);
        loader.injectScriptWithFallback = jasmine.createSpy('inject').and.callFake(async () => {
            restorer.dispose(); // destroyed while the first package loads
        });

        await restorer.loadInstalled(context);

        expect(loader.injectScriptWithFallback).toHaveBeenCalledTimes(1);
    });
});
