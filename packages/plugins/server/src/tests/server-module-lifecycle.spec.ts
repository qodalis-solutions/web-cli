import {
    ICliCompletionProvider_TOKEN,
    ICliHistoryRedactors_TOKEN,
    ICliServerAuthService_TOKEN,
    ICliServerAuthTokenProvider_TOKEN,
    ICliServerManager_TOKEN,
    bootCliModule,
} from '@qodalis/cli-core';
import { CliEngine, CliKeyValueStore } from '@qodalis/cli';
import { CliServerManager } from '../lib/cli-server-manager';
import { createServerModule } from '../lib/module';
import { LINKED_URL, store216LinkedServer } from './stored-216-state';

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

const HOST = 'http://fake.test';
const LINKED = LINKED_URL;

/** `window.fetch` answering as the servers at HOST and LINKED, each with a command `echo`; keeps the headers it saw. */
function fakeServers(seen: Record<string, string>[] = []): void {
    spyOn(window, 'fetch').and.callFake(((input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (!url.startsWith(HOST) && !url.startsWith(LINKED)) return Promise.resolve(new Response('', { status: 404 }));
        seen.push({ ...((init?.headers as Record<string, string>) ?? {}) });
        const json = (body: unknown) =>
            Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } }));
        if (url.endsWith('/api/qcli/versions')) return json({ supportedVersions: [1], preferredVersion: 1 });
        if (url.endsWith('/commands')) return json([{ command: 'echo', description: 'Echo from the server' }]);
        return Promise.resolve(new Response('', { status: 404 }));
    }) as typeof fetch);
}

describe('the server module on unload and init again', () => {
    let container: HTMLElement;
    let engine: CliEngine;
    const RealWebSocket = (globalThis as any).WebSocket;

    const manager = () => engine.getContext().services.get(ICliServerManager_TOKEN) as unknown as CliServerManager | undefined;
    const unload = () => (window as any).__cliModuleRegistry.unregister('@qodalis/cli-server');
    const redacts = () =>
        engine.getContext().services.get(ICliHistoryRedactors_TOKEN)!.redact('x --token secret') === 'x --token ***';
    const completionProviders = () => engine.getContext().services.getAll(ICliCompletionProvider_TOKEN).length;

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
        engine.destroy();
        container.remove();
        (globalThis as any).WebSocket = RealWebSocket;
        const kv = new CliKeyValueStore();
        await kv.initialize();
        await kv.clear();
    });

    async function start(options: object = {}): Promise<void> {
        engine = new CliEngine(container, {
            welcome: false,
            servers: [{ name: 'fake', url: HOST }],
            ...options,
        } as any);
        engine.registerModule(createServerModule());
        await engine.start();
    }

    it('leaves nothing of it after it is unloaded', async () => {
        fakeServers();
        await start();
        const registry = engine.getRegistry();
        const before = { completion: completionProviders() };
        const connection = manager()!.connections.get('fake')!;
        expect(registry.findProcessor('fake:echo', [])).toBeDefined();
        expect(connection.healthCheckRunning).toBeTrue();
        expect(redacts()).toBeTrue();

        unload();

        expect(registry.findProcessor('fake:echo', [])).toBeUndefined();
        expect(registry.findProcessor('echo', [])?.description).not.toBe('Echo from the server');
        expect(manager()).toBeUndefined();
        expect(engine.getContext().services.get(ICliServerAuthService_TOKEN)).toBeUndefined();
        expect(redacts()).toBeFalse();
        expect(completionProviders()).toBe(before.completion - 1);
        expect(connection.connected).toBeFalse();
        expect(connection.healthCheckRunning).toBeFalse();
        // The module's own commands went with it (the stubs and the commands they loaded)
        expect(registry.findProcessor('server', [])).toBeUndefined();
        expect(registry.findProcessor('ssh', [])).toBeUndefined();
    });

    it('takes its sealed server command away on unload, and has it back, sealed, after the second init', async () => {
        fakeServers();
        await start();
        const registry = engine.getRegistry();
        expect(registry.findProcessor('server', [])?.metadata?.sealed).toBeTrue();
        unload();
        expect(registry.findProcessor('server', [])).toBeUndefined();

        await bootCliModule(createServerModule());

        expect(registry.findProcessor('server', [])).toBeDefined();
        expect(registry.findProcessor('server', [])?.metadata?.sealed).toBeTrue();
    });

    it('connects again, with its commands back, when it is initialised again (update, or remove then add)', async () => {
        fakeServers();
        await start();
        const completionBefore = completionProviders();
        const first = manager();
        unload();

        await bootCliModule(createServerModule());

        const second = manager()!;
        expect(second).toBeDefined();
        expect(second as unknown).not.toBe(first as unknown);
        expect(second.connections.get('fake')!.connected).toBeTrue();
        expect(engine.getRegistry().findProcessor('fake:echo', [])).toBeDefined();
        expect(engine.getRegistry().findProcessor('server', [])).toBeDefined();
        expect(redacts()).toBeTrue();
        expect(completionProviders()).toBe(completionBefore);
        expect(engine.getContext().services.get(ICliServerAuthService_TOKEN)).toBeDefined();
    });

    it('does not fail on a second init without an unload in between (the old setup is taken back first)', async () => {
        fakeServers();
        await start();
        const completionBefore = completionProviders();

        await bootCliModule(createServerModule());

        expect(manager()!.connections.get('fake')!.connected).toBeTrue();
        expect(completionProviders()).toBe(completionBefore);
    });

    it('keeps the stored linked servers and their token through the unload and restores them on the second init', async () => {
        await store216LinkedServer();
        const headers: Record<string, string>[] = [];
        fakeServers(headers);
        await start({ servers: undefined });
        expect(manager()!.connections.get('linked')?.connected).toBeTrue();

        unload();
        const kv = new CliKeyValueStore();
        await kv.initialize();
        expect(await kv.get('qcli-linked-servers')).toEqual([{ name: 'linked', url: LINKED, addedAt: 1700000000000 }] as any);
        expect(await kv.get('qcli-secret:server-token:linked')).toBeDefined();
        headers.length = 0;

        await bootCliModule(createServerModule());

        expect(manager()!.connections.get('linked')?.connected).toBeTrue();
        expect(headers.some((h) => h['Authorization'] === 'Bearer tok-linked')).toBeTrue();
        expect(engine.getRegistry().findProcessor('linked:echo', [])).toBeDefined();
    });

    it('applies the auth token providers other modules registered, before and after the second init', async () => {
        const headers: Record<string, string>[] = [];
        fakeServers(headers);
        await start();
        engine.getContext().services.set({
            provide: ICliServerAuthTokenProvider_TOKEN,
            useValue: { getHeaders: () => ({ 'X-Test': 'yes' }) },
            multi: true,
        });
        unload();
        headers.length = 0;

        await bootCliModule(createServerModule());

        expect(headers.some((h) => h['X-Test'] === 'yes')).toBeTrue();
        expect(
            engine.getContext().services.get(ICliServerAuthService_TOKEN)!.getHeaders('fake')['X-Test'],
        ).toBe('yes');
    });

    it('takes back what an init that fails half-way already set, so the next init works', async () => {
        fakeServers();
        await start({ servers: undefined });
        unload();
        const redactors = engine.getContext().services.get(ICliHistoryRedactors_TOKEN)!;
        const failing = spyOn(redactors, 'register').and.throwError('boom half-way');

        const module = createServerModule();
        const context = engine.getContext() as any;
        await expectAsync(module.onInit!(context)).toBeRejectedWithError('boom half-way');

        // The auth service and the manager were set before the failure: nothing of them is left
        expect(engine.getContext().services.get(ICliServerAuthService_TOKEN)).toBeUndefined();
        expect(manager()).toBeUndefined();

        failing.and.callThrough();
        await module.onInit!(context);

        expect(manager()).toBeDefined();
        expect(engine.getContext().services.get(ICliServerAuthService_TOKEN)).toBeDefined();
        expect(redacts()).toBeTrue();
    });

    it('registers no commands and starts no health check for a connect that finishes after the unload', async () => {
        let release!: () => void;
        const gate = new Promise<void>((resolve) => (release = resolve));
        spyOn(window, 'fetch').and.callFake((async (input: RequestInfo | URL) => {
            const url = String(input);
            await gate;
            const json = (body: unknown) =>
                new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
            if (url.endsWith('/api/qcli/versions')) return json({ supportedVersions: [1], preferredVersion: 1 });
            if (url.endsWith('/commands')) return json([{ command: 'echo', description: 'Echo from the server' }]);
            return new Response('', { status: 404 });
        }) as typeof fetch);
        await start({ servers: undefined });
        const late = manager()!.addServer({ name: 'late', url: HOST });
        await new Promise((r) => setTimeout(r, 20));

        unload();
        release();
        const connection = await late;

        expect(engine.getRegistry().findProcessor('late:echo', [])).toBeUndefined();
        expect(connection.healthCheckRunning).toBeFalse();
        expect(connection.connected).toBeFalse();
    });
});
