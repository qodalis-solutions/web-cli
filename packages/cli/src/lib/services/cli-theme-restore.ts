import type { ITheme, Terminal } from '@xterm/xterm';
import {
    BuiltInThemeNames,
    builtInThemesLoaded,
    getBuiltInThemes,
    loadBuiltInThemes,
    themeForName,
    writeThemeCache,
    type CliLook,
    type ICliStateStore,
} from '@qodalis/cli-core';
import { skip } from 'rxjs/operators';
import { ThemeState } from '../processors/theme/types';
import {
    applyUserTerminalTheme,
    baseTerminalTheme,
    initTerminalTheme,
    paintTerminalBackground,
    resetTerminalTheme,
} from '../processors/theme/terminal-theme';

/** Where the built-in themes come from (replaceable for specs; the module is not part of the package's API). */
export const savedThemeSource = {
    isLoaded: builtInThemesLoaded,
    load: loadBuiltInThemes,
    themes: getBuiltInThemes,
};

/**
 * Whether the colors of the built-in theme `name` come from the themes chunk (`default`, `light`, modes and unknown names
 * do not). Under the `'legacy'` look every name, and the theme of no name at all (the look's own default), does: `default`
 * and `light` are the 3.6 palettes, which are in the chunk.
 */
export function needsThemeChunk(name: unknown, look: CliLook = 'modern'): boolean {
    // Under legacy every name (`dark`, `auto` and unknown ones too) resolves through the 3.6 palettes, which are in the chunk
    if (look === 'legacy' && (name === undefined || typeof name === 'string')) return true;
    return typeof name === 'string' && name !== 'default' && name !== 'light' && BuiltInThemeNames.includes(name);
}

/** The latest theme request of each terminal: a request that is no longer the latest drops its result; -1 once the terminal is gone. */
const requests = new WeakMap<Terminal, number>();

/** The terminal is gone: theme loads still in flight must not touch it. */
export function cancelThemeRequests(terminal: Terminal | undefined): void {
    if (terminal) requests.set(terminal, -1);
}

/** Starts a theme request of the terminal, superseding the pending ones; -1 when the terminal is gone. */
export function startThemeRequest(terminal: Terminal): number {
    const request = requests.get(terminal) === -1 ? -1 : (requests.get(terminal) ?? 0) + 1;
    requests.set(terminal, request);
    return request;
}

/** Whether `request` (from `startThemeRequest`) is still the latest of the terminal. */
export const isLatestThemeRequest = (terminal: Terminal, request: number): boolean => requests.get(terminal) === request;

/**
 * Apply the saved theme (or the default one when `reset` and none is saved). A saved built-in theme other than the
 * default loads its chunk first (a user on the default theme loads nothing); when the chunk cannot load the default
 * theme stays and `warn` is called once.
 */
export async function applySavedTheme(
    terminal: Terminal,
    state: ICliStateStore,
    reset: boolean,
    warn?: (message: string) => void,
    look: CliLook = 'modern',
): Promise<void> {
    const request = startThemeRequest(terminal);
    if (request < 0) return;
    const saved = state.getState<ThemeState>();

    let theme: ITheme | undefined;
    let failed = false;
    if (saved.selectedTheme && saved.selectedTheme !== 'default') {
        if (!savedThemeSource.isLoaded() && needsThemeChunk(saved.selectedTheme, look)) {
            try {
                await savedThemeSource.load();
                // A newer request (or a newer saved theme, which has its own) decides now; the terminal may be gone
                if (requests.get(terminal) !== request || state.getState<ThemeState>().selectedTheme !== saved.selectedTheme) return;
            } catch (e) {
                if (requests.get(terminal) !== request) return;
                failed = true;
                warn?.(
                    `Could not load the "${saved.selectedTheme}" theme (${e instanceof Error ? e.message : String(e)}): the default theme is shown.`,
                );
            }
        }
        // A failed chunk leaves no theme: the modern stand-in for `default`/`light` cached under the legacy key would flash on the next load
        theme = failed ? undefined : themeForName(saved.selectedTheme, look, savedThemeSource.themes());
    } else {
        theme = saved.customOptions;
    }

    // Cached for the next page load, which paints it before the saved state is read
    if (theme) writeThemeCache(saved.selectedTheme && saved.selectedTheme !== 'default' ? saved.selectedTheme : '', theme, look);
    else if (!failed) writeThemeCache('', undefined, look);
    if (theme) {
        applyUserTerminalTheme(terminal, theme);
    } else if (reset) {
        resetTerminalTheme(terminal);
    } else {
        paintTerminalBackground(terminal);
    }
}

/**
 * Boot work of `theme`, kept out of the lazy command: the terminal starts with
 * the host's theme, a theme the user saved wins over it until `theme reset`,
 * and a theme applied in another tab or terminal is applied here too.
 * `state` is the `theme` command's store.
 */
export async function restoreSavedTheme(
    terminal: Terminal,
    state: ICliStateStore,
    warn?: (message: string) => void,
    look: CliLook = 'modern',
): Promise<void> {
    // The theme the terminal starts with (the host's, if it set one) is the base
    initTerminalTheme(terminal);
    // A theme the user saved wins over the host's until `theme reset`
    // (a terminal that was painted from the theme cache returns to its base when the saved state names no theme)
    await applySavedTheme(terminal, state, terminal.options.theme !== baseTerminalTheme(terminal), warn, look);

    state
        .select((s) =>
            JSON.stringify([s['selectedTheme'] ?? null, s['customOptions'] ?? null]),
        )
        .pipe(skip(1))
        .subscribe(() => {
            applySavedTheme(terminal, state, true, warn, look).catch(() => {});
        });
}
