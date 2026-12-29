import { enums } from '../models';
import { constants } from '../constants';
import { ICliExecutionContext, ICliModule } from '../interfaces';
import { utils } from '../utils';
import { CliModuleRegistry } from './cli-module-registry';

export {
    CliModuleRegistry,
    apiVersionRefusal,
    isApiVersionRefused,
} from './cli-module-registry';

/** Set while an injection holds the page's global registry (see `holdPageRegistry`). */
let held = false;
/** The registry an engine booted during the hold wants as the page default afterwards. */
let pendingDefault: CliModuleRegistry | undefined;

/**
 * Make `registry` the page's default (what a bundle's `bootCliModule` registers into) at engine
 * boot. For the engine only (plugins must not call it). While an injection holds the global it only records the default, applied on release.
 */
export const setPageRegistry = (registry: CliModuleRegistry): void => {
    if (held) {
        pendingDefault = registry;
    } else {
        (window as any).__cliModuleRegistry = registry;
    }
};

/**
 * For the engine only (plugins must not call it). Point the page's global registry at `registry` until the returned release runs: the bundle being
 * injected registers there, whichever engine boots meanwhile. The release gives the global to the
 * latest default set meanwhile (`setPageRegistry`), else back to what was there, unless something
 * else set it directly. One hold at a time (the engine runs injections through a queue).
 */
export const holdPageRegistry = (registry: CliModuleRegistry): (() => void) => {
    const w = window as any;
    const previous = w.__cliModuleRegistry;
    held = true;
    pendingDefault = undefined;
    w.__cliModuleRegistry = registry;
    return () => {
        held = false;
        if (pendingDefault) w.__cliModuleRegistry = pendingDefault;
        else if (w.__cliModuleRegistry === registry) w.__cliModuleRegistry = previous;
        pendingDefault = undefined;
    };
};

/** Marks the tokens the engine issues, so a token of an engine that is gone is told from one nobody issued. */
const INJECTION_TOKEN_PREFIX = 'cli-injection-';
let injectionCounter = 0;
/**
 * Page-wide: injection token → the registry of the engine that injected the script. Kept on `window`: a
 * plugin bundle carries its own copy of this module and reads the engine's entries through the page.
 */
const injectionTargets = (): Map<string, CliModuleRegistry> => {
    const w = window as any;
    return (w.__cliInjectionTargets ??= new Map<string, CliModuleRegistry>());
};

/**
 * For the engine only (plugins must not call it). A new token for one injected script: the engine puts it
 * on the script element (`data-cli-injection`) so the bundle can name its target (see `currentInjection`).
 */
export const createInjectionToken = (): string =>
    `${INJECTION_TOKEN_PREFIX}${++injectionCounter}-${Math.random().toString(36).slice(2, 8)}`;

/**
 * For the engine only (plugins must not call it). A bundle that names `token` registers into `registry`,
 * whichever engine booted last. Returns a function that removes the entry (a registration with the token
 * is then dropped).
 */
export const registerInjectionTarget = (token: string, registry: CliModuleRegistry): (() => void) => {
    injectionTargets().set(token, registry);
    return () => {
        if (injectionTargets().get(token) === registry) injectionTargets().delete(token);
    };
};

/** For the engine only (plugins must not call it). Forget every token of `registry`'s engine (it was destroyed). */
export const dropInjectionTargets = (registry: CliModuleRegistry): void => {
    const targets = injectionTargets();
    for (const [token, target] of targets) {
        if (target === registry) targets.delete(token);
    }
};

/**
 * The token of the script that is running right now, or `undefined` (not run by the engine's script
 * loader, or already past its synchronous part). A bundle that registers after an `await` reads it
 * first and passes it on: `const injection = currentInjection(); ...; bootCliModule(module, { injection })`.
 */
export const currentInjection = (): string | undefined => {
    if (typeof document === 'undefined') return undefined;
    const script = document.currentScript as HTMLScriptElement | null;
    return script?.dataset?.['cliInjection'] || undefined;
};

export const initializeBrowserEnvironment = ({
    context,
    registry,
}: {
    context: ICliExecutionContext;
    registry: CliModuleRegistry;
}): void => {
    // Expose the registry as the single clean global for UMD module loading
    setPageRegistry(registry);

    // Expose core utilities and boot functions for UMD modules
    (window as any).cliCore = {
        ...constants,
        ...utils,
        ...enums,
        bootCliModule,
        currentInjection,
    };

    // Safety warning for any UMD module trying to use Angular decorators
    Object.defineProperty(window, 'ngCore', {
        configurable: true,
        get() {
            console.warn(
                'CLI: Angular decorators are not supported in UMD modules. ' +
                    'Use plain classes instead.',
            );
            return { Injectable: () => () => {} };
        },
    });
};

/**
 * Boot a CLI module by registering it with the global module registry.
 * Used by UMD entrypoints to register themselves when loaded dynamically.
 *
 * The module goes to the engine that injected the script: the one named by `options.injection`, else by
 * the script that is running now (`currentInjection`). A bundle that registers late passes the token it
 * read while its script ran. A token of an engine that is gone drops the registration; without a token
 * (or one nobody issued) the module goes to the page's registry.
 */
export const bootCliModule = async (
    module: ICliModule,
    options?: { injection?: string },
): Promise<void> => {
    if (typeof window === 'undefined') return;
    const injection = options?.injection ?? currentInjection();
    let registry: CliModuleRegistry | undefined;
    if (injection?.startsWith(INJECTION_TOKEN_PREFIX)) {
        registry = injectionTargets().get(injection);
        if (!registry) return;
    } else {
        registry = (window as any).__cliModuleRegistry;
    }
    await registry?.register(module);
};
