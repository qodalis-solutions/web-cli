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
 */
export const bootCliModule = async (module: ICliModule): Promise<void> => {
    if (typeof window !== 'undefined' && (window as any).__cliModuleRegistry) {
        await (window as any).__cliModuleRegistry.register(module);
    }
};
