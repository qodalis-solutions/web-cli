import type { CliOptions } from '@qodalis/cli-core';
import type { ScriptLoaderService } from '../../../services/script-loader';

/** The built-in marketplace source. */
export const DEFAULT_MARKETPLACE_NAME = 'qodalis';
export const DEFAULT_MARKETPLACE_URL = 'https://plugins.qodalis.com/';

/**
 * Apply `packageSources.marketplace` to the loader's sources: a URL replaces
 * the built-in `qodalis` marketplace, `false` removes it, and a source of
 * kind `marketplace` in `packageSources.sources` replaces it as well.
 */
export function applyMarketplaceOptions(
    loader: ScriptLoaderService,
    packageSources: CliOptions['packageSources'],
): void {
    const customMarketplace = (packageSources?.sources ?? []).some(
        (source) =>
            source.kind === 'marketplace' &&
            source.name !== DEFAULT_MARKETPLACE_NAME,
    );
    if (packageSources?.marketplace === false || customMarketplace) {
        loader.removeSource(DEFAULT_MARKETPLACE_NAME);
    }
    if (typeof packageSources?.marketplace === 'string') {
        loader.removeSource(DEFAULT_MARKETPLACE_NAME);
        loader.addSource(
            'marketplace',
            packageSources.marketplace,
            'marketplace',
        );
    }
}
