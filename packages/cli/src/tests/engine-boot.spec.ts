import { CliEngine } from '../lib/engine/cli-engine';
import { CliBootLog_TOKEN } from '../lib/tokens';
import { LIBRARY_VERSION } from '../lib/version';

/** Whole terminal buffer as text, including scrollback. */
function bufferText(engine: CliEngine): string {
    const buffer = engine.getTerminal().buffer.active;
    const lines: string[] = [];
    for (let i = 0; i < buffer.length; i++) {
        lines.push(buffer.getLine(i)?.translateToString(true) ?? '');
    }
    return lines.join('\n');
}

describe('CliEngine boot', () => {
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

    it('reports boot completion through isBooted and booted', async () => {
        engine = new CliEngine(container);
        expect(engine.isBooted).toBeFalse();
        let resolved = false;
        engine.booted.then(() => (resolved = true));

        await engine.start();
        await Promise.resolve();

        expect(engine.isBooted).toBeTrue();
        expect(resolved).toBeTrue();
        expect(engine.getContext().isBooted).toBeTrue();
    });

    it('clears the boot report and shows the terminal when ready', async () => {
        engine = new CliEngine(container);
        await engine.start();
        await new Promise((r) => setTimeout(r, 50));

        const text = bufferText(engine);
        expect(text).toContain('Qodalis CLI ' + LIBRARY_VERSION + ' · type help to start');
        expect(text).not.toContain('Starting Web CLI');
    });

    it('starts with just the prompt when the welcome is turned off', async () => {
        engine = new CliEngine(container, { welcome: false });
        await engine.start();
        await new Promise((r) => setTimeout(r, 50));

        const text = bufferText(engine);
        expect(text).not.toContain('Qodalis CLI ' + LIBRARY_VERSION + ' · type help to start');
        expect(text.trim()).toMatch(/❯$/);
        expect(engine.getContext().isBooted).toBeTrue();
    });

    it('focuses the terminal on start unless autoFocus is off', async () => {
        const input = document.createElement('input');
        document.body.appendChild(input);
        try {
            input.focus();
            engine = new CliEngine(container, { autoFocus: false, welcome: false });
            await engine.start();
            expect(document.activeElement).toBe(input);
            engine.destroy();

            engine = new CliEngine(container, { welcome: false });
            await engine.start();
            expect(container.contains(document.activeElement)).toBeTrue();
        } finally {
            input.remove();
        }
    });

    it('starts the welcome banner on the first row', async () => {
        engine = new CliEngine(container);
        await engine.start();
        await new Promise((r) => setTimeout(r, 50));

        const buffer = engine.getTerminal().buffer.active;
        expect(buffer.getLine(0)?.translateToString(true)).toContain('Qodalis CLI ' + LIBRARY_VERSION + ' · type help to start');
    });

    for (const show of ['once', 'daily', 'never'] as const) {
        it(`starts with the prompt on the first row when the banner is skipped (${show})`, async () => {
            localStorage.setItem('cliWelcomeMessageLastDisplayed', new Date().toISOString());
            engine = new CliEngine(container, { welcome: { show } });
            await engine.start();
            await new Promise((r) => setTimeout(r, 50));

            const buffer = engine.getTerminal().buffer.active;
            expect(buffer.getLine(0)?.translateToString(true)).toMatch(/❯ $/);
            expect(buffer.baseY + buffer.cursorY).toBe(0);
            expect(bufferText(engine)).not.toContain('Qodalis CLI ' + LIBRARY_VERSION + ' · type help to start');
        });
    }

    it('shows a custom welcome message', async () => {
        engine = new CliEngine(container, { welcome: { message: 'Hello from the docs' } });
        await engine.start();
        await new Promise((r) => setTimeout(r, 50));

        const text = bufferText(engine);
        expect(text).toContain('Hello from the docs');
        expect(text).not.toContain('Qodalis CLI ' + LIBRARY_VERSION + ' · type help to start');
    });

    it('can keep the boot report on screen', async () => {
        engine = new CliEngine(container, { boot: { keepLogs: true } } as any);
        await engine.start();
        await new Promise((r) => setTimeout(r, 50));

        const text = bufferText(engine);
        expect(text).toContain('Starting Web CLI');
        expect(text).toContain('Ready in');
        expect(text).toContain('Qodalis CLI ' + LIBRARY_VERSION + ' · type help to start');
    });

    it('shows no boot report when disabled', async () => {
        engine = new CliEngine(container, {
            boot: { showLogs: false, keepLogs: true },
        } as any);
        await engine.start();
        await new Promise((r) => setTimeout(r, 50));

        expect(bufferText(engine)).not.toContain('Starting Web CLI');
        expect(engine.isBooted).toBeTrue();
    });

    it('replays keys typed during boot at the first prompt', async () => {
        engine = new CliEngine(container);
        // A module whose setup takes a moment; the user types meanwhile
        engine.registerModule({
            apiVersion: 3,
            name: 'slow-module',
            onInit: async () => {
                const terminal = engine!.getTerminal();
                // One key at a time, like real typing (a single chunk is a paste)
                for (const key of 'echo early\r') {
                    (terminal as any)._core.coreService.triggerDataEvent(
                        key,
                        true,
                    );
                }
                await new Promise((r) => setTimeout(r, 100));
            },
        });

        await engine.start();
        await new Promise((r) => setTimeout(r, 300));

        expect(bufferText(engine)).toContain('❯ echo early');
        // replayed after the prompt: the echo output follows it
        expect(bufferText(engine)).toMatch(/❯ echo early\s*\n\s*early/);
    });

    it('a restored snapshot shows exactly the original screen', async () => {
        // A module that writes during every boot (like the users warning)
        const noisy = {
            apiVersion: 3,
            name: 'noisy',
            onInit: async (ctx: any) => ctx.writer.writeWarning('boot warning'),
        };
        engine = new CliEngine(container);
        engine.registerModule(noisy);
        await engine.start();
        await new Promise((r) => setTimeout(r, 50));
        const original = bufferText(engine).trimEnd();
        const snapshot = engine.snapshot();
        engine.destroy();

        engine = new CliEngine(container, { snapshot } as any);
        engine.registerModule(noisy);
        await engine.start();
        await new Promise((r) => setTimeout(r, 50));

        const restored = bufferText(engine).trimEnd();
        expect(restored.split('boot warning').length).toBe(
            original.split('boot warning').length,
        );
        expect(restored).toContain('Qodalis CLI ' + LIBRARY_VERSION + ' · type help to start');
    });
});

describe('CliEngine host modules refused for their API version', () => {
    it('are not marked built in, so pkg can install a copy that works', async () => {
        const container = document.createElement('div');
        container.style.width = '800px';
        container.style.height = '400px';
        document.body.appendChild(container);
        const engine = new CliEngine(container, { welcome: false });
        engine.registerModules([
            { name: '@acme/old', apiVersion: 2, processors: [] },
            { name: '@acme/new', apiVersion: 3, processors: [] },
        ] as any);
        try {
            await engine.start();
            const registry = engine.getContext().services.getRequired<any>('cli-module-registry');
            expect(registry.isBundled('@acme/old')).toBeFalse();
            expect(registry.isBundled('@acme/new')).toBeTrue();
        } finally {
            engine.destroy();
            container.remove();
        }
    });
});

describe('CliEngine host module with a refused provider', () => {
    it('refuses only that module, with one warning, and boots the rest', async () => {
        const container = document.createElement('div');
        container.style.width = '800px';
        container.style.height = '400px';
        document.body.appendChild(container);
        const engine = new CliEngine(container, { welcome: false });
        const cmd = (command: string) => ({ command, description: command, processCommand: async () => undefined });
        const warnings: string[] = [];
        engine.registerModules([
            {
                name: 'owner',
                apiVersion: 3,
                services: [{ provide: 'sealed-x', useValue: 1, sealed: true }],
                // the boot warning goes to the boot log while it shows, else to the writer: watch both
                onInit: async (ctx: any) => {
                    const watch = (target: any, method: string) => {
                        const original = target[method].bind(target);
                        target[method] = (message: string, ...rest: unknown[]) => {
                            warnings.push(String(message));
                            return original(message, ...rest);
                        };
                    };
                    watch(ctx.writer, 'writeWarning');
                    const bootLog = ctx.services.get(CliBootLog_TOKEN);
                    if (bootLog) watch(bootLog, 'warn');
                },
            },
            {
                name: 'intruder',
                apiVersion: 3,
                services: [
                    { provide: 'before-refusal', useValue: 1 },
                    { provide: 'sealed-x', useValue: 2 },
                ],
                processors: [cmd('intruder-cmd')],
            },
            { name: 'later', apiVersion: 3, processors: [cmd('later-cmd')] },
        ] as any);
        try {
            await engine.start();
            const services = engine.getContext().services;
            expect(engine.isBooted).toBeTrue();
            expect(services.get('sealed-x')).toBe(1);
            expect(services.has('before-refusal')).toBeFalse();
            const registry = engine.getRegistry();
            expect(registry.findProcessor('intruder-cmd', [])).toBeUndefined();
            expect(registry.findProcessor('later-cmd', [])).toBeDefined();
            expect(warnings.filter((w) => /Module "intruder" refused/.test(w)).length).toBe(1);
        } finally {
            engine.destroy();
            container.remove();
        }
    });
});

describe('CliEngine boot order with a non-numeric bootPriority', () => {
    it('treats NaN as 0, so the order stays consistent', async () => {
        const container = document.createElement('div');
        container.style.width = '800px';
        container.style.height = '400px';
        document.body.appendChild(container);
        const engine = new CliEngine(container, { welcome: false });
        const order: string[] = [];
        const mod = (name: string, bootPriority: number) => ({
            name,
            apiVersion: 3,
            bootPriority,
            onInit: async () => {
                order.push(name);
            },
        });
        engine.registerModules([mod('late', 5), mod('nan', NaN), mod('early', -5)] as any);
        try {
            await engine.start();
            expect(order).toEqual(['early', 'nan', 'late']);
        } finally {
            engine.destroy();
            container.remove();
        }
    });
});
