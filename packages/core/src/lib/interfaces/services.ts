import { createCliToken } from '../models/services';
import type { CliLogLevel, CliProvider, CliServerCommandDescriptor, CliServerConfig, CliToken } from '../models';
import type { ICliCommandProcessor } from './command-processor';
import type { ICliExecutionContext } from './execution-context';
import type { CliPermissionDefinition } from './authorization';
import type { ICliCommandGuard } from './command-guards';

/**
 * Represents a service that pings the server
 */
export interface ICliPingServerService {
    /**
     * Pings the server
     */
    ping(): Promise<void>;
}

/**
 * Represents a module for the web CLI (frontend).
 *
 * This interface is for **web/frontend plugins only** — browser-side modules
 * that extend the CLI terminal UI (e.g. `@qodalis/cli-guid`, `@qodalis/cli-tetris`).
 *
 * It is **not** related to backend server processors (Node/Python/.NET).
 * Backend command processors implement their own `ICliCommandProcessor` interfaces
 * in their respective server packages and do not use `apiVersion`.
 */
export interface ICliModule {
    /**
     * The web plugin API version this module targets.
     *
     * This is a **frontend-only** concept used by the browser CLI runtime
     * to ensure plugin compatibility. It has no relation to backend server
     * API versioning (e.g. `/api/v1/qcli/`).
     *
     * Modules with `apiVersion` less than the runtime's `API_VERSION` are
     * rejected with a warning at boot time.
     *
     * Use the `API_VERSION` constant exported from `@qodalis/cli-core` to
     * target the current runtime version.
     */
    apiVersion: number;

    /** Unique module identifier, e.g. '@qodalis/cli-guid' */
    name: string;

    /** Semver version string */
    version?: string;

    /** Human-readable description */
    description?: string;

    /** Module names this module depends on (resolved before this module boots) */
    dependencies?: string[];

    /**
     * Order of the module's `onAfterBoot` hook among the modules' hooks: lower first (default: 0).
     * It does not change when the module boots; see `bootPriority`.
     */
    priority?: number;

    /**
     * Order in which modules boot (register services and commands, run
     * `onInit`): lower first, default 0, equal values in the order listed.
     * Modules listed in `dependencies` always boot before the module that
     * depends on them. Separate from `priority`, which orders `onAfterBoot`.
     * It applies to the modules booted at startup (a module registered later boots when it is registered).
     * A module with a negative value, and the dependencies it pulls ahead, boot before the built-in commands.
     */
    bootPriority?: number;

    /** Command processors provided by this module */
    processors?: ICliCommandProcessor[];

    /** Services registered into the shared service container */
    services?: CliProvider[];

    /**
     * Global command guards contributed by this module. They are registered
     * when the module boots and run before every command (across all modules),
     * e.g. authentication or permission checks. See {@link ICliCommandGuard}.
     */
    guards?: ICliCommandGuard[];

    /**
     * Permissions this module uses (`resource:action`), registered in the
     * {@link ICliPermissionRegistry} at boot so they can be listed and granted.
     */
    permissions?: CliPermissionDefinition[];

    /** Module configuration, set via configure() */
    config?: Record<string, any>;

    /**
     * Per-locale translation maps shipped by this module.
     * Keyed by locale code (e.g. 'es', 'fr'), each value is a flat
     * key-value map of translation keys to translated strings.
     *
     * These are automatically registered with the translation service
     * during module boot — no manual onInit() code required.
     *
     * @example
     * translations: {
     *   es: { 'cli.guid.description': 'Generar y validar UUIDs' },
     *   fr: { 'cli.guid.description': 'Générer et valider des UUIDs' },
     * }
     */
    translations?: Record<string, Record<string, string>>;

    /**
     * Returns a configured copy of this module.
     * Modules should narrow the config type via a module-specific interface.
     */
    configure?(config: any): ICliModule;

    /** Called after services are registered and before processors are initialized */
    onInit?(context: ICliExecutionContext): Promise<void>;

    /**
     * Optional first-run setup flow. Called during boot if the module
     * has not been set up yet (determined by a persisted flag in the
     * key-value store). Use context.reader to prompt the user for
     * initial configuration.
     *
     * @returns true to mark setup as complete; false/throw to abort
     * (module still loads, setup re-triggers next boot).
     */
    onSetup?(context: ICliExecutionContext): Promise<boolean>;

    /** Called after all modules have booted and the terminal is interactive */
    onAfterBoot?(context: ICliExecutionContext): Promise<void>;

    /** Called when the module is being torn down */
    onDestroy?(context: ICliExecutionContext): Promise<void>;
}

/**
 * A module that accepts typed configuration via `configure()`.
 * Extend this instead of `ICliModule` when your module has a config type.
 *
 * @example
 * ```ts
 * interface MyModuleConfig { verbose?: boolean }
 * const myModule: ICliConfigurableModule<MyModuleConfig> = {
 *     configure(config) { return { ...this, config }; },
 *     // ...
 * };
 * ```
 */
export interface ICliConfigurableModule<T extends Record<string, any> = Record<string, any>> extends ICliModule {
    configure(config: T): ICliModule;
}

/**
 * Represents a logger for the CLI
 */
export interface ICliLogger {
    /**
     * Set the log level of the logger
     * @param level The log level to set
     * @returns void
     * @default CliLogLevel.ERROR
     */
    setCliLogLevel(level: CliLogLevel): void;

    /**
     * Log a general message (LOG level)
     * @param args The arguments to log
     */
    log(...args: any[]): void;

    /**
     * Log an informational message (INFO level)
     * @param args The arguments to log
     */
    info(...args: any[]): void;

    /**
     * Log a warning message (WARN level)
     * @param args The arguments to log
     */
    warn(...args: any[]): void;

    /**
     * Log an error message (ERROR level)
     * @param args The arguments to log
     */
    error(...args: any[]): void;

    /**
     * Log a debug message (DEBUG level)
     * @param args The arguments to log
     */
    debug(...args: any[]): void;
}

/**
 * Provides internationalization (i18n) support for CLI strings.
 */
export interface ICliTranslationService {
    /**
     * Translate a key to the current locale.
     * @param key The translation key (e.g. 'cli.echo.description')
     * @param defaultValue The English fallback string (returned if no translation found)
     * @param params Optional interpolation parameters for `{param}` placeholders
     */
    t(key: string, defaultValue: string, params?: Record<string, string | number>): string;

    /**
     * Translate a key to another locale without changing the current one (`describe({ locale })` reads text this
     * way). Optional: a translator without it is read by switching its locale for the duration of the read.
     * @param locale The locale code to read (`'en'` gives the default value unless English texts are registered)
     */
    tIn?(locale: string, key: string, defaultValue: string, params?: Record<string, string | number>): string;

    /**
     * Get the current locale code (e.g. 'en', 'es', 'fr').
     */
    getLocale(): string;

    /**
     * Set the active locale.
     * @param locale The locale code to switch to
     */
    setLocale(locale: string): void;

    /**
     * Register translations for a locale.
     * Can be called multiple times — translations are merged, with later calls overriding earlier ones.
     * @param locale The locale code
     * @param translations Flat key-value map of translation keys to translated strings
     */
    addTranslations(locale: string, translations: Record<string, string>): void;

    /**
     * Get all locale codes that have at least one registered translation.
     */
    getAvailableLocales(): string[];
}

/**
 * Dependency injection container for CLI services.
 * Services are registered with string tokens and retrieved by type.
 */
export interface ICliServiceProvider {
    /**
     * Retrieve a service by its injection token.
     * Returns `undefined` when no provider is registered for the token.
     * For multi-provider tokens, returns the last registered value (use `getAll` for the full array).
     * @param service The token (typically a `*_TOKEN` constant) identifying the service
     * @returns The service instance cast to `T`, or `undefined` if not registered
     */
    get<T>(service: CliToken<T>): T | undefined;
    get<T = unknown>(service: any): T | undefined;

    /**
     * Retrieve all registered services for a multi-provider token.
     * Returns an empty array when no provider is registered for the token.
     * @param service The token (typically a `*_TOKEN` constant) identifying the service
     * @returns Array of all resolved service instances
     */
    getAll<T>(service: CliToken<T>): T[];
    getAll<T = unknown>(service: any): T[];

    /**
     * Retrieve a service by its injection token, throwing if not registered.
     * Use this when the service is required and its absence is a programming error.
     * For multi-provider tokens, returns the last registered value (use `getAll` for the full array).
     * @param service The token (typically a `*_TOKEN` constant) identifying the service
     * @returns The service instance, cast to `T`
     * @throws If no service is registered for the given token
     */
    getRequired<T>(service: CliToken<T>): T;
    getRequired<T = unknown>(service: any): T;

    /**
     * Check whether a service is registered for the given token.
     * @param service The token identifying the service
     * @returns `true` if a service is registered, `false` otherwise
     */
    has(service: any): boolean;

    /**
     * Register one or more service definitions.
     * @param definition A single provider or an array of providers to register
     */
    set(definition: CliProvider | CliProvider[]): void;

    /**
     * Remove a registration. With `provider` (the provider object passed to
     * `set`, or the registered value), only that registration is removed: for
     * a single token the previous registration becomes active again, for a
     * multi token the others remain. Without it, every registration of the
     * token is removed. A sealed token can be removed only by the provider that
     * sealed it (pass that provider object); otherwise it throws.
     * @returns Whether something was removed
     */
    remove?(service: any, provider?: unknown): boolean;
}

// ── Authentication ─────────────────────────────────────────────────

/** DI token for `ICliServerAuthTokenProvider` (multi-provider) */
export const ICliServerAuthTokenProvider_TOKEN = createCliToken<ICliServerAuthTokenProvider>('cli-server-auth-token-provider');

/** DI token for `ICliServerAuthService` */
export const ICliServerAuthService_TOKEN = createCliToken<ICliServerAuthService>('cli-server-auth-service');

/**
 * Integrators implement this interface to supply auth credentials
 * for server requests. Multiple providers can be registered — the
 * auth service merges headers from all of them (later providers
 * override earlier ones for the same header name).
 *
 * @example
 * ```ts
 * class MyAuthProvider implements ICliServerAuthTokenProvider {
 *     getHeaders(serverName: string) {
 *         return { Authorization: `Bearer ${this.oauthService.getAccessToken()}` };
 *     }
 * }
 *
 * // Register in a module:
 * const myModule: ICliModule = {
 *     name: 'my-auth',
 *     services: [{
 *         provide: ICliServerAuthTokenProvider_TOKEN,
 *         useValue: new MyAuthProvider(),
 *         multi: true,
 *     }],
 * };
 * ```
 */
export interface ICliServerAuthTokenProvider {
    /**
     * Return headers for a given server. Called on every request,
     * so implementations can return fresh tokens.
     *
     * @param serverName  The `name` field from `CliServerConfig`
     * @returns Headers to merge into the request, or an empty object
     */
    getHeaders(serverName: string): Record<string, string>;

    /**
     * Optional: query parameters for WebSocket upgrades to this server (e.g. a
     * short-lived single-use ticket). Called right before each connection.
     * Return `undefined` when this provider does not handle the server.
     * When any provider returns params, headers are NOT copied into the URL
     * (so bearer tokens never appear in WebSocket URLs).
     */
    getWebSocketParams?(serverName: string): Promise<Record<string, string> | undefined>;
}

/**
 * What the CLI and plugins read of a server connection: its configuration,
 * whether it is up and the commands it offers.
 */
export interface ICliServerConnection {
    /** The configuration the connection was made with. */
    readonly config: CliServerConfig;
    /** Whether the server is connected. */
    readonly connected: boolean;
    /** The commands the server offers (empty while disconnected). */
    readonly commands: readonly CliServerCommandDescriptor[];
    /** The API version negotiated with the server. */
    readonly apiVersion: number;
}

/** A server command whose bare name a local command already has. */
export interface CliHiddenServerCommand {
    /** Server that provides the command */
    server: string;
    /** The server command's name */
    command: string;
    /** The local command that owns the name (its name, not the alias) */
    localCommand: string;
}

/**
 * View of the CLI server manager (token `ICliServerManager_TOKEN`), e.g. for
 * auth modules that must refresh a server after sign-in, or commands that
 * list the connected servers.
 */
export interface ICliServerManager {
    /** The connections by server name. */
    readonly connections: ReadonlyMap<string, ICliServerConnection>;
    /** Server commands a local command of the same name hides. */
    readonly hiddenCommands: readonly CliHiddenServerCommand[];
    /** Reconnect a server: re-fetch its commands and reopen its event socket. */
    reconnect(name: string): Promise<{ success: boolean; commandCount: number }>;
    /**
     * The server a command should target when the user names none: the
     * default server (`server default`) when connected, otherwise the first
     * connected server. `null` when no server is connected (for example every
     * server requires a login the user has not done yet).
     */
    preferredServer?(): string | null;
}

/** Token for {@link ICliServerManager} */
export const ICliServerManager_TOKEN = createCliToken<ICliServerManager>('cli-server-manager');

/**
 * Internal service that resolves auth headers for a server by merging:
 * 1. Static/dynamic headers from `CliServerConfig.headers`
 * 2. Headers from all registered `ICliServerAuthTokenProvider`s
 *
 * Consumers should use this service instead of reading `config.headers` directly.
 */
export interface ICliServerAuthService {
    /**
     * Resolve the final set of headers for a server request.
     * Merges config headers with all registered token providers.
     *
     * @param serverName  The server's `name` field
     * @param configHeaders  The `headers` field from `CliServerConfig`
     * @returns Merged headers ready for use in fetch/WebSocket calls
     */
    getHeaders(serverName: string, configHeaders?: import('../models/server').CliHeadersProvider): Record<string, string>;

    /**
     * WebSocket upgrade query params from the registered token providers, or
     * `undefined` when no provider handles this server.
     */
    getWebSocketParams?(serverName: string): Promise<Record<string, string> | undefined>;
}

/**
 * How long the CLI took to boot, measured by the engine.
 */
export interface CliBootMetrics {
    /** Milliseconds from the engine's constructor to the first prompt. */
    timeToPromptMs: number;
    /** Boot steps in order, with how long each took. */
    steps: readonly { name: string; ms: number }[];
}

/**
 * Provides the boot metrics of the engine ({@link CliBootMetrics}).
 */
export interface ICliBootMetricsProvider {
    /** `undefined` until the first prompt is shown. */
    readonly bootMetrics: CliBootMetrics | undefined;
}

/**
 * Numbered follow-up commands a command offers after it ends (server output
 * v2 actions and row commands): right after, a line holding only one of the
 * numbers runs that command; the offer ends with the next command line. The
 * engine implements it (token `ICliCommandOffers_TOKEN`).
 */
export interface ICliCommandOffers {
    /** Offer `commands` as 1..n on the terminal of `context` (replaces an earlier offer; none clears it). */
    offer(context: ICliExecutionContext, commands: string[]): void;
}

/**
 * Rewrites a command before it is kept in the history or sent in the
 * `command:executed` event, e.g. to hide secrets typed as flags.
 */
export interface ICliHistoryRedactors {
    /** Adds a redactor; returns a function that removes it. */
    register(redact: (command: string) => string): () => void;
    /** Runs every registered redactor, in order. */
    redact(command: string): string;
}

/**
 * The part of the boot report modules may write to while the CLI starts
 * (`CliBootLog` in the engine implements it).
 */
export interface ICliBootLog {
    /** Name what is being set up now. */
    setCurrent(text: string): void;
    /** Add a line for something that went well. */
    ok(text: string, durationMs?: number): void;
    /** Add a warning line. */
    warn(text: string): void;
    /** Mark one planned step as done, named `name` or after `setCurrent`. */
    completeStep(name?: string): void;
    /** Announce `count` more steps that will each be completed with `completeStep`. */
    addSteps(count: number): void;
}
