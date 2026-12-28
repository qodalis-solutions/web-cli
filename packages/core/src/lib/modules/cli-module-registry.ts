import { ICliModule } from '../interfaces';
import { API_VERSION } from '../version';

/**
 * Why a module built for an older plugin API is not loaded. The same text is
 * shown at boot, after boot and by `pkg add`.
 */
export function apiVersionRefusal(
    name: string,
    apiVersion: number | undefined,
): string {
    return `Plugin "${name}" was built for CLI ${apiVersion ?? 'unknown'}. Install a version for CLI ${API_VERSION}.`;
}

/** Whether a module's `apiVersion` is below what this runtime loads (a missing one counts). */
export function isApiVersionRefused(module: ICliModule): boolean {
    const apiVersion = module.apiVersion;
    return typeof apiVersion !== 'number' || apiVersion < API_VERSION;
}

/**
 * Registry that tracks loaded web CLI modules (frontend plugins) and dispatches
 * boot handlers when new modules are registered (including dynamically via UMD).
 *
 * This registry is for **browser-side web plugins only**. Backend server
 * processors (Node/Python/.NET) have their own registries and do not use
 * this class or the `apiVersion` gating mechanism.
 */
export class CliModuleRegistry {
    private readonly modules = new Map<string, ICliModule>();
    private readonly bootHandlers: ((module: ICliModule) => Promise<void>)[] =
        [];
    private readonly unregisterHandlers: ((module: ICliModule) => void)[] = [];
    /** Names of the modules the host provides (bundled with the app). */
    private readonly bundled = new Set<string>();
    /** Registrations whose boot handlers are still running. */
    private readonly inFlight = new Set<Promise<void>>();

    /** The reason a module was refused (by name), until it registers acceptably. */
    private readonly refusals = new Map<string, string>();

    /** Every refusal in order: `refusalsSince` tells what one registration (e.g. a `pkg add`) caused. */
    private readonly refusalLog: string[] = [];

    /** Optional warning callback — set by the engine to route through ICliLogger */
    onWarn?: (message: string) => void;

    /**
     * Register a handler that is called whenever a new module is registered.
     */
    onModuleBoot(handler: (module: ICliModule) => Promise<void>): void {
        this.bootHandlers.push(handler);
    }

    /**
     * Register a web plugin module and notify all boot handlers.
     * Modules whose `apiVersion` is below the runtime's `API_VERSION` are
     * skipped with a warning — this ensures only compatible frontend plugins load.
     */
    register(module: ICliModule): Promise<void> {
        const registration = this.registerInternal(module);
        this.inFlight.add(registration);
        const done = () => this.inFlight.delete(registration);
        registration.then(done, done);
        return registration;
    }

    /**
     * Resolve once every registration in progress (including ones started
     * meanwhile, e.g. a plugin loading another) has finished booting.
     */
    async whenIdle(): Promise<void> {
        while (this.inFlight.size > 0) {
            await Promise.allSettled([...this.inFlight]);
        }
    }

    private async registerInternal(module: ICliModule): Promise<void> {
        if (isApiVersionRefused(module)) {
            const msg = apiVersionRefusal(module.name, module.apiVersion);
            this.refusals.set(module.name, msg);
            this.refusalLog.push(msg);
            if (this.onWarn) {
                this.onWarn(msg);
            } else {
                console.warn(msg);
            }
            return;
        }
        this.refusals.delete(module.name);
        this.modules.set(module.name, module);
        for (const handler of this.bootHandlers) {
            try {
                await handler(module);
            } catch (e) {
                const msg = `[CLI] Boot handler failed for module "${module.name}": ${e instanceof Error ? e.message : e}`;
                if (this.onWarn) {
                    this.onWarn(msg);
                } else {
                    console.warn(msg);
                }
            }
        }
    }

    /**
     * For the engine only (plugins must not call it). Record that a registered module could not boot (e.g. a provider it declares was refused) and
     * drop it: it counts as not loaded, no unregister handler runs (nothing of it was booted), and
     * `refusalsSince` reports `message` to the installer that brought it.
     */
    reject(name: string, message: string): void {
        this.modules.delete(name);
        this.refusals.set(name, message);
        this.refusalLog.push(message);
    }

    /** A point in the refusals, for `refusalsSince`. */
    refusalMark(): number {
        return this.refusalLog.length;
    }

    /** The refusal messages recorded after `mark` (whatever the modules are named). */
    refusalsSince(mark: number): string[] {
        return this.refusalLog.slice(mark);
    }

    /** Why the module of that name was refused (`apiVersion` too old), if it was. */
    getRefusal(name: string): string | undefined {
        return this.refusals.get(name);
    }

    /**
     * Register a handler that is called when a module is unregistered,
     * e.g. so its processors can be removed.
     */
    onModuleUnregister(handler: (module: ICliModule) => void): void {
        this.unregisterHandlers.push(handler);
    }

    /**
     * Unregister a module and notify all unregister handlers. A module
     * registered again afterwards (e.g. a newer version) boots again.
     * Returns the removed module, or `undefined` when it was not registered.
     */
    unregister(name: string): ICliModule | undefined {
        const module = this.modules.get(name);
        if (!module) return undefined;
        this.modules.delete(name);
        for (const handler of this.unregisterHandlers) {
            try {
                handler(module);
            } catch (e) {
                const msg = `[CLI] Unregister handler failed for module "${name}": ${e instanceof Error ? e.message : e}`;
                if (this.onWarn) {
                    this.onWarn(msg);
                } else {
                    console.warn(msg);
                }
            }
        }
        return module;
    }

    /**
     * Get a module by name.
     */
    getModule(name: string): ICliModule | undefined {
        return this.modules.get(name);
    }

    /**
     * Get all registered modules.
     */
    getAll(): ICliModule[] {
        return Array.from(this.modules.values());
    }

    /**
     * Track a module without triggering boot handlers.
     * Used by the boot service for statically-provided modules that are
     * already being booted through the normal pipeline.
     */
    track(module: ICliModule): void {
        this.modules.set(module.name, module);
    }

    /**
     * Mark modules as provided by the host (bundled with the app), as opposed
     * to plugins loaded at runtime (`pkg add`). The engine marks the modules
     * the host passes to it before booting any.
     */
    markBundled(names: Iterable<string>): void {
        for (const name of names) {
            this.bundled.add(name);
        }
    }

    /**
     * Whether the host provides the module `name` (bundled with the app).
     */
    isBundled(name: string): boolean {
        return this.bundled.has(name);
    }

    /**
     * Names of the modules the host provides.
     */
    getBundledNames(): string[] {
        return Array.from(this.bundled);
    }

    /**
     * Check if a module is registered.
     */
    has(name: string): boolean {
        return this.modules.has(name);
    }
}
