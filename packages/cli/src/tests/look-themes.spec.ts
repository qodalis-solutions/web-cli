import { DefaultTheme, loadBuiltInThemes, resetLookCacheForSpecs, writeLookCache } from '@qodalis/cli-core';
import type { CliLook } from '@qodalis/cli-core';
import { CliEngine } from '../lib/engine/cli-engine';
import { CliKeyValueStore } from '../lib/storage/cli-key-value-store';
import { savedThemeSource } from '../lib/services/cli-theme-restore';

const MODERN_DARK = '#0d1117';
const MODERN_LIGHT = '#fbfbfd';
const LEGACY_DARK = '#070b14';
const LEGACY_LIGHT = '#f7f8fa';

describe('themes under the look option', () => {
    const original = { ...savedThemeSource };
    let container: HTMLElement;
    let engine: CliEngine | undefined;

    async function clearStore(): Promise<void> {
        const kv = new CliKeyValueStore();
        await kv.initialize();
        await kv.clear();
    }

    async function boot(look: CliLook | undefined, theme?: any): Promise<string | undefined> {
        engine = new CliEngine(container, { look, theme, welcome: false });
        await engine.start();
        return engine.getTerminal().options.theme?.background;
    }

    beforeEach(async () => {
        localStorage.clear();
        await clearStore();
        container = document.createElement('div');
        container.style.width = '800px';
        container.style.height = '400px';
        document.body.appendChild(container);
    });
    afterEach(async () => {
        engine?.destroy();
        engine = undefined;
        container.remove();
        Object.assign(savedThemeSource, original);
        writeLookCache();
        resetLookCacheForSpecs();
        localStorage.clear();
        await clearStore();
    });

    it('shows the modern dark palette with no options', async () => {
        expect(await boot(undefined)).toBe(MODERN_DARK);
    });

    it('shows the 3.6 dark palette with look legacy', async () => {
        expect(await boot('legacy')).toBe(LEGACY_DARK);
    });

    it('resolves the host theme light by look', async () => {
        expect(await boot(undefined, 'light')).toBe(MODERN_LIGHT);
    });

    it('resolves the host theme light to the 3.6 palette under legacy', async () => {
        expect(await boot('legacy', 'light')).toBe(LEGACY_LIGHT);
    });

    it('a 3.6 theme cache is not read under the modern look (no flash of the old palette)', async () => {
        const old = (await loadBuiltInThemes()).themes['legacy'];
        localStorage.setItem('qodalis-cli:theme-cache:store-state-theme', JSON.stringify({ name: '', theme: old }));
        let atCreation: string | undefined;
        container.addEventListener('qcli-terminal-ready', (e: any) => (atCreation = e.detail.getTerminal().options.theme.background));
        expect(await boot(undefined)).toBe(MODERN_DARK);
        expect(atCreation).toBe(MODERN_DARK);
        // The old entry is kept: a host may switch to the legacy look
        expect(localStorage.getItem('qodalis-cli:theme-cache:store-state-theme')).toContain(LEGACY_DARK);
    });

    it('a theme the user saved as light shows the 3.6 light palette under legacy', async () => {
        const kv = new CliKeyValueStore();
        await kv.initialize();
        await kv.set('store-state-theme', { selectedTheme: 'light', customOptions: null });
        expect(await boot('legacy')).toBe(LEGACY_LIGHT);
    });

    it("a host theme of 'dark' under legacy is the 3.6 dark palette", async () => {
        expect(await boot('legacy', 'dark')).toBe(LEGACY_DARK);
    });

    for (const [dark, expected] of [
        [true, LEGACY_DARK],
        [false, LEGACY_LIGHT],
    ] as const) {
        it(`a host theme of 'auto' under legacy follows the system (dark: ${dark})`, async () => {
            const real = window.matchMedia.bind(window);
            spyOn(window, 'matchMedia').and.callFake((query: string) =>
                query.includes('prefers-color-scheme') ? ({ matches: dark } as MediaQueryList) : real(query),
            );
            expect(await boot('legacy', 'auto')).toBe(expected);
        });
    }

    it('theme reset under legacy returns to the host palette', async () => {
        expect(await boot('legacy', 'dark')).toBe(LEGACY_DARK);
        expect(await engine!.applyUserTheme('nord')).toBeTrue();
        expect(engine!.getTerminal().options.theme?.background).not.toBe(LEGACY_DARK);
        expect(engine!.clearUserTheme()).toBeTrue();
        expect(engine!.getTerminal().options.theme?.background).toBe(LEGACY_DARK);
    });

    it('a theme chunk that fails to load under legacy shows the modern palette and warns once', async () => {
        const warn = spyOn(console, 'warn');
        savedThemeSource.isLoaded = () => false;
        savedThemeSource.load = (() => Promise.reject(new Error('offline'))) as any;
        // What a page that never got the chunk knows
        savedThemeSource.themes = () => ({ default: DefaultTheme });
        expect(await boot('legacy')).toBe(MODERN_DARK);
        expect(warn).toHaveBeenCalledTimes(1);
    });
});
