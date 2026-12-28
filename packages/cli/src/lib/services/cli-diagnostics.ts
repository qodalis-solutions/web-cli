import {
    CliDiagnosticsSnapshot,
    LIBRARY_VERSION as CORE_VERSION,
    ICliBootMetrics_TOKEN,
    ICliDiagnostics,
} from '@qodalis/cli-core';
import { CliCommandHistory_TOKEN, CliStateStoreManager_TOKEN } from '../tokens';
import { LIBRARY_VERSION } from '../version';
import { isWasmAccelerated } from '../wasm';
import type { CliServiceContainer } from './cli-service-container';

/** The engine's {@link ICliDiagnostics}: what `debug` and `uname` print about the CLI itself. */
export class CliDiagnostics implements ICliDiagnostics {
    constructor(private readonly services: CliServiceContainer) {}

    collect(): CliDiagnosticsSnapshot {
        const { services } = this;
        return {
            cliVersion: LIBRARY_VERSION,
            coreVersion: CORE_VERSION,
            wasmAccelerated: isWasmAccelerated(),
            timeToPromptMs: services.get(ICliBootMetrics_TOKEN)?.bootMetrics?.timeToPromptMs,
            history: services.get(CliCommandHistory_TOKEN)?.getHistory() ?? [],
            stateStores: services.get(CliStateStoreManager_TOKEN)?.getStoreEntries() ?? [],
            services: services.getRegisteredServiceDetails(),
            serviceTokens: services.getRegisteredTokens(),
        };
    }
}
