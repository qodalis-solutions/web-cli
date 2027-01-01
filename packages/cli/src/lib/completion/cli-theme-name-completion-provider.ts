import {
    ICliCompletionProvider,
    ICliCompletionContext,
    BuiltInThemeNames,
    CliLook,
} from '@qodalis/cli-core';

const THEME_NAME_SUBCOMMANDS = new Set(['preview', 'apply']);
const RANDOM_FILTER_VALUES = ['dark', 'light'];
const SEARCH_TAGS = [
    'popular',
    'retro',
    'fun',
    'pastel',
    'accessibility',
    'built-in',
    'dark',
    'light',
];

export class CliThemeNameCompletionProvider
    implements ICliCompletionProvider
{
    priority = 50;

    /** Under the legacy look `default` and `light` are the 3.6 palettes, so their rows (`legacy`, `legacyLight`) are not offered. */
    private get themeNames(): readonly string[] {
        return BuiltInThemeNames.filter((name) => this.look !== 'legacy' || (name !== 'legacy' && name !== 'legacyLight'));
    }

    constructor(private readonly look: CliLook = 'modern') {}

    getCompletions(context: ICliCompletionContext): string[] {
        const { tokens, tokenIndex, token } = context;

        if (tokenIndex !== 2 || tokens.length < 2) {
            return [];
        }

        const rootCommand = tokens[0].toLowerCase();
        if (rootCommand !== 'theme' && rootCommand !== 'themes') {
            return [];
        }

        const subCommand = tokens[1].toLowerCase();
        const lowerPrefix = token.toLowerCase();

        if (THEME_NAME_SUBCOMMANDS.has(subCommand)) {
            return this.themeNames
                .filter((name) =>
                    name.toLowerCase().startsWith(lowerPrefix),
                )
                .sort();
        }

        if (subCommand === 'random') {
            return RANDOM_FILTER_VALUES.filter((v) =>
                v.startsWith(lowerPrefix),
            );
        }

        if (subCommand === 'search') {
            return SEARCH_TAGS.filter((t) =>
                t.startsWith(lowerPrefix),
            );
        }

        return [];
    }
}
