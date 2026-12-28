import { ICliCommandProcessor, ICliModule } from '@qodalis/cli-core';
import { CliBoot } from '../lib/services/cli-boot';
import { CliCommandProcessorRegistry } from '../lib/registry';

const noop = () => undefined;
const store = {
    getState: () => ({}),
    updateState: noop,
    select: () => ({ subscribe: () => ({ unsubscribe: noop }) }),
    subscribe: () => ({ unsubscribe: noop }),
    persist: async () => undefined,
    initialize: async () => undefined,
};
const kv = {
    get: async () => undefined,
    set: async () => undefined,
    remove: async () => undefined,
    clear: async () => undefined,
    register: noop,
    unregister: noop,
};
const stateManager = {
    getProcessorStateStore: () => store,
    getStateStore: () => store,
    getStoreEntries: () => [],
};
const services: any = {
    get: (token: string) => (token === 'cli-state-store-manager' ? stateManager : kv),
    getAll: () => [],
    getRequired: (token: string) => (token === 'cli-state-store-manager' ? stateManager : kv),
    set: noop,
    remove: noop,
};

function makeContext(warnings: string[], written: string[]): any {
    return {
        writer: {
            write: noop,
            writeln: noop,
            writeWarning: (t: string) => written.push(t),
            writeError: noop,
            writeSuccess: noop,
            writeInfo: noop,
            wrapInColor: (t: string) => t,
        },
        logger: { log: noop, info: noop, warn: (m: string) => warnings.push(m), error: noop, debug: noop },
        spinner: { show: noop, hide: noop },
        translator: { addTranslations: noop },
        services,
        process: { exit: noop },
        onAbort: { subscribe: () => ({ unsubscribe: noop }) },
        options: undefined,
        createInterval: () => ({ clear: noop }),
        createTimeout: () => ({ clear: noop }),
        backgroundServices: {},
    };
}

const processor = (command: string): ICliCommandProcessor => ({
    command,
    description: command,
    processCommand: async () => undefined,
});

describe('plugin API 3', () => {
    let registry: CliCommandProcessorRegistry;
    let boot: CliBoot;
    let warnings: string[];
    let written: string[];
    let context: any;

    beforeEach(() => {
        registry = new CliCommandProcessorRegistry();
        boot = new CliBoot(registry, services);
        warnings = [];
        written = [];
        context = makeContext(warnings, written);
    });

    const logged = () => [...warnings, ...written];

    it('refuses a module built for 2 at boot, with the exact text, and boots the rest', async () => {
        const p = processor('oldcmd');
        const old = { apiVersion: 2, name: 'old', processors: [p] } as ICliModule;

        await boot.boot(context, [old]);

        expect(logged()).toContain('Plugin "old" was built for CLI 2. Install a version for CLI 3.');
        expect(registry.findProcessor('oldcmd', [])).toBeUndefined();
        expect(registry.findProcessor('help', [])).toBeDefined();
    });

    it('boots a module built for 3', async () => {
        const p = processor('newcmd');
        await boot.boot(context, [{ apiVersion: 3, name: 'fresh', processors: [p] } as ICliModule]);

        expect(registry.findProcessor('newcmd', [])).toBe(p);
        expect(logged().join('\n')).not.toContain('was built for CLI');
    });

    it('refuses a module registered after boot (the pkg add path) the same way, without throwing', async () => {
        await boot.boot(context, []);
        const p = processor('latecmd');
        const modules = boot.getModuleRegistry();

        await expectAsync(
            modules.register({ apiVersion: 2, name: 'old', processors: [p] } as ICliModule),
        ).toBeResolved();

        expect(logged()).toContain('Plugin "old" was built for CLI 2. Install a version for CLI 3.');
        expect(registry.findProcessor('latecmd', [])).toBeUndefined();
        expect(modules.getModule('old')).toBeUndefined();
        expect(modules.getRefusal('old')).toBe('Plugin "old" was built for CLI 2. Install a version for CLI 3.');
    });

    it('treats a module without apiVersion as refused ("unknown"), as before', async () => {
        const p = processor('nocmd');
        await boot.boot(context, [{ name: 'none', processors: [p] } as unknown as ICliModule]);

        expect(logged()).toContain('Plugin "none" was built for CLI unknown. Install a version for CLI 3.');
        expect(registry.findProcessor('nocmd', [])).toBeUndefined();
    });

    it('lets a module built for a newer CLI (apiVersion above 3) boot, as before', async () => {
        const p = processor('futurecmd');
        await boot.boot(context, [{ apiVersion: 4, name: 'future', processors: [p] } as ICliModule]);

        expect(registry.findProcessor('futurecmd', [])).toBe(p);
        expect(logged().join('\n')).not.toContain('was built for CLI');
    });

    it('forgets a refusal once the module registers acceptably', async () => {
        await boot.boot(context, []);
        const modules = boot.getModuleRegistry();
        await modules.register({ apiVersion: 2, name: 'x', processors: [] } as ICliModule);
        expect(modules.getRefusal('x')).toBeDefined();

        await modules.register({ apiVersion: 3, name: 'x', processors: [] } as ICliModule);
        expect(modules.getRefusal('x')).toBeUndefined();
        expect(modules.getModule('x')).toBeDefined();
    });
});
