import { DefaultTheme } from '@qodalis/cli-core';
import { CliPanelController, panelRootAttributes } from '../lib';

const LIGHT = { ...DefaultTheme, background: '#ffffff', foreground: '#111111' };
const DARK = { ...DefaultTheme, background: '#0d1117', foreground: '#e6edf3' };

function controller(config: object) {
    return new CliPanelController({ config, persistPosition: false, persistTheme: false, viewport: () => ({ width: 1200, height: 800 }) });
}

describe('data-theme follows the chrome', () => {
    it('turns light and back when syncing follows the terminal theme', () => {
        const c = controller({ syncTheme: true });
        c.syncThemeFromEngine(DARK);
        expect(panelRootAttributes(c.getSnapshot())['data-theme']).toBe('dark');
        c.syncThemeFromEngine(LIGHT);
        expect(panelRootAttributes(c.getSnapshot())['data-theme']).toBe('light');
        expect(c.getSnapshot().scheme).toBe('light');
        c.syncThemeFromEngine(DARK);
        expect(panelRootAttributes(c.getSnapshot())['data-theme']).toBe('dark');
        c.destroy();
    });

    it('keeps the scheme of the panel\'s own theme when the engine reports that theme', () => {
        const c = controller({ theme: 'dark' });
        const before = c.getSnapshot();
        c.syncThemeFromEngine(before.terminalTheme);
        expect(c.getSnapshot()).toBe(before);
        expect(panelRootAttributes(c.getSnapshot())['data-theme']).toBe('dark');
        c.destroy();
    });
});
