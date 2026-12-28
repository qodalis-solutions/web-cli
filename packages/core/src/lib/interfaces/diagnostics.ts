/** A service of the engine's container, as `debug services` lists it. */
export interface CliDiagnosticsService {
    token: string;
    type: string;
    multi: boolean;
}

/**
 * What the CLI knows about itself, as the `debug` and `uname` commands print it.
 * Plain data: nothing in it is live.
 */
export interface CliDiagnosticsSnapshot {
    /** Version of the CLI engine (`@qodalis/cli`), not of the package asking */
    cliVersion: string;
    /** Version of `@qodalis/cli-core` the engine runs (a plugin may carry its own copy, so it must not print its own) */
    coreVersion: string;
    /** Whether the WebAssembly accelerator loaded (otherwise the JavaScript fallback runs) */
    wasmAccelerated: boolean;
    /** Milliseconds from start to the first prompt; `undefined` until the first prompt is shown */
    timeToPromptMs?: number;
    /** The commands of the history of this terminal, oldest first */
    history: string[];
    /** The state stores and their values */
    stateStores: { name: string; state: Record<string, any> }[];
    /** The services of the container with their kind */
    services: CliDiagnosticsService[];
    /** The tokens of the container (transient and multi ones marked), as `debug export` writes them */
    serviceTokens: string[];
}

/**
 * Read-only view of the CLI engine's internals (token `ICliDiagnostics_TOKEN`).
 * Always provided by the CLI engine.
 */
export interface ICliDiagnostics {
    /** The state of the engine now. */
    collect(): CliDiagnosticsSnapshot;
}
