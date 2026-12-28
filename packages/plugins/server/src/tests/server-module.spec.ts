import { ICliModule, ICliServerManager_TOKEN, bootCliModule, isLazyCommand } from '@qodalis/cli-core';
import { CliEngine, CliKeyValueStore } from '@qodalis/cli';
import { CliTestHarness } from '@qodalis/cli-testing';
import { CliServerManager } from '../lib/cli-server-manager';
import { createServerModule, serverModule } from '../lib/module';
import { LINKED_URL, store216LinkedServer } from './stored-216-state';

const NO_SERVER_WARNING =
    'servers are configured, but @qodalis/cli-server is not installed. Add serverModule (or fullPreset) to modules.';

function bufferText(engine: CliEngine): string {
    const buffer = engine.getTerminal().buffer.active;
    const lines: string[] = [];
    for (let i = 0; i < buffer.length; i++) {
        lines.push(buffer.getLine(i)?.translateToString(true) ?? '');
    }
    return lines.join('\n');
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

/** `window.fetch` answering as the servers at `hosts`, each with a command named `echo`. Keeps the headers of the requests. */
function fakeServerFetch(hosts: string[], seenHeaders: Record<string, string>[] = []): void {
    spyOn(window, 'fetch').and.callFake(((input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (!hosts.some((h) => url.startsWith(h))) return Promise.resolve(new Response('', { status: 404 }));
        seenHeaders.push({ ...((init?.headers as Record<string, string>) ?? {}) });
        const json = (body: unknown) =>
            Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } }));
        if (url.endsWith('/api/qcli/versions')) return json({ supportedVersions: [1], preferredVersion: 1 });
        if (url.endsWith('/commands')) return json([{ command: 'echo', description: 'Echo from the server' }]);
        return Promise.resolve(new Response('', { status: 404 }));
    }) as typeof fetch);
}

describe('the server module', () => {
    let container: HTMLElement;
    let engine: CliEngine | undefined;
    const RealWebSocket = (globalThis as any).WebSocket;

    beforeEach(async () => {
        localStorage.clear();
        const kv = new CliKeyValueStore();
        await kv.initialize();
        await kv.clear();
        (globalThis as any).WebSocket = SilentSocket;
        container = document.createElement('div');
        container.style.width = '2400px';
        container.style.height = '400px';
        document.body.appendChild(container);
    });

    afterEach(async () => {
        engine?.destroy();
        engine = undefined;
        container.remove();
        (globalThis as any).WebSocket = RealWebSocket;
        const kv = new CliKeyValueStore();
        await kv.initialize();
        await kv.clear();
    });

    it('is named as the built-in module was, boots first, and keeps server and ssh behind stubs', () => {
        expect(serverModule.name).toBe('@qodalis/cli-server');
        expect(serverModule.bootPriority).toBe(-100);
        expect(serverModule.priority).toBe(-10);
        const commands = (serverModule.processors ?? []).map((p) => p.command).sort();
        expect(commands).toEqual(['server', 'ssh']);
        expect((serverModule.processors ?? []).every(isLazyCommand)).toBeTrue();
    });

    it('registers server and ssh as stubs that load on first use', async () => {
        const harness = new CliTestHarness();
        harness.registerProcessors(serverModule.processors ?? []);
        harness.registerService(ICliServerManager_TOKEN, new CliServerManager(harness.registry));
        expect(isLazyCommand(harness.registry.findProcessor('server', [])!)).toBeTrue();
        expect(isLazyCommand(harness.registry.findProcessor('ssh', [])!)).toBeTrue();

        const result = await harness.execute('server list');

        expect(result.exitCode).toBe(0);
        expect(isLazyCommand(harness.registry.findProcessor('server', [])!)).toBeFalse();
        // One chunk holds both commands (and the shell session): ssh is real now too
        expect(isLazyCommand(harness.registry.findProcessor('ssh', [])!)).toBeFalse();
    });

    it('declares the permission shell:execute, as the engine did', () => {
        expect(serverModule.permissions).toEqual([
            { name: 'shell:execute', description: 'Open a remote shell on a server (ssh)' },
        ]);
    });

    it('lets a module that depends on it see the manager in onInit', async () => {
        let seen: boolean | undefined;
        const dependent: ICliModule = {
            apiVersion: 3,
            name: 'dependent',
            dependencies: ['@qodalis/cli-server'],
            async onInit(context) {
                seen = context.services.get(ICliServerManager_TOKEN) !== undefined;
            },
        };
        fakeServerFetch(['http://fake.test']);
        engine = new CliEngine(container, { welcome: false, servers: [{ name: 'fake', url: 'http://fake.test' }] } as any);
        engine.registerModule(dependent);
        engine.registerModule(createServerModule());
        await engine.start();

        expect(seen).toBeTrue();
        expect(engine.getContext().services.get(ICliServerManager_TOKEN)!.connections.get('fake')!.connected).toBeTrue();
    });

    describe('missing', () => {
        it('boots with exactly one warning, and skips a module that depends on it', async () => {
            let loaded = false;
            const serverLogs: ICliModule = {
                apiVersion: 3,
                name: '@qodalis/cli-server-logs',
                dependencies: ['@qodalis/cli-server'],
                async onInit() {
                    loaded = true;
                },
            };
            engine = new CliEngine(container, {
                welcome: false,
                boot: { keepLogs: true },
                servers: [{ name: 'a', url: 'http://localhost:1' }],
            } as any);
            engine.registerModule(serverLogs);
            await engine.start();

            const text = bufferText(engine);
            expect(engine.isBooted).toBeTrue();
            expect(text.split(NO_SERVER_WARNING).length - 1).toBe(1);
            expect(loaded).toBeFalse();
            expect(text).toContain(
                'Module "@qodalis/cli-server-logs" depends on "@qodalis/cli-server" which is not loaded. Skipping "@qodalis/cli-server-logs".',
            );
            expect(engine.getContext().services.get(ICliServerManager_TOKEN)).toBeUndefined();
        });
    });

    describe('linked servers stored by 2.16', () => {
        const URL = LINKED_URL;

        /** What `server add linked http://linked.test --token tok-linked` saved in 2.16: literal keys and shapes. */
        async function storeLinkedServer(): Promise<{ list: unknown; secret: unknown }> {
            await store216LinkedServer();
            const kv = new CliKeyValueStore();
            await kv.initialize();
            return {
                list: await kv.get('qcli-linked-servers'),
                secret: await kv.get('qcli-secret:server-token:linked'),
            };
        }

        it('are restored, with their token, when the module is present', async () => {
            await storeLinkedServer();
            const headers: Record<string, string>[] = [];
            fakeServerFetch([URL], headers);
            engine = new CliEngine(container, { welcome: false } as any);
            engine.registerModule(createServerModule());
            await engine.start();

            const manager = engine.getContext().services.get(ICliServerManager_TOKEN)!;
            expect(manager.connections.get('linked')?.connected).toBeTrue();
            expect(headers.some((h) => h['Authorization'] === 'Bearer tok-linked')).toBeTrue();
            expect(engine.getRegistry().findProcessor('linked:echo', [])).toBeDefined();
        });

        it('stay untouched in the storage when the module is absent', async () => {
            const before = await storeLinkedServer();
            engine = new CliEngine(container, { welcome: false } as any);
            await engine.start();
            engine.destroy();
            engine = undefined;

            const kv = new CliKeyValueStore();
            await kv.initialize();
            expect(await kv.get('qcli-linked-servers')).toEqual(before.list as any);
            expect(await kv.get('qcli-secret:server-token:linked')).toEqual(before.secret as any);
        });
    });

    it('connects to context.options.servers when it is registered after boot, as pkg add server does', async () => {
        fakeServerFetch(['http://fake.test']);
        engine = new CliEngine(container, {
            welcome: false,
            boot: { keepLogs: true },
            servers: [{ name: 'fake', url: 'http://fake.test' }],
        } as any);
        await engine.start();
        expect(engine.getContext().services.get(ICliServerManager_TOKEN)).toBeUndefined();

        await bootCliModule(createServerModule());

        const manager = engine.getContext().services.get(ICliServerManager_TOKEN)!;
        expect(manager.connections.get('fake')?.connected).toBeTrue();
        expect(engine.getRegistry().findProcessor('fake:echo', [])).toBeDefined();
    });
});
