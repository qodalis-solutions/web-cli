import { loadBuiltInThemes, resetLookCacheForSpecs, writeLookCache } from '@qodalis/cli-core';
import { CLI_TERMINAL_THEME_EVENT, CliEngine } from '@qodalis/cli';
import { CliPanelController, themeOptions } from '../lib';
import { panelThemeSource } from '../lib/panel-theme-source';

const MODERN_DARK = '#0d1117';
const LEGACY_DARK = '#070b14';
const LEGACY_LIGHT = '#f7f8fa';

function fakeEngine() {
    const options: { theme?: object } = {};
    return {
        getContext: () => ({
            isExecuting: false,
            notifier: {},
            backgroundServices: { list: () => [], on: () => () => undefined },
            services: { get: () => undefined },
        }),
        getTerminal: () => ({ options }),
        setTheme: jasmine.createSpy('setTheme').and.callFake((t: object) => (options.theme = t)),
        clearUserTheme: () => false,
        applyUserTheme: () => Promise.resolve(true),
        destroy: () => undefined,
        focus: () => undefined,
    } as unknown as CliEngine & { setTheme: jasmine.Spy };
}

function panel(config: object) {
    return new CliPanelController({
        config,
        persistPosition: false,
        persistTheme: false,
        viewport: () => ({ width: 1000, height: 800 }),
    });
}

describe('panel under the legacy look', () => {
    const original = { ...panelThemeSource };
    let loadedNow: boolean;
    let load: jasmine.Spy;

    beforeEach(() => {
        localStorage.clear();
        resetLookCacheForSpecs();
        loadedNow = false;
        // The chunk is not loaded until the panel asks for it
        panelThemeSource.isLoaded = () => loadedNow;
        load = jasmine.createSpy('load').and.callFake(() => original.load().then((themes) => ((loadedNow = true), themes)));
        panelThemeSource.load = load as any;
    });
    afterEach(() => {
        Object.assign(panelThemeSource, original);
        writeLookCache();
        resetLookCacheForSpecs();
        localStorage.clear();
    });

    for (const [theme, background] of [
        ['dark', LEGACY_DARK],
        ['light', LEGACY_LIGHT],
        ['auto', undefined],
    ] as const) {
        it(`a host theme of "${theme}" ends with the 3.6 palette in the terminals`, async () => {
            const c = panel({ theme, look: 'legacy' });
            const engine = fakeEngine();
            c.toggle();
            c.registerEngine(1, 1, engine);
            // The palette names (dark, light, auto) are not built-in theme names, but under legacy they need the chunk all the same
            expect(load).toHaveBeenCalled();
            await original.load();
            await new Promise((r) => setTimeout(r, 20));
            const last = engine.setTheme.calls.mostRecent().args[0] as { background: string };
            expect(last.background).toBe(background ?? (window.matchMedia('(prefers-color-scheme: dark)').matches ? LEGACY_DARK : LEGACY_LIGHT));
            c.destroy();
        });
    }

    it('setTheme after a custom theme loads the themes and ends with the 3.6 palette', async () => {
        const c = panel({ theme: { terminal: { background: '#123456' } }, look: 'legacy' });
        const engine = fakeEngine();
        c.toggle();
        c.registerEngine(1, 1, engine);
        expect(load).not.toHaveBeenCalled();
        c.setTheme('dark');
        expect(load).toHaveBeenCalled();
        await original.load();
        await new Promise((r) => setTimeout(r, 20));
        expect((engine.setTheme.calls.mostRecent().args[0] as { background: string }).background).toBe(LEGACY_DARK);
        c.destroy();
    });

    it('keeps the look of the page load for a panel created after the cache changed', () => {
        const first = panel({});
        expect(first.getSnapshot().look).toBe('modern');
        writeLookCache('legacy');
        const second = panel({});
        expect(second.getSnapshot().look).toBe('modern');
        first.destroy();
        second.destroy();
    });

    it('a picker choice of light ends with the 3.6 palette', async () => {
        await loadBuiltInThemes();
        const c = panel({ theme: 'dark', look: 'legacy' });
        const engine = fakeEngine();
        c.toggle();
        c.registerEngine(1, 1, engine);
        c.pickTheme('light');
        await new Promise((r) => setTimeout(r, 20));
        expect((engine.setTheme.calls.mostRecent().args[0] as { background: string }).background).toBe(LEGACY_LIGHT);
        c.destroy();
    });

    it('shows the 3.6 palettes as Dark and Light in the picker, not as Legacy', async () => {
        await loadBuiltInThemes();
        const c = panel({ theme: 'dark', look: 'legacy' });
        const root = document.createElement('div');
        const container = document.createElement('div');
        container.className = 'terminal-container';
        root.appendChild(container);
        c.setRootElement(root);
        c.toggle();
        const themes = (await loadBuiltInThemes()).themes;
        container.dispatchEvent(new CustomEvent(CLI_TERMINAL_THEME_EVENT, { bubbles: true, detail: themes['legacy'] }));
        expect(c.getSnapshot().themeChoice).toBe('dark');
        container.dispatchEvent(new CustomEvent(CLI_TERMINAL_THEME_EVENT, { bubbles: true, detail: themes['legacyLight'] }));
        expect(c.getSnapshot().themeChoice).toBe('light');
        c.destroy();
    });

    it('counts a theme of legacy as Dark and legacyLight as Light in the picker under the legacy look', () => {
        for (const [theme, choice] of [['legacy', 'dark'], ['legacyLight', 'light']] as const) {
            const c = panel({ theme, look: 'legacy' });
            expect(c.getSnapshot().themeChoice).toBe(choice);
            c.destroy();
        }
        const modern = panel({ theme: 'legacy' });
        expect(modern.getSnapshot().themeChoice).toBe('legacy');
        modern.destroy();
    });

    it('lists the legacy rows under the modern look only', async () => {
        await loadBuiltInThemes();
        const keys = (look: 'modern' | 'legacy') => {
            const c = panel({ theme: 'dark', look });
            c.toggleThemeList();
            const k = themeOptions(c.getSnapshot()).map((o) => o.key);
            c.destroy();
            return k;
        };
        expect(keys('modern')).toContain('theme-legacy');
        expect(keys('modern')).toContain('theme-legacyLight');
        expect(keys('legacy')).not.toContain('theme-legacy');
        expect(keys('legacy')).not.toContain('theme-legacyLight');
        expect(keys('legacy')).toContain('theme-dracula');
        expect(MODERN_DARK).toBe('#0d1117');
    });
});
