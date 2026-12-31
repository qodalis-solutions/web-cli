import type { CliTheme } from './cli-theme';
import type { CliThemeInfo } from './theme-info';
import type { CliLook } from '../utils/look';

/** The theme a fresh install shows (the 3.5 palette is `legacy`, in the theme chunk). */
export const DefaultTheme: CliTheme = {
        background: '#0d1117',
        foreground: '#d7dde6',
        cursor: '#7aa2f7',
        selectionBackground: '#28344a',
        selectionForeground: '#d7dde6',
        black: '#1b2230',
        red: '#f47067',
        green: '#57c785',
        yellow: '#e3b341',
        blue: '#6cb6ff',
        magenta: '#c297ff',
        cyan: '#56d4dd',
        white: '#c9d1d9',
        brightBlack: '#7d8799',
        brightRed: '#ff938a',
        brightGreen: '#7ee2a4',
        brightYellow: '#f2cc60',
        brightBlue: '#96d0ff',
        brightMagenta: '#dbb7ff',
        brightCyan: '#8ae6ee',
        brightWhite: '#f0f3f6',
    };

/** The light counterpart of {@link DefaultTheme}; the panel's light palette uses it (the 3.5 palette is `legacyLight`). */
export const LightTheme: CliTheme = {
        background: '#fbfbfd',
        foreground: '#1f2733',
        cursor: '#2a68e0',
        cursorAccent: '#fbfbfd',
        selectionBackground: '#d5e3fb',
        selectionForeground: '#1f2733',
        black: '#1f2733',
        red: '#c4302b',
        green: '#1a7f43',
        yellow: '#8a6100',
        blue: '#0b5cd6',
        magenta: '#7a3fd1',
        cyan: '#0f7b85',
        white: '#57606e',
        brightBlack: '#65707f',
        brightRed: '#a3211d',
        brightGreen: '#146535',
        brightYellow: '#6f4e00',
        brightBlue: '#0848a8',
        brightMagenta: '#5f2fa8',
        brightCyan: '#0b6169',
        brightWhite: '#1f2733',
    };

/** Names of every built-in theme (aliases included), in listing order. Their colors load with {@link loadBuiltInThemes}. */
export const BuiltInThemeNames: readonly string[] = ['default', 'light', 'classic', 'dracula', 'monokai', 'solarizedDark', 'solarizedLight', 'gruvboxDark', 'gruvboxLight', 'nord', 'oneDark', 'material', 'highContrastLight', 'tokyoNight', 'catppuccinMocha', 'catppuccinFrappe', 'rosePine', 'kanagawa', 'everforestDark', 'ayuDark', 'catppuccinLatte', 'rosePineDawn', 'everforestLight', 'githubLight', 'cyberpunk', 'retroGreen', 'retroAmber', 'matrix', 'synthwave', 'highContrastDark', 'yellow', 'legacy', 'legacyLight'];

/** Names that point at another built-in theme. */
export const BuiltInThemeAliases: Readonly<Record<string, string>> = { yellow: 'highContrastLight' };

export interface CliBuiltInThemes {
    themes: Record<string, CliTheme>;
    infos: Record<string, CliThemeInfo>;
}

let loaded: CliBuiltInThemes | undefined;
let loading: Promise<CliBuiltInThemes> | undefined;

/** Where the themes load from (replaceable for specs; not part of the package's API). */
export const builtInThemeChunks = {
    data: () => import('./built-in-themes-data'),
};

/**
 * Loads every built-in theme and its listing info (one chunk, fetched once). Rejects when the chunk cannot load; the
 * next call tries again.
 */
export function loadBuiltInThemes(): Promise<CliBuiltInThemes> {
    if (loaded) return Promise.resolve(loaded);
    loading ??= builtInThemeChunks
        .data()
        .then((data) => (loaded = { themes: data.themes, infos: data.infos }))
        .finally(() => {
            loading = undefined;
        });
    return loading;
}

/** The built-in themes known right now: all of them once loaded, else `default` and `light`. */
export function getBuiltInThemes(): Record<string, CliTheme> {
    return loaded?.themes ?? { default: DefaultTheme, light: LightTheme };
}

/**
 * The colors of the built-in theme `name` under `look`: under `'legacy'` the names `default` and `light` give the 3.5
 * palettes (`legacy`, `legacyLight`), which are in the theme chunk, so the modern ones stand in until it has loaded.
 */
export function themeForName(name: string, look: CliLook, themes: Record<string, CliTheme>): CliTheme | undefined {
    if (look === 'legacy') {
        const legacy = name === 'default' ? themes['legacy'] : name === 'light' ? themes['legacyLight'] : undefined;
        if (legacy) return legacy;
    }
    return themes[name];
}

/** Whether `loadBuiltInThemes()` has finished. */
export function builtInThemesLoaded(): boolean {
    return !!loaded;
}

/** The 3.5 key keeps the legacy look's cache; the modern look has its own, so a 3.5 entry is never painted under it. */
const themeCacheKey = (look: CliLook): string =>
    look === 'legacy' ? 'qodalis-cli:theme-cache:store-state-theme' : 'qodalis-cli:theme-cache:modern';

const COLOR = /^(#[\da-f]{3,8}|(rgb|hsl)a?\([\d\s.,%/-]*\)|[a-z]+)$/i;
const isColor = (v: unknown) => typeof v === 'string' && COLOR.test(v);

/**
 * The theme last applied, kept in `localStorage` so the next page load can paint it before anything loads (the saved
 * state itself is read asynchronously). `undefined` when nothing is cached, the cache is corrupt or storage is unavailable.
 */
export function readThemeCache(look: CliLook = 'modern'): { name: string; theme: CliTheme } | undefined {
    try {
        const cached = JSON.parse(localStorage.getItem(themeCacheKey(look)) ?? 'null');
        if (cached && typeof cached.name === 'string' && cached.theme && typeof cached.theme === 'object' &&
            // Only colors reach xterm and the page: nothing like `url(...)`, and a bounded `extendedAnsi`
            Object.entries(cached.theme).every(([k, v]) =>
                k === 'extendedAnsi' ? Array.isArray(v) && v.length <= 240 && v.every(isColor) : isColor(v))) {
            return cached;
        }
    } catch {
        // missing, corrupt or no localStorage (private mode, SSR)
    }
    return undefined;
}

/** Remember the applied theme (`name` is empty for custom colors); without `theme` the cache is cleared. */
export function writeThemeCache(name: string, theme?: CliTheme, look: CliLook = 'modern'): void {
    try {
        if (theme) localStorage.setItem(themeCacheKey(look), JSON.stringify({ name, theme }));
        else localStorage.removeItem(themeCacheKey(look));
    } catch {
        // localStorage unavailable
    }
}
