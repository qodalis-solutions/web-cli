import type { CliTheme } from './cli-theme';
import type { CliThemeInfo } from './theme-info';

/** The theme a fresh install shows. */
export const DefaultTheme: CliTheme = {
        background: '#070b14',
        foreground: '#dee2ea',
        cursor: '#818cf8',
        selectionBackground: '#334155',
        selectionForeground: '#ffffff',
        black: '#0d1117',
        red: '#f87171',
        green: '#4ade80',
        yellow: '#fbbf24',
        blue: '#818cf8',
        magenta: '#c084fc',
        cyan: '#67e8f9',
        white: '#dee2ea',
        brightBlack: '#475569',
        brightRed: '#fca5a5',
        brightGreen: '#86efac',
        brightYellow: '#fde68a',
        brightBlue: '#a5b4fc',
        brightMagenta: '#d8b4fe',
        brightCyan: '#a5f3fc',
        brightWhite: '#f1f5f9',
    };

/** The light counterpart of {@link DefaultTheme}; the panel's light palette uses it. */
export const LightTheme: CliTheme = {
        background: '#f7f8fa',
        foreground: '#334155',
        cursor: '#4f46e5',
        cursorAccent: '#f7f8fa',
        selectionBackground: '#d9def7',
        selectionForeground: '#1e293b',
        black: '#334155',
        red: '#c93c37',
        green: '#2c7a4b',
        yellow: '#946200',
        blue: '#3d5bd9',
        magenta: '#8b3fc7',
        cyan: '#0e7586',
        white: '#5b6577',
        brightBlack: '#667085',
        brightRed: '#b42a25',
        brightGreen: '#1f6a3d',
        brightYellow: '#7a5100',
        brightBlue: '#2f47bd',
        brightMagenta: '#7431ad',
        brightCyan: '#0a6170',
        brightWhite: '#1e293b',
    };

/** Names of every built-in theme (aliases included), in listing order. Their colors load with {@link loadBuiltInThemes}. */
export const BuiltInThemeNames: readonly string[] = ['default', 'light', 'classic', 'dracula', 'monokai', 'solarizedDark', 'solarizedLight', 'gruvboxDark', 'gruvboxLight', 'nord', 'oneDark', 'material', 'highContrastLight', 'tokyoNight', 'catppuccinMocha', 'catppuccinFrappe', 'rosePine', 'kanagawa', 'everforestDark', 'ayuDark', 'catppuccinLatte', 'rosePineDawn', 'everforestLight', 'githubLight', 'cyberpunk', 'retroGreen', 'retroAmber', 'matrix', 'synthwave', 'highContrastDark', 'yellow'];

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

/** Whether `loadBuiltInThemes()` has finished. */
export function builtInThemesLoaded(): boolean {
    return !!loaded;
}

const THEME_CACHE_KEY = 'qodalis-cli:theme-cache:store-state-theme';

const COLOR = /^(#[\da-f]{3,8}|(rgb|hsl)a?\([\d\s.,%/-]*\)|[a-z]+)$/i;
const isColor = (v: unknown) => typeof v === 'string' && COLOR.test(v);

/**
 * The theme last applied, kept in `localStorage` so the next page load can paint it before anything loads (the saved
 * state itself is read asynchronously). `undefined` when nothing is cached, the cache is corrupt or storage is unavailable.
 */
export function readThemeCache(): { name: string; theme: CliTheme } | undefined {
    try {
        const cached = JSON.parse(localStorage.getItem(THEME_CACHE_KEY) ?? 'null');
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
export function writeThemeCache(name: string, theme?: CliTheme): void {
    try {
        if (theme) localStorage.setItem(THEME_CACHE_KEY, JSON.stringify({ name, theme }));
        else localStorage.removeItem(THEME_CACHE_KEY);
    } catch {
        // localStorage unavailable
    }
}
