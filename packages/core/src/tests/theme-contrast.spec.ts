import { CliPanelModernPalettes, DefaultTheme, LightTheme, loadBuiltInThemes } from '@qodalis/cli-core';
import type { CliTheme } from '@qodalis/cli-core';

function luminance(hex: string): number {
    const n = parseInt(hex.slice(1), 16);
    const channel = (v: number) => {
        const c = v / 255;
        return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
    };
    return 0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255);
}

/** WCAG contrast ratio of two `#rrggbb` colors. */
function contrast(fg: string, bg: string): number {
    const [a, b] = [luminance(fg), luminance(bg)].sort((x, y) => y - x);
    return (a + 0.05) / (b + 0.05);
}

function lowContrastKeys(theme: CliTheme, exempt: string[]): string[] {
    return Object.entries(theme)
        .filter(([key, value]) => typeof value === 'string' && !exempt.includes(key))
        .filter(([, value]) => contrast(value as string, theme.background!) < 4.5)
        .map(([key]) => key);
}

describe('built-in default and light themes', () => {
    it('should give the dark theme at least 4.5:1 against its background for every text colour', () => {
        expect(lowContrastKeys(DefaultTheme, ['background', 'black', 'selectionBackground', 'selectionForeground', 'cursorAccent'])).toEqual([]);
    });

    it('should give the light theme at least 4.5:1 against its background for every text colour', () => {
        expect(lowContrastKeys(LightTheme, ['background', 'selectionBackground', 'selectionForeground', 'cursorAccent'])).toEqual([]);
    });

    it('should use the new backgrounds', () => {
        expect(DefaultTheme.background).toBe('#0d1117');
        expect(LightTheme.background).toBe('#fbfbfd');
    });

    it('should keep the 3.6 palettes as legacy and legacyLight in the theme chunk', async () => {
        const { themes } = await loadBuiltInThemes();
        expect(themes['legacy'].background).toBe('#070b14');
        expect(themes['legacyLight'].background).toBe('#f7f8fa');
        expect(themes['default']).toBe(DefaultTheme);
        expect(themes['light']).toBe(LightTheme);
    });
});

/** `#rrggbb` or `rgba(r, g, b, a)` laid over the opaque `#rrggbb` color `over`, as `#rrggbb`. */
function flatten(color: string, over: string): string {
    const m = /^rgba\((\d+), (\d+), (\d+), ([\d.]+)\)$/.exec(color);
    if (!m) return color;
    const base = parseInt(over.slice(1), 16);
    const channel = (i: number, shift: number) => Math.round(+m[i] * +m[4] + ((base >> shift) & 255) * (1 - +m[4]));
    return '#' + [channel(1, 16), channel(2, 8), channel(3, 0)].map((v) => v.toString(16).padStart(2, '0')).join('');
}

describe('modern panel palettes', () => {
    for (const scheme of ['dark', 'light'] as const) {
        const palette = CliPanelModernPalettes[scheme];
        for (const surface of ['background', 'headerBackground'] as const) {
            for (const key of ['text', 'textSecondary', 'accent'] as const) {
                it(`${scheme}: ${key} has at least 4.5:1 against ${surface}`, () => {
                    expect(contrast(flatten(palette[key], palette[surface]), palette[surface])).toBeGreaterThanOrEqual(4.5);
                });
            }
        }
    }
});
