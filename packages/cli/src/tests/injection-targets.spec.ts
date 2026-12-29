import {
    bootCliModule,
    CliModuleRegistry,
    currentInjection,
    dropInjectionTargets,
    ICliModule,
    setPageRegistry,
} from '@qodalis/cli-core';
import { CliPackageRestorer } from '../lib/services/cli-installed-packages-restore';
import { ScriptLoaderService } from '../lib/services/script-loader';

const w = window as any;
// A source URL always ends with a slash: here it closes an empty comment in front of the code
const DATA = 'data:text/javascript,/**/';
const context: any = { services: { get: () => undefined }, logger: { info: () => {}, error: () => {}, warn: () => {} } };
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** A loader whose only source serves the code given as the package path. */
const dataLoader = (): ScriptLoaderService => {
    const loader = new ScriptLoaderService();
    loader.getSources().forEach((name) => loader.removeSource(name));
    loader.addSource('data', DATA, 'file');
    loader.setCdnSource('data');
    return loader;
};

const restorerFor = (loader: ScriptLoaderService, registry: CliModuleRegistry, code: string) => {
    const manager: any = {
        getPackages: async () => [{ name: 'pkg', version: '1', url: DATA + encodeURIComponent(code) }],
        QODALIS_COMMAND_PREFIX: '@x/cli-',
    };
    const restorer = new CliPackageRestorer(loader, manager);
    restorer.attach({} as any, registry);
    return restorer;
};

describe('a bundle that names its injection', () => {
    let before: unknown;
    beforeEach(() => {
        before = w.__cliModuleRegistry;
        w.__spec = { bootCliModule, currentInjection };
    });
    afterEach(() => {
        w.__cliModuleRegistry = before;
        delete w.__spec;
    });

    it('lands in the engine that injected it when it registers late, although another engine booted meanwhile', async () => {
        const a = new CliModuleRegistry();
        const b = new CliModuleRegistry();
        const code = `(() => { const injection = __spec.currentInjection(); setTimeout(() => __spec.bootCliModule({ name: 'late', apiVersion: 3 }, { injection }), 500); })();`;

        await restorerFor(dataLoader(), a, code).loadInstalled(context);
        setPageRegistry(b); // engine B boots meanwhile
        await wait(700);

        expect(a.getAll().map((m) => m.name)).toEqual(['late']);
        expect(b.getAll()).toEqual([]);
    });

    it('goes to the last-booted engine when it registers late without the token', async () => {
        const a = new CliModuleRegistry();
        const b = new CliModuleRegistry();
        const code = `setTimeout(() => __spec.bootCliModule({ name: 'late', apiVersion: 3 }), 400);`;

        await restorerFor(dataLoader(), a, code).loadInstalled(context);
        setPageRegistry(b);
        await wait(600);

        expect(b.getAll().map((m) => m.name)).toEqual(['late']);
        expect(a.getAll()).toEqual([]);
    });

    it('is found by bootCliModule itself while the script runs', async () => {
        const a = new CliModuleRegistry();
        const b = new CliModuleRegistry();
        w.__cliModuleRegistry = b; // the page global is another engine's, no hold
        const code = `__spec.bootCliModule({ name: 'sync', apiVersion: 3 });`;

        await dataLoader().injectBodyScript(code, { target: a });
        await a.whenIdle();

        expect(a.getAll().map((m) => m.name)).toEqual(['sync']);
        expect(b.getAll()).toEqual([]);
    });

    it('registers nowhere when the engine that injected it is gone', async () => {
        const a = new CliModuleRegistry();
        const b = new CliModuleRegistry();
        w.__cliModuleRegistry = b;
        const code = `(() => { const injection = __spec.currentInjection(); setTimeout(() => __spec.bootCliModule({ name: 'late', apiVersion: 3 }, { injection }), 100); })();`;

        await dataLoader().injectBodyScript(code, { target: a });
        dropInjectionTargets(a); // engine A is destroyed
        await wait(250);

        expect(a.getAll()).toEqual([]);
        expect(b.getAll()).toEqual([]);
    });

    it('has no token outside a script of the engine', () => {
        expect(currentInjection()).toBeUndefined();
    });
});

describe('a script that never loads', () => {
    let before: unknown;
    beforeEach(() => {
        before = w.__cliModuleRegistry;
        w.__spec = { bootCliModule, currentInjection };
    });
    afterEach(() => {
        w.__cliModuleRegistry = before;
        delete w.__spec;
    });

    /** Scripts from `https://stalled.test/` are added to the page but never load or fail. */
    const stallScripts = (stalled: HTMLScriptElement[]) => {
        const append = document.head.appendChild.bind(document.head);
        spyOn(document.head, 'appendChild').and.callFake(((el: Node) => {
            if ((el as HTMLScriptElement).src?.startsWith('https://stalled.test/')) {
                stalled.push(el as HTMLScriptElement);
                return el;
            }
            return append(el);
        }) as any);
    };

    it('times out with a clear error and its element is removed', async () => {
        const loader = new ScriptLoaderService();
        loader.loadTimeoutMs = 30;
        const stalled: HTMLScriptElement[] = [];
        stallScripts(stalled);

        await expectAsync(loader.injectScript('https://stalled.test/x.js')).toBeRejectedWithError(
            'Timed out loading https://stalled.test/x.js after 0.03 s',
        );
        expect(stalled.length).toBe(1);
        expect(stalled[0].onload).toBeNull();
        expect(stalled[0].onerror).toBeNull();
    });

    it('tries the next source, the queue goes on, and a late run of the abandoned script registers nowhere', async () => {
        const a = new CliModuleRegistry();
        const b = new CliModuleRegistry();
        const loader = dataLoader();
        loader.addSource('stalled', 'https://stalled.test/', 'file');
        loader.setCdnSource('stalled');
        loader.loadTimeoutMs = 50;
        const stalled: HTMLScriptElement[] = [];
        stallScripts(stalled);
        const code = (name: string) => `__spec.bootCliModule({ name: '${name}', apiVersion: 3 });`;
        // The saved URL is re-resolved against the sources, the stalled one comes first
        const restorer = (registry: CliModuleRegistry, name: string) => {
            const manager: any = {
                getPackages: async () => [{ name, version: '1', url: DATA + encodeURIComponent(code(name)) }],
                QODALIS_COMMAND_PREFIX: '@x/cli-',
            };
            const r = new CliPackageRestorer(loader, manager);
            r.attach({} as any, registry);
            return r;
        };

        await Promise.all([restorer(a, 'pkg-a').loadInstalled(context), restorer(b, 'pkg-b').loadInstalled(context)]);

        expect(a.getAll().map((m) => m.name)).toEqual(['pkg-a']);
        expect(b.getAll().map((m) => m.name)).toEqual(['pkg-b']);

        // The abandoned script runs after all: its token has no target any more
        const token = stalled[0].dataset['cliInjection']!;
        w.__cliModuleRegistry = b;
        await bootCliModule({ name: 'ghost', apiVersion: 3 } as ICliModule, { injection: token });
        expect(a.has('ghost')).toBeFalse();
        expect(b.has('ghost')).toBeFalse();
    });
});
