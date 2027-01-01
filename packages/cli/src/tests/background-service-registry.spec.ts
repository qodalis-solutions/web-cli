import { CliBackgroundServiceRegistry } from '../lib/services/background/cli-background-service-registry';
import { CliProcessRegistry } from '../lib/services/cli-process-registry';

describe('CliBackgroundServiceRegistry jobs', () => {
    let registry: CliBackgroundServiceRegistry;
    let processes: CliProcessRegistry;
    let events: string[];

    beforeEach(() => {
        registry = new CliBackgroundServiceRegistry({} as any, {} as any);
        processes = new CliProcessRegistry();
        registry.setProcessRegistry(processes);
        events = [];
        registry.on((e) => events.push(e.type));
    });

    const flush = () => new Promise<void>((r) => setTimeout(r, 0));

    it('marks a job done when register + start resolves', async () => {
        registry.register({
            name: 'j1',
            type: 'job',
            onStart: async () => undefined,
        } as any);
        await registry.start('j1');

        const info = registry.getStatus('j1')!;
        expect(info.status).toBe('done');
        expect(info.stoppedAt).toBeDefined();
        const proc = processes.list().find((p) => p.pid === info.pid)!;
        expect(proc.status).toBe('completed');
        expect(proc.exitCode).toBe(0);
    });

    it('marks a job failed with the error message when onStart rejects', async () => {
        registry.register({
            name: 'j2',
            type: 'job',
            onStart: async () => {
                throw new Error('boom');
            },
        } as any);
        await registry.start('j2');

        const info = registry.getStatus('j2')!;
        expect(info.status).toBe('failed');
        expect(info.error).toBe('boom');
        expect(info.stoppedAt).toBeDefined();
        const proc = processes.list().find((p) => p.pid === info.pid)!;
        expect(proc.status).toBe('failed');
    });

    it('startJob fires each lifecycle event once', async () => {
        await registry.startJob('j3', async () => undefined);
        await flush();

        expect(registry.getStatus('j3')!.status).toBe('done');
        expect(events.filter((t) => t === 'service-completed').length).toBe(1);
        expect(events.filter((t) => t === 'service-started').length).toBe(1);
    });

    it('startJob failure fires service-failed once', async () => {
        await registry.startJob('j4', async () => {
            throw new Error('nope');
        });
        await flush();

        expect(registry.getStatus('j4')!.status).toBe('failed');
        expect(registry.getStatus('j4')!.error).toBe('nope');
        expect(events.filter((t) => t === 'service-failed').length).toBe(1);
    });

    it('leaves daemons running', async () => {
        registry.register({
            name: 'd1',
            type: 'daemon',
            onStart: () => new Promise<void>(() => undefined),
        } as any);
        await registry.start('d1');
        expect(registry.getStatus('d1')!.status).toBe('running');
        await registry.stop('d1');
    });

    it('sets an end time on completed, failed and killed processes', async () => {
        registry.register({ name: 'ok', type: 'job', onStart: async () => undefined } as any);
        registry.register({ name: 'bad', type: 'job', onStart: async () => { throw new Error('x'); } } as any);
        await registry.start('ok');
        await registry.start('bad');
        const killed = processes.register('sleep', {});
        processes.kill(killed.pid);
        for (const pid of [registry.getStatus('ok')!.pid!, registry.getStatus('bad')!.pid!, killed.pid]) {
            expect(processes.list().find((p) => p.pid === pid)!.endTime).withContext(`pid ${pid}`).toBeDefined();
        }
    });

    it('leaves a worker job running until the worker says otherwise', async () => {
        const fake: any = { postMessage: () => undefined, terminate: () => undefined };
        registry.register({
            name: 'wj',
            type: 'job',
            workerCompatible: true,
            workerFactory: () => fake,
            onStart: async () => undefined,
        } as any);
        await registry.start('wj');
        expect(registry.getStatus('wj')!.status).toBe('running');
        expect(processes.list().find((p) => p.pid === registry.getStatus('wj')!.pid)!.status).toBe('running');
        // the worker reports the end
        fake.onmessage({ data: { type: 'status', status: 'done' } });
        expect(registry.getStatus('wj')!.status).toBe('done');
    });

    it('a job that is stopped and then rejects stays stopped', async () => {
        let reject!: (e: Error) => void;
        registry.register({
            name: 'slow',
            type: 'job',
            onStart: () => new Promise<void>((_, r) => (reject = r)),
        } as any);
        const started = registry.start('slow');
        await flush();
        await registry.stop('slow');
        reject(new Error('aborted'));
        await started;
        expect(registry.getStatus('slow')!.status).toBe('stopped');
        expect(registry.getStatus('slow')!.error).toBeUndefined();
    });

    it('a killed job ends stopped and its process is killed once', async () => {
        let resolve!: () => void;
        registry.register({
            name: 'k',
            type: 'job',
            onStart: () => new Promise<void>((r) => (resolve = r)),
        } as any);
        const started = registry.start('k');
        await flush();
        const pid = registry.getStatus('k')!.pid!;
        expect(processes.kill(pid)).toBeTrue();
        await flush();
        resolve();
        await started;
        expect(registry.getStatus('k')!.status).toBe('stopped');
        const proc = processes.list().find((p) => p.pid === pid)!;
        expect(proc.status).toBe('killed');
        expect(proc.exitCode).toBe(-9);
    });

    it('a late result of the first run does not complete the second run', async () => {
        const resolvers: Array<() => void> = [];
        registry.register({
            name: 'd',
            type: 'daemon',
            onStart: () => new Promise<void>((r) => resolvers.push(r)),
        } as any);
        void registry.start('d');
        await flush();
        await registry.restart('d');
        await flush();
        expect(registry.getStatus('d')!.status).toBe('running');
        // the first run ends late
        resolvers[0]();
        await flush();
        expect(registry.getStatus('d')!.status).toBe('running');
    });

    it('a job whose first run resolves late does not complete the second run', async () => {
        const resolvers: Array<() => void> = [];
        registry.register({
            name: 'j',
            type: 'job',
            onStart: () => new Promise<void>((r) => resolvers.push(r)),
        } as any);
        const first = registry.start('j');
        await flush();
        await registry.stop('j');
        const second = registry.start('j');
        await flush();
        resolvers[0]();
        await first;
        expect(registry.getStatus('j')!.status).toBe('running');
        resolvers[1]();
        await second;
        expect(registry.getStatus('j')!.status).toBe('done');
    });

    it('register replaces a service that is not running, with a fresh state', async () => {
        registry.register({ name: 'r', type: 'job', onStart: async () => { throw new Error('first'); } } as any);
        await registry.start('r');
        expect(registry.getStatus('r')!.status).toBe('failed');
        registry.register({ name: 'r', type: 'job', description: 'second', onStart: async () => undefined } as any);
        const fresh = registry.getStatus('r')!;
        expect(fresh.status).toBe('pending');
        expect(fresh.description).toBe('second');
        expect(fresh.error).toBeUndefined();
        expect(registry.list().filter((s) => s.name === 'r').length).toBe(1);
        await registry.start('r');
        expect(registry.getStatus('r')!.status).toBe('done');
    });

    it('register over a running service still throws', async () => {
        registry.register({ name: 'run', type: 'daemon', onStart: () => new Promise<void>(() => undefined) } as any);
        await registry.start('run');
        expect(() => registry.register({ name: 'run', type: 'daemon', onStart: async () => undefined } as any)).toThrowError(/already registered/);
        await registry.stop('run');
    });
});
