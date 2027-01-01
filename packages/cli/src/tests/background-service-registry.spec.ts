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
});
