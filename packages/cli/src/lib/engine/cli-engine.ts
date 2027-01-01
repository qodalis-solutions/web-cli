import {
    ITerminalOptions,
    ITerminalInitOnlyOptions,
    ITheme,
    Terminal,
} from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { SerializeAddon } from '@xterm/addon-serialize';
import {
    CliOptions,
    getBuiltInThemes,
    readThemeCache,
    themeForName,
    readLookCache,
    resolveLook,
    DEFAULT_LOOK,
    CliLook,
    writeThemeCache,
    ICliStateStore,
    CliProvider,
    CliEngineSnapshot,
    ICliModule,
    ICliServerManager_TOKEN,
    prefersDarkScheme,
    resolvePanelTheme,
    CliBootMetrics,
    ICliBootMetricsProvider,
    ICliBootMetrics_TOKEN,
    isApiVersionRefused,
    dropInjectionTargets,
} from '@qodalis/cli-core';
import { CliCommandExecutor } from '../executor/cli-command-executor';
import { CliCommandProcessorRegistry } from '../registry/cli-command-processor-registry';
import {
    CLI_TERMINAL_READY_EVENT,
    applyUserTerminalTheme,
    hasUserTerminalTheme,
    initTerminalTheme,
    resetTerminalTheme,
    setHostTerminalTheme,
} from '../processors/theme/terminal-theme';
import { CliExecutionContext } from '../context/cli-execution-context';
import {
    CliEnvironment,
    ICliEnvironment,
    ICliEnvironment_TOKEN,
} from '../services/cli-environment';
import { ICliStateStoreManager } from '../state/cli-state-store-manager';
import { CliBoot } from '../services/cli-boot';
import { cancelThemeRequests, isLatestThemeRequest, needsThemeChunk, savedThemeSource, startThemeRequest } from '../services/cli-theme-restore';
import { CliBootLog } from '../services/cli-boot-log';
import { CliOutputView } from '../view/cli-output-view';
import type { CliPackageRestorer } from '../services/cli-installed-packages-restore';
import { LIBRARY_VERSION } from '../version';
import { resolveCliBranding } from '../constants';
import {
    CliWelcomeMessageConfig,
    greetingModule,
    welcomeModule,
} from '../services/cli-welcome-message';
import {
    CliBackgroundServiceRegistry_TOKEN,
    CliModuleRegistry_TOKEN,
    CliBootLog_TOKEN,
    CliStateStoreManager_TOKEN,
    CliPackageRestorer_TOKEN,
} from '../tokens';
import { CliBackgroundServiceRegistry } from '../services/background/cli-background-service-registry';
import { CliDragDropService } from '../services/cli-drag-drop.service';
import { initWasmAccelerator } from '../wasm';
import {
    getTerminalOptions,
    initializeTerminal,
    waitForLayout,
} from './cli-terminal-setup';
import {
    initializeServices,
    InitializeServicesResult,
} from './cli-service-initializer';
import {
    bootSummary,
    createBootLog,
    createCompletionProviders,
} from './cli-engine-boot';
import { enableTouchScroll } from './cli-touch-scroll';

export interface CliEngineOptions extends CliOptions {
    terminalOptions?: Partial<ITerminalOptions & ITerminalInitOnlyOptions>;
    /** Optional snapshot to restore on start() */
    snapshot?: CliEngineSnapshot;
    /**
     * Explicit URL of `qodalis_cli_wasm_bg.wasm` (optional accelerator). When
     * omitted it is looked up next to the page (`document.baseURI`), then at
     * `/assets/wasm/` and `/wasm/`; the CLI works without it.
     */
    wasmUrl?: string;
    /**
     * The welcome banner and greeting shown at startup. `false` starts with
     * just the prompt (embedded terminals, playgrounds, terminals driven by
     * `execute()`); an object configures the banner like
     * `welcomeModule.configure()`.
     * @default true
     */
    welcome?: boolean | CliWelcomeMessageConfig;
    /**
     * Focus the terminal when it starts. Turn it off when the terminal sits
     * next to other inputs that should keep the keyboard (an editor that
     * rebuilds the terminal while the user types); `focus()` still works.
     * @default true
     */
    autoFocus?: boolean;
    /**
     * Scroll the scrollback with a finger on touch screens (xterm.js has no
     * touch scrolling, so a drag would scroll the page instead). Paused while
     * a full-screen command runs. Turn it off when the host scrolls the
     * terminal itself.
     * @default true
     */
    touchScroll?: boolean;
}

/** What the start phases share once services exist. */
interface EngineCore {
    services: InitializeServicesResult['services'];
    stateStoreManager: InitializeServicesResult['stateStoreManager'];
    processRegistry: InitializeServicesResult['processRegistry'];
    executor: CliCommandExecutor;
}

export class CliEngine implements ICliBootMetricsProvider {
    private terminal!: Terminal;
    private fitAddon!: FitAddon;
    private serializeAddon!: SerializeAddon;
    private executionContext!: CliExecutionContext;
    private registry: CliCommandProcessorRegistry;
    private userModules: ICliModule[] = [];
    private pendingServices: CliProvider[] = [];
    private resizeObserver?: ResizeObserver;
    private resizeListener?: () => void;
    private wheelListener?: (e: WheelEvent) => void;
    private disposeTouchScroll?: () => void;
    private resizeVersion = 0;
    private resizeScheduled = false;
    private bootService?: CliBoot;
    private dragDropService?: CliDragDropService;
    private _startedAt?: number;
    private terminalOptions!: ReturnType<typeof getTerminalOptions>;
    private _isBooted = false;
    private resolveBooted!: () => void;
    private readonly bootedPromise = new Promise<void>((resolve) => {
        this.resolveBooted = resolve;
    });

    private bootStartMark: PerformanceMark | undefined;
    private bootLog?: CliBootLog;
    private _bootMetrics: CliBootMetrics | undefined;

    /** Boot timings; `undefined` until the first prompt is shown. */
    get bootMetrics(): CliBootMetrics | undefined {
        return this._bootMetrics;
    }

    private _look: CliLook = DEFAULT_LOOK;

    /** The look in use: the user's `system.look` (from the cache), else the host's `look`, else `'modern'`. Resolved when the engine starts. */
    get look(): CliLook {
        return this._look;
    }

    constructor(
        private readonly container: HTMLElement,
        private readonly options?: CliEngineOptions,
    ) {
        this.bootStartMark = performance.mark('qcli:boot:start');
        this.registry = new CliCommandProcessorRegistry();
    }

    /**
     * Register a CLI module to be loaded on start().
     */
    registerModule(module: ICliModule): void {
        this.userModules.push(module);
    }

    /**
     * Register multiple CLI modules to be loaded on start().
     */
    registerModules(modules: ICliModule[]): void {
        this.userModules.push(...modules);
    }

    /**
     * Register a service to be available in the service container before
     * any module boots. Must be called before start(). Services a module
     * needs for itself belong in its `services`.
     */
    registerService(token: string, value: any): void {
        this.pendingServices.push({ provide: token, useValue: value });
    }

    /**
     * Start the CLI: set up the terminal and services, boot the modules
     * (reporting progress in the terminal), then hand over to the prompt.
     *
     * Phases, in order:
     *  1. terminal         xterm.js in the container
     *  2. services         service container, executor, execution context
     *  3. boot report      hold typed keys, show the boot log
     *  4. runtime          environment, background services
     *  5. modules          core + welcome + user modules
     *  6. completion       tab-completion providers
     *  7. ready            clear the report, replay typed keys, `isBooted`
     *  8. after boot       `onAfterBoot` hooks (welcome message), snapshot
     */
    async start(): Promise<void> {
        const startedAt = Date.now();

        await this.setupTerminal();
        const core = await this.setupServices();
        const bootLog = await this.beginBootReport(core, startedAt);

        let modules: ICliModule[];
        try {
            this.registerRuntimeServices(core);
            modules = this.modulesToBoot();
            // The host's modules count as bundled: `pkg` neither installs a
            // second copy of them nor removes them. Marked before booting,
            // since `pkg` loads its installed packages while it initializes.
            this.bootService!.getModuleRegistry().markBundled(
                this.userModules.filter((m) => !isApiVersionRefused(m)).map((m) => m.name),
            );
            await this.bootService!.boot(
                this.executionContext,
                modules,
                bootLog,
            );
            // Plugins loaded from scripts (`pkg`) boot asynchronously, setup
            // prompts included: boot is complete only when they are done.
            await this.bootService!.getModuleRegistry().whenIdle();
            this.warnWhenServersAreIgnored(core, bootLog);
            this.executionContext.completionEngine.setProviders(
                createCompletionProviders({
                    ...core,
                    registry: this.registry,
                    look: this._look,
                    backgroundServices:
                        this.executionContext.backgroundServices,
                }),
            );
        } catch (e) {
            await this.failBoot(bootLog, e);
            throw e;
        }

        await this.completeBoot(bootLog);
        // The first prompt (the welcome hook's, or the engine's below) ends
        // the time to prompt, not the hooks that follow it (the greeting)
        if (!this.options?.snapshot) {
            this.executionContext.onNextPrompt = () => this.recordBootMetrics();
        }
        await this.runAfterBootHooks(modules);
        // The welcome banner shows the first prompt; without it (and without a
        // snapshot, which restores its own screen) the engine does
        if (this.options?.welcome === false && !this.options?.snapshot) {
            this.executionContext.showPrompt();
        }

        if (this.options?.snapshot) {
            await this.restoreSnapshot(this.options.snapshot);
        }
        // Nothing showed a prompt (snapshot, or the welcome hook skipped it)
        this.executionContext.onNextPrompt = undefined;
        this.recordBootMetrics();
        this._startedAt = Date.now();

        // No prompt was drawn (e.g. restored snapshot): hand over typed keys now
        this.executionContext.releaseInput(true);

        // Final refit: fonts are loaded and boot output is written by now,
        // so cell metrics are stable.
        this.safeFit();
    }

    /** The first prompt is up: mark it and keep the timings for `bootMetrics`. */
    private recordBootMetrics(): void {
        if (this._bootMetrics) return;
        const prompt = performance.mark('qcli:boot:prompt');
        const start = this.bootStartMark?.startTime ?? prompt.startTime;
        this._bootMetrics = {
            timeToPromptMs: Math.max(0, prompt.startTime - start),
            steps: (this.bootLog?.steps ?? []).map((s) => ({ ...s })),
        };
        this.scheduleWasmAccelerator();
        this.scheduleViewPrefetch();
    }

    /**
     * Optional accelerator: the browser fetches it when it is idle after the
     * first prompt, not during boot. Until it arrives (or when it is missing)
     * the JavaScript fallback serves, as `getAccelerator()` always answers.
     */
    private scheduleWasmAccelerator(): void {
        const load = () => {
            this.cancelWasmAccelerator = undefined;
            initWasmAccelerator(this.options?.wasmUrl).catch(() => {});
        };
        if (typeof requestIdleCallback === 'function') {
            const id = requestIdleCallback(load, { timeout: 5000 });
            this.cancelWasmAccelerator = () => cancelIdleCallback(id);
        } else {
            const id = setTimeout(load, 2000);
            this.cancelWasmAccelerator = () => clearTimeout(id);
        }
    }

    /** Stops the scheduled accelerator load (the engine was destroyed first). */
    private cancelWasmAccelerator?: () => void;

    /** Fetches the chunk of `context.view` when the browser is idle after the first prompt; a failure is ignored (the view falls back). */
    private scheduleViewPrefetch(): void {
        const load = () => {
            this.cancelViewPrefetch = undefined;
            CliOutputView.prefetch().catch(() => {});
        };
        if (typeof requestIdleCallback === 'function') {
            const id = requestIdleCallback(load, { timeout: 5000 });
            this.cancelViewPrefetch = () => cancelIdleCallback(id);
        } else {
            const id = setTimeout(load, 2000);
            this.cancelViewPrefetch = () => clearTimeout(id);
        }
    }

    private cancelViewPrefetch?: () => void;

    // ── Start phases ──

    /** Loads the themes chunk before the terminal's first paint; when it cannot load, the modern palettes stand in and one warning is logged. */
    private async loadThemeChunkForBoot(): Promise<void> {
        if (savedThemeSource.isLoaded()) return;
        try {
            await savedThemeSource.load();
        } catch (e) {
            console.warn(`Could not load the built-in themes (${e instanceof Error ? e.message : String(e)}): the modern palette is shown.`);
        }
    }

    /** 1. Wait for the container to have a size, then create xterm.js. */
    private async setupTerminal(): Promise<void> {
        this._look = resolveLook(this.options?.look, readLookCache());
        await waitForLayout(this.container);
        this.terminalOptions = getTerminalOptions(
            this.options?.terminalOptions,
        );
        // The host's theme, unless terminalOptions names the colors itself
        if (
            this.options?.theme !== undefined &&
            !this.options?.terminalOptions?.theme
        ) {
            // A built-in theme named by the host loads before the terminal's first paint (nothing loads for the default)
            const host = this.options.theme;
            const named = typeof host === 'string' ? host : typeof host === 'object' ? host.terminal : undefined;
            if (needsThemeChunk(named, this._look)) await this.loadThemeChunkForBoot();
            this.terminalOptions.theme = resolvePanelTheme(
                this.options.theme,
                prefersDarkScheme(),
                getBuiltInThemes(),
                this._look,
            ).terminal;
        } else if (this._look === 'legacy' && !this.options?.terminalOptions?.theme) {
            // The 3.6 palette is in the theme chunk: it loads before the first paint
            await this.loadThemeChunkForBoot();
            this.terminalOptions.theme = themeForName('default', this._look, savedThemeSource.themes()) ?? this.terminalOptions.theme;
        }
        // The theme applied last time paints first (read synchronously); the restore step corrects it if the saved state differs
        const cached = readThemeCache(this._look);
        const baseTheme = this.terminalOptions.theme ?? {};
        if (cached) this.terminalOptions.theme = cached.theme;
        const setup = initializeTerminal(
            this.container,
            this.terminalOptions,
            this.options?.autoFocus !== false,
        );
        this.terminal = setup.terminal;
        if (cached) initTerminalTheme(this.terminal, baseTheme);
        this.fitAddon = setup.fitAddon;
        this.serializeAddon = setup.serializeAddon;
        this.dragDropService = setup.dragDropService;
        this.wheelListener = setup.wheelListener;
        if (this.options?.touchScroll !== false) {
            this.disposeTouchScroll = enableTouchScroll(
                this.terminal,
                () => !!this.executionContext?.contextProcessor,
            );
        }
        this.handleResize();
        // Panels theme the terminal from here on, not only once start() resolves
        if (typeof CustomEvent === 'function') {
            this.container.dispatchEvent(
                new CustomEvent(CLI_TERMINAL_READY_EVENT, {
                    bubbles: true,
                    detail: this,
                }),
            );
        }
    }

    /** 2. Service container, boot service, executor and execution context. */
    private async setupServices(): Promise<EngineCore> {
        const {
            services,
            logger,
            commandHistory,
            stateStoreManager,
            processRegistry,
            translator,
        } = await initializeServices({
            registry: this.registry,
            pendingServices: this.pendingServices,
            dragDropService: this.dragDropService,
        });
        this.registry.translator = translator;

        this.bootService = new CliBoot(this.registry, services);
        // Debug/introspection commands and `pkg` use the module registry
        services.set([
            {
                provide: CliModuleRegistry_TOKEN,
                useValue: this.bootService.getModuleRegistry(),
            },
        ]);

        const executor = new CliCommandExecutor(this.registry);
        this.executionContext = new CliExecutionContext(
            { services, logger, commandHistory, stateStoreManager, translator },
            this.terminal,
            executor,
            { ...(this.options ?? {}), look: this._look, terminalOptions: this.terminalOptions },
        );
        this.executionContext.initializeTerminalListeners();

        return { services, stateStoreManager, processRegistry, executor };
    }

    /**
     * 3. Keep what the user types until the terminal is ready (replayed at
     * the first prompt) and start the boot report (configurable).
     */
    private async beginBootReport(
        core: EngineCore,
        startedAt: number,
    ): Promise<CliBootLog> {
        this.executionContext.holdInput();

        const bootLog = await createBootLog(
            this.terminal,
            core.stateStoreManager,
            {
                boot: this.options?.boot,
                restoringSnapshot: !!this.options?.snapshot,
                startedAt,
            },
        );
        this.bootLog = bootLog;
        const engine = this;
        core.services.set([
            { provide: CliBootLog_TOKEN, useValue: bootLog },
            {
                provide: ICliBootMetrics_TOKEN,
                useValue: {
                    get bootMetrics() {
                        return engine.bootMetrics;
                    },
                } satisfies ICliBootMetricsProvider,
            },
        ]);

        // Terminal/services; the boot service adds the modules, the server
        // module its servers
        bootLog.addSteps(1);
        bootLog.info(
            `Starting ${resolveCliBranding(this.options?.branding).name} ${LIBRARY_VERSION}`,
        );
        bootLog.ok(
            `Terminal and services ready · ${this.terminal.cols}×${this.terminal.rows}`,
            bootLog.elapsedMs,
        );
        bootLog.completeStep('Terminal and services');

        return bootLog;
    }

    /** 4. Environment variables and background services. */
    private registerRuntimeServices(core: EngineCore): void {
        const { services, processRegistry } = core;
        const ctx = this.executionContext;

        // USER, HOME and PWD follow the signed-in user and the current directory
        const environment = services.get<ICliEnvironment>(
            ICliEnvironment_TOKEN,
        );
        if (environment instanceof CliEnvironment) {
            environment.bind('USER', () => ctx.userSession?.user.name);
            environment.bind('HOME', () => ctx.userSession?.user.homeDir);
            environment.bind('PWD', () => ctx.promptPathProvider?.());
            // Each user keeps their own exported variables
            environment.setProfileResolver(() => ctx.userSession?.user.name);
        }

        // Background services get PIDs from the process registry
        (
            ctx.backgroundServices as CliBackgroundServiceRegistry
        ).setProcessRegistry(processRegistry);
        services.set([
            {
                provide: CliBackgroundServiceRegistry_TOKEN,
                useValue: ctx.backgroundServices,
            },
        ]);
    }

    /**
     * Servers are connected by the server module (`@qodalis/cli-server`).
     * Without it the configured servers are ignored: say so once, so a host
     * that upgraded does not silently lose its server commands.
     */
    private warnWhenServersAreIgnored(core: EngineCore, bootLog: CliBootLog): void {
        const servers = this.options?.servers;
        if (!servers || servers.length === 0) return;
        if (core.services.has(ICliServerManager_TOKEN)) return;
        const message =
            'servers are configured, but @qodalis/cli-server is not installed. Add serverModule (or fullPreset) to modules.';
        this.executionContext.logger.warn(message);
        bootLog.warn(message);
    }

    /**
     * 5. Built-in welcome module, the app's modules, and the
     * greeting, which runs after every other `onAfterBoot` hook.
     */
    protected modulesToBoot(): ICliModule[] {
        // A restored snapshot already contains the welcome screen
        if (!this.showsWelcome) {
            return [...this.userModules];
        }
        const welcome = this.options?.welcome;
        return [
            typeof welcome === 'object'
                ? welcomeModule.configure(welcome)
                : welcomeModule,
            ...this.userModules,
            greetingModule,
        ];
    }

    /** Whether startup shows the welcome banner (which also shows the first prompt). */
    private get showsWelcome(): boolean {
        return !this.options?.snapshot && this.options?.welcome !== false;
    }

    /** 7. Replace the boot report with the terminal and mark the CLI booted. */
    private async completeBoot(bootLog: CliBootLog): Promise<void> {
        await bootLog.finish(
            bootSummary(
                bootLog,
                this.bootService!.getModuleRegistry().getAll().length,
                this.registry.processors.length,
            ),
            this.options?.boot?.keepLogs,
        );
        this.executionContext.releaseInput();
        this.executionContext.markBooted();
        this._isBooted = true;
        // The saved history loses the secrets typed before a rule existed; the prompt does not wait for it
        void this.executionContext.commandHistory.startCleanup();
        this.resolveBooted();
        this.executionContext.events?.emit('boot:completed', {
            durationMs: bootLog.elapsedMs,
            modules: this.bootService!.getModuleRegistry().getAll().length,
            commands: this.registry.processors.length,
        });
    }

    /**
     * Boot threw: never leave the terminal unusable. Keep the report with the
     * error on screen, show the cursor and hand over typed keys.
     */
    private async failBoot(bootLog: CliBootLog, error: unknown): Promise<void> {
        bootLog.error(
            `Boot failed: ${error instanceof Error ? error.message : error}`,
        );
        await bootLog.finish('Boot failed', true);
        this.executionContext.releaseInput(true);
    }

    /** 8. `onAfterBoot` hooks by priority (lower first); one failing hook does not stop the rest. */
    private async runAfterBootHooks(modules: ICliModule[]): Promise<void> {
        const sorted = [...modules].sort(
            (a, b) => (a.priority ?? 0) - (b.priority ?? 0),
        );
        for (const module of sorted) {
            if (!module.onAfterBoot) continue;
            try {
                await module.onAfterBoot(this.executionContext);
            } catch (e) {
                this.executionContext.logger.error(
                    `Error in onAfterBoot for module "${module.name}":`,
                    e,
                );
            }
        }
    }

    /**
     * Clean up terminal and event listeners.
     */
    destroy(): void {
        cancelThemeRequests(this.terminal);
        // Remounted engines would pile the marks up (this engine keeps its own). Page-wide: marks of other live engines go too
        performance.clearMarks('qcli:boot:start');
        performance.clearMarks('qcli:boot:prompt');
        this.cancelWasmAccelerator?.();
        this.cancelWasmAccelerator = undefined;
        this.cancelViewPrefetch?.();
        this.cancelViewPrefetch = undefined;
        // A bundle still loading for this engine registers nowhere once the engine is gone
        this.executionContext?.services.get<CliPackageRestorer>(CliPackageRestorer_TOKEN)?.dispose();
        if (this.bootService) dropInjectionTargets(this.bootService.getModuleRegistry());
        // 1. Dispose execution context (stops background services, cleans up managed timers)
        this.executionContext?.dispose();
        (
            this.executionContext?.events as
                { dispose?: () => void } | undefined
        )?.dispose?.();

        // 2. Call onDestroy on all registered modules, then dispose the
        //    services the container created (once those hooks are done)
        if (this.bootService && this.executionContext) {
            const context = this.executionContext;
            const modules = this.bootService.getModuleRegistry().getAll();
            const destroyed: Promise<unknown>[] = [];
            for (const module of modules) {
                if (!module.onDestroy) continue;
                const report = (e: unknown) =>
                    context.logger.error(
                        `Error in onDestroy for module "${module.name}":`,
                        e,
                    );
                try {
                    destroyed.push(
                        Promise.resolve(module.onDestroy(context)).catch(
                            report,
                        ),
                    );
                } catch (e) {
                    report(e);
                }
            }
            const services = context.services as { dispose?: () => void };
            void Promise.all(destroyed).then(() => services.dispose?.());
        }

        if (this.resizeListener) {
            window.removeEventListener('resize', this.resizeListener);
        }
        if (this.wheelListener) {
            this.container.removeEventListener('wheel', this.wheelListener);
        }
        this.disposeTouchScroll?.();
        this.resizeVersion = -1;
        this.resizeScheduled = false;
        this.resizeObserver?.disconnect();
        this.dragDropService?.destroy();
        this.terminal?.dispose();
    }

    /**
     * Focus the terminal and fit to container.
     */
    focus(): void {
        requestAnimationFrame(() => {
            this.safeFit();
            this.terminal?.focus();
        });
    }

    /**
     * The host's theme for this terminal: its colors and the background around it.
     * A theme the user chose with the `theme` command stays until `theme reset`,
     * which returns to this one.
     */
    setTheme(theme: ITheme): void {
        if (this.terminal) setHostTerminalTheme(this.terminal, theme);
        else this.container.style.background = theme.background ?? '';
    }

    /**
     * Apply a theme as the `theme` command does: a built-in theme by name
     * (`theme apply <name>`) or custom colors (`theme set`). It shows here,
     * is saved in the command's state (`theme current` reports it) and the
     * other terminals and browser tabs follow. Returns false for an unknown
     * name or before the terminal exists. A built-in name whose colors are not loaded yet waits for them; a newer
     * `applyUserTheme`, `clearUserTheme` or `theme` command, or `destroy()`, makes it give up (false).
     */
    async applyUserTheme(theme: string | ITheme): Promise<boolean> {
        const terminal = this.terminal;
        const request = terminal ? startThemeRequest(terminal) : -1;
        if (request < 0) return false;
        if (typeof theme === 'string' && needsThemeChunk(theme, this._look) && !savedThemeSource.isLoaded()) {
            try {
                await savedThemeSource.load();
            } catch {
                return false;
            }
            if (!isLatestThemeRequest(terminal!, request)) return false;
        }
        const colors = typeof theme === 'string' ? themeForName(theme, this._look, savedThemeSource.themes()) : theme;
        if (!colors) return false;
        applyUserTerminalTheme(terminal!, colors);
        writeThemeCache(typeof theme === 'string' ? theme : '', colors, this._look);
        this.saveThemeState((store) =>
            store.updateState(
                typeof theme === 'string'
                    ? { selectedTheme: theme, customOptions: null }
                    : { selectedTheme: null, customOptions: theme },
            ),
        );
        return true;
    }

    /**
     * Forget a theme the user applied with the `theme` command, here and in
     * its saved state (as `theme reset` does), so the host's theme shows
     * again. Returns false when the terminal had no user theme.
     */
    clearUserTheme(): boolean {
        if (!this.terminal || !hasUserTerminalTheme(this.terminal) || startThemeRequest(this.terminal) < 0) {
            return false;
        }
        resetTerminalTheme(this.terminal);
        writeThemeCache('', undefined, this._look);
        this.saveThemeState((store) => store.reset());
        return true;
    }

    /** Change the `theme` command's state and save it. */
    private saveThemeState(change: (store: ICliStateStore) => void): void {
        try {
            const store = this.executionContext?.services
                .getRequired<ICliStateStoreManager>(CliStateStoreManager_TOKEN)
                .getStateStore('theme');
            if (!store) return;
            change(store);
            store.persist().catch(() => {});
        } catch {
            // Services are not set up yet: the terminal alone has the theme
        }
    }

    /**
     * Get the underlying xterm.js Terminal instance.
     */
    getTerminal(): Terminal {
        return this.terminal;
    }

    /**
     * Get the execution context.
     */
    getContext(): CliExecutionContext {
        return this.executionContext;
    }

    /**
     * Get the command processor registry.
     */
    getRegistry(): CliCommandProcessorRegistry {
        return this.registry;
    }

    /**
     * `true` once boot has completed: modules are set up and the terminal
     * accepts input. `onAfterBoot` hooks (welcome message) run right after.
     */
    get isBooted(): boolean {
        return this._isBooted;
    }

    /**
     * Resolves when boot has completed (see `isBooted`). Never rejects; if
     * `start()` fails it stays pending.
     */
    get booted(): Promise<void> {
        return this.bootedPromise;
    }

    /**
     * Timestamp (ms since epoch) when the engine finished starting.
     */
    get startedAt(): number | undefined {
        return this._startedAt;
    }

    /**
     * Execute a command programmatically, behaving the same as if the user
     * typed it and pressed Enter: echoes the command, adds it to history,
     * executes it, and shows a new prompt afterwards.
     */
    async execute(command: string): Promise<void> {
        if (!this.executionContext) return;

        const ctx = this.executionContext;

        // Echo the command as if the user typed it and pressed Enter
        ctx.showPrompt({ reset: true });
        this.terminal.write(command + '\r\n');

        await ctx.submitCommand(command);
    }

    /**
     * Capture a snapshot of the current engine state.
     * Can only be called after start().
     */
    snapshot(): CliEngineSnapshot {
        if (!this.executionContext) {
            throw new Error('Cannot snapshot before engine has started');
        }

        const stateStoreManager =
            this.executionContext.services.getRequired<ICliStateStoreManager>(
                CliStateStoreManager_TOKEN,
            );

        return {
            version: 1,
            timestamp: Date.now(),
            terminal: {
                serializedBuffer: this.serializeAddon.serialize(),
                cols: this.terminal.cols,
                rows: this.terminal.rows,
            },
            commandHistory: this.executionContext.commandHistory.getHistory(),
            stateStores: stateStoreManager.getStoreEntries(),
        };
    }

    /**
     * Restore engine state from a snapshot.
     * Note: If the target terminal has different dimensions than the snapshot
     * source, the restored content may reflow differently.
     */
    private async restoreSnapshot(snap: CliEngineSnapshot): Promise<void> {
        // Restore terminal buffer (await the write to ensure buffer is fully applied).
        // Clear first: this engine's own boot may have written output (plugin
        // warnings) that the snapshot already contains.
        if (snap.terminal.serializedBuffer) {
            await new Promise<void>((resolve) => {
                this.terminal.write(
                    '\x1b[2J\x1b[3J\x1b[H' + snap.terminal.serializedBuffer,
                    resolve,
                );
            });
        }

        // Restore command history
        await this.executionContext.commandHistory.setHistory(
            snap.commandHistory,
        );

        // Restore state stores
        const stateStoreManager =
            this.executionContext.services.getRequired<ICliStateStoreManager>(
                CliStateStoreManager_TOKEN,
            );
        for (const entry of snap.stateStores) {
            const store = stateStoreManager.getStateStore(entry.name);
            store.updateState(entry.state);
        }

        // No showPrompt() here — the serialized buffer already contains
        // the prompt visually. The execution context's CommandLineMode
        // (set up by initializeTerminalListeners) handles new input.
    }

    private handleResize(): void {
        this.resizeListener = () => this.safeFit();
        window.addEventListener('resize', this.resizeListener);

        this.resizeObserver = new ResizeObserver(() => this.safeFit());
        this.resizeObserver.observe(this.container);
        // The screen changes size when the cells do (font size, a web font
        // arriving late), while the container stays the same: refit then too
        const screen = this.terminal?.element?.querySelector('.xterm-screen');
        if (screen) this.resizeObserver.observe(screen);
    }

    /**
     * Call fitAddon.fit() only when the container has non-zero dimensions.
     * Prevents xterm from reflowing to minimal columns when the container
     * is hidden (e.g., via [hidden] or display:none on an ancestor).
     */
    private safeFit(): void {
        if (this.container.offsetWidth > 0 && this.container.offsetHeight > 0) {
            const oldCols = this.terminal.cols;
            this.fitAddon.fit();
            if (this.executionContext && oldCols !== this.terminal.cols) {
                this.resizeVersion++;
                if (!this.resizeScheduled) {
                    this.resizeScheduled = true;
                    this.deferResizeFix();
                }
            }
        }
    }

    /**
     * Chain write callbacks until the resize version stabilises.
     * Only the very last callback (version match) applies the fix,
     * so intermediate resize events cannot leave stale artefacts.
     */
    private deferResizeFix(): void {
        if (this.resizeVersion < 0) return; // destroyed
        const version = this.resizeVersion;
        this.terminal.write('', () => {
            if (this.resizeVersion < 0) return; // destroyed during wait
            if (this.resizeVersion !== version) {
                // Another resize happened — keep deferring
                this.deferResizeFix();
                return;
            }
            this.resizeScheduled = false;
            this.executionContext?.handleTerminalResize();
        });
    }
}
