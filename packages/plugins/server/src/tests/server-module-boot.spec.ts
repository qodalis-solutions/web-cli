import { ICliModule, ICliServerManager_TOKEN } from '@qodalis/cli-core';
import { CliCommandHistory_TOKEN, CliEngine } from '@qodalis/cli';
import { createServerModule } from '../lib/module';
import { CliServerManager } from '../lib/cli-server-manager';
import { CliLinkedServers } from '../lib/linked/cli-linked-servers';

const NO_SERVER_WARNING =
    'servers are configured, but @qodalis/cli-server is not installed. Add serverModule (or fullPreset) to modules.';

/** An engine that boots without the server module (it is no longer built in). */
class EngineWithoutServerModule extends CliEngine {}

function bufferText(engine: CliEngine): string {
    const buffer = engine.getTerminal().buffer.active;
    const lines: string[] = [];
    for (let i = 0; i < buffer.length; i++) {
        lines.push(buffer.getLine(i)?.translateToString(true) ?? '');
    }
    return lines.join('\n');
}

/** An engine that lists the server module after the host's modules. */
class EngineWithServerModuleLast extends CliEngine {
    protected override modulesToBoot(): ICliModule[] {
        return [...super.modulesToBoot(), createServerModule()];
    }
}

class SilentSocket {
    static readonly OPEN = 1;
    readyState = 0;
    onopen: any;
    onclose: any;
    onerror: any;
    onmessage: any;
    send(): void {}
    close(): void {}
    addEventListener(): void {}
    removeEventListener(): void {}
}

/** `window.fetch` answering as a server that has a command named `echo`. */
function fakeServerFetch(command = 'echo'): void {
    spyOn(window, 'fetch').and.callFake(((input: RequestInfo | URL) => {
        const url = String(input);
        const json = (body: unknown) =>
            Promise.resolve(
                new Response(JSON.stringify(body), {
                    status: 200,
                    headers: { 'Content-Type': 'application/json' },
                }),
            );
        if (url.endsWith('/api/qd/versions'))
            return json({ supportedVersions: [1], preferredVersion: 1 });
        if (url.endsWith('/commands'))
            return json([
                { command, description: 'Echo from the server' },
            ]);
        return Promise.resolve(new Response('', { status: 404 }));
    }) as typeof fetch);
}

describe('server module boot', () => {
    let container: HTMLElement;
    let engine: CliEngine | undefined;

    beforeEach(() => {
        localStorage.clear();
        container = document.createElement('div');
        container.style.width = '2400px';
        container.style.height = '400px';
        document.body.appendChild(container);
    });

    afterEach(() => {
        engine?.destroy();
        engine = undefined;
        container.remove();
    });

    it('sets the server manager up before the host modules boot', async () => {
        let seen: boolean | undefined;
        const probe: ICliModule = {
            apiVersion: 3,
            name: 'probe',
            async onInit(context) {
                seen =
                    context.services.get(ICliServerManager_TOKEN) !== undefined;
            },
        };
        engine = new CliEngine(container, {
            welcome: false,
            servers: [{ name: 'a', url: 'http://localhost:1' }],
        } as any);
        engine.registerModule(createServerModule());
        engine.registerModule(probe);
        await engine.start();

        expect(seen).toBeTrue();
    });

    it('warns once when servers are configured and no server module is installed', async () => {
        engine = new EngineWithoutServerModule(container, {
            welcome: false,
            boot: { keepLogs: true },
            servers: [{ name: 'a', url: 'http://localhost:1' }],
        } as any);
        await engine.start();

        const text = bufferText(engine);
        expect(engine.isBooted).toBeTrue();
        expect(text).toContain(NO_SERVER_WARNING);
        expect(text.split(NO_SERVER_WARNING).length - 1).toBe(1);
    });

    it('does not warn when no servers are configured', async () => {
        engine = new EngineWithoutServerModule(container, {
            welcome: false,
            boot: { keepLogs: true },
        } as any);
        await engine.start();
        expect(bufferText(engine)).not.toContain('is not installed');
    });
});

describe('server module boot order', () => {
    let container: HTMLElement;
    let engine: CliEngine | undefined;
    let other: CliEngine | undefined;
    const containers: HTMLElement[] = [];
    const RealWebSocket = (globalThis as any).WebSocket;

    beforeEach(() => {
        localStorage.clear();
        (globalThis as any).WebSocket = SilentSocket;
        container = document.createElement('div');
        container.style.width = '2400px';
        container.style.height = '400px';
        document.body.appendChild(container);
    });

    afterEach(() => {
        engine?.destroy();
        other?.destroy();
        engine = other = undefined;
        container.remove();
        containers.splice(0).forEach((c) => c.remove());
        (globalThis as any).WebSocket = RealWebSocket;
    });

    const servers = [{ name: 'fake', url: 'http://fake.test' }];

    it('boots the server module first even when the host lists it last', async () => {
        let seen: boolean | undefined;
        const moduleA: ICliModule = {
            apiVersion: 3,
            name: 'module-a',
            async onInit(context) {
                seen =
                    context.services.get(ICliServerManager_TOKEN) !== undefined;
            },
        };
        engine = new EngineWithServerModuleLast(container, {
            welcome: false,
            servers,
        } as any);
        engine.registerModule(moduleA);
        fakeServerFetch();
        await engine.start();

        expect(seen).toBeTrue();
    });

    it('connects servers before the built-in commands exist: no hidden-command warning, no extra boot step, same help as without servers', async () => {
        fakeServerFetch();
        engine = new CliEngine(container, {
            welcome: false,
            boot: { keepLogs: true },
            servers,
        } as any);
        engine.registerModule(createServerModule());
        await engine.start();
        const text = bufferText(engine);
        const steps = engine.bootMetrics!.steps.map((s) => s.name);
        const bootLog = (engine as any).bootLog;

        expect(text).not.toContain('is hidden');
        expect(steps.length).toBe(bootLog.totalSteps);
        expect(steps).toContain("Connected to server 'fake' (1 commands)");
        expect(steps.some((n) => n.includes('hidden'))).toBeFalse();
        const manager = engine
            .getContext()
            .services.get(ICliServerManager_TOKEN)!;
        expect(manager.connections.get('fake')!.connected).toBeTrue();
        expect(manager.hiddenCommands).toEqual([]);

        const helpOf = async (e: CliEngine) => {
            e.getTerminal().clear();
            await e.execute('help echo');
            await new Promise((r) => setTimeout(r, 100));
            return bufferText(e).replace(/\s+$/gm, '').trim();
        };
        const withServer = await helpOf(engine);
        const container2 = document.createElement('div');
        container2.style.width = '2400px';
        container2.style.height = '400px';
        document.body.appendChild(container2);
        containers.push(container2);
        other = new CliEngine(container2, { welcome: false } as any);
        await other.start();
        const without = await helpOf(other);

        expect(withServer).toContain('Prints the specified text');
        expect(withServer).not.toContain('Echo from the server');
        expect(withServer).not.toContain('also has');
        expect(withServer).toBe(without);
    });

    it('a server command a later local command hides is recorded on the next refresh, not announced', async () => {
        fakeServerFetch('zork');
        const local: ICliModule = {
            apiVersion: 3,
            name: 'local-zork',
            processors: [
                {
                    command: 'zork',
                    description: 'A local zork',
                    processCommand: async () => undefined,
                } as any,
            ],
        };
        engine = new CliEngine(container, {
            welcome: false,
            boot: { keepLogs: true },
            servers: [{ name: 'fake', url: 'http://localhost:1' }],
        } as any);
        engine.registerModule(createServerModule());
        engine.registerModule(local);
        await engine.start();

        const manager = engine
            .getContext()
            .services.get(ICliServerManager_TOKEN)! as CliServerManager;
        const warn = jasmine.createSpy('warn');
        manager.configure({ warn, info: () => undefined });
        await manager.reconnect('fake');

        expect(manager.hiddenCommands.map((h) => `${h.server}:${h.command}`)).toEqual(['fake:zork']);
        expect(warn).not.toHaveBeenCalled();
        expect(bufferText(engine)).not.toContain('is hidden');
    });

it('a dependency boots before its dependent whatever the priorities', async () => {
        const order: string[] = [];
        const record =
            (name: string): ICliModule['onInit'] =>
            async () => {
                order.push(name);
            };
        engine = new CliEngine(container, { welcome: false } as any);
        engine.registerModule({
            apiVersion: 3,
            name: 'dependent',
            bootPriority: -200,
            dependencies: ['base'],
            onInit: record('dependent'),
        });
        engine.registerModule({
            apiVersion: 3,
            name: 'base',
            bootPriority: 0,
            onInit: record('base'),
        });
        engine.registerModule({
            apiVersion: 3,
            name: 'early',
            bootPriority: -300,
            onInit: record('early'),
        });
        await engine.start();

        expect(order).toEqual(['early', 'base', 'dependent']);
    });

    it('priority orders onAfterBoot only: a module with a huge priority listed first still boots first', async () => {
        const order: string[] = [];
        engine = new CliEngine(container, { welcome: false } as any);
        engine.registerModule({
            apiVersion: 3,
            name: 'late-priority',
            priority: Number.MAX_SAFE_INTEGER,
            onInit: async () => {
                order.push('late-priority');
            },
        });
        engine.registerModule({
            apiVersion: 3,
            name: 'default',
            onInit: async () => {
                order.push('default');
            },
        });
        await engine.start();

        expect(order).toEqual(['late-priority', 'default']);
    });
});

describe('server module history redaction', () => {
    let container: HTMLElement;
    let engine: CliEngine | undefined;

    beforeEach(() => {
        localStorage.clear();
        container = document.createElement('div');
        container.style.width = '800px';
        container.style.height = '400px';
        document.body.appendChild(container);
    });

    afterEach(() => {
        engine?.destroy();
        engine = undefined;
        container.remove();
    });

    async function typedHistory(): Promise<string[]> {
        await engine!.execute('echo hi --token qd_pat_secret');
        // The history lives in IndexedDB and outlives the engine: look at the last entry
        const history = engine!
            .getContext()
            .services.getRequired<any>(CliCommandHistory_TOKEN)
            .getHistory();
        return history.slice(-1);
    }

    it('hides --token values in the history', async () => {
        engine = new CliEngine(container, { welcome: false } as any);
        engine.registerModule(createServerModule());
        await engine.start();
        expect(await typedHistory()).toEqual(['echo hi --token ***']);
    });

    it('still hides them when restoring the linked servers fails', async () => {
        spyOn(CliLinkedServers.prototype, 'list').and.resolveTo([
            { name: 'x', url: 'http://localhost:1' } as any,
        ]);
        spyOn(CliServerManager.prototype, 'addServer').and.rejectWith(
            new Error('boom'),
        );
        engine = new CliEngine(container, { welcome: false } as any);
        engine.registerModule(createServerModule());
        await engine.start();

        expect(CliServerManager.prototype.addServer).toHaveBeenCalled();
        expect(await typedHistory()).toEqual(['echo hi --token ***']);
    });
});
