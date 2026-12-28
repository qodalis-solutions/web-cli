import { CliTestHarness, runCliFileSystemContract } from '@qodalis/cli-testing';
import { ICliFileSystem_TOKEN, getFileSystem, requireFileSystem, CliFileSystemError, isCliFileSystemError } from '@qodalis/cli-core';
import { FilesCliFileSystem, IndexedDbFileSystemService, cliFileSystemProvider } from '../lib/services';
import { IFileSystemService_TOKEN } from '../lib/interfaces';

// The same behaviour suite the in-memory file system in core runs
runCliFileSystemContract({ describe, it, expect: expect as any }, 'FilesCliFileSystem (files plugin)', () => ({
    fs: new FilesCliFileSystem(new IndexedDbFileSystemService()),
    root: '/',
}));
runCliFileSystemContract({ describe, it, expect: expect as any }, 'FilesCliFileSystem (in a directory)', () => {
    const service = new IndexedDbFileSystemService();
    service.createDirectory('/work', true);
    service.setCurrentDirectory('/work');
    return { fs: new FilesCliFileSystem(service), root: '/work' };
});

describe('the files plugin on core\'s file-system key', () => {
    it('the provider registers the adapter over the plugin\'s own service', () => {
        expect(cliFileSystemProvider['provide']).toBe(ICliFileSystem_TOKEN);
        const service = new IndexedDbFileSystemService();
        const fs = (cliFileSystemProvider as any).useFactory(service);
        expect(fs instanceof FilesCliFileSystem).toBeTrue();
        expect((cliFileSystemProvider as any).deps).toEqual([IFileSystemService_TOKEN]);
    });

    it('a command sees the files through getFileSystem, also in a run(), and writes land in the plugin\'s service', async () => {
        const harness = new CliTestHarness();
        const service = new IndexedDbFileSystemService();
        harness.registerService(IFileSystemService_TOKEN, service);
        harness.registerService(ICliFileSystem_TOKEN, new FilesCliFileSystem(service));
        harness.registerProcessor({
            command: 'save',
            description: 'writes a file',
            async processCommand(c, ctx) {
                const fs = requireFileSystem(ctx);
                await fs.writeText('/out.txt', c.args['text'] as string);
                ctx.process.output(await fs.readText('/out.txt'));
            },
        });
        const result = await harness.run({ command: 'save', options: { text: '0042' } });
        expect(result.data).toBe('0042');
        expect(service.readFile('/out.txt')).toBe('0042');
    });

    it('without the plugin getFileSystem is undefined and requireFileSystem names the plugin', async () => {
        const harness = new CliTestHarness();
        let outcome: unknown;
        harness.registerProcessor({
            command: 'probe',
            description: 'p',
            async processCommand(_c, ctx) {
                outcome = [getFileSystem(ctx), (() => { try { requireFileSystem(ctx); return undefined; } catch (e) { return (e as Error).message; } })()];
            },
        });
        await harness.run('probe');
        expect((outcome as any[])[0]).toBeUndefined();
        expect((outcome as any[])[1]).toContain('files plugin');
    });

    it('turns the service\'s errors into typed ones and refuses binary content', async () => {
        const fs = new FilesCliFileSystem(new IndexedDbFileSystemService());
        let error: unknown;
        try { await fs.readText('/nope'); } catch (e) { error = e; }
        expect(isCliFileSystemError(error, 'not_found')).toBeTrue();
        try { await fs.writeBytes('/x', new Uint8Array([0xff, 0xfe])); } catch (e) { error = e; }
        expect((error as CliFileSystemError).code).toBe('unsupported');
    });
});

describe('the module entry points register core\'s file system (I1)', () => {
    it('filesModule (what the Angular, React, Vue and vanilla hosts pass as a module) provides getFileSystem on a real engine', async () => {
        const { filesModule } = await import('../public-api');
        const { CliEngine } = await import('@qodalis/cli');
        localStorage.clear();
        const container = document.createElement('div');
        container.style.width = '800px';
        container.style.height = '400px';
        document.body.appendChild(container);
        const engine = new CliEngine(container, { welcome: false });
        engine.registerModules([filesModule]);
        try {
            await engine.start();
            const context = engine.getContext();
            const fs = getFileSystem(context);
            expect(fs).toBeDefined();
            expect(fs instanceof FilesCliFileSystem).toBeTrue();
            await fs!.writeText('/entry.txt', 'npm');
            expect(await fs!.readText('/entry.txt')).toBe('npm');
            // The plugin's own service still serves the same files
            expect(context.services.getRequired<any>(IFileSystemService_TOKEN).readFile('/entry.txt')).toBe('npm');
        } finally {
            engine.destroy();
            container.remove();
        }
    });

    it('the pkg add bundle (cli-entrypoint) registers it too', async () => {
        let booted: any;
        (window as any).__cliModuleRegistry = { register: async (m: unknown) => (booted = m) };
        try {
            await import('../cli-entrypoint');
        } finally {
            delete (window as any).__cliModuleRegistry;
        }
        expect(booted).toBeDefined();
        const harness = new CliTestHarness();
        harness.services.set(booted.services);
        const fs = getFileSystem({ services: harness.services } as any);
        expect(fs instanceof FilesCliFileSystem).toBeTrue();
    });
});
