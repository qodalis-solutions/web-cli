import { loadBuiltInThemes, isLazyCommand } from '@qodalis/cli-core';
import { CliEngine } from '../lib/engine/cli-engine';
import { CliKeyValueStore } from '../lib/storage/cli-key-value-store';
import { ScriptLoaderService } from '../lib/services/script-loader';
import { CliPackageRestorer_TOKEN } from '../lib/tokens';


/** Every built-in theme, loaded once before the specs run. */
const DefaultThemes: any = {};
beforeAll(async () => {
    Object.assign(DefaultThemes, (await loadBuiltInThemes()).themes);
});

/** What 2.16 saved after `theme apply dracula`, `alias ll=help`, `snippet save hi ...`, `font-size set 18` and `configure set system.cursorStyle bar`. */
const STATE_OF_2X: Record<string, unknown> = {
    'store-state-aliases': { aliases: { ll: 'help' } },
    'store-state-configure': {
        system: {
            logLevel: 'ERROR',
            welcomeMessage: 'always',
            language: 'en',
            cursorBlink: true,
            cursorStyle: 'bar',
            scrollback: 1000,
            fontSize: 20,
            fontFamily:
                'ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, "Liberation Mono", "DejaVu Sans Mono", monospace',
            smoothScrollDuration: 0,
            greeting: true,
            bootLogs: true,
        },
        plugins: {},
    },
    'store-state-font-size': { fontSize: 18 },
    'store-state-snippets': { snippets: { hi: 'echo hello {name}' } },
    'store-state-theme': { selectedTheme: 'dracula', customOptions: null },
    // Captured from the installer's write path: `pkg add guid` with the CDN answering, then the stored `cli-packages`
    'cli-packages': [
        {
            name: '@qodalis/cli-guid',
            version: '2.16.0',
            url: 'https://unpkg.com/@qodalis/cli-guid/dist/umd/index.js',
            dependencies: [],
        },
    ],
};

function bufferText(engine: CliEngine): string {
    const buffer = engine.getTerminal().buffer.active;
    const lines: string[] = [];
    for (let i = 0; i < buffer.length; i++) {
        lines.push(buffer.getLine(i)?.translateToString(true) ?? '');
    }
    return lines.join('\n');
}

describe('state saved by 2.16', () => {
    let container: HTMLElement;
    let engine: CliEngine | undefined;
    let injected: string[];
    let previousOnError: OnErrorEventHandler;

    beforeEach(async () => {
        // A font size change can resize the terminal twice in one frame: the browser's notice is not a failure
        previousOnError = window.onerror;
        window.onerror = (message, ...rest) =>
            typeof message === 'string' && message.startsWith('ResizeObserver loop')
                ? true
                : previousOnError?.call(window, message, ...rest);
        localStorage.clear();
        const kv = new CliKeyValueStore();
        await kv.initialize();
        await kv.clear();
        for (const [key, value] of Object.entries(STATE_OF_2X)) {
            await kv.set(key, value);
        }
        injected = [];
        spyOn(ScriptLoaderService.prototype, 'injectScriptWithFallback').and.callFake(async (path: string) => {
            injected.push(path);
        });
        container = document.createElement('div');
        container.style.width = '800px';
        container.style.height = '400px';
        document.body.appendChild(container);
    });

    afterEach(async () => {
        window.onerror = previousOnError;
        engine?.destroy();
        engine = undefined;
        container.remove();
        const kv = new CliKeyValueStore();
        await kv.initialize();
        await kv.clear();
    });

    /** What the terminal looked like in a module booted after the core, i.e. before the first prompt. */
    async function startAndSeeBeforePrompt() {
        engine = new CliEngine(container, { welcome: false });
        const seen: {
            theme?: unknown;
            fontSize?: unknown;
            cursorStyle?: unknown;
            prompt?: number;
            installed?: string[];
            themeLazy?: boolean;
        } = {};
        engine.registerModule({
            apiVersion: 3,
            name: 'sees-boot',
            async onInit(context) {
                seen.theme = context.terminal.options.theme;
                seen.fontSize = context.terminal.options.fontSize;
                seen.cursorStyle = context.terminal.options.cursorStyle;
                seen.prompt = performance.getEntriesByName('qcli:boot:prompt').length;
                seen.installed = [...injected];
                seen.themeLazy = isLazyCommand(engine!.getRegistry().findProcessor('theme', [])!);
            },
        });
        performance.clearMarks('qcli:boot:prompt');
        await engine.start();
        return seen;
    }

    it('applies the saved theme before the first prompt, with theme still lazy', async () => {
        const seen = await startAndSeeBeforePrompt();
        expect(seen.prompt).toBe(0);
        expect(seen.themeLazy).toBeTrue();
        expect(seen.theme).toEqual(jasmine.objectContaining({ background: DefaultThemes.dracula.background }));
    });

    it('applies the saved font size and the configured terminal options at boot', async () => {
        const seen = await startAndSeeBeforePrompt();
        expect(seen.fontSize).toBe(18);
        expect(seen.cursorStyle).toBe('bar');
    });

    it('restores the installed packages at boot, with pkg still lazy', async () => {
        const seen = await startAndSeeBeforePrompt();
        expect(seen.installed).toEqual(['@qodalis/cli-guid/dist/umd/index.js']);
        expect(isLazyCommand(engine!.getRegistry().findProcessor('pkg', [])!)).toBeTrue();
    });

    it('lists the restored package with pkg ls, after the pkg chunk loaded', async () => {
        await startAndSeeBeforePrompt();
        const injectedAtBoot = injected.length;
        await engine!.execute('pkg ls');
        await new Promise((r) => setTimeout(r, 200));
        expect(isLazyCommand(engine!.getRegistry().findProcessor('pkg', [])!)).toBeFalse();
        // pkg adopted the boot restorer: a standalone restore would inject the bundle a second time
        expect(injectedAtBoot).toBe(1);
        expect(injected.length).toBe(1);
        expect(bufferText(engine!)).toMatch(/Installed with pkg \(1\):\s+Package\s+Version\s+─+\s+guid\s+2\.16\.0/);
    });

    it('changes the package source through the shared loader, after the pkg chunk loaded', async () => {
        await startAndSeeBeforePrompt();
        await engine!.execute('pkg source set jsdelivr');
        await engine!.execute('pkg source get');
        await new Promise((r) => setTimeout(r, 200));
        expect(bufferText(engine!)).toContain('jsdelivr');
        const loader = engine!.getContext().services.getRequired(CliPackageRestorer_TOKEN).loader;
        expect(loader.getCdnSource()).toBe('jsdelivr');
    });

    it('runs a saved alias', async () => {
        await startAndSeeBeforePrompt();
        await engine!.execute('ll');
        await new Promise((r) => setTimeout(r, 150));
        expect(bufferText(engine!)).toContain('for detailed information');
    });

    it('lists the saved snippet', async () => {
        await startAndSeeBeforePrompt();
        await engine!.execute('snippet list');
        await new Promise((r) => setTimeout(r, 150));
        expect(bufferText(engine!)).toContain('echo hello {name}');
    });
});
