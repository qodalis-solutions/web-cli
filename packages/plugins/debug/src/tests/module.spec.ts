import {
    CliDiagnosticsSnapshot,
    ICliDiagnostics_TOKEN,
    ICliModuleRegistry_TOKEN,
    ICliPermissionRegistry,
    ICliPermissionRegistry_TOKEN,
    ICliServerManager,
    ICliServerManager_TOKEN,
    isLazyCommand,
} from '@qodalis/cli-core';
import { CliTestHarness } from '@qodalis/cli-testing';
import { debugModule } from '../lib/module';

const COMMANDS = ['debug', 'events', 'feedback'];

function snapshot(overrides: Partial<CliDiagnosticsSnapshot> = {}): CliDiagnosticsSnapshot {
    return {
        cliVersion: '9.8.7',
        coreVersion: '8.8.8',
        wasmAccelerated: false,
        history: ['echo hi', 'echo there', 'ls'],
        stateStores: [{ name: 'shared', state: { theme: 'dark' } }],
        services: [{ token: 'demo-service', type: 'value', multi: false }],
        serviceTokens: ['demo-service', 'other (multi)'],
        ...overrides,
    };
}

function serverManager(connections: Record<string, { url: string; connected: boolean; commands: unknown[] }>): ICliServerManager {
    return {
        connections: new Map(
            Object.entries(connections).map(([name, c]) => [name, { config: { url: c.url }, connected: c.connected, commands: c.commands }]),
        ),
        hiddenCommands: [],
        reconnect: async () => ({ success: true, commandCount: 0 }),
    } as unknown as ICliServerManager;
}

describe('debugModule', () => {
    let harness: CliTestHarness;
    const withDiagnostics = (s: CliDiagnosticsSnapshot = snapshot()) =>
        harness.registerService(ICliDiagnostics_TOKEN, { collect: () => s });

    beforeEach(() => {
        harness = new CliTestHarness();
        harness.registerProcessors(debugModule.processors ?? []);
    });

    it('is named after the package', () => {
        expect(debugModule.name).toBe('@qodalis/cli-debug');
    });

    it('offers exactly the debug, events and feedback commands', () => {
        const names = (debugModule.processors ?? []).map((p) => p.command).sort();
        expect(names).toEqual(COMMANDS);
    });

    it('registers every command as a stub that loads on first use', () => {
        for (const processor of debugModule.processors ?? []) {
            expect(isLazyCommand(processor)).withContext(processor.command).toBeTrue();
        }
    });

    it('keeps the debug command hidden from the help listing', () => {
        const debug = (debugModule.processors ?? []).find((p) => p.command === 'debug')!;
        expect(debug.metadata?.hidden).toBeTrue();
    });

    describe('the system:events permission', () => {
        it('is declared by the module, as the engine declared it', () => {
            expect(debugModule.permissions).toEqual([
                { name: 'system:events', description: 'Emit events on the event bus (events emit)' },
            ]);
        });

        it('is registered when the module is', () => {
            const registry = harness.services.get<ICliPermissionRegistry>(ICliPermissionRegistry_TOKEN)!;
            registry.register(debugModule.permissions ?? [], debugModule.name);
            expect(registry.get('system:events')).toEqual({
                name: 'system:events',
                description: 'Emit events on the event bus (events emit)',
                module: '@qodalis/cli-debug',
            });
        });
    });

    describe('debug', () => {
        it('prints the summary from the diagnostics snapshot', async () => {
            withDiagnostics(snapshot({ timeToPromptMs: 123.4 }));
            const result = await harness.execute('debug');
            expect(result.stderr).toEqual([]);
            expect(result.output).toContain('9.8.7');
            // the core version of the engine, not the copy of cli-core this package was built with
            expect(result.output).toContain('8.8.8');
            expect(result.output).toContain('inactive (JS fallback)');
            expect(result.output).toContain('3 commands');
            expect(result.output).toContain('Time to prompt');
            expect(result.output).toContain('123 ms');
            expect(result.output).toContain('debug processors');
            const [kv, subs] = harness.views.filter((v) => v.kind === 'keyValue');
            expect(kv.args[1]).toEqual({ title: 'CLI Debug Info' });
            expect(kv.args[0]).toContain(['CLI Version', '9.8.7'] as any);
            expect(kv.args[0]).toContain(['WASM Accelerator', 'inactive (JS fallback)'] as any);
            expect((subs.args[0] as any[]).map((e) => e[0])).toContain('debug processors');
        });

        it('leaves the time to prompt out until the first prompt is shown', async () => {
            withDiagnostics(snapshot({ timeToPromptMs: undefined }));
            const result = await harness.execute('debug');
            expect(result.output).not.toContain('Time to prompt');
        });

        it('says the diagnostics are missing when the CLI offers none', async () => {
            const result = await harness.execute('debug');
            expect(result.stderr.join('\n')).toContain('Diagnostics not available.');
        });

        it('debug processors lists the processors of the registry', async () => {
            const result = await harness.execute('debug processors');
            expect(result.stderr).toEqual([]);
            expect(result.output).toContain('Registered Processors:');
            expect(result.output).toContain('debug');
            const [columns, rows, options] = harness.views[0].args as any[];
            expect(harness.views[0].kind).toBe('table');
            expect(columns.map((c: any) => (typeof c === 'string' ? c : c.header))).toEqual(['Command', 'Aliases', 'Version', 'Module', 'Sealed', 'Hidden', 'Children', 'Extends', 'Author']);
            expect(columns[6]).toEqual({ header: 'Children', align: 'right' });
            expect(columns[8]).toEqual({ header: 'Author', optional: true });
            expect(rows.some((row: any[]) => row[0] === 'debug')).toBeTrue();
            expect(options.title).toBe('Registered Processors:');
            expect(options.footer).toContain('root processors');
        });

        it('debug modules lists the modules of the module registry', async () => {
            harness.registerService(ICliModuleRegistry_TOKEN, {
                getAll: () => [{ name: '@demo/mod', version: '1.2.3', description: 'Demo', processors: [{}, {}] }],
            });
            const result = await harness.execute('debug modules');
            expect(result.stderr).toEqual([]);
            expect(result.output).toContain('@demo/mod');
            expect(result.output).toContain('1.2.3');
            expect(result.output).toContain('1 modules');
            const [columns, rows, options] = harness.views[0].args as any[];
            expect(rows).toEqual([['@demo/mod', '1.2.3', 'Demo', '2', '-']]);
            expect(columns[2]).toEqual({ header: 'Description', truncate: 'end', optional: true });
            expect(options.footer).toBe('Total: 1 modules');
        });

        it('debug modules says so without a module registry', async () => {
            const result = await harness.execute('debug modules');
            expect(result.stderr.join('\n')).toContain('Module registry not available.');
        });

        it('debug state prints the state stores of the snapshot', async () => {
            withDiagnostics();
            const result = await harness.execute('debug state');
            expect(result.stderr).toEqual([]);
            expect(result.output).toContain('shared');
            expect(result.output).toContain('1 stores');
        });

        it('debug services lists the services of the snapshot', async () => {
            withDiagnostics();
            const result = await harness.execute('debug services');
            expect(result.stderr).toEqual([]);
            expect(result.output).toContain('demo-service');
            expect(result.output).toContain('1 services');
            const [columns, rows, options] = harness.views[0].args as any[];
            expect(columns).toEqual([{ header: 'Token', truncate: 'middle' }, 'Type', 'Multi']);
            expect(rows).toEqual([['demo-service', 'value', 'no']]);
            expect(options.footer).toBe('Total: 1 services');
        });

        it('debug environment prints both versions, from the snapshot for the CLI', async () => {
            withDiagnostics();
            const result = await harness.execute('debug environment');
            expect(result.stderr).toEqual([]);
            expect(result.output).toContain('Core Version: 8.8.8');
            expect(result.output).toContain('CLI Version: 9.8.7');
            expect(result.output).toContain('Framework: vanilla');
            expect(harness.views.map((v) => v.kind)).toEqual(['keyValue', 'keyValue']);
            expect(harness.views[0].args[0]).toContain(['Framework', 'vanilla'] as any);
        });

        it('debug environment without the diagnostics service prints the rest and one line, no refusal', async () => {
            const result = await harness.execute('debug environment');
            expect(result.stderr).toEqual([]);
            expect(result.output).toContain('Core Version:');
            expect(result.output).not.toContain('CLI Version:');
            expect(result.output).toContain('Framework: vanilla');
            expect(result.output).toContain('Terminal Cols:');
            expect(result.output.match(/Diagnostics are not available/g)?.length).toBe(1);
            expect(result.output).not.toContain('Diagnostics not available.');
        });

        it('debug health without the diagnostics service prints the checks that need none and one line', async () => {
            const result = await harness.execute('debug health');
            expect(result.stderr).toEqual([]);
            expect(result.output).toContain('IndexedDB:');
            expect(result.output).toContain('Processors:');
            expect(result.output).not.toContain('WASM Accelerator');
            expect(result.output.match(/Diagnostics are not available/g)?.length).toBe(1);
        });

        it('debug history counts the commands of the snapshot', async () => {
            withDiagnostics();
            const result = await harness.execute('debug history');
            expect(result.stderr).toEqual([]);
            expect(result.output).toContain('Total Commands: 3');
            expect(result.output).toContain('Unique Commands: 2');
            expect(harness.views.map((v) => v.kind)).toEqual(['keyValue', 'table', 'table']);
            const [, most, recent] = harness.views;
            expect(most.args[1]).toEqual([['echo', 2], ['ls', 1]]);
            expect((recent.args[1] as any[])[0]).toEqual([3, 'ls']);
        });

        it('debug health reports the wasm accelerator and the history', async () => {
            withDiagnostics(snapshot({ wasmAccelerated: true }));
            const result = await harness.execute('debug health');
            expect(result.stderr).toEqual([]);
            expect(result.output).toMatch(/WASM Accelerator: loaded/);
            expect(result.output).toMatch(/History: 3 commands stored/);
            const kv = harness.views.find((v) => v.kind === 'keyValue')!;
            expect(kv.args[0]).toContain(['WASM Accelerator', { text: 'loaded', status: 'success' }] as any);
            expect(kv.args[0]).toContain(['History', { text: '3 commands stored', status: 'success' }] as any);
        });

        it('debug export writes the snapshot into the JSON report', async () => {
            withDiagnostics();
            const result = await harness.execute('debug export');
            expect(result.stderr).toEqual([]);
            const report = JSON.parse(result.output);
            expect(report.versions.cli).toBe('9.8.7');
            expect(report.versions.core).toBe('8.8.8');
            expect(report.wasmAccelerated).toBeFalse();
            expect(report.history.total).toBe(3);
            expect(report.state).toEqual([{ name: 'shared', state: { theme: 'dark' } }]);
            expect(report.services).toEqual(['demo-service', 'other (multi)']);
        });

        describe('the server section', () => {
            it('debug servers says no server client is installed when the server manager service is absent', async () => {
                const result = await harness.execute('debug servers');
                expect(result.output).toContain('No server client installed');
            });

            it('debug servers says no server is configured when the manager has no connection', async () => {
                harness.registerService(ICliServerManager_TOKEN, serverManager({}));
                const result = await harness.execute('debug servers');
                expect(result.output).toContain('No servers configured.');
                expect(result.output).not.toContain('No server client installed');
            });

            it('debug servers lists the connections of the manager', async () => {
                harness.registerService(
                    ICliServerManager_TOKEN,
                    serverManager({ main: { url: 'http://localhost:8047', connected: true, commands: [{}, {}] } }),
                );
                const result = await harness.execute('debug servers');
                expect(result.stderr).toEqual([]);
                expect(result.output).toContain('http://localhost:8047');
                expect(result.output).toContain('Connected');
                expect(result.output).toContain('1 servers');
                const [columns, rows, options] = harness.views[0].args as any[];
                expect(rows).toEqual([['main', 'http://localhost:8047', { text: 'Connected', status: 'success' }, '2', 'default']]);
                expect(columns[1]).toEqual({ header: 'URL', truncate: 'middle' });
                expect(columns[3]).toEqual({ header: 'Commands', align: 'right' });
                expect(options.footer).toContain('1 servers');
            });

            it('the summary shows the connected servers only when there are some', async () => {
                withDiagnostics();
                expect((await harness.execute('debug')).output).not.toContain('Servers:');
                harness.registerService(
                    ICliServerManager_TOKEN,
                    serverManager({ main: { url: 'http://x', connected: true, commands: [] }, spare: { url: 'http://y', connected: false, commands: [] } }),
                );
                expect((await harness.execute('debug')).output).toContain('1/2 connected');
            });
        });
    });

    describe('feedback report-bug', () => {
        let open: jasmine.Spy;

        beforeEach(() => {
            open = spyOn(window, 'open');
            // "Add a description?" no, "Open on GitHub?" yes
            harness.setReaderResponses(false, true);
        });

        it('attaches the version of the engine from the diagnostics snapshot', async () => {
            withDiagnostics();
            const result = await harness.execute('feedback report-bug Crash');
            expect(result.stderr).toEqual([]);
            expect(result.output).toContain('CLI: 9.8.7');
            expect(result.output).toContain('Core: 8.8.8');
            const [summary, info] = harness.views.filter((v) => v.kind === 'keyValue');
            expect(summary.args[1]).toEqual({ title: 'Summary' });
            expect(summary.args[0]).toContain(['Title', 'Crash'] as any);
            expect(info.args[1]).toEqual({ title: 'System Info (auto-attached)' });
            expect(info.args[0]).toContain(['CLI', '9.8.7'] as any);
            const url = new URL(open.calls.mostRecent().args[0] as string);
            expect(url.searchParams.get('title')).toBe('Crash');
            expect(url.searchParams.get('labels')).toBe('bug');
            expect(url.searchParams.get('body')).toContain('**CLI Version:** 9.8.7');
            expect(url.searchParams.get('body')).toContain('**Core Version:** 8.8.8');
        });

        it('takes a multi-line description into the issue body', async () => {
            harness.setReaderResponses(true, 'It crashed.\nTwice.', true);
            await harness.execute('feedback report-bug Crash');
            const url = new URL(open.calls.mostRecent().args[0] as string);
            expect(url.searchParams.get('body')).toContain('## Description\n\nIt crashed.\nTwice.');
        });

        it('says the version is unknown without the diagnostics service, never takes it from this package', async () => {
            await harness.execute('feedback report-bug Crash');
            const url = new URL(open.calls.mostRecent().args[0] as string);
            expect(url.searchParams.get('body')).toContain('**CLI Version:** unknown');
        });
    });

    it('replaces the stubs with the real commands after the first use', async () => {
        withDiagnostics();
        await harness.execute('debug');
        for (const name of COMMANDS) {
            const processor = harness.registry.findProcessor(name, []);
            expect(processor).withContext(name).toBeDefined();
            expect(isLazyCommand(processor!)).withContext(name).toBeFalse();
        }
    });

    it('swaps the stubs when a sub-command is the first use, as a second engine on the page does', async () => {
        withDiagnostics();
        const result = await harness.execute('debug history');
        expect(result.stderr).toEqual([]);
        expect(result.output).toContain('Total Commands: 3');
        for (const name of COMMANDS) {
            expect(isLazyCommand(harness.registry.findProcessor(name, [])!)).withContext(name).toBeFalse();
        }
    });
});
