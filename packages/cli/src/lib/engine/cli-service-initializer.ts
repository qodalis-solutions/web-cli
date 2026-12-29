import { offerNumberedCommands } from '../context/command-offer';
import {
    cliAccessMetadataGuards,
    ICliCommandGuard_TOKEN,
    ICliPermissionRegistry_TOKEN,
} from '@qodalis/cli-core';
import { CliPermissionRegistry } from '../services/cli-permission-registry';
import { CliEventBus } from '../services/cli-event-bus';
import {
    CliProvider,
    ICliEventBus_TOKEN,
    ICliDragDropService_TOKEN,
    ICliTranslationService_TOKEN,
    ICliCommandOffers_TOKEN,
    ICliHistoryRedactors_TOKEN,
    ICliWasmAccelerator,
    ICliWasmAccelerator_TOKEN,
    ICliDiagnostics_TOKEN,
} from '@qodalis/cli-core';
import { CliDiagnostics } from '../services/cli-diagnostics';
import { getAccelerator } from '../wasm';
import { SyntaxHighlighterRegistry } from '../editor/syntax/registry';
import {
    JsonHighlighter,
    HtmlHighlighter,
    MarkdownHighlighter,
    YamlHighlighter,
} from '../editor/syntax/highlighters';
import { CliCommandProcessorRegistry } from '../registry/cli-command-processor-registry';
import { CliServiceContainer } from '../services/cli-service-container';
import { CliLogger } from '../services/cli-logger';
import { CliCommandHistory } from '../services/cli-command-history';
import { CliHistoryRedactors } from '../services/cli-history-redactors';
import { createSecretRedactor } from '../services/cli-secret-redactor';
import { CliStateStoreManager } from '../state/cli-state-store-manager';
import { CliKeyValueStore } from '../storage/cli-key-value-store';
import {
    CliCommandHistory_TOKEN,
    CliKeyValueStore_TOKEN,
    CliProcessorsRegistry_TOKEN,
    CliStateStoreManager_TOKEN,
    ICliPingServerService_TOKEN,
    SyntaxHighlighterRegistry_TOKEN,
} from '../tokens';
import { CliDefaultPingServerService } from '../services/defaults/cli-default-ping-server.service';
import {
    CliEnvironment,
    ICliEnvironment_TOKEN,
} from '../services/cli-environment';
import {
    CliProcessRegistry,
    CliProcessRegistry_TOKEN,
} from '../services/cli-process-registry';
import { CliDragDropService } from '../services/cli-drag-drop.service';
import { CliTranslationService } from '../services/cli-translation-service';
import { cliScriptRunner, ICliScriptRunner_TOKEN } from '../executor/cli-script-runner';

export interface InitializeServicesOptions {
    registry: CliCommandProcessorRegistry;
    pendingServices: CliProvider[];
    dragDropService?: CliDragDropService;
}

export interface InitializeServicesResult {
    services: CliServiceContainer;
    events: CliEventBus;
    logger: CliLogger;
    commandHistory: CliCommandHistory;
    stateStoreManager: CliStateStoreManager;
    processRegistry: CliProcessRegistry;
    translator: CliTranslationService;
}

/**
 * Build and populate the service container with all core services.
 * Takes the registry, pending (user-registered) services, and the drag-drop
 * service instance, and returns all initialized services ready for wiring
 * into the execution context.
 */
export async function initializeServices(
    options: InitializeServicesOptions,
): Promise<InitializeServicesResult> {
    const { registry, pendingServices, dragDropService } = options;

    // Initialize storage (IndexedDB)
    const store = new CliKeyValueStore();
    await store.initialize();

    // Build service container
    const services = new CliServiceContainer();
    const logger = new CliLogger();
    const historyRedactors = new CliHistoryRedactors();
    // Always on: a host without `@qodalis/cli-system` keeps its secrets out of the history too
    historyRedactors.register(createSecretRedactor(() => registry.processors));
    const commandHistory = new CliCommandHistory(store, historyRedactors);
    await commandHistory.initialize();

    services.set([
        { provide: CliKeyValueStore_TOKEN, useValue: store, sealed: true },
    ]);

    const stateStoreManager = new CliStateStoreManager(services, registry);
    const processRegistry = new CliProcessRegistry();

    services.set([
        {
            provide: CliStateStoreManager_TOKEN,
            useValue: stateStoreManager,
            sealed: true,
        },
        {
            provide: CliProcessorsRegistry_TOKEN,
            useValue: registry,
            sealed: true,
        },
        {
            provide: ICliCommandOffers_TOKEN,
            useValue: { offer: offerNumberedCommands },
            sealed: true,
        },
        {
            provide: ICliHistoryRedactors_TOKEN,
            useValue: historyRedactors,
            sealed: true,
        },
        {
            provide: CliCommandHistory_TOKEN,
            useValue: commandHistory,
            sealed: true,
        },
        {
            provide: CliProcessRegistry_TOKEN,
            useValue: processRegistry,
            sealed: true,
        },
    ]);

    // Apply pending services registered before start()
    if (pendingServices.length > 0) {
        services.set(pendingServices);
    }

    // Register default services only if not already provided
    const pendingTokens = new Set(pendingServices.map((s) => s.provide));

    if (!pendingTokens.has(ICliPingServerService_TOKEN)) {
        services.set([
            {
                provide: ICliPingServerService_TOKEN,
                useClass: CliDefaultPingServerService,
                sealed: true,
            },
        ]);
    }

    // Register syntax highlighter registry with built-in languages
    const syntaxRegistry = new SyntaxHighlighterRegistry();
    syntaxRegistry.register(new JsonHighlighter());
    syntaxRegistry.register(new HtmlHighlighter());
    syntaxRegistry.register(new MarkdownHighlighter());
    syntaxRegistry.register(new YamlHighlighter());
    services.set([
        {
            provide: SyntaxHighlighterRegistry_TOKEN,
            useValue: syntaxRegistry,
            sealed: true,
        },
        { provide: ICliDiagnostics_TOKEN, useValue: new CliDiagnostics(services), sealed: true },
        {
            // Always the current accelerator: the WebAssembly one replaces the JavaScript one once it loaded
            provide: ICliWasmAccelerator_TOKEN,
            useValue: liveAccelerator(),
            sealed: true,
        },
    ]);

    if (!pendingTokens.has(ICliEnvironment_TOKEN)) {
        services.set([
            {
                provide: ICliEnvironment_TOKEN,
                useClass: CliEnvironment,
                sealed: true,
            },
        ]);
    }

    // Shell-style script runner, used by `sh` / `source` (files plugin)
    services.set([
        { provide: ICliScriptRunner_TOKEN, useValue: cliScriptRunner, sealed: true },
    ]);

    services.set([
        {
            provide: ICliDragDropService_TOKEN,
            useValue: dragDropService,
            sealed: true,
        },
    ]);

    // Access-metadata guards (requireAuth / requiredGroups / requiredPermissions).
    // Inactive until an auth module registers an ICliAuthorizationService.
    services.set(
        cliAccessMetadataGuards.map((guard) => ({
            provide: ICliCommandGuard_TOKEN,
            useValue: guard,
            multi: true,
        })),
    );

    services.set([
        {
            provide: ICliPermissionRegistry_TOKEN,
            useValue: new CliPermissionRegistry(),
            sealed: true,
        },
    ]);

    const translator = new CliTranslationService();
    services.set([
        {
            provide: ICliTranslationService_TOKEN,
            useValue: translator,
            sealed: true,
        },
    ]);

    // The terminal's event bus (in memory, one per terminal)
    const events = new CliEventBus((error, event) =>
        logger.error(`Event handler for "${event.type}" failed:`, error),
    );
    services.set([
        { provide: ICliEventBus_TOKEN, useValue: events, sealed: true },
    ]);
    // `scope: 'user'` stores follow the signed-in user
    stateStoreManager.followUser(events);

    return {
        services,
        events,
        logger,
        commandHistory,
        stateStoreManager,
        processRegistry,
        translator,
    };
}

/** What `getAccelerator()` returns, looked up at every call. */
function liveAccelerator(): ICliWasmAccelerator {
    return {
        textSearch: (...args) => getAccelerator().textSearch(...args),
        textReplaceAll: (...args) => getAccelerator().textReplaceAll(...args),
        prefixMatch: (...args) => getAccelerator().prefixMatch(...args),
        commonPrefix: (...args) => getAccelerator().commonPrefix(...args),
        registerRuleSet: (...args) => getAccelerator().registerRuleSet(...args),
        tokenizeLine: (...args) => getAccelerator().tokenizeLine(...args),
    };
}
