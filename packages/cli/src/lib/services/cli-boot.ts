import {
    CliIcon,
    ICliCommandChildProcessor,
    ICliCommandProcessor,
    ICliCommandProcessorRegistry,
    ICliKeyValueStore,
    ICliStateStore,
    ICliModule,
    ICliCommandGuard_TOKEN,
    ICliPermissionRegistry,
    ICliPermissionRegistry_TOKEN,
    ICliServiceProvider,
    CliModuleRegistry,
    apiVersionRefusal,
    isApiVersionRefused,
    initializeBrowserEnvironment,
    LIBRARY_VERSION as CORE_VERSION,
    satisfiesVersionRange,
    satisfiesRangeOffline,
    CliEventMap,
    CliEventType,
    ICliEventBus,
    ICliEventBus_TOKEN,
    CliProvider,
} from '@qodalis/cli-core';
import { LIBRARY_VERSION as CLI_VERSION, API_VERSION } from '../version';
import { CliKeyValueStore_TOKEN, CliStateStoreManager_TOKEN } from '../tokens';
import { ICliStateStoreManager } from '../state/cli-state-store-manager';
import { CliExecutionContext } from '../context/cli-execution-context';
import { CliCommandExecutionContext } from '../context/cli-command-execution-context';
import { CliBootLog } from './cli-boot-log';
import {
    CliAliasCommandProcessor,
    CliClearCommandProcessor,
    CliEchoCommandProcessor,
    CliEnvCommandProcessor,
    CliExportCommandProcessor,
    CliFalseCommandProcessor,
    CliHelpCommandProcessor,
    CliHistoryCommandProcessor,
    CliHotKeysCommandProcessor,
    CliSleepCommandProcessor,
    CliTestCommandProcessor,
    CliTrueCommandProcessor,
    CliUnAliasCommandProcessor,
    CliUnsetCommandProcessor,
    CliVersionCommandProcessor,
} from '../processors';
import { lazyBuiltinProcessors } from '../processors/lazy-builtins';
import { simpleRangeCheck } from './simple-range';
import { LEGACY_PACKAGES_KEY, PACKAGES_STORAGE_KEY } from './cli-package-manager';
import { restoreSavedTheme } from './cli-theme-restore';
import { restoreSavedConfiguration } from './cli-configure-restore';
import { restoreSavedFontSize } from './cli-font-size-restore';

const CORE_MODULE_NAME = '@qodalis/cli-core';

/** Where the restore code of saved packages comes from (replaceable in specs). */
export const packageRestoreChunk = {
    load: () => import('./cli-installed-packages-restore'),
};

export class CliBoot {
    private initialized = false;
    private initializing = false;
    private readonly moduleRegistry: CliModuleRegistry;
    private readonly bootedModules = new Set<string>();
    private readonly initializedProcessors = new Set<ICliCommandProcessor>();
    /** Services and guards each module registered, removed when it is unloaded. */
    private readonly moduleProviders = new Map<string, CliProvider[]>();
    /** Context modules were booted with (passed to `onDestroy` on unload). */
    private context?: CliExecutionContext;
    /** Boot report of the startup boot. */
    private bootLogRef?: CliBootLog;

    /** The boot report while startup is still in progress, else `undefined`. */
    private get bootLog(): CliBootLog | undefined {
        return this.bootLogRef && !this.bootLogRef.isFinished
            ? this.bootLogRef
            : undefined;
    }

    constructor(
        private readonly registry: ICliCommandProcessorRegistry,
        private readonly services: ICliServiceProvider,
    ) {
        this.moduleRegistry = new CliModuleRegistry();
        // Processors that arrive through `resolveProcessor` (a lazy chunk) are initialized when they load, once per instance
        registry.onProcessorsLoaded = async (processors) => {
            if (this.context) {
                await this.initializeProcessorsInternal(this.context, processors);
                this.adoptMergedSubProcessors(processors);
            }
        };
    }

    /**
     * Get the module registry for external access.
     */
    getModuleRegistry(): CliModuleRegistry {
        return this.moduleRegistry;
    }

    public async boot(
        context: CliExecutionContext,
        modules: ICliModule[],
        bootLog?: CliBootLog,
    ): Promise<void> {
        // The boot log replaces the spinner when it is enabled
        if (!bootLog?.enabled) {
            context.spinner?.show(CliIcon.Rocket + '  Booting...');
        }

        if (this.initialized || this.initializing) {
            await this.bootShared(context);
            context.spinner?.hide();
            return;
        }

        this.initializing = true;
        // Kept until the report finishes: plugins loaded from scripts boot
        // after this pass returns (the engine waits for them).
        this.bootLogRef = bootLog;
        await this.bootAll(context, modules);
    }

    private async bootAll(
        context: CliExecutionContext,
        modules: ICliModule[],
    ): Promise<void> {
        this.context = context;
        // Wire module registry warnings through the context logger
        this.moduleRegistry.onWarn = (msg) => context.logger.warn(msg);

        // 1. Set up browser environment for dynamic UMD loading
        initializeBrowserEnvironment({
            context,
            registry: this.moduleRegistry,
        });

        // 2. Wire handler so dynamically loaded UMD modules go through the same pipeline
        this.moduleRegistry.onModuleBoot(async (module: ICliModule) => {
            await this.bootModule(module, context);
        });

        // Unloading a module (e.g. `pkg remove`) removes its commands and lets a
        // later registration of the same name (e.g. `pkg update`) boot again.
        this.moduleRegistry.onModuleUnregister((module: ICliModule) => {
            this.unloadModule(module);
        });

        // 4. Filter out modules that do not meet the required API version
        const compatible = modules.filter((module) => {
            if (isApiVersionRefused(module)) {
                this.warn(
                    context,
                    apiVersionRefusal(module.name, module.apiVersion),
                );
                return false;
            }
            return true;
        });

        // 5. Order by `bootPriority` (lower first, stable), then by dependencies:
        // a dependency always boots before its dependents. The core module
        // (the built-in commands) is in the list at boot priority 0, first among
        // equals, so a module with a lower `bootPriority` (the server client, which
        // connects before any command exists) boots before it.
        const sorted = this.topologicalSort(
            [this.buildCoreModule(), ...compatible].sort(
                (a, b) => (a.bootPriority || 0) - (b.bootPriority || 0),
            ),
            context,
        );

        // 6. Boot each module in order
        this.bootLog?.addSteps(sorted.length);
        for (const module of sorted) {
            this.bootLog?.setCurrent(`Setting up ${module.name}`);
            await this.bootModule(module, context);
            // What the lazy built-in commands did at boot, right after their stubs are in
            if (module.name === CORE_MODULE_NAME) {
                await this.restoreSavedState(context);
            }
            this.bootLog?.completeStep();
        }

        await this.bootShared(context);

        context.spinner?.hide();

        this.initialized = true;
    }

    /**
     * Boot one module: declarations (services, guards, permissions,
     * translations), lifecycle (`onInit`, first-run `onSetup`), then its
     * commands. Modules already booted or with missing dependencies are skipped.
     */
    private async bootModule(
        module: ICliModule,
        context: CliExecutionContext,
    ): Promise<void> {
        if (this.bootedModules.has(module.name)) {
            return;
        }
        if (!this.dependenciesLoaded(module, context)) {
            return;
        }

        context.logger.info(`Booting module: ${module.name}`);
        const startedAt = Date.now();

        if (!this.registerDeclarations(module, context)) {
            return;
        }
        await this.runOnInit(module, context);
        await this.runFirstSetup(module, context);
        const commandCount = await this.registerCommands(module, context);

        this.bootedModules.add(module.name);
        this.reportModule(module, commandCount, Date.now() - startedAt);
        this.emitEvent(
            'module:loaded',
            {
                name: module.name,
                version: module.version,
                commands: commandCount,
            },
            module.name,
        );

        // Track in module registry for introspection (without triggering boot handlers)
        if (!this.moduleRegistry.has(module.name)) {
            this.moduleRegistry.track(module);
        }
    }

    // ── Module boot phases ──

    private dependenciesLoaded(
        module: ICliModule,
        context: CliExecutionContext,
    ): boolean {
        for (const dep of module.dependencies ?? []) {
            if (!this.bootedModules.has(dep)) {
                this.warn(
                    context,
                    `Module "${module.name}" requires "${dep}" which is not loaded. Skipping.`,
                );
                return false;
            }
        }
        return true;
    }

    /** Services, guards, permissions and translations the module declares. */
    private registerDeclarations(
        module: ICliModule,
        context: CliExecutionContext,
    ): boolean {
        const providers: CliProvider[] = [...(module.services ?? [])];

        // Guards are multi-providers: the executor runs them before every command
        for (const guard of module.guards ?? []) {
            providers.push({
                provide: ICliCommandGuard_TOKEN,
                useValue: guard,
                multi: true,
            });
        }

        if (providers.length > 0) {
            try {
                this.services.set(providers);
            } catch (e) {
                // A refused provider (e.g. a sealed token): only this module is refused
                this.removeProviders(providers);
                const message = `Module "${module.name}" refused: ${(e as Error).message} Skipping.`;
                this.warn(context, message);
                // Not booted: `pkg add` reports it and saves nothing
                this.moduleRegistry.reject(module.name, message.replace(/ Skipping\.$/, ''));
                return false;
            }
            this.moduleProviders.set(module.name, providers);
        }

        if (module.permissions && module.permissions.length > 0) {
            this.services
                .get<ICliPermissionRegistry>(ICliPermissionRegistry_TOKEN)
                ?.register(module.permissions, module.name);
        }

        // Before onInit so modules can override them
        if (module.translations) {
            for (const [locale, translations] of Object.entries(
                module.translations,
            )) {
                context.translator.addTranslations(locale, translations);
            }
        }
        return true;
    }

    /** `onInit` runs before the module's commands are registered. */
    private async runOnInit(
        module: ICliModule,
        context: CliExecutionContext,
    ): Promise<void> {
        if (!module.onInit) return;
        try {
            await module.onInit(context);
        } catch (e) {
            context.logger.error(
                `Error in onInit for module "${module.name}":`,
                e,
            );
        }
    }

    /** `onSetup` runs once per browser (first-run flow), until it succeeds. */
    private async runFirstSetup(
        module: ICliModule,
        context: CliExecutionContext,
    ): Promise<void> {
        if (!module.onSetup) return;

        const kvStore = context.services.getRequired<ICliKeyValueStore>(
            CliKeyValueStore_TOKEN,
        );
        const setupKey = `cli-module-setup:${module.name}`;
        const setupState = await kvStore.get<{
            installed: boolean;
            installedAt: number;
        }>(setupKey);
        if (setupState?.installed) return;

        // Hide the boot spinner while the setup prompts run, and bring it
        // back only if it was showing (a module installed later with
        // `pkg add` boots without one; showing it would block input).
        const spinnerWasRunning = !!context.spinner?.isRunning;
        this.bootLog?.suspend();
        try {
            context.spinner?.hide();
            const success = await module.onSetup(context);
            if (success) {
                await kvStore.set(setupKey, {
                    installed: true,
                    installedAt: Date.now(),
                });
            }
        } catch (e) {
            context.logger.error(
                `Setup failed for module "${module.name}":`,
                e,
            );
        } finally {
            if (spinnerWasRunning) {
                context.spinner?.show();
            }
            this.bootLog?.resume();
        }
    }

    /** Register and initialize the module's commands; returns how many. */
    private async registerCommands(
        module: ICliModule,
        context: CliExecutionContext,
    ): Promise<number> {
        if (!module.processors || module.processors.length === 0) return 0;

        const filtered = await this.filterByVersion(module.processors, context);
        for (const processor of filtered) {
            this.registry.registerProcessor(processor);
        }
        // What the registry holds of a lazy stub is its own copy: that is what gets initialized
        await this.initializeProcessorsInternal(
            context,
            filtered.map((p) => this.registeredFor(p)),
        );
        this.adoptMergedSubProcessors(filtered);
        return filtered.length;
    }

    /**
     * Boot work of the commands that load on first use (`pkg`, `theme`,
     * `configure`, `font-size`): the saved packages, theme, system settings
     * and font size. They need no command code, only the saved state, so the
     * commands stay stubs. Same order as when the commands initialized
     * themselves. A step that fails is logged and does not stop the others.
     */
    private async restoreSavedState(context: CliExecutionContext): Promise<void> {
        const stateOf = (command: string) => {
            const processor = this.registry.processors.find(
                (p) => p.command === command,
            );
            return processor
                ? this.services
                      .get<ICliStateStoreManager>(CliStateStoreManager_TOKEN)
                      ?.getProcessorStateStore(processor)
                : undefined;
        };
        const steps: [string, (state: ICliStateStore) => void | Promise<unknown>][] = [
            ['pkg', (state) => this.restorePackages(context, state)],
            ['theme', (state) => restoreSavedTheme(context.terminal, state, (m) => this.warn(context, m), context.options?.look)],
            ['configure', (state) => restoreSavedConfiguration(context, state)],
            ['font-size', (state) => restoreSavedFontSize(context.terminal, state)],
        ];
        for (const [command, restore] of steps) {
            try {
                const state = stateOf(command);
                if (!state) continue;
                await state.initialize();
                await restore(state);
            } catch (e) {
                context.logger.error(`Error restoring saved state of "${command}":`, e);
            }
        }
    }

    /**
     * Load the packages saved by `pkg add`. Its code loads only when one is saved: without any, the `pkg`
     * command sets up its sources and services when it first runs.
     */
    private async restorePackages(context: CliExecutionContext, state: ICliStateStore): Promise<void> {
        if (!(await this.hasSavedPackages())) return;
        const { restoreInstalledPackages } = await packageRestoreChunk.load();
        await restoreInstalledPackages(context, state);
    }

    private async hasSavedPackages(): Promise<boolean> {
        const saved = await this.services.get<ICliKeyValueStore>(CliKeyValueStore_TOKEN)?.get<unknown[]>(PACKAGES_STORAGE_KEY);
        if (saved?.length) return true;
        try {
            // Not yet moved from the 1.x key (the package manager does it on first read)
            return !!localStorage.getItem(LEGACY_PACKAGES_KEY);
        } catch {
            return false;
        }
    }

    /** One boot-log line per module that does something at boot. */
    private reportModule(
        module: ICliModule,
        commandCount: number,
        durationMs: number,
    ): void {
        if (
            commandCount === 0 &&
            !module.onInit &&
            !module.onSetup &&
            !module.translations
        ) {
            return;
        }
        const detail =
            commandCount > 0
                ? ` · ${commandCount} command${commandCount === 1 ? '' : 's'}`
                : module.translations
                  ? ' · translations'
                  : '';
        this.bootLog?.ok(`Set up ${module.name}${detail}`, durationMs);
    }

    /**
     * Unload a module (`pkg remove`, or before `pkg update` boots the new
     * version): its commands, guards and permissions are removed at once,
     * then `onDestroy` runs, then its services are removed (so `onDestroy`
     * can still use them). Services are removed by registration, so a newer
     * version registered meanwhile keeps its own.
     */
    private unloadModule(module: ICliModule): void {
        this.emitEvent('module:unloaded', { name: module.name }, module.name);
        for (const processor of module.processors ?? []) {
            // The commands a lazy module's chunk delivered go with it, stubs or not
            const loaded = this.registry.loadedProcessorsOf?.(processor) ?? [];
            const registered = this.registeredFor(processor);
            this.removeOwn(processor);
            this.initializedProcessors.delete(processor);
            this.initializedProcessors.delete(registered);
            for (const real of loaded) {
                // (a real that took its stub's place was removed with the stub; an extension removes its own sub-commands)
                if (real.extendsProcessor || real.command.toLowerCase() !== processor.command.toLowerCase()) {
                    this.removeOwn(real);
                }
                this.initializedProcessors.delete(real);
            }
        }
        this.bootedModules.delete(module.name);

        const providers = this.moduleProviders.get(module.name) ?? [];
        this.moduleProviders.delete(module.name);
        const guards = providers.filter(
            (p) => p.provide === ICliCommandGuard_TOKEN,
        );
        const services = providers.filter(
            (p) => p.provide !== ICliCommandGuard_TOKEN,
        );
        this.removeProviders(guards);
        this.services
            .get<ICliPermissionRegistry>(ICliPermissionRegistry_TOKEN)
            ?.unregister?.(module.name);

        const context = this.context;
        let destroyed: Promise<unknown> = Promise.resolve();
        if (module.onDestroy && context) {
            const report = (e: unknown) =>
                context.logger.error(
                    `Error in onDestroy for module "${module.name}":`,
                    e,
                );
            try {
                destroyed = Promise.resolve(module.onDestroy(context)).catch(
                    report,
                );
            } catch (e) {
                report(e);
            }
        }
        void destroyed.then(() => this.removeProviders(services));
    }

    /**
     * The unloaded module's own command goes even when sealed (sealing keeps other modules from removing it).
     * `owner` is a flag, not a security boundary: the processor list is a public array, so any code can reach the
     * processors anyway; it keeps modules from removing each other's sealed commands by accident.
     */
    private removeOwn(processor: ICliCommandProcessor): void {
        (this.registry as { unregisterProcessor(p: ICliCommandProcessor, o?: { owner?: boolean }): void })
            .unregisterProcessor(processor, { owner: true });
    }

    private removeProviders(providers: CliProvider[]): void {
        for (const provider of providers) {
            try {
                this.services.remove?.(provider.provide, provider);
            } catch {
                // sealed meanwhile: keep it
            }
        }
    }

    /** Publish on the event bus; never lets the bus break booting. */
    private emitEvent<K extends CliEventType>(
        type: K,
        data: CliEventMap[K],
        source: string,
    ): void {
        try {
            const bus = this.services.get<ICliEventBus>(ICliEventBus_TOKEN);
            if (typeof bus?.emit === 'function') {
                bus.emit(type, data, { source });
            }
        } catch {
            // no bus in this container
        }
    }

    /** Boot warning: into the boot log when it is shown, else the terminal. */
    private warn(context: CliExecutionContext, message: string): void {
        if (this.bootLog?.enabled) {
            this.bootLog.warn(message);
        } else {
            context.writer.writeWarning(message);
        }
    }

    /** Boot error: into the boot log when it is shown, else the terminal. */
    private fail(context: CliExecutionContext, message: string): void {
        if (this.bootLog?.enabled) {
            this.bootLog.error(message);
        } else {
            context.writer.writeError(message);
        }
    }

    /**
     * Sub-processors of an `extendsProcessor` processor are merged into the
     * processor it extends, so they belong to that one: re-parent them so they
     * inherit its access rules (`requiredPermissions` etc.) and help/root
     * lookups resolve to the registered processor.
     */
    private adoptMergedSubProcessors(processors: ICliCommandProcessor[]): void {
        for (const original of processors) {
            const processor = this.registeredFor(original);
            if (!processor.extendsProcessor) continue;
            const name = processor.command.toLowerCase();
            const host = this.registry.processors.find(
                (p) => p.command.toLowerCase() === name,
            );
            if (!host || host === processor) continue;
            for (const sub of processor.processors ?? []) {
                if (host.processors?.includes(sub)) {
                    (sub as ICliCommandChildProcessor).parent = this.parentFor(sub, host);
                }
            }
        }
    }

    /** The `parent` for `child` held by `host` (the shared object for a processor several engines share, see the registry). */
    private parentFor(child: ICliCommandProcessor, host: ICliCommandProcessor): ICliCommandProcessor {
        return (this.registry as { parentFor?: (c: ICliCommandProcessor, h: ICliCommandProcessor) => ICliCommandProcessor }).parentFor?.(child, host) ?? host;
    }

    /** What the registry holds for a processor (its own copy of a lazy stub). */
    private registeredFor(processor: ICliCommandProcessor): ICliCommandProcessor {
        return (this.registry as { registeredFor?: (p: ICliCommandProcessor) => ICliCommandProcessor }).registeredFor?.(processor) ?? processor;
    }

    private buildCoreModule(): ICliModule {
        return {
            apiVersion: API_VERSION,
            name: CORE_MODULE_NAME,
            version: CORE_VERSION,
            description: 'Core CLI services and utilities',
            processors: [
                new CliClearCommandProcessor(),
                new CliEchoCommandProcessor(),
                new CliAliasCommandProcessor(),
                new CliUnAliasCommandProcessor(),
                new CliSleepCommandProcessor(),
                new CliTestCommandProcessor(),
                new CliTrueCommandProcessor(),
                new CliFalseCommandProcessor(),
                new CliHelpCommandProcessor(),
                new CliVersionCommandProcessor(),
                new CliHistoryCommandProcessor(),
                new CliHotKeysCommandProcessor(),
                new CliExportCommandProcessor(),
                new CliUnsetCommandProcessor(),
                new CliEnvCommandProcessor(),
                ...lazyBuiltinProcessors(),
            ],
            permissions: [
                {
                    name: 'system:packages',
                    description: 'Install, update and remove packages (pkg)',
                },
                {
                    name: 'system:env:global',
                    description: 'Set and remove shared environment variables (export --global)',
                },
            ],
        };
    }

    /**
     * Topologically sort modules by their dependencies using DFS.
     * Modules with no dependencies come first.
     * Circular dependencies are detected and reported. Missing dependencies
     * cause the dependent module to be skipped.
     */
    private topologicalSort(
        modules: ICliModule[],
        context: CliExecutionContext,
    ): ICliModule[] {
        const moduleMap = new Map(modules.map((m) => [m.name, m]));
        const visited = new Set<string>();
        const visiting = new Set<string>();
        const sorted: ICliModule[] = [];

        const visit = (name: string): void => {
            if (visited.has(name)) return;
            if (visiting.has(name)) {
                this.fail(
                    context,
                    `Circular dependency detected involving module "${name}". Aborting module loading.`,
                );
                return;
            }

            const mod = moduleMap.get(name);
            if (!mod) return;

            visiting.add(name);
            for (const dep of mod.dependencies ?? []) {
                if (!moduleMap.has(dep) && !this.bootedModules.has(dep)) {
                    this.warn(
                        context,
                        `Module "${name}" depends on "${dep}" which is not loaded. Skipping "${name}".`,
                    );
                    visiting.delete(name);
                    return;
                }
                visit(dep);
            }
            visiting.delete(name);
            visited.add(name);
            sorted.push(mod);
        };

        for (const mod of modules) {
            visit(mod.name);
        }

        return sorted;
    }

    private async filterByVersion(
        processors: ICliCommandProcessor[],
        context: CliExecutionContext,
    ): Promise<ICliCommandProcessor[]> {
        // One at a time: the warnings come in the order of the commands
        const accepted: ICliCommandProcessor[] = [];
        for (const p of processors) {
            if (await this.fitsVersions(p, context)) accepted.push(p);
        }
        return accepted;
    }

    /** The range check (loads `semver` on first use); replaceable in tests. @internal */
    rangeCheck: typeof satisfiesVersionRange = satisfiesVersionRange;
    /** The small range reader (a chunk); replaceable in tests. @internal */
    rangeReader: typeof satisfiesRangeOffline = satisfiesRangeOffline;
    private rangeCheckWarned = false;

    /**
     * Whether `version` is in `range`. The common shapes are answered here without a chunk. Others load `semver`, then
     * the range reader; when neither chunk loads the plugin is accepted (installed and bundled plugins were checked
     * before), with one warning that the range could not be checked.
     */
    private async inRange(version: string, range: string, context: CliExecutionContext): Promise<boolean> {
        const quick = simpleRangeCheck(version, range);
        if (quick !== undefined) return quick;
        try {
            return await this.rangeCheck(version, range);
        } catch {
            try {
                return await this.rangeReader(version, range);
            } catch {
                if (!this.rangeCheckWarned) {
                    this.rangeCheckWarned = true;
                    this.warn(
                        context,
                        'Could not load the version check: plugin version requirements that need it could not be checked and are accepted.',
                    );
                }
                return true;
            }
        }
    }

    /** Whether the command accepts the running core and cli (warns when it does not). */
    private async fitsVersions(
        p: ICliCommandProcessor,
        context: CliExecutionContext,
    ): Promise<boolean> {
        const meta = p.metadata;
        if (
            meta?.requiredCoreVersion &&
            !(await this.inRange(CORE_VERSION, meta.requiredCoreVersion, context))
        ) {
            this.warn(
                context,
                `Plugin "${p.command}" requires cli-core ${meta.requiredCoreVersion} but ${CORE_VERSION} is installed. Skipping.`,
            );
            return false;
        }
        if (
            meta?.requiredCliVersion &&
            !(await this.inRange(CLI_VERSION, meta.requiredCliVersion, context))
        ) {
            this.warn(
                context,
                `Plugin "${p.command}" requires cli ${meta.requiredCliVersion} but ${CLI_VERSION} is installed. Skipping.`,
            );
            return false;
        }
        return true;
    }

    private async bootShared(context: CliExecutionContext): Promise<void> {
        // Only initialize processors that haven't been initialized yet
        // (e.g. processors registered after the initial boot)
        const uninitialized = this.registry.processors.filter(
            (p) => !this.initializedProcessors.has(p),
        );

        if (uninitialized.length > 0) {
            await this.initializeProcessorsInternal(context, uninitialized);
        }
    }

    private async initializeProcessorsInternal(
        context: CliExecutionContext,
        processors: ICliCommandProcessor[],
        parent?: ICliCommandProcessor,
    ): Promise<void> {
        for (const p of processors) {
            if (this.initializedProcessors.has(p)) continue;

            try {
                (p as ICliCommandChildProcessor).parent = parent && this.parentFor(p, parent);

                if (p.initialize) {
                    const processorContext = new CliCommandExecutionContext(
                        context,
                        p,
                    );

                    await processorContext.state.initialize();

                    await p.initialize(processorContext);
                } else if (p.stateConfiguration) {
                    // Load saved state for commands without `initialize`
                    // too, so readers (completion, other modules) see it
                    await this.services
                        .get<ICliStateStoreManager>(CliStateStoreManager_TOKEN)
                        ?.getProcessorStateStore(p)
                        .initialize();
                }

                this.initializedProcessors.add(p);

                if (p.processors && p.processors.length > 0) {
                    await this.initializeProcessorsInternal(
                        context,
                        p.processors,
                        p,
                    );
                }
            } catch (e) {
                context.logger.error(
                    `Error initializing processor "${p.command}":`,
                    e,
                );
            }
        }
    }
}
