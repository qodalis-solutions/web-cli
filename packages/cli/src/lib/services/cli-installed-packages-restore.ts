import {
    CliModuleRegistry,
    dropInjectionTargets,
    holdPageRegistry,
    ICliCommandProcessorRegistry,
    ICliExecutionContext,
    ICliKeyValueStore,
    ICliStateStore,
    Package,
} from '@qodalis/cli-core';
import {
    CliBootLog_TOKEN,
    CliKeyValueStore_TOKEN,
    CliModuleRegistry_TOKEN,
    CliPackageManagerService_TOKEN,
    CliPackageRestorer_TOKEN,
    CliProcessorsRegistry_TOKEN,
} from '../tokens';
import type { CliBootLog } from './cli-boot-log';
import { CdnSourceName, ScriptInjectionOptions, ScriptLoaderService } from './script-loader';
import { CliPackageManagerService } from './cli-package-manager';
import { toFullPackageName } from '../processors/system/packages/package-utils';
import { applyMarketplaceOptions } from '../processors/system/packages/package-sources';

const DEPENDENCY_GLOBAL_TIMEOUT_MS = 3000;

/** How long the queue waits for the registrations of one injection to settle before the next one runs. */
const INJECTION_SETTLE_MS = 200;

const abortError = (): Error => new DOMException('Aborted', 'AbortError');

/** Resolves when one of the signals aborts (at once when one already has); `stop` removes the listeners. */
function whenAborted(...signals: (AbortSignal | undefined)[]): { promise: Promise<void>; stop: () => void } {
    const live = signals.filter((s): s is AbortSignal => !!s);
    let stop = () => {};
    const promise = new Promise<void>((resolve) => {
        if (live.some((s) => s.aborted)) {
            resolve();
            return;
        }
        const onAbort = () => resolve();
        live.forEach((s) => s.addEventListener('abort', onAbort, { once: true }));
        stop = () => live.forEach((s) => s.removeEventListener('abort', onAbort));
    });
    return { promise, stop };
}

/** Page-wide: the engines of a page share one global registry (see `withOwnRegistry`). */
let pageInjections: Promise<unknown> = Promise.resolve();

/**
 * What loads the packages saved by `pkg add` at startup: the sources, the saved
 * list and the injection of each bundle. The `pkg` command's installer extends
 * it, so both share one set of sources, one list and one record of the
 * dependencies already loaded.
 */
export class CliPackageRestorer {
    protected loadedDependencies = new Set<string>();
    protected registry?: ICliCommandProcessorRegistry;
    protected moduleRegistry?: CliModuleRegistry;

    /** Aborts when the engine is destroyed (shared with the restorer this one adopts). */
    protected disposal = new AbortController();

    /** Refuse packages the marketplace does not list (`packageSources.marketplaceOnly`). */
    marketplaceOnly = false;

    constructor(
        readonly loader: ScriptLoaderService,
        readonly manager: CliPackageManagerService,
    ) {}

    get prefix(): string {
        return this.manager.QODALIS_COMMAND_PREFIX;
    }

    attach(
        registry: ICliCommandProcessorRegistry,
        moduleRegistry?: CliModuleRegistry,
    ): void {
        this.registry = registry;
        this.moduleRegistry = moduleRegistry;
    }

    /** Take over what another restorer set up (the one the engine ran at boot). */
    adopt(other: CliPackageRestorer): void {
        this.registry = other.registry;
        this.moduleRegistry = other.moduleRegistry;
        this.marketplaceOnly = other.marketplaceOnly;
        // Dependencies loaded later by either side are seen by both
        this.loadedDependencies = other.loadedDependencies;
        this.disposal = other.disposal;
    }

    /**
     * The engine is destroyed: injections still waiting in the page queue never run (they reject as aborted),
     * the startup restore stops loading packages, and the engine's injection tokens go.
     */
    dispose(): void {
        this.disposal.abort();
        if (this.moduleRegistry) dropInjectionTargets(this.moduleRegistry);
    }

    get disposed(): boolean {
        return this.disposal.signal.aborted;
    }

    /**
     * Full name of a module the host provides (bundled with the app) for a
     * short or full package name, or `undefined` when it is not bundled.
     */
    bundledName(name: string): string | undefined {
        const fullName = toFullPackageName(name, this.prefix);
        if (this.moduleRegistry?.isBundled(fullName)) return fullName;
        if (this.moduleRegistry?.isBundled(name)) return name;
        return undefined;
    }

    /**
     * Run `inject` (a script that registers modules through the page's global registry) with that
     * global pointing at this engine's registry, so the bundle registers here. Injections of all
     * engines on the page run one at a time, and the global is held until the registrations the
     * bundle started have settled, for at most `INJECTION_SETTLE_MS` (200 ms): a registration that starts later
     * lands in the last-booted engine, as in 2.x, unless the bundle names its injection (the `data-cli-injection`
     * token the loader puts on the script, which `inject` passes on through its options): it lands here.
     */
    protected withOwnRegistry(
        inject: (options: ScriptInjectionOptions) => Promise<void>,
        signal?: AbortSignal,
    ): Promise<void> {
        const { signal: disposed } = this.disposal;
        let started = false;
        const job = pageInjections.then(async () => {
            // Still waiting when its command was aborted or its engine destroyed: never injects, the queue moves on
            if (signal?.aborted || disposed.aborted) throw abortError();
            started = true;
            const release = this.moduleRegistry ? holdPageRegistry(this.moduleRegistry) : () => {};
            const aborted = whenAborted(signal, disposed);
            try {
                await inject({ target: this.moduleRegistry });
                // Registrations the bundle started settle briefly; a slow boot handler must not hold the
                // queue (callers wait for `whenIdle` themselves, outside it), nor an abort
                await Promise.race([
                    this.moduleRegistry?.whenIdle(),
                    new Promise((r) => setTimeout(r, INJECTION_SETTLE_MS)),
                    aborted.promise,
                ]);
            } finally {
                aborted.stop();
                release();
            }
        });
        pageInjections = job.catch(() => undefined);
        // A job still queued answers an abort at once, without waiting for its turn
        const waiting = whenAborted(signal, disposed);
        return new Promise<void>((resolve, reject) => {
            job.then(resolve, reject).finally(waiting.stop);
            void waiting.promise.then(() => {
                if (!started) reject(abortError());
            });
        });
    }

    /** Inject every saved package (startup). */
    async loadInstalled(context: ICliExecutionContext): Promise<void> {
        const packages = await this.manager.getPackages();
        const bootLog = context.services.get<CliBootLog>(CliBootLog_TOKEN);
        bootLog?.addSteps(packages.length);

        for (const pkg of packages) {
            // The engine was destroyed meanwhile: nothing is loaded for it any more
            if (this.disposed) break;
            if (this.bundledName(pkg.name)) {
                // Installed before the app bundled it: the app's copy wins
                context.logger.info(
                    `Package ${pkg.name} is built in, not loading the installed copy`,
                );
                bootLog?.completeStep(`Skipped ${pkg.name} (built in)`);
                continue;
            }
            bootLog?.setCurrent(`Loading ${pkg.name}@${pkg.version}`);
            const startedAt = Date.now();
            try {
                await this.loadDependencies(pkg, context);
                await this.injectFromUrl(pkg.url, pkg.integrity);
                bootLog?.ok(
                    `Loaded package ${pkg.name}@${pkg.version}`,
                    Date.now() - startedAt,
                );
            } catch (e: any) {
                if (this.disposed) break;
                // One broken package must not stop the others from loading
                const message = `Could not load package ${pkg.name}@${pkg.version}: ${e?.message ?? e}`;
                if (bootLog?.enabled) {
                    bootLog.error(message);
                } else {
                    context.logger.error(message);
                }
            } finally {
                bootLog?.completeStep();
            }
        }
    }

    protected async loadDependencies(
        pkg: Package,
        { logger }: ICliExecutionContext,
        signal?: AbortSignal,
    ): Promise<void> {
        if (!pkg.dependencies?.length) {
            logger.info(`Package ${pkg.name} has no dependencies`);
            return;
        }

        logger.info(`Injecting package ${pkg.name} dependencies`);
        for (const dependency of pkg.dependencies) {
            if (this.loadedDependencies.has(dependency.name)) {
                logger.info(
                    `Dependency ${dependency.globalName} already registered`,
                );
                continue;
            }

            await this.injectFromUrl(dependency.url, undefined, signal);

            if (dependency.globalName) {
                if (
                    !(await waitForGlobal(
                        dependency.globalName,
                        DEPENDENCY_GLOBAL_TIMEOUT_MS,
                    ))
                ) {
                    logger.error(
                        `Dependency ${dependency.globalName} not found in global scope within timeout`,
                    );
                    return;
                }
                logger.info(
                    `Dependency ${dependency.globalName} is available in global scope`,
                );
            }

            this.loadedDependencies.add(dependency.name);
        }
    }

    /** Inject a saved URL, re-resolving it against the current sources so fallbacks apply. */
    protected async injectFromUrl(
        url: string,
        integrity?: string,
        signal?: AbortSignal,
    ): Promise<void> {
        let packagePath = url;
        for (const name of this.loader.getSources()) {
            const baseUrl = this.loader.getSourceUrl(name);
            if (baseUrl && packagePath.startsWith(baseUrl)) {
                packagePath = packagePath.slice(baseUrl.length);
                break;
            }
        }
        await this.withOwnRegistry((options) => this.loader.injectScriptWithFallback(packagePath, integrity, options), signal);
    }
}

function waitForGlobal(globalName: string, timeout: number): Promise<boolean> {
    return new Promise((resolve) => {
        const interval = 50;
        let elapsed = 0;
        const check = () => {
            if ((window as any)[globalName]) {
                resolve(true);
            } else if (elapsed >= timeout) {
                resolve(false);
            } else {
                elapsed += interval;
                setTimeout(check, interval);
            }
        };
        check();
    });
}

/**
 * Boot work of `pkg`, kept out of the lazy command: connect the package list
 * to its storage, configure the sources, follow the saved source choice and
 * load the packages saved earlier. `state` is the `pkg` command's store.
 * Returns the restorer; the command takes it over when it loads.
 */
export async function restoreInstalledPackages(
    context: ICliExecutionContext,
    state: ICliStateStore,
    restorer: CliPackageRestorer = new CliPackageRestorer(
        new ScriptLoaderService(),
        new CliPackageManagerService(),
    ),
): Promise<CliPackageRestorer> {
    restorer.attach(
        context.services.getRequired<ICliCommandProcessorRegistry>(
            CliProcessorsRegistry_TOKEN,
        ),
        context.services.get<CliModuleRegistry>(CliModuleRegistry_TOKEN),
    );
    restorer.manager.setStore(
        context.services.getRequired<ICliKeyValueStore>(CliKeyValueStore_TOKEN),
    );

    // Expose the package manager so the completion provider can access it,
    // and the restorer so `pkg` continues with the same sources and list
    context.services.set([
        { provide: CliPackageManagerService_TOKEN, useValue: restorer.manager },
        { provide: CliPackageRestorer_TOKEN, useValue: restorer },
    ]);

    // Custom package sources from options
    const packageSources = context.options?.packageSources;
    for (const source of packageSources?.sources ?? []) {
        restorer.loader.addSource(
            source.name,
            source.url,
            source.kind || 'file',
        );
    }
    applyMarketplaceOptions(restorer.loader, packageSources);
    restorer.marketplaceOnly = !!packageSources?.marketplaceOnly;
    // Primary source from options (persisted state overrides it below)
    if (packageSources?.primary) {
        restorer.loader.setCdnSource(packageSources.primary);
    }

    state
        .select<CdnSourceName>((s) => s['cdnSource'])
        .subscribe((cdnSource) => {
            if (cdnSource) restorer.loader.setCdnSource(cdnSource);
        });

    await restorer.loadInstalled(context);
    return restorer;
}
