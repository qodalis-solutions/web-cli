import {
    ICliBootLog_TOKEN,
    ICliCommandProcessorRegistry_TOKEN,
    ICliModuleRegistry_TOKEN,
    ICliSyntaxHighlighterRegistry_TOKEN,
    createCliToken,
} from '@qodalis/cli-core';
import type {
    CliModuleRegistry,
    ICliCommandProcessorRegistry,
    ICliKeyValueStore,
    ICliPingServerService,
} from '@qodalis/cli-core';
import type { ICliStateStoreManager } from './state/cli-state-store-manager';
import type { CliCommandHistory } from './services/cli-command-history';
import type { CliBootLog } from './services/cli-boot-log';
import type { CliBackgroundServiceRegistry } from './services/background/cli-background-service-registry';
import type { CliPackageManagerService } from './services/cli-package-manager';
import type { CliPackageRestorer } from './services/cli-installed-packages-restore';
import type { SyntaxHighlighterRegistry } from './editor/syntax/registry';

/**
 * Framework-agnostic token for the CLI command processor registry.
 * Used as a key in the service provider to retrieve the registry.
 */
export const CliProcessorsRegistry_TOKEN = createCliToken<ICliCommandProcessorRegistry>(ICliCommandProcessorRegistry_TOKEN);

/**
 * Framework-agnostic token for the CLI state store manager.
 * Used as a key in the service provider to retrieve the state store manager.
 */
export const CliStateStoreManager_TOKEN = createCliToken<ICliStateStoreManager>('cli-state-store-manager');

/**
 * Framework-agnostic token for the CLI command history service.
 * Used as a key in the service provider to retrieve the command history.
 */
export const CliCommandHistory_TOKEN = createCliToken<CliCommandHistory>('cli-command-history');

/**
 * Framework-agnostic token for the CLI ping server service.
 * Used as a key in the service provider to retrieve the ping server service.
 */
export const ICliPingServerService_TOKEN = createCliToken<ICliPingServerService>('cli-ping-server-service');

/**
 * Framework-agnostic token for the CLI module registry.
 * Used as a key in the service provider to retrieve the module registry.
 */
export const CliModuleRegistry_TOKEN = createCliToken<CliModuleRegistry>(ICliModuleRegistry_TOKEN);

/**
 * The live boot report (`CliBootLog`) while the CLI starts. Processors and
 * modules can add steps and lines from `initialize`/`onInit`; it ignores
 * entries once boot has finished.
 */
export const CliBootLog_TOKEN = createCliToken<CliBootLog>(ICliBootLog_TOKEN);

/**
 * Framework-agnostic token for the CLI background service registry.
 * Used as a key in the service provider to retrieve the background service registry.
 */
export const CliBackgroundServiceRegistry_TOKEN = createCliToken<CliBackgroundServiceRegistry>('cli-background-service-registry');

/**
 * Framework-agnostic token for the CLI package manager service.
 * Used as a key in the service provider to retrieve the package manager.
 */
export const CliPackageManagerService_TOKEN = createCliToken<CliPackageManagerService>('cli-package-manager-service');

/**
 * What loaded the saved packages at boot (sources, saved list); the `pkg` command continues with it when it loads.
 */
export const CliPackageRestorer_TOKEN = createCliToken<CliPackageRestorer>('cli-package-restorer');

/**
 * Framework-agnostic token for the CLI key-value store.
 * Used as a key in the service provider to retrieve the persistent storage.
 */
export const CliKeyValueStore_TOKEN = createCliToken<ICliKeyValueStore>('cli-key-value-store');

/**
 * Framework-agnostic token for the syntax highlighter registry.
 * Used as a key in the service provider to retrieve the syntax highlighter registry.
 */
export const SyntaxHighlighterRegistry_TOKEN = createCliToken<SyntaxHighlighterRegistry>(ICliSyntaxHighlighterRegistry_TOKEN);
