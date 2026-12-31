import { CliPanelModernPalettes, CliPanelPalettes, loadBuiltInThemes, resolvePanelTheme } from '@qodalis/cli-core';

describe('panel palettes by look', () => {
    beforeAll(async () => {
        await loadBuiltInThemes();
    });

    it('uses the new terminal palette by default', () => {
        const r = resolvePanelTheme('dark', true);
        expect(r.terminal.background).toBe('#0d1117');
        expect(r.styles['--cli-panel-bg']).toBe(CliPanelModernPalettes.dark.background);
    });

    it('uses the 3.5 terminal palette and chrome under the legacy look', () => {
        const r = resolvePanelTheme('dark', true, 'legacy');
        expect(r.terminal.background).toBe('#070b14');
        expect(r.styles['--cli-panel-bg']).toBe(CliPanelPalettes.dark.background);
        expect(resolvePanelTheme('light', true, 'legacy').terminal.background).toBe('#f7f8fa');
        expect(resolvePanelTheme('default', true, 'legacy').terminal.background).toBe('#070b14');
    });

    it('accepts the look after the themes too', () => {
        expect(resolvePanelTheme('light', true, undefined, 'legacy').terminal.background).toBe('#f7f8fa');
    });

    it('derives the modern palettes from the new themes', () => {
        expect(CliPanelModernPalettes.dark.background).toBe('#0d1117');
        expect(CliPanelModernPalettes.light.background).toBe('#fbfbfd');
        expect(Object.isFrozen(CliPanelModernPalettes)).toBeTrue();
    });

    it('keeps the 3.5 palettes exactly', () => {
        expect(CliPanelPalettes).toEqual({
            dark: {
                background: '#070b14',
                headerBackground: '#0f1623',
                border: '#1e293b',
                text: '#e2e8f0',
                textSecondary: '#94a3b8',
                accent: '#818cf8',
                hoverBackground: 'rgba(129, 140, 248, 0.12)',
                activeBackground: 'rgba(129, 140, 248, 0.22)',
                danger: '#f87171',
                shadow: 'rgba(0, 0, 0, 0.45)',
            },
            light: {
                background: '#f7f8fa',
                headerBackground: '#eceff3',
                border: '#d9dee6',
                text: '#1e293b',
                textSecondary: '#5b6577',
                accent: '#4f46e5',
                hoverBackground: 'rgba(30, 41, 59, 0.06)',
                activeBackground: 'rgba(79, 70, 229, 0.12)',
                danger: '#c93c37',
                shadow: 'rgba(15, 23, 42, 0.12)',
            },
        });
    });
});
