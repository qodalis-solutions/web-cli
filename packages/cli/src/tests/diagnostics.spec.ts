import { ICliBootMetrics_TOKEN, ICliDiagnostics_TOKEN, LIBRARY_VERSION as CORE_VERSION } from '@qodalis/cli-core';
import { CliDiagnostics } from '../lib/services/cli-diagnostics';
import { CliServiceContainer } from '../lib/services/cli-service-container';
import { CliCommandHistory_TOKEN, CliStateStoreManager_TOKEN } from '../lib/tokens';
import { LIBRARY_VERSION } from '../lib/version';
import { isWasmAccelerated } from '../lib/wasm';

describe('CliDiagnostics', () => {
    let services: CliServiceContainer;

    beforeEach(() => {
        services = new CliServiceContainer();
    });

    it('is the engine version, the wasm status and empty lists when nothing else is registered', () => {
        const snapshot = new CliDiagnostics(services).collect();
        expect(snapshot.cliVersion).toBe(LIBRARY_VERSION);
        expect(snapshot.wasmAccelerated).toBe(isWasmAccelerated());
        expect(snapshot.timeToPromptMs).toBeUndefined();
        expect(snapshot.history).toEqual([]);
        expect(snapshot.stateStores).toEqual([]);
        expect(snapshot.services).toEqual([]);
        expect(snapshot.serviceTokens).toEqual([]);
    });

    it('reads the history, the state stores, the boot metrics and the services', () => {
        services.set([
            { provide: CliCommandHistory_TOKEN, useValue: { getHistory: () => ['echo a', 'ls'] } },
            { provide: CliStateStoreManager_TOKEN, useValue: { getStoreEntries: () => [{ name: 'shared', state: { a: 1 } }] } },
            { provide: ICliBootMetrics_TOKEN, useValue: { bootMetrics: { timeToPromptMs: 42 } } },
            { provide: 'demo-service', useValue: 1 },
        ]);
        const snapshot = new CliDiagnostics(services).collect();
        expect(snapshot.history).toEqual(['echo a', 'ls']);
        expect(snapshot.stateStores).toEqual([{ name: 'shared', state: { a: 1 } }]);
        expect(snapshot.timeToPromptMs).toBe(42);
        expect(snapshot.serviceTokens).toContain('demo-service');
        expect(snapshot.services.map((s) => s.token)).toContain('demo-service');
    });

    it('is provided to the commands under ICliDiagnostics_TOKEN by the engine', async () => {
        const { CliEngine } = await import('../lib/engine/cli-engine');
        const host = document.createElement('div');
        host.style.width = '800px';
        host.style.height = '400px';
        document.body.appendChild(host);
        const engine = new CliEngine(host, { welcome: false });
        try {
            await engine.start();
            const snapshot = engine.getContext().services.getRequired(ICliDiagnostics_TOKEN).collect();
            expect(snapshot.cliVersion).toBe(LIBRARY_VERSION);
            // the core version of the engine's own cli-core
            expect(snapshot.coreVersion).toBe(CORE_VERSION);
            expect(snapshot.serviceTokens).toContain(ICliDiagnostics_TOKEN);
        } finally {
            engine.destroy();
            host.remove();
        }
    });

    it('hands out a copy: changing a snapshot of the engine\'s service does not change the next one', async () => {
        const { CliEngine } = await import('../lib/engine/cli-engine');
        const host = document.createElement('div');
        host.style.width = '800px';
        host.style.height = '400px';
        document.body.appendChild(host);
        const engine = new CliEngine(host, { welcome: false });
        try {
            await engine.start();
            await engine.execute('echo copy-check');
            const diagnostics = engine.getContext().services.getRequired(ICliDiagnostics_TOKEN);
            const first = diagnostics.collect();
            expect(first.history).toContain('echo copy-check');
            const historyLength = first.history.length;
            const tokenCount = first.serviceTokens.length;
            const serviceCount = first.services.length;
            first.history.push('tampered');
            first.serviceTokens.push('tampered');
            first.services.push({ token: 'tampered', type: 'value', multi: false });
            first.stateStores.length = 0;
            const second = diagnostics.collect();
            expect(second).not.toBe(first);
            expect(second.history.length).toBe(historyLength);
            expect(second.history).not.toContain('tampered');
            expect(second.serviceTokens.length).toBe(tokenCount);
            expect(second.services.length).toBe(serviceCount);
            expect(second.stateStores.length).toBeGreaterThan(0);
        } finally {
            engine.destroy();
            host.remove();
        }
    });
});
