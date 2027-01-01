import {
    ICliBackgroundServiceInfo,
    ICliDiagnostics_TOKEN,
    ICliExecutionContext,
    ICliPermissionRegistry,
    ICliPermissionRegistry_TOKEN,
    ICliProcessRegistry_TOKEN,
    isLazyCommand,
} from '@qodalis/cli-core';
import { CliTestHarness } from '@qodalis/cli-testing';
import { systemModule } from '../lib/module';
import { CliPsCommandProcessor, CliServicesCommandProcessor, CliUptimeCommandProcessor } from '../lib/processors';

const COMMANDS = ['kill', 'ps', 'screen', 'services', 'uname', 'uptime'];

/** A context with the writer recording what is written, for the commands that need background services. */
function fakeContext(services: ICliBackgroundServiceInfo[], processes: any[] = []) {
    const lines: string[] = [];
    const tables: string[][][] = [];
    const views: { kind: string; args: unknown[] }[] = [];
    const record = (t = '') => lines.push(t);
    const text = (cell: any): string => (cell === null || cell === undefined ? '' : typeof cell === 'object' ? cell.text : String(cell));
    const context = {
        // records the calls like the test harness does and writes the data as plain lines
        view: {
            table: async (columns: any[], rows: any[][]) => {
                views.push({ kind: 'table', args: [columns, rows] });
                rows.forEach((row) => tables.push([row.map(text)]));
            },
            keyValue: async (entries: any, options?: any) => {
                views.push({ kind: 'keyValue', args: [entries, options] });
                if (options?.title) record(options.title);
                for (const [k, v] of Array.isArray(entries) ? entries : Object.entries(entries)) record(`${k}: ${text(v)}`);
            },
        },
        writer: {
            writeln: record,
            writeInfo: record,
            writeError: record,
            writeSuccess: record,
            writeTable: (_h: string[], rows: string[][]) => tables.push(rows),
            wrapInColor: (t: string) => t,
        },
        services: {
            getRequired: (token: unknown) => {
                if (token === ICliProcessRegistry_TOKEN) return { list: () => processes };
                throw new Error('missing');
            },
        },
        backgroundServices: {
            list: () => services,
            getStatus: (name: string) => services.find((s) => s.name === name),
        },
    } as unknown as ICliExecutionContext;
    return { context, lines, tables, views };
}

describe('systemModule', () => {
    let harness: CliTestHarness;

    beforeEach(() => {
        harness = new CliTestHarness();
        harness.registerProcessors(systemModule.processors ?? []);
    });

    it('is named after the package', () => {
        expect(systemModule.name).toBe('@qodalis/cli-system');
    });

    it('offers exactly the process and terminal information commands', () => {
        const names = (systemModule.processors ?? []).map((p) => p.command).sort();
        expect(names).toEqual(COMMANDS);
    });

    it('registers every command as a stub that loads on first use', () => {
        for (const processor of systemModule.processors ?? []) {
            expect(isLazyCommand(processor)).withContext(processor.command).toBeTrue();
        }
    });

    it('keeps the aliases', () => {
        expect(harness.registry.findProcessor('sysinfo', [])?.command).toBe('uname');
    });

    describe('the system:services permission', () => {
        it('is declared by the module, as the engine declared it', () => {
            expect(systemModule.permissions).toEqual([
                { name: 'system:services', description: 'Start and stop background services' },
            ]);
        });

        it('is registered when the module is', () => {
            const registry = harness.services.get<ICliPermissionRegistry>(ICliPermissionRegistry_TOKEN)!;
            registry.register(systemModule.permissions ?? [], systemModule.name);
            expect(registry.get('system:services')).toEqual({
                name: 'system:services',
                description: 'Start and stop background services',
                module: '@qodalis/cli-system',
            });
        });

        it('guards the services command', () => {
            expect(new CliServicesCommandProcessor().metadata?.requiredPermissions).toEqual(['system:services']);
        });
    });

    it('ps lists the processes of the terminal', async () => {
        const result = await harness.execute('ps');
        expect(result.stderr).toEqual([]);
        expect(result.output).toMatch(/No processes|PID/);
    });

    it('ps draws the processes as a table with a status badge', async () => {
        const { context, views } = fakeContext([], [
            { pid: 3, name: 'build', type: 'command', status: 'failed', exitCode: 2, startTime: Date.now() - 4000, command: 'build --all' },
            { pid: 4, name: 'tick', type: 'daemon', status: 'running', startTime: Date.now(), command: 'services start tick' },
            { pid: 5, name: 'old', type: 'command', status: 'killed', exitCode: -9, startTime: Date.now(), command: 'sleep 9' },
        ]);
        await new CliPsCommandProcessor().processCommand({} as never, context);
        const [columns, rows] = views[0].args as any[];
        const headers = columns.map((c: any) => (typeof c === 'string' ? c : c.header));
        expect(headers).toEqual(['PID', 'Name', 'Type', 'Status', 'Exit', 'Time', 'Command']);
        expect(columns[0]).toEqual({ header: 'PID', align: 'right' });
        expect(columns[6]).toEqual({ header: 'Command', truncate: 'end' });
        expect(columns[2]).toEqual({ header: 'Type', optional: true });
        expect(rows[0].slice(0, 5)).toEqual(['3', 'build', 'command', { text: 'failed', status: 'error' }, '2']);
        expect(rows[1][3]).toEqual({ text: 'running', status: 'running' });
        expect(rows[2][3]).toEqual({ text: 'killed', status: 'off' });
        expect(rows[1][4]).toBe('-');
    });

    it('kill refuses a missing value, an invalid and an unknown PID', async () => {
        expect((await harness.execute('kill')).stderr.join('\n')).toContain('Value required: kill <value>');
        expect((await harness.execute('kill abc')).stderr.join('\n')).toContain('kill: invalid PID: abc');
        expect((await harness.execute('kill 987654')).stderr.join('\n')).toContain('kill: no running process with PID 987654');
    });

    describe('uname', () => {
        it('prints the version of the engine from the diagnostics service', async () => {
            harness.registerService(ICliDiagnostics_TOKEN, { collect: () => ({ cliVersion: '9.8.7', coreVersion: '8.8.8' }) });
            const result = await harness.execute('uname');
            expect(result.stderr).toEqual([]);
            expect(result.output).toContain('Core version');
            expect(result.output).toContain('Cli version');
            expect(result.output).toContain('9.8.7');
            // the core version of the engine, not the copy of cli-core this package was built with
            expect(result.output).toContain('8.8.8');
            expect(result.output).toContain('Browser Information:');
            expect(harness.views.map((v) => v.kind)).toEqual(['keyValue', 'keyValue']);
            expect(harness.views[0].args[0]).toEqual([['Core version', '8.8.8'], ['Cli version', '9.8.7']]);
            expect((harness.views[1].args[0] as any[]).map((e) => e[0])).toEqual(['User Agent', 'Language', 'Platform', 'Browser', 'Version', 'OS']);
        });

        it('says the version is unknown without the diagnostics service, never takes it from this package', async () => {
            const result = await harness.execute('uname');
            expect(result.output).toContain('Cli version');
            expect(result.output).toContain('unknown');
        });
    });

    it('screen prints the screen, the viewport and the terminal', async () => {
        const result = await harness.execute('screen');
        expect(result.stderr).toEqual([]);
        expect(result.output).toContain('Screen:');
        expect(result.output).toContain('Viewport:');
        expect(result.output).toContain('Columns:');
        expect(harness.views.map((v) => v.kind)).toEqual(['keyValue', 'keyValue', 'keyValue']);
        expect(harness.views[0].args[1]).toEqual({ title: '🖥️  Screen:' });
        expect((harness.views[2].args[0] as any[]).map((e) => e[0])).toEqual(['Columns', 'Rows']);
    });

    describe('services and uptime read the background services of the context', () => {
        it('services list prints a table, or says there are none', async () => {
            const sub = (name: string) => new CliServicesCommandProcessor().processors!.find((p) => p.command === name)!;
            const none = fakeContext([]);
            await sub('list').processCommand({} as never, none.context);
            expect(none.lines).toContain('No background services registered');

            const one = fakeContext([{ name: 'tick', type: 'daemon', status: 'running', executionMode: 'main-thread', uptime: 5000 }]);
            await sub('list').processCommand({} as never, one.context);
            expect(one.tables[0][0][0]).toBe('tick');
            const [columns, rows] = one.views[0].args as any[];
            expect(rows[0][2]).toEqual({ text: 'running', status: 'running' });
            expect(columns.find((c: any) => c.header === 'Uptime')).toEqual({ header: 'Uptime', align: 'right' });
            expect(columns.find((c: any) => c.header === 'Mode')).toEqual({ header: 'Mode', optional: true });

            const failed = fakeContext([
                { name: 'a', type: 'job', status: 'failed', executionMode: 'worker' },
                { name: 'b', type: 'job', status: 'stopped', executionMode: 'worker' },
                { name: 'c', type: 'job', status: 'pending', executionMode: 'worker' },
                { name: 'd', type: 'job', status: 'done', executionMode: 'worker' },
            ] as any);
            await sub('list').processCommand({} as never, failed.context);
            expect((failed.views[0].args[1] as any[]).map((r) => r[2])).toEqual([
                { text: 'failed', status: 'error' },
                { text: 'stopped', status: 'off' },
                { text: 'pending', status: 'pending' },
                { text: 'done', status: 'success' },
            ]);
        });

        it('the module starts the uptime tracker at boot, not when uptime is first used', async () => {
            const registered: string[] = [];
            const started: string[] = [];
            const context = {
                backgroundServices: {
                    register: (s: { name: string; type: string }) => registered.push(`${s.name}:${s.type}`),
                    start: async (name: string) => started.push(name),
                },
            } as unknown as ICliExecutionContext;
            await systemModule.onInit!(context);
            expect(registered).toEqual(['uptime-tracker:daemon']);
            expect(started).toEqual(['uptime-tracker']);
        });

        it('the module boot survives background services that refuse the daemon', async () => {
            const context = {
                backgroundServices: {
                    register: () => {
                        throw new Error('already registered');
                    },
                },
            } as unknown as ICliExecutionContext;
            await expectAsync(systemModule.onInit!(context)).toBeResolved();
        });

        it('the module teardown stops the daemon, so removing the package leaves nothing running', async () => {
            const stopped: string[] = [];
            const context = {
                backgroundServices: { stop: async (name: string) => stopped.push(name) },
            } as unknown as ICliExecutionContext;
            await systemModule.onDestroy!(context);
            expect(stopped).toEqual(['uptime-tracker']);
        });

        it('the module teardown survives a daemon that is not there', async () => {
            const context = {
                backgroundServices: {
                    stop: async () => {
                        throw new Error('not running');
                    },
                },
            } as unknown as ICliExecutionContext;
            await expectAsync(systemModule.onDestroy!(context)).toBeResolved();
        });

        it('onInit, onDestroy and onInit again (the package removed and added) leave the tracker running, on the real registry', async () => {
            const services = harness.backgroundServices;
            const context = { backgroundServices: services } as unknown as ICliExecutionContext;
            await systemModule.onInit!(context);
            expect(services.getStatus('uptime-tracker')?.status).toBe('running');

            await systemModule.onDestroy!(context);
            expect(services.getStatus('uptime-tracker')?.status).not.toBe('running');

            await systemModule.onInit!(context);
            expect(services.getStatus('uptime-tracker')?.status).toBe('running');
            const result = await harness.execute('uptime');
            expect(result.output).not.toContain('not running');
            expect(result.output).toContain('Uptime:');

            await systemModule.onDestroy!(context);
        });

        it('services info is a key/value block with the status as a badge', async () => {
            const sub = (name: string) => new CliServicesCommandProcessor().processors!.find((p) => p.command === name)!;
            const { context, lines, views } = fakeContext([
                { name: 'tick', description: 'Ticks', type: 'daemon', status: 'failed', executionMode: 'worker', error: 'boom' } as any,
            ]);
            await sub('info').processCommand({ value: 'tick' } as never, context);
            expect(views[0].kind).toBe('keyValue');
            expect(views[0].args[1]).toEqual({ title: 'Service: tick' });
            expect(views[0].args[0]).toEqual([
                ['Description', 'Ticks'],
                ['Type', 'daemon'],
                ['Status', { text: 'failed', status: 'error' }],
                ['Mode', 'worker'],
                ['Error', { text: 'boom', status: 'error' }],
            ]);
            expect(lines).toContain('Error: boom');
        });

        it('uptime reports a tracker that is not running', async () => {
            const { context, lines } = fakeContext([]);
            await new CliUptimeCommandProcessor().processCommand({} as never, context);
            expect(lines).toContain('Uptime tracker is not running.');
        });

        it('uptime prints how long the tracker runs', async () => {
            const startedAt = new Date(Date.now() - 65_000);
            const { context, lines, views } = fakeContext([
                { name: 'uptime-tracker', type: 'daemon', status: 'running', executionMode: 'main-thread', startedAt },
            ]);
            await new CliUptimeCommandProcessor().processCommand({} as never, context);
            expect(lines.join('\n')).toMatch(/Uptime: 1m \d+s/);
            expect(views[0].kind).toBe('keyValue');
            expect((views[0].args[0] as any[]).map((e) => e[0])).toEqual(['Uptime', 'Started']);
        });
    });

    it('replaces the stubs with the real commands after the first use', async () => {
        await harness.execute('ps');
        for (const name of COMMANDS) {
            const processor = harness.registry.findProcessor(name, []);
            expect(processor).withContext(name).toBeDefined();
            expect(isLazyCommand(processor!)).withContext(name).toBeFalse();
        }
    });

    it('swaps the stubs when a sub-command is the first use, as a second engine on the page does', async () => {
        // (the harness has no background service list, so the command itself fails: the swap is what counts)
        await harness.execute('services list');
        for (const name of COMMANDS) {
            expect(isLazyCommand(harness.registry.findProcessor(name, [])!)).withContext(name).toBeFalse();
        }
    });
});
