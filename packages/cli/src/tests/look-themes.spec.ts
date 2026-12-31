import { DefaultTheme, loadBuiltInThemes, writeLookCache } from '@qodalis/cli-core';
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
        localStorage.clear();
        await clearStore();
    });

    it('shows the modern dark palette with no options', async () => {
        expect(await boot(undefined)).toBe(MODERN_DARK);
    });

    it('shows the 3.5 dark palette with look legacy', async () => {
        expect(await boot('legacy')).toBe(LEGACY_DARK);
    });

    it('resolves the host theme light by look', async () => {
        expect(await boot(undefined, 'light')).toBe(MODERN_LIGHT);
    });

    it('resolves the host theme light to the 3.5 palette under legacy', async () => {
        expect(await boot('legacy', 'light')).toBe(LEGACY_LIGHT);
    });

    it('a 3.5 theme cache is not read under the modern look (no flash of the old palette)', async () => {
        const old = (await loadBuiltInThemes()).themes['legacy'];
        localStorage.setItem('qodalis-cli:theme-cache:store-state-theme', JSON.stringify({ name: '', theme: old }));
        let atCreation: string | undefined;
        container.addEventListener('qcli-terminal-ready', (e: any) => (atCreation = e.detail.getTerminal().options.theme.background));
        expect(await boot(undefined)).toBe(MODERN_DARK);
        expect(atCreation).toBe(MODERN_DARK);
        // The old entry is kept: a host may switch to the legacy look
        expect(localStorage.getItem('qodalis-cli:theme-cache:store-state-theme')).toContain(LEGACY_DARK);
    });

    it('a theme the user saved as light shows the 3.5 light palette under legacy', async () => {
        const kv = new CliKeyValueStore();
        await kv.initialize();
        await kv.set('store-state-theme', { selectedTheme: 'light', customOptions: null });
        expect(await boot('legacy')).toBe(LEGACY_LIGHT);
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
