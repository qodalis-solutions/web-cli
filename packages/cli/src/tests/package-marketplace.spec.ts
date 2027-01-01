import {
    API_VERSION,
    CliModuleRegistry,
    ICliModule,
    ICliExecutionContext,
    ICliCommandProcessor,
    LIBRARY_VERSION as CORE_VERSION,
    Package,
} from '@qodalis/cli-core';
import {
    applyMarketplaceOptions,
    chooseMarketplaceVersion,
    CLI_RUNTIME,
    coreRangeFits,
    MarketplaceClient,
    MarketplacePlugin,
    MarketplacePluginSummary,
    MarketplaceSession,
    MarketplaceUnreachableError,
    MarketplaceVersion,
    pickResolvedPlugin,
    sha384Integrity,
} from '../lib/processors/system/packages/marketplace';
import { CliPackageInstaller } from '../lib/processors/system/packages/package-installer';
import { ScriptLoaderService } from '../lib/services/script-loader';
import { CliPackageManagerService } from '../lib/services/cli-package-manager';
import { createFakeView, FakeViewCall } from './fixtures/fake-view';
import { CliPackagesCommandProcessor } from '../lib/processors/system/cli-packages-command-processor';

const BASE = 'https://plugins.example.com/';
const API = `${BASE}api/v1/qd/marketplace`;
/** Query string of a request that carries the running CLI's API and core versions. */
const RT = `apiVersion=3&coreVersion=${encodeURIComponent(CORE_VERSION)}`;
/** A runtime pinned for the version-choice specs. */
const RUNTIME_API_3_CORE_2_8 = { apiVersion: 3, coreVersion: '2.8.0' };

type Route = { status: number; body?: unknown } | 'hang' | 'network-error';

/**
 * Replace `window.fetch` with a fake marketplace answering `routes`
 * (`"GET /plugins?..."` -> answer); anything else is a 404.
 */
function fakeMarketplace(routes: Record<string, Route>): jasmine.Spy {
    return spyOn(window, 'fetch').and.callFake(((
        input: RequestInfo | URL,
        init?: RequestInit,
    ) => {
        const url = String(input);
        const key = `${init?.method ?? 'GET'} ${url.slice(API.length)}`;
        const route = routes[key] ?? {
            status: 404,
            body: { error: 'not found' },
        };
        if (route === 'network-error') {
            return Promise.reject(new TypeError('Failed to fetch'));
        }
        if (route === 'hang') {
            return new Promise((_, reject) => {
                init?.signal?.addEventListener('abort', () =>
                    reject(new DOMException('Aborted', 'AbortError')),
                );
            });
        }
        return Promise.resolve(
            new Response(JSON.stringify(route.body ?? {}), {
                status: route.status,
                headers: { 'Content-Type': 'application/json' },
            }),
        );
    }) as typeof fetch);
}

function version(
    v: string,
    extra: Partial<MarketplaceVersion> = {},
): MarketplaceVersion {
    return {
        version: v,
        apiVersion: 3,
        coreRange: '>=2.0.0',
        bundle: 'umd/index.global.js',
        integrity: 'sha384-none',
        size: 10,
        publishedAt: '2026-11-01T00:00:00Z',
        status: 'listed',
        ...extra,
    };
}

const row0Publisher = (rows: any[][]) => rows[0][rows[0].length - 1];

function summary(
    name: string,
    extra: Partial<MarketplacePluginSummary> = {},
): MarketplacePluginSummary {
    const shortName = name.replace(/^@[^/]+\//, '').replace(/^cli-/, '');
    return {
        name,
        shortName,
        description: `${shortName} plugin`,
        category: 'tools',
        tags: [],
        publisher: { id: '@acme', name: 'acme', verified: false },
        official: name.startsWith('@qodalis/'),
        featured: false,
        downloads: { weekly: 5 },
        latest: '1.0.0',
        compatible: true,
        version: '1.0.0',
        updatedAt: '2026-11-01T00:00:00Z',
        ...extra,
    };
}

function plugin(
    name: string,
    versions: MarketplaceVersion[],
    extra: Partial<MarketplacePlugin> = {},
): MarketplacePlugin {
    return {
        ...summary(name),
        status: 'listed',
        screenshots: [],
        serverPackages: [],
        readme: '',
        versions,
        createdAt: '2026-11-01T00:00:00Z',
        ...extra,
    };
}

/** A context whose writer records every line as plain text. */
function fakeContext(cols = 120): {
    context: ICliExecutionContext;
    lines: string[];
    errors: string[];
    warnings: string[];
    exit: jasmine.Spy;
    views: FakeViewCall[];
} {
    const exit = jasmine.createSpy('exit');
    const lines: string[] = [];
    const errors: string[] = [];
    const warnings: string[] = [];
    const views: FakeViewCall[] = [];
    const writer = {
        writeln: (text = '') => lines.push(text),
        write: (text: string) => lines.push(text),
        writeInfo: (text: string) => lines.push(text),
        writeSuccess: (text: string) => lines.push(text),
        writeWarning: (text: string) => {
            warnings.push(text);
            lines.push(text);
        },
        writeError: (text: string) => {
            errors.push(text);
            lines.push(text);
        },
        wrapInColor: (text: string) => text,
    };
    const context = {
        writer,
        view: createFakeView((line) => lines.push(line), views),
        terminal: { cols },
        translator: {
            t: (_key: string, fallback: string, params?: any) =>
                params
                    ? fallback.replace(/\{(\w+)\}/g, (_, k) => params[k])
                    : fallback,
        },
        notifier: { info: () => {} },
        onAbort: { subscribe: () => ({ unsubscribe: () => {} }) },
        services: { get: () => undefined },
        process: { exit },
        progressBar: jasmine.createSpyObj('progressBar', [
            'show',
            'hide',
            'complete',
            'setText',
            'setProgress',
        ]),
        logger: jasmine.createSpyObj('logger', [
            'info',
            'warn',
            'error',
            'debug',
            'log',
        ]),
    } as unknown as ICliExecutionContext;
    return { context, lines, errors, warnings, exit, views };
}

describe('pkg marketplace', () => {
    describe('MarketplaceClient', () => {
        it('gives up after the timeout', async () => {
            fakeMarketplace({ 'GET /resolve?name=guid': 'hang' });
            const client = new MarketplaceClient(BASE, 30);

            await expectAsync(client.resolve('guid')).toBeRejectedWithError(
                MarketplaceUnreachableError,
                /no answer within/,
            );
        });

        it('sends the API version and maps a 404 plugin to null', async () => {
            const fetchSpy = fakeMarketplace({
                'GET /plugins?query=chart&apiVersion=2': {
                    status: 200,
                    body: { items: [], total: 0, page: 1, pageSize: 24 },
                },
            });
            const client = new MarketplaceClient(BASE);

            await client.search({ query: 'chart', apiVersion: 2 });
            expect(await client.plugin('@acme/cli-x', CLI_RUNTIME)).toBeNull();
            expect(String(fetchSpy.calls.mostRecent().args[0])).toBe(
                `${API}/plugins/%40acme%2Fcli-x?${RT}`,
            );
        });

        it('reports the marketplace down once per command, then skips it', async () => {
            const fetchSpy = fakeMarketplace({
                'GET /resolve?name=a': 'network-error',
            });
            const { context, warnings } = fakeContext();
            const session = new MarketplaceSession(
                new MarketplaceClient(BASE),
                false,
                context,
            );

            expect(
                await session.run((c) => c.resolve('a'), 'searching npm'),
            ).toBeUndefined();
            expect(
                await session.run((c) => c.resolve('b'), 'searching npm'),
            ).toBeUndefined();

            expect(warnings).toEqual([
                'Plugin store unreachable, searching npm',
            ]);
            expect(fetchSpy).toHaveBeenCalledTimes(1);
            expect(session.available).toBeFalse();
        });
    });

    describe('version choice', () => {
        const p = plugin('@acme/cli-x', [
            version('3.0.0', { apiVersion: 4 }),
            version('2.1.0', { status: 'flagged', note: 'leaks tokens' }),
            version('2.0.0'),
            version('1.0.0', { apiVersion: 1 }),
        ]);

        it('picks the newest listed version that fits', async () => {
            const choice = await chooseMarketplaceVersion(p, undefined, RUNTIME_API_3_CORE_2_8);
            expect(choice.ok && choice.version.version).toBe('2.0.0');
        });

        it('refuses an incompatible version with the newest working one', async () => {
            const choice = await chooseMarketplaceVersion(p, '3.0.0', RUNTIME_API_3_CORE_2_8);
            expect(choice.ok).toBeFalse();
            if (!choice.ok) {
                expect(choice.reason).toContain(
                    'needs CLI API 4 (this CLI has 3)',
                );
                expect(choice.suggestion?.version).toBe('2.0.0');
            }
        });

        it('refuses flagged and unlisted versions', async () => {
            const flagged = await chooseMarketplaceVersion(p, '2.1.0', RUNTIME_API_3_CORE_2_8);
            const missing = await chooseMarketplaceVersion(p, '0.9.0', RUNTIME_API_3_CORE_2_8);
            expect(!flagged.ok && flagged.reason).toContain('leaks tokens');
            expect(!missing.ok && missing.reason).toContain('not listed');
        });

        it('checks the core peer range: ^, ~, >=, <, x-ranges, || and prereleases', async () => {
            expect(await coreRangeFits('^2.7.0', '2.8.0')).toBeTrue();
            expect(await coreRangeFits('^2.9.0', '2.8.0')).toBeFalse();
            expect(await coreRangeFits('~2.8.1', '2.8.0')).toBeFalse();
            expect(await coreRangeFits('~2.8.0', '2.8.5')).toBeTrue();
            expect(await coreRangeFits('>=2.0.0 <3', '2.8.0')).toBeTrue();
            expect(await coreRangeFits('<2.0.0', '2.8.0')).toBeFalse();
            expect(await coreRangeFits('2.x', '2.8.0')).toBeTrue();
            expect(await coreRangeFits('1.x || ^2.8.0', '2.8.0')).toBeTrue();
            expect(await coreRangeFits('^3.0.0 || ^4.0.0', '2.8.0')).toBeFalse();
            expect(await coreRangeFits('>=2.8.0-beta.1', '2.8.0')).toBeTrue();
            expect(await coreRangeFits('^2.8.0', '2.8.0-beta.3')).toBeTrue();
            expect(await coreRangeFits(null, '2.8.0')).toBeTrue();
            expect(await coreRangeFits('*', '2.8.0')).toBeTrue();
        });

        it('refuses a version whose core range needs a newer CLI', async () => {
            const q = plugin('@acme/cli-q', [
                version('1.2.0', { coreRange: '^2.9.0' }),
                version('1.1.0', { coreRange: '^2.7.0' }),
            ]);
            const newest = await chooseMarketplaceVersion(q, undefined, RUNTIME_API_3_CORE_2_8);
            expect(newest.ok && newest.version.version).toBe('1.1.0');

            const refused = await chooseMarketplaceVersion(q, '1.2.0', RUNTIME_API_3_CORE_2_8);
            expect(refused.ok).toBeFalse();
            if (!refused.ok) {
                expect(refused.reason).toContain(
                    'needs CLI 2.9.0 or newer (this CLI has 2.8.0)',
                );
                expect(refused.suggestion?.version).toBe('1.1.0');
            }
        });

        it('resolves names: exact, single, the official one, else ambiguous', () => {
            const official = summary('@qodalis/cli-guid', { official: true });
            const acme = summary('@acme/cli-guid');
            const other = summary('@other/cli-guid');
            expect(pickResolvedPlugin('guid', [official, acme])).toBe(official);
            expect(pickResolvedPlugin('@acme/cli-guid', [official, acme])).toBe(
                acme,
            );
            expect(pickResolvedPlugin('guid', [acme])).toBe(acme);
            expect(pickResolvedPlugin('guid', [acme, other])).toBeUndefined();
        });

        it('computes SRI hashes like the indexer', async () => {
            expect(await sha384Integrity('')).toBe(
                'sha384-OLBgp1GsljhM2TJ+sbHjaiH9txEUvgdDTAzHv2P24donTt6/529l+9Ua0vFImLlb',
            );
        });
    });

    describe('options', () => {
        it('turns the built-in marketplace off or replaces it', () => {
            const off = new ScriptLoaderService();
            applyMarketplaceOptions(off, { marketplace: false });
            expect(off.getSourcesByKind('marketplace')).toEqual([]);

            const replaced = new ScriptLoaderService();
            applyMarketplaceOptions(replaced, { marketplace: BASE });
            expect(replaced.getSourcesByKind('marketplace')).toEqual([
                { name: 'marketplace', url: BASE },
            ]);

            const builtIn = new ScriptLoaderService();
            applyMarketplaceOptions(builtIn, {});
            expect(builtIn.getSourcesByKind('marketplace')).toEqual([
                { name: 'qodalis', url: 'https://plugins.qodalis.com/' },
            ]);
            // A marketplace is never a download source
            builtIn.setCdnSource('qodalis');
            expect(builtIn.getCdnSource()).toBe('unpkg');
        });
    });

    describe('installer', () => {
        const CODE = 'window.__acmeX = true;';
        let installed: Package[];
        let manager: jasmine.SpyObj<CliPackageManagerService>;
        let loader: ScriptLoaderService;
        let installer: CliPackageInstaller;
        let modules: CliModuleRegistry;
        let lastBundle: string;
        let registersModule: boolean;
        let moduleName: string | undefined;
        let bundleApiVersion: number;
        let bundleModuleName: string | undefined;

        beforeEach(() => {
            installed = [];
            registersModule = true;
            moduleName = undefined;
            bundleApiVersion = API_VERSION;
            bundleModuleName = undefined;
            manager = jasmine.createSpyObj<CliPackageManagerService>(
                'CliPackageManagerService',
                [
                    'getPackages',
                    'getPackage',
                    'hasPackage',
                    'addPackage',
                    'updatePackage',
                    'removePackage',
                ],
            );
            (manager as any).QODALIS_COMMAND_PREFIX = '@qodalis/cli-';
            manager.getPackages.and.callFake(async () => installed);
            manager.getPackage.and.callFake(async (name: string) =>
                installed.find(
                    (p) => p.name === name || p.name === `@qodalis/cli-${name}`,
                ),
            );

            loader = new ScriptLoaderService();
            applyMarketplaceOptions(loader, { marketplace: BASE });
            spyOn(loader, 'getScriptWithFallback').and.callFake(
                async (path: string) => {
                    if (path.endsWith('package.json')) {
                        throw new Error('404');
                    }
                    lastBundle = path;
                    return {
                        xhr: {
                            responseURL: `https://unpkg.com/${path}`,
                        } as XMLHttpRequest,
                        content: CODE,
                    };
                },
            );
            modules = new CliModuleRegistry();
            // A bundle registers itself through the module registry (`bootCliModule`)
            spyOn(loader, 'injectBodyScript').and.callFake(async () => {
                if (!registersModule) return;
                const name = moduleName ?? lastBundle.match(/^(@[^/]+\/[^@/]+|[^@/]+)/)![0];
                await modules.register({ name: bundleModuleName ?? name, apiVersion: bundleApiVersion } as ICliModule);
            });
            spyOn(loader, 'injectScriptWithFallback').and.resolveTo();

            installer = new CliPackageInstaller(loader, manager);
            installer.attach(
                jasmine.createSpyObj('registry', ['unregisterProcessor']),
                modules,
            );
        });

        async function listed(
            name: string,
            versions: MarketplaceVersion[],
        ): Promise<void> {
            fakeMarketplace({
                [`GET /resolve?name=${encodeURIComponent('x')}`]: {
                    status: 200,
                    body: { matches: [summary(name)] },
                },
                [`GET /plugins/${encodeURIComponent(name)}?${RT}`]: {
                    status: 200,
                    body: plugin(name, versions),
                },
            });
        }

        describe('two engines on one page', () => {
            const w = window as any;
            let other: CliModuleRegistry;
            let before: unknown;

            beforeEach(() => {
                before = w.__cliModuleRegistry;
                other = new CliModuleRegistry();
                w.__cliModuleRegistry = other;
            });
            afterEach(() => {
                w.__cliModuleRegistry = before;
            });

            it('lets the bundle register into this engine, then gives the global back', async () => {
                await listed('@acme/cli-x', [version('1.0.0', { integrity: await sha384Integrity(CODE) })]);
                let seen: unknown;
                (loader.injectBodyScript as jasmine.Spy).and.callFake(async () => {
                    seen = w.__cliModuleRegistry;
                    await (seen as CliModuleRegistry).register({ name: '@acme/cli-x', apiVersion: 3 } as ICliModule);
                });
                const { context, errors } = fakeContext();

                await installer.install('x', context);

                expect(errors).toEqual([]);
                expect(seen).toBe(modules);
                expect(modules.getModule('@acme/cli-x')).toBeDefined();
                expect(other.getModule('@acme/cli-x')).toBeUndefined();
                expect(w.__cliModuleRegistry).toBe(other);
            });

            it('gives the global back when the bundle throws', async () => {
                await listed('@acme/cli-x', [version('1.0.0', { integrity: await sha384Integrity(CODE) })]);
                let seen: unknown;
                (loader.injectBodyScript as jasmine.Spy).and.callFake(async () => {
                    seen = w.__cliModuleRegistry;
                    throw new Error('boom');
                });
                const { context } = fakeContext();

                await installer.install('x', context).catch(() => undefined);

                // pointed at this engine while the bundle ran, and given back after it threw
                expect(seen).toBe(modules);
                expect(w.__cliModuleRegistry).toBe(other);
            });

            it('runs the injections of two engines on a page one at a time, each with its own registry', async () => {
                const second = new CliModuleRegistry();
                const otherInstaller = new CliPackageInstaller(loader, manager);
                otherInstaller.attach(jasmine.createSpyObj('registry', ['unregisterProcessor']), second);
                let active = 0;
                let peak = 0;
                const seen: unknown[] = [];
                (loader.injectBodyScript as jasmine.Spy).and.callFake(async () => {
                    active++;
                    peak = Math.max(peak, active);
                    seen.push(w.__cliModuleRegistry);
                    await new Promise((r) => setTimeout(r, 10));
                    active--;
                });

                await Promise.all([(installer as any).inject('a'), (otherInstaller as any).inject('b')]);

                expect(peak).toBe(1);
                expect(seen).toEqual([modules, second]);
                // the page global is the one from before both
                expect(w.__cliModuleRegistry).toBe(other);
            });

            it('leaves a registry that another engine set meanwhile', async () => {
                const newer = new CliModuleRegistry();
                (loader.injectBodyScript as jasmine.Spy).and.callFake(async () => {
                    w.__cliModuleRegistry = newer;
                });

                await (installer as any).inject('a');

                expect(w.__cliModuleRegistry).toBe(newer);
            });
        });

        it('installs a listed version whose bundle matches the hash', async () => {
            await listed('@acme/cli-x', [
                version('1.0.0', { integrity: await sha384Integrity(CODE) }),
            ]);
            const { context, errors } = fakeContext();

            await installer.install('x', context);

            expect(errors).toEqual([]);
            expect(loader.getScriptWithFallback).toHaveBeenCalledWith(
                '@acme/cli-x@1.0.0/umd/index.global.js',
                jasmine.anything(),
            );
            expect(loader.injectBodyScript).toHaveBeenCalledWith(CODE, jasmine.anything());
            expect(manager.addPackage).toHaveBeenCalledWith(
                jasmine.objectContaining({
                    name: '@acme/cli-x',
                    version: '1.0.0',
                    integrity: await sha384Integrity(CODE),
                }),
            );
        });

        it('injects nothing when the bundle differs from the recorded hash', async () => {
            await listed('@acme/cli-x', [
                version('1.0.0', {
                    integrity: await sha384Integrity('something else'),
                }),
            ]);
            const { context, errors } = fakeContext();

            await installer.install('x', context);

            expect(errors[0]).toContain('Integrity check failed');
            expect(loader.injectBodyScript).not.toHaveBeenCalled();
            expect(manager.addPackage).not.toHaveBeenCalled();
        });

        it('a bundle that only sets a window global installs nothing: it did not register a module', async () => {
            registersModule = false;
            await listed('@acme/cli-x', [
                version('1.0.0', { integrity: await sha384Integrity(CODE) }),
            ]);
            const { context, errors } = fakeContext();

            await installer.install('x', context);

            expect(loader.injectBodyScript).toHaveBeenCalled();
            expect(errors.join('\n')).toContain('@acme/cli-x did not register a module');
            expect(manager.addPackage).not.toHaveBeenCalled();
            // nothing of the bundle stays: no module, no command
            expect(modules.getAll()).toEqual([]);
            expect((installer as any).registry.unregisterProcessor).not.toHaveBeenCalled();
        });

        it('a bundle whose module is named differently from its package installs and is saved', async () => {
            moduleName = 'acme-tools';
            await listed('@acme/cli-x', [
                version('1.0.0', { integrity: await sha384Integrity(CODE) }),
            ]);
            const { context, errors } = fakeContext();

            await installer.install('x', context);

            expect(errors).toEqual([]);
            expect(modules.getModule('acme-tools')).toBeDefined();
            expect(manager.addPackage).toHaveBeenCalledWith(
                jasmine.objectContaining({ name: '@acme/cli-x' }),
            );
        });

        it('refuses a plugin built for CLI 2: its text is the error, the exit code is 1, nothing is saved', async () => {
            bundleApiVersion = 2;
            await listed('@acme/cli-x', [
                version('1.0.0', { integrity: await sha384Integrity(CODE) }),
            ]);
            const { context, errors, exit } = fakeContext();

            await expectAsync(installer.install('x', context)).toBeResolved();

            expect(errors.join('\n')).toContain(
                'Plugin "@acme/cli-x" was built for CLI 2. Install a version for CLI 3.',
            );
            expect(exit).toHaveBeenCalledWith(1, { silent: true });
            expect(manager.addPackage).not.toHaveBeenCalled();
            expect(modules.getModule('@acme/cli-x')).toBeUndefined();
        });

        const SENTENCE =
            'Plugin "@acme/cli-x" was built for CLI 2. Install a version for CLI 3.';

        it('a listed plugin with only API 2 versions: the boot sentence, exit 1, nothing saved, no download', async () => {
            // the real store always sends a reason of its own for a plugin with no working version
            fakeMarketplace({
                [`GET /resolve?name=${encodeURIComponent('x')}`]: {
                    status: 200,
                    body: { matches: [summary('@acme/cli-x')] },
                },
                [`GET /plugins/${encodeURIComponent('@acme/cli-x')}?${RT}`]: {
                    status: 200,
                    body: plugin('@acme/cli-x', [version('1.0.0', { apiVersion: 2 })], {
                        compatible: false,
                        reason: 'built for CLI API 2 (this CLI has 3)',
                    } as Partial<MarketplacePlugin>),
                },
            });
            const { context, errors, exit } = fakeContext();

            await installer.install('x', context);

            expect(errors).toEqual([SENTENCE]);
            expect(exit).toHaveBeenCalledWith(1, { silent: true });
            expect(loader.injectBodyScript).not.toHaveBeenCalled();
            expect(manager.addPackage).not.toHaveBeenCalled();
        });

        it('a listed plugin with a 2.x and a 3.x version installs the 3.x one', async () => {
            await listed('@acme/cli-x', [
                version('2.0.0', { integrity: await sha384Integrity(CODE) }),
                version('1.0.0', { apiVersion: 2 }),
            ]);
            const { context, errors, exit } = fakeContext();

            await installer.install('x', context);

            expect(errors).toEqual([]);
            expect(exit).not.toHaveBeenCalled();
            expect(manager.addPackage).toHaveBeenCalledWith(
                jasmine.objectContaining({ name: '@acme/cli-x', version: '2.0.0' }),
            );
        });

        it('asking for a 2.x version of a listed plugin gives the sentence too', async () => {
            await listed('@acme/cli-x', [
                version('2.0.0'),
                version('1.0.0', { apiVersion: 2 }),
            ]);
            const { context, errors, exit } = fakeContext();

            await installer.install('x', context, undefined, '1.0.0');

            expect(errors.join('\n')).toContain(SENTENCE);
            expect(exit).toHaveBeenCalledWith(1, { silent: true });
            expect(manager.addPackage).not.toHaveBeenCalled();
        });

        it('a refused bundle whose module is named differently still gets the sentence, not "did not register"', async () => {
            bundleApiVersion = 2;
            bundleModuleName = 'acme-tools';
            await listed('@acme/cli-x', [
                version('1.0.0', { integrity: await sha384Integrity(CODE) }),
            ]);
            const { context, errors, exit } = fakeContext();

            await installer.install('x', context);

            expect(errors.join('\n')).toContain('Plugin "acme-tools" was built for CLI 2. Install a version for CLI 3.');
            expect(errors.join('\n')).not.toContain('did not register');
            expect(exit).toHaveBeenCalledWith(1, { silent: true });
            expect(manager.addPackage).not.toHaveBeenCalled();
        });

        it('a refusal from an earlier install does not refuse the fixed version of the package', async () => {
            await listed('@acme/cli-x', [
                version('1.0.0', { integrity: await sha384Integrity(CODE) }),
            ]);
            bundleApiVersion = 2;
            const first = fakeContext();
            await installer.install('x', first.context);
            expect(first.errors.join('\n')).toContain(SENTENCE);

            bundleApiVersion = API_VERSION;
            bundleModuleName = 'acme-tools'; // the fixed build names its module differently
            const second = fakeContext();
            await installer.install('x', second.context);

            expect(second.errors).toEqual([]);
            expect(manager.addPackage).toHaveBeenCalledTimes(1);
        });

        it('pkg update of a package that is not installed exits 1', async () => {
            const { context, errors, exit } = fakeContext();
            const result = await installer.update('@acme/cli-nope', context);
            expect(result).toBe('failed');
            expect(errors.join('\n')).toContain('is not installed');
            expect(exit).toHaveBeenCalledWith(1, { silent: true });
        });

        it('pkg remove of a package that is not installed exits 1', async () => {
            manager.hasPackage.and.resolveTo(false);
            const { context, errors, exit } = fakeContext();
            await installer.remove('@acme/cli-nope', context);
            expect(errors.join('\n')).toContain('is not installed');
            expect(exit).toHaveBeenCalledWith(1, { silent: true });
        });

        it('removing a package does not look for a window global', () => {
            (window as any)['@acme/cli-legacy'] = { processors: [{ command: 'legacy' }] };
            try {
                expect(installer.unload('@acme/cli-legacy')).toEqual([]);
                expect(
                    (installer as any).registry.unregisterProcessor,
                ).not.toHaveBeenCalled();
            } finally {
                delete (window as any)['@acme/cli-legacy'];
            }
        });

        it('refuses a version that needs a newer CLI', async () => {
            await listed('@acme/cli-x', [
                version('2.0.0', { apiVersion: 4 }),
                version('1.0.0'),
            ]);
            const { context, errors, lines } = fakeContext();

            await installer.install('x', context, undefined, '2.0.0');

            expect(errors[0]).toContain('needs CLI API 4 (this CLI has 3)');
            expect(lines.join('\n')).toContain('pkg add @acme/cli-x@1.0.0');
            expect(loader.getScriptWithFallback).not.toHaveBeenCalled();
        });

        it('lists the candidates of an ambiguous short name', async () => {
            fakeMarketplace({
                'GET /resolve?name=x': {
                    status: 200,
                    body: {
                        matches: [
                            summary('@acme/cli-x'),
                            summary('@other/cli-x'),
                        ],
                    },
                },
            });
            const { context, lines } = fakeContext();

            await installer.install('x', context);

            const output = lines.join('\n');
            expect(output).toContain('Several plugins are called x');
            expect(output).toContain('@acme/cli-x');
            expect(output).toContain('@other/cli-x');
            expect(loader.getScriptWithFallback).not.toHaveBeenCalled();
        });

        it('warns about a package the marketplace does not list', async () => {
            fakeMarketplace({
                'GET /resolve?name=x': { status: 200, body: { matches: [] } },
            });
            spyOn(installer, 'fetchInfo').and.resolveTo({
                name: '@qodalis/cli-x',
                version: '1.0.0',
                unpkg: 'umd/index.js',
            });
            const { context, warnings } = fakeContext();

            await installer.install('x', context);

            expect(warnings).toEqual([
                '@qodalis/cli-x is not listed in the plugin store and has not been reviewed',
            ]);
            expect(manager.addPackage).toHaveBeenCalledWith(
                jasmine.objectContaining({ name: '@qodalis/cli-x' }),
            );
        });

        it('says where a Console or a server plugin installs instead of installing it from npm', async () => {
            fakeMarketplace({
                'GET /resolve?name=jobs': { status: 200, body: { matches: [] } },
                'GET /resolve?name=jobs&kind=all': {
                    status: 200,
                    body: { matches: [{ name: '@qodalis/cli-dashboard-module-jobs', kind: 'dashboard' }] },
                },
                'GET /resolve?name=weather': { status: 200, body: { matches: [] } },
                'GET /resolve?name=weather&kind=all': {
                    status: 200,
                    body: { matches: [{ name: 'weather', kind: 'server' }] },
                },
            });
            const fetchInfo = spyOn(installer, 'fetchInfo');
            const { context, errors, warnings } = fakeContext();

            await installer.install('jobs', context);
            await installer.install('weather', context);

            expect(errors[0]).toBe(
                "@qodalis/cli-dashboard-module-jobs is a Console plugin, not a CLI plugin: install it from your server's Console (Plugins → Store) or on the server with: admin console install @qodalis/cli-dashboard-module-jobs",
            );
            expect(errors[1]).toBe(
                'weather is a server plugin, not a CLI plugin: install it on the server from its Console (Plugins → Store → Server plugins) or with: admin plugins install weather',
            );
            expect(warnings).toEqual([]);
            expect(fetchInfo).not.toHaveBeenCalled();
            expect(manager.addPackage).not.toHaveBeenCalled();
        });

        it('gives the same Console hint for kind console', async () => {
            fakeMarketplace({
                'GET /resolve?name=jobs': { status: 200, body: { matches: [] } },
                'GET /resolve?name=jobs&kind=all': {
                    status: 200,
                    body: { matches: [{ name: '@qodalis/console-module-jobs', kind: 'console' }] },
                },
            });
            const { context, errors } = fakeContext();

            await installer.install('jobs', context);

            expect(errors[0]).toBe(
                "@qodalis/console-module-jobs is a Console plugin, not a CLI plugin: install it from your server's Console (Plugins → Store) or on the server with: admin console install @qodalis/console-module-jobs",
            );
            expect(manager.addPackage).not.toHaveBeenCalled();
        });

        it('keeps the not-listed warning when kind=all finds only web plugins or is refused', async () => {
            fakeMarketplace({
                'GET /resolve?name=x': { status: 200, body: { matches: [] } },
                'GET /resolve?name=x&kind=all': { status: 400, body: { error: 'invalid kind' } },
            });
            spyOn(installer, 'fetchInfo').and.resolveTo({
                name: '@qodalis/cli-x',
                version: '1.0.0',
                unpkg: 'umd/index.js',
            });
            const { context, warnings, errors } = fakeContext();

            await installer.install('x', context);

            expect(errors).toEqual([]);
            expect(warnings).toEqual([
                '@qodalis/cli-x is not listed in the plugin store and has not been reviewed',
            ]);
            expect(manager.addPackage).toHaveBeenCalled();
        });

        it('falls back to npm when the marketplace is unreachable', async () => {
            fakeMarketplace({ 'GET /resolve?name=x': 'network-error' });
            spyOn(installer, 'fetchInfo').and.resolveTo({
                name: '@qodalis/cli-x',
                version: '1.0.0',
                unpkg: 'umd/index.js',
            });
            const { context, warnings } = fakeContext();

            await installer.install('x', context);

            expect(warnings).toEqual(['Plugin store unreachable, using npm']);
            expect(manager.addPackage).toHaveBeenCalled();
        });

        it('refuses unlisted packages and an unreachable marketplace with marketplaceOnly', async () => {
            installer.marketplaceOnly = true;
            fakeMarketplace({
                'GET /resolve?name=x': { status: 200, body: { matches: [] } },
                'GET /resolve?name=y': 'network-error',
            });
            const { context, errors } = fakeContext();

            await installer.install('x', context);
            await installer.install('y', context);

            expect(errors[0]).toContain('not listed in the plugin store');
            expect(errors[1]).toContain('plugin store is unreachable');
            expect(loader.getScriptWithFallback).not.toHaveBeenCalled();
            expect(manager.addPackage).not.toHaveBeenCalled();
        });

        it('checks against the newest fitting version and warns about a flagged one', async () => {
            installed = [
                {
                    name: '@acme/cli-x',
                    version: '1.0.0',
                    url: '',
                    integrity: 'sha384-a',
                },
            ];
            fakeMarketplace({
                [`GET /plugins/%40acme%2Fcli-x?${RT}`]: {
                    status: 200,
                    body: plugin('@acme/cli-x', [
                        version('3.0.0', { apiVersion: 4 }),
                        version('2.0.0', { coreRange: '^99.0.0' }),
                        version('1.1.0'),
                        version('1.0.0', {
                            status: 'flagged',
                            note: 'malware',
                        }),
                    ]),
                },
            });
            const { context } = fakeContext();
            const session = installer.marketplaceSession(context);

            const result = await installer.checkPackage(installed[0], session);

            expect(result.latest).toBe('1.1.0');
            expect(result.warning).toContain('flagged');
            expect(result.warning).toContain('malware');
        });

        it('updates to the newest fitting version with an integrity check', async () => {
            installed = [{ name: '@acme/cli-x', version: '1.0.0', url: '' }];
            fakeMarketplace({
                [`GET /plugins/%40acme%2Fcli-x?${RT}`]: {
                    status: 200,
                    body: plugin('@acme/cli-x', [
                        version('3.0.0', { apiVersion: 4 }),
                        version('2.0.0', { coreRange: '>=99.0.0' }),
                        version('1.1.0', {
                            integrity: await sha384Integrity(CODE),
                        }),
                        version('1.0.0'),
                    ]),
                },
            });
            const { context, errors } = fakeContext();

            const result = await installer.update('@acme/cli-x', context);

            expect(errors).toEqual([]);
            expect(result).toBe('updated');
            expect(manager.updatePackage).toHaveBeenCalledWith(
                jasmine.objectContaining({
                    version: '1.1.0',
                    integrity: await sha384Integrity(CODE),
                }),
            );
        });

        it('updates a package whose module is already registered (it boots again)', async () => {
            installed = [{ name: '@acme/cli-x', version: '1.0.0', url: '' }];
            fakeMarketplace({
                [`GET /plugins/%40acme%2Fcli-x?${RT}`]: {
                    status: 200,
                    body: plugin('@acme/cli-x', [
                        version('3.0.0', { apiVersion: 4 }),
                        version('2.0.0', { coreRange: '>=99.0.0' }),
                        version('1.1.0', {
                            integrity: await sha384Integrity(CODE),
                        }),
                        version('1.0.0'),
                    ]),
                },
            });
            await modules.register({ name: '@acme/cli-x', apiVersion: API_VERSION } as ICliModule);
            const first = modules.getModule('@acme/cli-x');
            const { context, errors } = fakeContext();

            const result = await installer.update('@acme/cli-x', context);

            expect(errors).toEqual([]);
            expect(result).toBe('updated');
            expect(modules.getModule('@acme/cli-x')).toBeDefined();
            expect(modules.getModule('@acme/cli-x')).not.toBe(first);
            expect(manager.updatePackage).toHaveBeenCalledWith(
                jasmine.objectContaining({
                    version: '1.1.0',
                    integrity: await sha384Integrity(CODE),
                }),
            );
        });

        it('loads saved packages with their integrity, and skips one that fails', async () => {
            installed = [
                {
                    name: '@acme/cli-x',
                    version: '1.0.0',
                    url: 'https://unpkg.com/@acme/cli-x@1.0.0/umd/index.global.js',
                    integrity: 'sha384-abc',
                },
                {
                    name: '@acme/cli-y',
                    version: '1.0.0',
                    url: 'https://unpkg.com/@acme/cli-y@1.0.0/umd/index.global.js',
                },
            ];
            (loader.injectScriptWithFallback as jasmine.Spy).and.callFake(
                async (_path: string, integrity?: string) => {
                    if (integrity) throw new Error('integrity mismatch');
                },
            );
            const { context } = fakeContext();

            await installer.loadInstalled(context);

            expect(loader.injectScriptWithFallback).toHaveBeenCalledWith(
                '@acme/cli-x@1.0.0/umd/index.global.js',
                'sha384-abc',
                jasmine.anything(),
            );
            expect(loader.injectScriptWithFallback).toHaveBeenCalledWith(
                '@acme/cli-y@1.0.0/umd/index.global.js',
                undefined,
                jasmine.anything(),
            );
            expect(context.logger.error).toHaveBeenCalledWith(
                jasmine.stringMatching(/Could not load package @acme\/cli-x/),
            );
        });
    });

    describe('script loader', () => {
        it('sets integrity and crossorigin on an injected script', async () => {
            const loader = new ScriptLoaderService();
            let script: HTMLScriptElement | undefined;
            spyOn(document.head, 'appendChild').and.callFake(
                <T extends Node>(node: T): T => {
                    script = node as unknown as HTMLScriptElement;
                    setTimeout(() => script!.onload?.(new Event('load')));
                    return node;
                },
            );

            await loader.injectScript('https://unpkg.com/x.js', 'sha384-abc');

            expect(script?.integrity).toBe('sha384-abc');
            expect(script?.crossOrigin).toBe('anonymous');
        });
    });

    describe('pkg commands', () => {
        let processor: CliPackagesCommandProcessor;

        function sub(name: string): ICliCommandProcessor {
            return processor.processors.find((p) => p.command === name)!;
        }

        beforeEach(() => {
            processor = new CliPackagesCommandProcessor();
            const loader: ScriptLoaderService = (processor as any).loader;
            applyMarketplaceOptions(loader, { marketplace: BASE });
            const manager: CliPackageManagerService = (processor as any)
                .manager;
            manager.setStore({
                get: async () => [],
                set: async () => {},
            } as any);
        });

        it('pkg add of a built-in package says so and exits 1', async () => {
            const modules = new CliModuleRegistry();
            await modules.register({ apiVersion: API_VERSION, name: '@qodalis/cli-guid', processors: [] } as ICliModule);
            modules.markBundled(['@qodalis/cli-guid']);
            (processor as any).installer.attach(
                jasmine.createSpyObj('registry', ['unregisterProcessor']),
                modules,
            );
            const { context, errors, exit } = fakeContext();
            (context as any).notifier = { info: () => {} };
            (context as any).backgroundServices = { register: () => { throw new Error('not reached'); } };

            await sub('add').processCommand({ value: 'guid' } as any, context);

            expect(errors).toEqual(['Package @qodalis/cli-guid is built in and cannot be installed with pkg']);
            expect(exit).toHaveBeenCalledWith(1, { silent: true });
        });

        it('pkg search lists plugins with version, category, verified mark and fit', async () => {
            fakeMarketplace({
                [`GET /plugins?query=chart&${RT}&pageSize=50`]: {
                    status: 200,
                    body: {
                        items: [
                            summary('@qodalis/cli-chart', {
                                version: '2.8.0',
                                publisher: {
                                    id: '@qodalis',
                                    name: 'qodalis',
                                    verified: true,
                                },
                            }),
                            summary('@acme/cli-chart3', {
                                category: 'data',
                                compatible: false,
                                version: null,
                                latest: '3.0.0',
                                reason: 'needs CLI API 4 (this CLI has 3)',
                            }),
                        ],
                        total: 2,
                        page: 1,
                        pageSize: 50,
                    },
                },
            });
            const { context, lines, views } = fakeContext(120);

            await sub('search').processCommand(
                { value: 'chart' } as any,
                context,
            );

            const output = lines.join('\n');
            expect(output).toContain('Plugins matching "chart" (2)');
            expect(views.map((v) => v.kind)).toEqual(['table']);
            const [columns, rows, options] = views[0].args as any[];
            expect(columns.map((c: any) => c.header)).toEqual(['Package', 'Version', 'Status', 'Details', 'Description', 'Publisher']);
            expect(row0Publisher(rows)).toBe('qodalis ✓');
            expect(rows[1][rows[1].length - 1]).toBe('acme');
            expect(columns[columns.length - 1]).toEqual({ header: 'Publisher', optional: true, truncate: 'end' });
            expect(options.title).toContain('Plugins matching "chart" (2)');
            const row = (name: string) => rows.find((r: any[]) => r[0].text === name);
            expect(row('chart ✓').slice(1, 4)).toEqual(['v2.8.0', { text: 'not installed', status: 'pending' }, '[tools]']);
            expect(row('@acme/cli-chart3').slice(1, 4)).toEqual([
                'v3.0.0',
                { text: 'needs CLI API 4 (this CLI has 3)', status: 'error' },
                '[data]',
            ]);
        });

        it('pkg browse lists the plugins as a table; the view fits it to a narrow terminal', async () => {
            fakeMarketplace({
                [`GET /plugins?${RT}&page=1&pageSize=100&sort=name`]: {
                    status: 200,
                    body: {
                        items: [summary('@qodalis/cli-guid')],
                        total: 1,
                        page: 1,
                        pageSize: 100,
                    },
                },
            });
            const { context, views } = fakeContext(40);

            await sub('browse').processCommand({} as any, context);

            expect(views.map((v) => v.kind)).toEqual(['table']);
            const [, rows] = views[0].args as any[];
            expect(rows[0].slice(0, 4)).toEqual([{ text: 'guid', style: 'accent' }, 'v1.0.0', { text: 'not installed', status: 'pending' }, '[tools]']);
        });

        it('pkg search falls back to npm with one line', async () => {
            fakeMarketplace({
                [`GET /plugins?query=guid&${RT}&pageSize=50`]: 'network-error',
            });
            const loader: ScriptLoaderService = (processor as any).loader;
            spyOn(loader, 'getScript').and.callFake(async (url: string) => {
                if (url.startsWith('https://registry.npmjs.org/-/v1/search')) {
                    return {
                        xhr: {} as XMLHttpRequest,
                        content: JSON.stringify({
                            objects: [
                                {
                                    package: {
                                        name: '@qodalis/cli-guid',
                                        version: '2.8.0',
                                        description: 'GUIDs',
                                    },
                                },
                                {
                                    package: {
                                        name: '@qodalis/cli-qr',
                                        version: '2.8.0',
                                        description: 'QR codes',
                                    },
                                },
                            ],
                        }),
                    };
                }
                throw new Error('404');
            });
            const { context, lines, warnings } = fakeContext();

            await sub('search').processCommand(
                { value: 'guid' } as any,
                context,
            );

            expect(warnings).toEqual([
                'Plugin store unreachable, searching npm',
            ]);
            const output = lines.join('\n');
            expect(output).toContain('Packages matching "guid" (1)');
            expect(output).not.toContain('qr');
        });

        it('pkg info shows the marketplace record', async () => {
            fakeMarketplace({
                'GET /resolve?name=x': {
                    status: 200,
                    body: { matches: [summary('@acme/cli-x')] },
                },
                [`GET /plugins/%40acme%2Fcli-x?${RT}`]: {
                    status: 200,
                    body: plugin(
                        '@acme/cli-x',
                        [version('2.0.0', { apiVersion: 4 }), version('1.0.0')],
                        {
                            repository: 'https://github.com/acme/x',
                            serverPackages: [
                                {
                                    ecosystem: 'npm',
                                    name: '@acme/server-x',
                                    install: 'npm install @acme/server-x',
                                },
                            ],
                        },
                    ),
                },
            });
            const { context, lines, views } = fakeContext();

            await sub('info').processCommand({ value: 'x' } as any, context);

            expect(views.map((v) => v.kind)).toEqual(['keyValue', 'table', 'table', 'hint']);
            const [entries, kvOptions] = views[0].args as any[];
            expect(kvOptions.title).toBe('📦 @acme/cli-x v1.0.0');
            expect(entries.map((e: any[]) => e[0])).toEqual(
                jasmine.arrayContaining(['Publisher', 'Category', 'Downloads', 'Repository', 'npm']),
            );
            const [, versionRows, versionOptions] = views[1].args as any[];
            expect(versionOptions.title).toBe('Versions (2):');
            expect(versionRows[0][0]).toBe('v2.0.0');
            expect((views[1].args[0] as any[]).at(-1)).toBe('Notes');
            expect(versionRows[0][2].status).toBe('error');
            expect(versionRows[1][2]).toEqual({ text: 'fits', status: 'success' });
            expect((views[2].args[1] as any[][])[0]).toEqual(['npm', { text: 'npm install @acme/server-x', style: 'accent' }]);

            const output = lines.join('\n');
            expect(output).toContain('@acme/cli-x v1.0.0');
            expect(output).toContain('(not verified)');
            expect(output).toContain('needs CLI API 4');
            expect(output).toContain('npm install @acme/server-x');
            expect(output).toContain('pkg add @acme/cli-x');
        });

        it('pkg ls lists the installed packages as a table', async () => {
            spyOn((processor as any).manager, 'getPackages').and.resolveTo([
                { name: '@qodalis/cli-zed', version: '1.2.0', url: '' },
                { name: '@qodalis/cli-alpha', version: '0.9.0', url: '' },
            ]);
            const { context, views, lines } = fakeContext();

            await sub('ls').processCommand({} as any, context);

            expect(views.map((v) => v.kind)).toEqual(['table']);
            const [columns, rows, options] = views[0].args as any[];
            expect(columns.map((c: any) => c.header)).toEqual(['Package', 'Version']);
            expect(rows.map((r: any[]) => [r[0].text, r[1]])).toEqual([['alpha', '0.9.0'], ['zed', '1.2.0']]);
            expect(options.title).toContain('Installed with pkg (2)');
            expect(lines.join('\n')).toContain('zed\t1.2.0');
        });

        it('pkg check lists the updates as Package, Installed, Latest and the rest as up to date', async () => {
            const a = { name: '@qodalis/cli-alpha', version: '1.0.0', url: '' };
            const b = { name: '@qodalis/cli-beta', version: '2.0.0', url: '' };
            spyOn((processor as any).manager, 'getPackages').and.resolveTo([a, b]);
            spyOn((processor as any).installer, 'checkPackage').and.callFake(async (pkg: Package) => ({
                pkg,
                latest: pkg === a ? '1.1.0' : '2.0.0',
            }));
            const { context, views } = fakeContext();

            await sub('check').processCommand({} as any, context);

            expect(views.map((v) => v.kind)).toEqual(['table', 'hint', 'table']);
            const [columns, rows, options] = views[0].args as any[];
            expect(columns.map((c: any) => (typeof c === 'string' ? c : c.header))).toEqual(['Package', 'Installed', 'Latest']);
            expect(rows).toEqual([[{ text: 'alpha', style: 'accent' }, '1.0.0', { text: '1.1.0', style: 'strong' }]]);
            expect(options.title).toContain('Updates available (1)');
            expect(views[1].args[0]).toContain('pkg update');
            expect((views[2].args[2] as any).title).toContain('Up to date (1)');
        });

        it('pkg versions lists every version with its date and notes', async () => {
            spyOn((processor as any).loader, 'getScript').and.resolveTo({
                content: JSON.stringify({
                    versions: { '1.0.0': {}, '1.1.0': {} },
                    time: { '1.0.0': '2026-01-02T00:00:00Z' },
                    'dist-tags': { latest: '1.1.0' },
                }),
            });
            const { context, views } = fakeContext();

            await sub('versions').processCommand({ value: 'guid' } as any, context);

            const [columns, rows, options] = views[0].args as any[];
            expect(columns).toEqual(['Version', 'Published', 'Notes']);
            expect(rows.map((r: any[]) => [r[0], r[2]])).toEqual([['v1.0.0', ''], ['v1.1.0', 'latest']]);
            expect(options.title).toContain('2 versions');
        });

        it('pkg info of an unknown package is an error with the next step', async () => {
            fakeMarketplace({
                'GET /resolve?name=nothing-here': { status: 200, body: { matches: [] } },
            });
            spyOn((processor as any).loader, 'getScript').and.rejectWith(new Error('404'));
            const { context, views } = fakeContext();

            await sub('info').processCommand({ value: 'nothing-here' } as any, context);

            const error = views.find((v) => v.kind === 'error');
            expect(error?.args[0]).toContain('Package nothing-here not found');
            expect((error?.args[1] as any).hint).toContain('pkg search');
        });

        it('pkg publish submits the name and prints the next steps', async () => {
            const fetchSpy = fakeMarketplace({
                'POST /submissions': {
                    status: 202,
                    body: { status: 'queued' },
                },
            });
            const { context, lines } = fakeContext();

            await sub('publish').processCommand(
                { value: '@acme/cli-x' } as any,
                context,
            );

            expect(fetchSpy.calls.mostRecent().args[1]?.body).toBe(
                JSON.stringify({ name: '@acme/cli-x' }),
            );
            const output = lines.join('\n');
            expect(output).toContain(`Submitted @acme/cli-x to ${BASE}`);
            expect(output).toContain('A moderator reviews it');
            expect(output).toContain('publishing-plugins');
        });

        it('pkg publish reports a rate limit', async () => {
            fakeMarketplace({
                'POST /submissions': {
                    status: 429,
                    body: { error: 'rate limited' },
                },
            });
            const { context, errors } = fakeContext();

            await sub('publish').processCommand(
                { value: '@acme/cli-x' } as any,
                context,
            );

            expect(errors[0]).toContain('Too many submissions');
        });
    });
});
