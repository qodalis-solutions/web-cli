import {
    CliProvider,
    ICliBootLog,
    ICliBootLog_TOKEN,
    ICliCompletionProvider_TOKEN,
    ICliEventBus_TOKEN,
    ICliExecutionContext,
    ICliHistoryRedactors_TOKEN,
    ICliModule,
    ICliCommandProcessorRegistry_TOKEN,
    lazyCommands,
    ICliServerAuthService_TOKEN,
} from '@qodalis/cli-core';
import { CliServerAuthService } from './cli-server-auth.service';
import { manifest } from './commands.manifest';
import { CliServerManager, CliServerManager_TOKEN } from './cli-server-manager';
import { CliServerNameCompletionProvider } from './cli-server-name-completion-provider';
import { redactSecrets } from './linked/cli-linked-servers';
import { restoreLinkedServers } from './linked/cli-linked-servers-runtime';
import { API_VERSION, LIBRARY_VERSION } from './version';

export const SERVER_MODULE_NAME = '@qodalis/cli-server';

/**
 * The server client as a module (`createServerModule()` makes a new one; `serverModule` is the shared one). Its `bootPriority` (-100) makes it boot before
 * every other module, the core module with the built-in commands included
 * (boot orders modules by `bootPriority`, wherever the host lists it), and it
 * connects in its own `onInit`, so the proxy commands exist when the plugins
 * start and see the built-in commands the way they did when the engine
 * connected the servers itself: it registers the auth service and the server
 * manager, connects to `options.servers` (one boot step each), reconnects the
 * servers the user linked, and adds the server-name completion and the
 * history redactor that hides the linked servers' tokens.
 */
export function createServerModule(): ICliModule {
    return {
        apiVersion: API_VERSION,
        name: SERVER_MODULE_NAME,
        version: LIBRARY_VERSION,
        description: 'Remote server command integration',
        priority: -10,
        bootPriority: -100,
        // `server` and `ssh` load on first use; the connection part below is eager
        processors: lazyCommands(manifest, () => import('./commands')),
        permissions: [
            {
                name: 'shell:execute',
                description: 'Open a remote shell on a server (ssh)',
            },
        ],
        services: [] as CliProvider[],
        async onInit(context) {
            await connectServers(context);
        },
        async onDestroy(context) {
            teardown(context);
        },
    };
}

/**
 * What one `onInit` set up in one terminal, so `onDestroy` can take it all
 * back (`pkg remove server`, and `pkg update server`, which unloads before it
 * boots the new version).
 */
interface ServerModuleState {
    manager?: CliServerManager;
    /** The auth service is sealed (nobody may replace what signs the requests); only this provider can remove it */
    authProvider: CliProvider;
    managerProvider: CliProvider;
    completionProvider: CliProvider;
    unregisterRedactor?: () => void;
}

const states = new WeakMap<object, ServerModuleState>();

function teardown(context: ICliExecutionContext): void {
    const { services } = context;
    const state = states.get(services);
    if (!state) return;
    states.delete(services);
    // Connections, health checks, event sockets, proxy and bare-name commands
    state.manager?.dispose();
    state.unregisterRedactor?.();
    // What this init did not get to set is not there: a refusal for it is not an error here
    const take = (token: unknown, provider: CliProvider) => {
        try {
            services.remove?.(token, provider);
        } catch {
            // sealed by someone else
        }
    };
    take(ICliCompletionProvider_TOKEN, state.completionProvider);
    take(CliServerManager_TOKEN, state.managerProvider);
    take(ICliServerAuthService_TOKEN, state.authProvider);
}

async function connectServers(context: ICliExecutionContext): Promise<void> {
    const { services } = context;
    const bootLog = services.get<ICliBootLog>(ICliBootLog_TOKEN);

    // A second init in the same terminal (a module that was not unloaded first): start clean
    teardown(context);

    const authProvider: CliProvider = {
        provide: ICliServerAuthService_TOKEN,
        useValue: new CliServerAuthService(services),
        sealed: true,
    };
    const managerProvider: CliProvider = {
        provide: CliServerManager_TOKEN,
        useClass: CliServerManager,
        deps: [
            ICliCommandProcessorRegistry_TOKEN,
            ICliServerAuthService_TOKEN,
            ICliEventBus_TOKEN,
        ],
    };
    const completionProvider: CliProvider = {
        provide: ICliCompletionProvider_TOKEN,
        useValue: undefined,
        multi: true,
    };
    // Recorded as each part is set, so an init that fails half-way is taken back by the next init or the unload
    const state: ServerModuleState = { authProvider, managerProvider, completionProvider };
    states.set(services, state);
    let manager!: CliServerManager;
    try {
        services.set([authProvider]);
        services.set([managerProvider]);
        manager = state.manager = services.getRequired<CliServerManager>(CliServerManager_TOKEN);
        completionProvider.useValue = new CliServerNameCompletionProvider(manager);
        // Before anything that awaits or can throw (onInit errors are only
        // logged): a failed connection must never leave the linked servers'
        // tokens unredacted in the history.
        state.unregisterRedactor = services.get(ICliHistoryRedactors_TOKEN)?.register(redactSecrets);
        services.set([completionProvider]);
    } catch (e) {
        // Half set up: take back what was set, so the next init (or an unload) starts clean
        teardown(context);
        throw e;
    }

    // The same logger reports reconnects (and servers linked later); the
    // boot log ignores entries once boot is finished.
    const logger = {
        warn: (msg: string) => {
            context.logger.warn(msg);
            bootLog?.warn(msg);
            bootLog?.completeStep(msg);
        },
        info: (msg: string) => {
            context.logger.info(msg);
            bootLog?.ok(msg);
            bootLog?.completeStep(msg);
        },
    };
    manager.configure(logger, context.backgroundServices, context.logger);

    const servers = context.options?.servers;
    if (servers && servers.length > 0) {
        // One boot step per server, completed with the server's name
        bootLog?.addSteps(servers.filter((s) => s.enabled !== false).length);
        bootLog?.setCurrent('Connecting to servers');
        await manager.connectAll(
            servers,
            logger,
            context.backgroundServices,
            context.logger,
        );
    }
    await restoreLinkedServers(context, manager, logger.warn);

    // The module's own step (the boot service completes it)
    bootLog?.setCurrent(`Setting up ${SERVER_MODULE_NAME}`);
}

export const serverModule: ICliModule = createServerModule();
