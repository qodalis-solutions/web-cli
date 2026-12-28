import { CliThemeInfo } from '@qodalis/cli-core';
import { savedThemeSource } from '../../services/cli-theme-restore';
import { ITheme } from '@xterm/xterm';

/** The built-in themes and their listing info: empty until {@link loadThemes} has finished (the `theme` command loads them when a sub-command needs them). */
export const themes: Record<string, ITheme> = {};

export const themeInfos: Record<string, CliThemeInfo> = {};

/** Loads the built-in themes into {@link themes} and {@link themeInfos}; rejects when the chunk cannot load. */
export async function loadThemes(): Promise<void> {
    const loaded = await savedThemeSource.load();
    Object.assign(themes, loaded.themes);
    Object.assign(themeInfos, loaded.infos);
}
