import {
    ICliCommandChildProcessor,
    ICliCommandProcessor,
    ICliHistoryRedactors_TOKEN,
    ICliModule,
    ICliPermissionRegistry_TOKEN,
} from '@qodalis/cli-core';
import { CliBoot, CliCommandProcessorRegistry } from '@qodalis/cli';
import { createServerModule } from '../lib/module';

/**
 * The real reload order: packages restored by `pkg` boot before the built-in
 * `server` module, so extensions of `server` (server-jobs, server-logs) reach
 * the registry before their host.
 */
function extensionModule(name: string, sub: string): ICliModule {
    const processor: ICliCommandProcessor = {
        command: 'server',
        description: `Extends server with ${sub}`,
        extendsProcessor: true,
        async processCommand() {},
        processors: [
            {
                command: sub,
                description: sub,
                async processCommand() {},
            },
        ],
    };
    return {
        apiVersion: 3,
        name,
        version: '1.0.0',
        description: name,
        processors: [processor],
    };
}

function mockContext(): any {
    const noop = () => {};
    const store = {
        getState: () => ({}),
        updateState: noop,
        select: () => ({ subscribe: () => ({ unsubscribe: noop }) }),
        subscribe: () => ({ unsubscribe: noop }),
        persist: async () => {},
        initialize: async () => {},
    };
    const kv = {
        get: async () => undefined,
        set: async () => {},
        remove: async () => {},
        clear: async () => {},
    };
    const services: any = {
        get: (token: string) =>
            token === 'cli-state-store-manager'
                ? {
                      getProcessorStateStore: () => store,
                      getStateStore: () => store,
                      getStoreEntries: () => [],
                  }
                : token === ICliHistoryRedactors_TOKEN || token === ICliPermissionRegistry_TOKEN
                  ? { register: noop }
                  : kv,
        getAll: () => [],
        getRequired: () => kv,
        set: noop,
    };
    return {
        writer: {
            write: noop,
            writeln: noop,
            writeWarning: noop,
            writeError: noop,
            writeSuccess: noop,
            writeInfo: noop,
            wrapInColor: (t: string) => t,
        },
        logger: { log: noop, info: noop, warn: noop, error: noop, debug: noop },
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

describe('extension of a built-in command booted before its host', () => {
    let registry: CliCommandProcessorRegistry;
    let boot: CliBoot;
    let context: any;

    beforeEach(() => {
        registry = new CliCommandProcessorRegistry();
        context = mockContext();
        boot = new CliBoot(registry, context.services);
    });

    const bootModule = (m: ICliModule) =>
        (boot as any).bootModule(m, context) as Promise<void>;

    const subs = (p?: ICliCommandProcessor) =>
        (p?.processors ?? []).map((s) => s.command);

    it('keeps `server jobs` and the built-in `server list`', async () => {
        await bootModule(extensionModule('fake-jobs', 'jobs'));
        await bootModule(createServerModule());

        const host = registry.findProcessor('server', []);
        expect(host).toBeDefined();
        expect(host!.extendsProcessor).toBeFalsy();
        expect(subs(host)).toContain('jobs');
        expect(subs(host)).toContain('list');

        const jobs = registry.findProcessor('server', ['jobs']);
        expect(jobs).toBeDefined();
        expect((jobs as ICliCommandChildProcessor).parent).toBe(host);
        expect(registry.findProcessor('server', ['list'])).toBeDefined();
        expect(registry.processors.filter((p) => p.command === 'server').length).toBe(1);
    });

    it('keeps several extensions (jobs and logs)', async () => {
        await bootModule(extensionModule('fake-jobs', 'jobs'));
        await bootModule(extensionModule('fake-logs', 'logs'));
        await bootModule(createServerModule());

        const host = registry.findProcessor('server', []);
        expect(subs(host)).toEqual(
            jasmine.arrayContaining(['jobs', 'logs', 'list']),
        );
        for (const name of ['jobs', 'logs']) {
            const sub = registry.findProcessor('server', [name]);
            expect(sub).toBeDefined();
            expect((sub as ICliCommandChildProcessor).parent).toBe(host);
        }
    });

    it('keeps working when the host boots first', async () => {
        await bootModule(createServerModule());
        await bootModule(extensionModule('fake-jobs', 'jobs'));

        const host = registry.findProcessor('server', []);
        expect(subs(host)).toEqual(jasmine.arrayContaining(['jobs', 'list']));
        expect(
            (registry.findProcessor('server', ['jobs']) as ICliCommandChildProcessor)
                .parent,
        ).toBe(host);
    });
});
