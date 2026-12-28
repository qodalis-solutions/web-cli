import { builtInThemesLoaded, loadBuiltInThemes } from '@qodalis/cli-core';

/** Where the panel's built-in themes load from (replaceable for specs; not part of the package's API). */
export const panelThemeSource = {
    isLoaded: builtInThemesLoaded,
    load: loadBuiltInThemes,
};
