import { DefaultTheme, readThemeCache, writeThemeCache } from '@qodalis/cli-core';
import { ICliStateStoreManager } from '../lib/state/cli-state-store-manager';
import { CliStateStoreManager_TOKEN } from '../lib/tokens';
import { CliEngine } from '../lib/engine/cli-engine';
import { applySavedTheme, savedThemeSource } from '../lib/services/cli-theme-restore';
import { CLI_TERMINAL_READY_EVENT } from '../lib/processors/theme/terminal-theme';

describe('CliEngine themes: first paint, host names, races', () => {
    const original = { ...savedThemeSource };
    let container: HTMLElement;
    let engine: CliEngine | undefined;
    let load: jasmine.Spy;

    beforeEach(async () => {
        localStorage.clear();
        container = document.createElement('div');
        container.style.width = '800px';
        container.style.height = '400px';
        document.body.appendChild(container);
        load = jasmine.createSpy('load').and.callFake(() => original.load());
        savedThemeSource.isLoaded = () => false;
        savedThemeSource.load = load as any;
    });
    afterEach(async () => {
        // The saved theme state must not leak into the next spec
        engine?.clearUserTheme();
        // The reset must be in the saved state before the next spec starts an engine that reads it
        await engine?.getContext().services.getRequired<ICliStateStoreManager>(CliStateStoreManager_TOKEN).getStateStore('theme').persist();
        await new Promise((r) => setTimeout(r, 30));
        engine?.destroy();
        engine = undefined;
        container.remove();
        Object.assign(savedThemeSource, original);
        localStorage.clear();
    });

    for (const host of ['dark', 'auto', 'no-such-theme', 'light', 'default']) {
        it(`a host theme of "${host}" loads no theme chunk`, async () => {
            engine = new CliEngine(container, { theme: host as any, welcome: false });
            await engine.start();
            expect(load).not.toHaveBeenCalled();
        });
    }

    it('a host theme naming a built-in theme still loads the chunk before the first paint', async () => {
        engine = new CliEngine(container, { theme: 'nord', welcome: false });
        await engine.start();
        expect(load).toHaveBeenCalled();
    });

    it('the cached theme is the terminal theme at creation, and nothing is requested at boot', async () => {
        const cached = { ...DefaultTheme, background: '#123456' };
        writeThemeCache('nord', cached);
        let atCreation: any;
        container.addEventListener(CLI_TERMINAL_READY_EVENT, (e: any) => (atCreation = e.detail.getTerminal().options.theme));
        engine = new CliEngine(container, { welcome: false });
        await engine.start();
        expect(atCreation.background).toBe('#123456');
        expect(load).not.toHaveBeenCalled();
        // The saved state says "no theme": the restore step corrects the terminal and the cache
        expect(engine.getTerminal().options.theme!.background).not.toBe('#123456');
        expect(readThemeCache()).toBeUndefined();
    });

    it('a corrupt cache is ignored', async () => {
        localStorage.setItem('qodalis-cli:theme-cache:store-state-theme', '{oops');
        engine = new CliEngine(container, { welcome: false });
        await engine.start();
        expect(engine.getTerminal().options.theme!.background).toBe(DefaultTheme.background);
    });

    it('applying a theme caches it, clearing it clears the cache', async () => {
        savedThemeSource.isLoaded = original.isLoaded;
        savedThemeSource.load = original.load;
        engine = new CliEngine(container, { welcome: false });
        await engine.start();
        expect(await engine.applyUserTheme('dracula')).toBeTrue();
        expect(readThemeCache()?.name).toBe('dracula');
        expect(engine.clearUserTheme()).toBeTrue();
        expect(readThemeCache()).toBeUndefined();
    });

    it('theme reset returns to the host theme, not to the cached one', async () => {
        const host = { ...DefaultTheme, background: '#0a0a0a' };
        writeThemeCache('nord', { ...DefaultTheme, background: '#123456' });
        engine = new CliEngine(container, { theme: { terminal: host } as any, welcome: false });
        await engine.start();
        await engine.applyUserTheme({ ...DefaultTheme, background: '#222222' });
        engine.clearUserTheme();
        expect(engine.getTerminal().options.theme!.background).not.toBe('#123456');
    });

    it('a late theme load does not overwrite a newer choice, nor run after destroy()', async () => {
        engine = new CliEngine(container, { welcome: false });
        await engine.start();
        let release!: () => void;
        savedThemeSource.load = (() => new Promise<void>((r) => (release = r))) as any;
        savedThemeSource.themes = () => ({ nord: { background: '#2e3440' } }) as any;
        const late = engine.applyUserTheme('nord');
        const newer = await engine.applyUserTheme({ background: '#111111' } as any);
        expect(newer).toBeTrue();
        release();
        expect(await late).toBeFalse();
        expect(engine.getTerminal().options.theme!.background).toBe('#111111');

        const pending = engine.applyUserTheme('nord');
        const terminal = engine.getTerminal();
        engine.destroy();
        release();
        expect(await pending).toBeFalse();
        expect(terminal.options.theme!.background).not.toBe('#2e3440');
        // The '#111111' theme is in the saved state: a new engine applies it and afterEach clears it,
        // or the next spec would start with it (the cause of a rare failure of "a corrupt cache is ignored")
        engine = new CliEngine(container, { welcome: false });
        await engine.start();
    });

    it('a theme command typed while a host applyUserTheme waits for the chunk wins', async () => {
        engine = new CliEngine(container, { welcome: false });
        await engine.start();
        let release!: () => void;
        savedThemeSource.load = (() => new Promise<void>((r) => (release = r))) as any;
        savedThemeSource.themes = () => ({ nord: { background: '#2e3440' }, light: { background: '#fafafa' } }) as any;
        const late = engine.applyUserTheme('nord');
        // What `theme apply light` does once the state changed
        await applySavedTheme(engine.getTerminal(), { getState: () => ({ selectedTheme: 'light' }) } as any, true);
        release();
        expect(await late).toBeFalse();
        expect(engine.getTerminal().options.theme!.background).toBe('#fafafa');
        expect(readThemeCache()?.name).toBe('light');
    });

    it('applyUserTheme with custom colors on a destroyed engine does nothing', async () => {
        engine = new CliEngine(container, { welcome: false });
        await engine.start();
        const terminal = engine.getTerminal();
        engine.destroy();
        const engineGone = engine;
        engine = undefined;
        expect(await engineGone.applyUserTheme({ background: '#abcdef' } as any)).toBeFalse();
        expect(terminal.options.theme?.background).not.toBe('#abcdef');
        expect(readThemeCache()).toBeUndefined();
    });

    it('clearUserTheme on a destroyed engine does nothing', async () => {
        engine = new CliEngine(container, { welcome: false });
        await engine.start();
        expect(await engine.applyUserTheme({ background: '#abcdef' } as any)).toBeTrue();
        const terminal = engine.getTerminal();
        engine.destroy();
        const engineGone = engine;
        engine = undefined;
        const cached = readThemeCache();
        expect(cached).toBeDefined();
        expect(engineGone.clearUserTheme()).toBeFalse();
        expect(terminal.options.theme?.background).toBe('#abcdef');
        expect(readThemeCache()).toEqual(cached);
        // The theme state saved above would reach the next spec: a new engine applies it, and afterEach clears it
        engine = new CliEngine(container, { welcome: false });
        await engine.start();
    });

    describe('the theme cache is validated before it is used', () => {
        const key = 'qodalis-cli:theme-cache:store-state-theme';
        const read = (theme: unknown) => {
            localStorage.setItem(key, JSON.stringify({ name: 'x', theme }));
            return readThemeCache();
        };

        it('accepts colors in every notation of a theme', () => {
            const theme = { background: '#123', foreground: '#12345678', red: 'rgb(1, 2, 3)', blue: 'hsla(10, 20%, 30%, 0.5)', cursor: 'white', extendedAnsi: ['#000000'] };
            expect(read(theme)?.theme).toEqual(theme as any);
        });

        it('ignores a url(...) background', () => {
            expect(read({ background: 'url(https://evil.example/x.png)' })).toBeUndefined();
        });

        it('ignores a non-string color', () => {
            expect(read({ background: 5 })).toBeUndefined();
            expect(read({ background: { toString: 1 } })).toBeUndefined();
        });

        it('ignores an extendedAnsi that is not a real, bounded array of colors', () => {
            expect(read({ extendedAnsi: { length: 1e9 } })).toBeUndefined();
            expect(read({ extendedAnsi: new Array(241).fill('#000') })).toBeUndefined();
            expect(read({ extendedAnsi: ['#000', 'url(x)'] })).toBeUndefined();
            expect(read({ extendedAnsi: new Array(240).fill('#000') })).toBeDefined();
        });
    });
});
