import {
    ICliBackgroundServiceInfo,
    ICliDiagnostics_TOKEN,
    ICliExecutionContext,
    ICliHistoryRedactors,
    ICliHistoryRedactors_TOKEN,
    ICliPermissionRegistry,
    ICliPermissionRegistry_TOKEN,
    isLazyCommand,
} from '@qodalis/cli-core';
import { CliTestHarness } from '@qodalis/cli-testing';
import { systemModule } from '../lib/module';
import { CliServicesCommandProcessor, CliUptimeCommandProcessor } from '../lib/processors';

const COMMANDS = ['kill', 'ps', 'screen', 'services', 'uname', 'uptime'];

/** A context with the writer recording what is written, for the commands that need background services. */
function fakeContext(services: ICliBackgroundServiceInfo[]) {
    const lines: string[] = [];
    const tables: string[][][] = [];
    const record = (t = '') => lines.push(t);
    const context = {
        writer: {
            writeln: record,
            writeInfo: record,
            writeError: record,
            writeSuccess: record,
            writeTable: (_h: string[], rows: string[][]) => tables.push(rows),
            wrapInColor: (t: string) => t,
        },
        backgroundServices: {
            list: () => services,
            getStatus: (name: string) => services.find((s) => s.name === name),
        },
    } as unknown as ICliExecutionContext;
    return { context, lines, tables };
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

        it('uptime reports a tracker that is not running', async () => {
            const { context, lines } = fakeContext([]);
            await new CliUptimeCommandProcessor().processCommand({} as never, context);
            expect(lines).toContain('Uptime tracker is not running.');
        });

        it('uptime prints how long the tracker runs', async () => {
            const startedAt = new Date(Date.now() - 65_000);
            const { context, lines } = fakeContext([
                { name: 'uptime-tracker', type: 'daemon', status: 'running', executionMode: 'main-thread', startedAt },
            ]);
            await new CliUptimeCommandProcessor().processCommand({} as never, context);
            expect(lines.join('\n')).toMatch(/Uptime: 1m \d+s/);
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

describe('systemModule history redaction', () => {
    function redactors() {
        const list: ((c: string) => string)[] = [];
        const service: ICliHistoryRedactors = {
            register: (fn) => {
                list.push(fn);
                return () => list.splice(list.indexOf(fn), 1);
            },
            redact: (c) => list.reduce((acc, fn) => fn(acc), c),
        };
        const context = {
            services: { get: (t: unknown) => (t === ICliHistoryRedactors_TOKEN ? service : undefined) },
            backgroundServices: { register: () => undefined, start: async () => undefined, stop: async () => undefined },
        } as unknown as ICliExecutionContext;
        return { service, context };
    }

    it('hides the value of a flag that looks like a secret, until the module is removed', async () => {
        const { service, context } = redactors();
        await systemModule.onInit!(context);
        expect(service.redact('x --token abc --password="a b" --secret=s --api-key k --apikey=k --other v')).toBe(
            'x --token *** --password=*** --secret=*** --api-key *** --apikey=*** --other v',
        );
        expect(service.redact('x --token --default')).toBe('x --token --default');
        expect(service.redact('x --api_key=k --PASSWORD=p')).toBe('x --api_key=*** --PASSWORD=***');
        // ordinary words and flags that only contain these words stay
        expect(service.redact('x --tokens 3 --secret-name foo --my-token v password token')).toBe(
            'x --tokens 3 --secret-name foo --my-token v password token',
        );
        // text inside quotes is not a flag, unless it is a flag's value
        expect(service.redact('git commit -m "--password is required" --token=t')).toBe(
            'git commit -m "--password is required" --token=***',
        );
        expect(service.redact("echo '--token x' --secret 'a b'")).toBe("echo '--token x' --secret ***");
        expect(service.redact('x --password "a\\"b c" y')).toBe('x --password *** y');
        // an apostrophe inside a word opens no quote
        expect(service.redact("todo add Bob's key --token abc123 for Bob's laptop")).toBe("todo add Bob's key --token *** for Bob's laptop");
        expect(service.redact("echo don't --password hunter2 && echo 'done'")).toBe("echo don't --password *** && echo 'done'");
        await systemModule.onDestroy!(context);
        expect(service.redact('x --token abc')).toBe('x --token abc');
    });
});
