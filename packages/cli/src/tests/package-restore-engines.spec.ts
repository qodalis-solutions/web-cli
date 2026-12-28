import { CliModuleRegistry, ICliModule, setPageRegistry } from '@qodalis/cli-core';
import { CliPackageRestorer } from '../lib/services/cli-installed-packages-restore';
import { CliPackageInstaller } from '../lib/processors/system/packages/package-installer';
import { CliEngine } from '../lib/engine/cli-engine';
import { CliModuleRegistry_TOKEN } from '../lib/tokens';

const w = window as any;

describe('saved packages restored by two engines on one page', () => {
    let before: unknown;
    beforeEach(() => {
        before = w.__cliModuleRegistry;
    });
    afterEach(() => {
        w.__cliModuleRegistry = before;
    });

    it('gives each engine only its own saved package', async () => {
        const first = new CliModuleRegistry();
        const second = new CliModuleRegistry();
        // the engine that booted last owns the page global
        w.__cliModuleRegistry = second;
        const loader: any = {
            getSources: () => [],
            getSourceUrl: () => undefined,
            injectScriptWithFallback: async (path: string) => {
                await new Promise((r) => setTimeout(r, 5));
                await w.__cliModuleRegistry.register({ name: path, apiVersion: 3 } as ICliModule);
            },
        };
        const restorerFor = (registry: CliModuleRegistry, saved: string) => {
            const manager: any = { getPackages: async () => [{ name: saved, version: '1', url: saved }], QODALIS_COMMAND_PREFIX: '@x/cli-' };
            const restorer = new CliPackageRestorer(loader, manager);
            restorer.attach({} as any, registry);
            return restorer;
        };
        const context: any = { services: { get: () => undefined }, logger: { info: () => {}, error: () => {}, warn: () => {} } };

        await Promise.all([
            restorerFor(first, 'pkg-a').loadInstalled(context),
            restorerFor(second, 'pkg-b').loadInstalled(context),
        ]);

        expect(first.getAll().map((m) => m.name)).toEqual(['pkg-a']);
        expect(second.getAll().map((m) => m.name)).toEqual(['pkg-b']);
        expect(w.__cliModuleRegistry).toBe(second);
    });
});

describe('the page registry during a restore', () => {
    const w2 = window as any;
    let before: unknown;
    beforeEach(() => {
        before = w2.__cliModuleRegistry;
    });
    afterEach(() => {
        w2.__cliModuleRegistry = before;
    });

    const context: any = { services: { get: () => undefined }, logger: { info: () => {}, error: () => {}, warn: () => {} } };
    const restorerFor = (loader: any, registry: CliModuleRegistry, saved: string) => {
        const manager: any = { getPackages: async () => [{ name: saved, version: '1', url: saved }], QODALIS_COMMAND_PREFIX: '@x/cli-' };
        const restorer = new CliPackageRestorer(loader, manager);
        restorer.attach({} as any, registry);
        return restorer;
    };

    it('keeps the package with its engine when another engine boots while it loads', async () => {
        const a = new CliModuleRegistry();
        const b = new CliModuleRegistry();
        let release!: () => void;
        const gate = new Promise<void>((r) => (release = r));
        const loader: any = {
            getSources: () => [],
            getSourceUrl: () => undefined,
            injectScriptWithFallback: async (path: string) => {
                await gate; // the script is downloaded, not yet executed
                await w2.__cliModuleRegistry.register({ name: path, apiVersion: 3 } as ICliModule);
            },
        };
        const restoring = restorerFor(loader, a, 'pkg-a').loadInstalled(context);
        await new Promise((r) => setTimeout(r, 10));
        setPageRegistry(b); // engine B boots meanwhile
        release();
        await restoring;

        expect(a.getAll().map((m) => m.name)).toEqual(['pkg-a']);
        expect(b.getAll()).toEqual([]);
        expect(w2.__cliModuleRegistry).toBe(b);
    });

    it('does not let a boot handler that never settles in one engine stop another engine restoring', async () => {
        const a = new CliModuleRegistry();
        const b = new CliModuleRegistry();
        a.onModuleBoot(() => new Promise<void>(() => {}));
        const loader: any = {
            getSources: () => [],
            getSourceUrl: () => undefined,
            injectScriptWithFallback: async (path: string) => {
                void w2.__cliModuleRegistry.register({ name: path, apiVersion: 3 } as ICliModule);
            },
        };
        const first = restorerFor(loader, a, 'pkg-a').loadInstalled(context);
        const second = restorerFor(loader, b, 'pkg-b').loadInstalled(context);

        await Promise.all([first, second]);

        expect(b.getAll().map((m) => m.name)).toEqual(['pkg-b']);
        expect(a.getAll().map((m) => m.name)).toEqual(['pkg-a']);
    });
});

describe('pkg add of a module with a refused provider', () => {
    it('reports it, boots nothing of it and touches no other module', async () => {
        const container = document.createElement('div');
        container.style.width = '800px';
        container.style.height = '400px';
        document.body.appendChild(container);
        const engine = new CliEngine(container, { welcome: false });
        const cmd = (command: string) => ({ command, description: command, processCommand: async () => undefined });
        const ownerCmd = cmd('shared');
        engine.registerModules([
            { name: 'owner', apiVersion: 3, services: [{ provide: 'sealed-y', useValue: 1, sealed: true }], processors: [ownerCmd] },
        ] as any);
        try {
            await engine.start();
            const services = engine.getContext().services;
            const modules = services.getRequired<CliModuleRegistry>(CliModuleRegistry_TOKEN);
            const onDestroy = jasmine.createSpy('onDestroy');
            const intruder = {
                name: 'intruder',
                apiVersion: 3,
                services: [
                    { provide: 'before-refusal', useValue: 1 },
                    { provide: 'sealed-y', useValue: 2 },
                ],
                translations: { en: { 'intruder.key': 'x' } },
                processors: [cmd('shared'), cmd('intruder-cmd')],
                onDestroy,
            };
            const loader: any = {
                getSources: () => [],
                getScriptWithFallback: async () => ({ content: 'code', xhr: { responseURL: 'https://cdn/x.js' } }),
                injectBodyScript: async () => {
                    await w.__cliModuleRegistry.register(intruder);
                },
            };
            const installer = new CliPackageInstaller(loader, { QODALIS_COMMAND_PREFIX: '@x/cli-' } as any);
            installer.attach(engine.getRegistry(), modules);
            const context: any = { progressBar: { setText: () => {} }, logger: { info: () => {} }, services };

            await expectAsync(
                (installer as any).downloadAndInject({ name: 'intruder', version: '1' }, '', context, undefined),
            ).toBeRejectedWithError(/Module "intruder" refused.*Nothing was installed/);

            expect(modules.has('intruder')).toBeFalse();
            expect(services.has('before-refusal')).toBeFalse();
            expect(services.get('sealed-y')).toBe(1);
            expect(engine.getRegistry().findProcessor('intruder-cmd', [])).toBeUndefined();
            // the owner's command of the same name stays, and nothing was destroyed
            expect(engine.getRegistry().findProcessor('shared', [])).toBe(ownerCmd);
            expect(onDestroy).not.toHaveBeenCalled();
        } finally {
            engine.destroy();
            container.remove();
        }
    });
});
