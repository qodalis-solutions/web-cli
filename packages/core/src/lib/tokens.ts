import { createCliToken } from './models/services';
import type { ICliAuditService } from './interfaces/audit';
import type { ICliAuthorizationService, ICliPermissionRegistry } from './interfaces/authorization';
import type { ICliCommandProcessorRegistry } from './interfaces/process-registry';
import type { ICliCompletionProvider } from './interfaces/completion';
import type { ICliDiagnostics } from './interfaces/diagnostics';
import type { ICliDragDropService } from './interfaces/drag-drop';
import type { ICliFilePickerProvider } from './interfaces/file-picker';
import type { ICliFileTransferService } from './interfaces/file-transfer';
import type { ICliModule } from './interfaces/services';
import type { ICliHttpClient } from './interfaces/http-client';
import type { ICliPermissionService } from './interfaces/permissions';
import type { ICliProcessRegistry } from './interfaces/process-registry';
import type { ICliSyntaxHighlighterRegistry } from './interfaces/syntax-highlighting';
import type { ICliWasmAccelerator } from './interfaces/wasm-accelerator';
import type { ICliBootLog, ICliCommandOffers, ICliBootMetricsProvider, ICliHistoryRedactors, ICliTranslationService } from './interfaces/services';
import type { ICliSessionsService } from './interfaces/sessions';
import type { ICliKeyValueStore } from './interfaces/state-store';
import type { ICliUserEventService } from './interfaces/user-events';
import type { ICliAuthService, ICliGroupsStoreService, ICliUserSessionService, ICliUsersStoreService } from './interfaces/users';

// ---------------------------------------------------------------------------
// Central registry of all service injection tokens.
// Each token is a typed string key: ICliServiceProvider.get(TOKEN) returns
// the service's type without a type argument.
// ---------------------------------------------------------------------------

/**
 * Token for the CLI user session service.
 */
export const ICliUserSessionService_TOKEN = createCliToken<ICliUserSessionService>('cli-user-session-service');

/**
 * Token for the CLI users store service.
 */
export const ICliUsersStoreService_TOKEN = createCliToken<ICliUsersStoreService>('cli-users-store-service');

/**
 * Token for the CLI groups store service.
 */
export const ICliGroupsStoreService_TOKEN = createCliToken<ICliGroupsStoreService>('cli-groups-store-service');

/**
 * Token for the CLI auth service.
 */
export const ICliAuthService_TOKEN = createCliToken<ICliAuthService>('cli-auth-service');

/**
 * Token for registering completion providers via module services (multi: true).
 */
export const ICliCompletionProvider_TOKEN = createCliToken<ICliCompletionProvider>('cli-completion-provider');

/**
 * Token for the drag-and-drop service.
 */
export const ICliDragDropService_TOKEN = createCliToken<ICliDragDropService>('cli-drag-drop-service');

/**
 * Token for the file transfer service.
 */
export const ICliFileTransferService_TOKEN = createCliToken<ICliFileTransferService>('cli-file-transfer-service');

/**
 * Token for the translation service.
 */
export const ICliTranslationService_TOKEN = createCliToken<ICliTranslationService>('cli-translation-service');

/**
 * Token for the permission service.
 */
export const ICliPermissionService_TOKEN = createCliToken<ICliPermissionService>('cli-permission-service');

/**
 * Token for the file picker provider.
 */
export const ICliFilePickerProvider_TOKEN = createCliToken<ICliFilePickerProvider>('cli-file-picker-provider');

/**
 * Token for the HTTP client service.
 */
export const ICliHttpClient_TOKEN = createCliToken<ICliHttpClient>('cli-http-client');

/**
 * Token for the user event service (lifecycle events).
 */
export const ICliUserEventService_TOKEN = createCliToken<ICliUserEventService>('cli-user-event-service');

/**
 * Token for the audit service (persistent event logging).
 */
export const ICliAuditService_TOKEN = createCliToken<ICliAuditService>('cli-audit-service');

/**
 * Token for the authorization service ({@link ICliAuthorizationService}).
 * Provided by an auth module (e.g. `@qodalis/cli-users`); absent otherwise.
 */
export const ICliAuthorizationService_TOKEN = createCliToken<ICliAuthorizationService>('cli-authorization-service');

/**
 * Token for the permission registry ({@link ICliPermissionRegistry}).
 * Always provided by the CLI engine.
 */
export const ICliPermissionRegistry_TOKEN = createCliToken<ICliPermissionRegistry>('cli-permission-registry');

/**
 * Token for the sessions service ({@link ICliSessionsService}).
 */
export const ICliSessionsService_TOKEN = createCliToken<ICliSessionsService>('cli-sessions-service');

/**
 * Token for the persistent key-value store used by modules (setup state, etc.).
 */
export const ICliKeyValueStore_TOKEN = createCliToken<ICliKeyValueStore>('cli-key-value-store');

/**
 * Token for the boot metrics ({@link ICliBootMetricsProvider}).
 * Always provided by the CLI engine.
 */
export const ICliBootMetrics_TOKEN = createCliToken<ICliBootMetricsProvider>('cli-boot-metrics');

/** Token for the numbered follow-up commands a command offers ({@link ICliCommandOffers}). Always provided by the CLI engine. */
export const ICliCommandOffers_TOKEN = createCliToken<ICliCommandOffers>('cli-command-offers');

/**
 * Token for the history redactors ({@link ICliHistoryRedactors}): modules add
 * patterns that must never reach the command history.
 * Always provided by the CLI engine.
 */
export const ICliHistoryRedactors_TOKEN = createCliToken<ICliHistoryRedactors>('cli-history-redactors');

/**
 * Token for the boot report ({@link ICliBootLog}) while the CLI starts.
 * Provided by the CLI engine; it ignores entries once boot has finished.
 */
export const ICliBootLog_TOKEN = createCliToken<ICliBootLog>('cli-boot-log');

/**
 * Token for the process registry ({@link ICliProcessRegistry}): the commands and
 * background services of this terminal. Always provided by the CLI engine.
 */
export const ICliProcessRegistry_TOKEN = createCliToken<ICliProcessRegistry>('cli-process-registry');

/**
 * Token for the syntax highlighters by file extension ({@link ICliSyntaxHighlighterRegistry}).
 * Provided by the CLI engine; optional for a command that can do without colours.
 */
export const ICliSyntaxHighlighterRegistry_TOKEN = createCliToken<ICliSyntaxHighlighterRegistry>('syntax-highlighter-registry');

/**
 * Token for the fast text routines ({@link ICliWasmAccelerator}): WebAssembly when it
 * loaded, JavaScript otherwise. Provided by the CLI engine; optional.
 */
export const ICliWasmAccelerator_TOKEN = createCliToken<ICliWasmAccelerator>('cli-wasm-accelerator');

/**
 * Token for the read-only view of the engine's internals ({@link ICliDiagnostics}).
 * Provided by the CLI engine; a command that prints from it says so when it is absent.
 */
export const ICliDiagnostics_TOKEN = createCliToken<ICliDiagnostics>('cli-diagnostics');

/**
 * Token for the command processor registry ({@link ICliCommandProcessorRegistry}).
 * Always provided by the CLI engine.
 */
export const ICliCommandProcessorRegistry_TOKEN = createCliToken<ICliCommandProcessorRegistry>('cli-processors-registry');

/** Read-only view of the modules loaded into the CLI (what a plugin may ask the module registry). */
export interface ICliModuleRegistry {
    /** Every loaded module. */
    getAll(): ICliModule[];
}

/**
 * Token for the read-only view of the module registry ({@link ICliModuleRegistry}): the modules loaded into the CLI.
 * Always provided by the CLI engine.
 */
export const ICliModuleRegistry_TOKEN = createCliToken<ICliModuleRegistry>('cli-module-registry');
