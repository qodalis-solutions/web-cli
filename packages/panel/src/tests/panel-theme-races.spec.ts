import { DefaultTheme, loadBuiltInThemes, readThemeCache, savePanelTheme, writeThemeCache } from '@qodalis/cli-core';
import { CliPanelController } from '../lib';
import { panelThemeSource } from '../lib/panel-theme-source';

const original = { ...panelThemeSource };

function engine() {
    const options: { theme: object } = { theme: DefaultTheme };
    return {
        getContext: () => ({ isExecuting: false, notifier: {}, backgroundServices: { list: () => [], on: () => () => undefined }, services: { get: () => undefined } }),
        getTerminal: () => ({ options, element: { isConnected: true } }),
        setTheme: jasmine.createSpy('setTheme'),
        clearUserTheme: jasmine.createSpy('clearUserTheme'),
        applyUserTheme: jasmine.createSpy('applyUserTheme').and.returnValue(Promise.resolve(true)),
        destroy: () => undefined,
        focus: () => undefined,
    } as any;
}

describe('panel themes while the themes chunk loads', () => {
    beforeEach(() => {
        localStorage.clear();
        panelThemeSource.isLoaded = () => false;
    });
    afterEach(() => {
        Object.assign(panelThemeSource, original);
        localStorage.clear();
    });

    it('a pick that finishes loading after a newer pick is dropped (the last click wins)', async () => {
        let release!: () => void;
        panelThemeSource.load = (() => new Promise<void>((r) => (release = r))) as any;
        const c = new CliPanelController({ config: { themePicker: true } as any });
        c.registerEngine(0, 0, engine());
        c.pickTheme('nord');
        c.pickTheme('light');
        expect(c.getSnapshot().themeChoice).toBe('light');
        panelThemeSource.isLoaded = () => true;
        release();
        await Promise.resolve();
        await Promise.resolve();
        expect(c.getSnapshot().themeChoice).toBe('light');
        expect(localStorage.getItem('cli-panel-theme')).toBe('light');
    });

    it('a pick that finishes loading after destroy() is dropped', async () => {
        let release!: () => void;
        panelThemeSource.load = (() => new Promise<void>((r) => (release = r))) as any;
        const c = new CliPanelController({ config: { themePicker: true } as any });
        c.pickTheme('nord');
        c.destroy();
        panelThemeSource.isLoaded = () => true;
        release();
        await Promise.resolve();
        await Promise.resolve();
        expect(localStorage.getItem('cli-panel-theme')).toBeNull();
    });

    it('a saved pick paints the cached colors at once, without waiting for the chunk', () => {
        const fake = { ...DefaultTheme, background: '#123456' };
        savePanelTheme('nord');
        writeThemeCache('nord', fake);
        panelThemeSource.load = (() => new Promise(() => undefined)) as any;
        const c = new CliPanelController({ config: { themePicker: true, isCollapsed: false } as any });
        expect(c.getSnapshot().terminalTheme?.background).toBe('#123456');
    });

    it('without a usable cache the palette stands in, nothing throws', () => {
        savePanelTheme('nord');
        localStorage.setItem('qodalis-cli:theme-cache:store-state-theme', '{not json');
        panelThemeSource.load = (() => new Promise(() => undefined)) as any;
        expect(() => new CliPanelController({ config: { themePicker: true } as any })).not.toThrow();
        expect(readThemeCache()).toBeUndefined();
    });

    it('picking a theme caches it, picking a mode clears it', async () => {
        panelThemeSource.isLoaded = () => true;
        const colors = (await loadBuiltInThemes()).themes;
        const c = new CliPanelController({ config: { themePicker: true } as any });
        c.pickTheme('dracula');
        expect(readThemeCache()?.name).toBe('dracula');
        expect(readThemeCache()?.theme).toEqual(colors['dracula']);
        c.pickTheme('dark');
        expect(readThemeCache()).toBeUndefined();
    });
});
