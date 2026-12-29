/**
 * The server release a new plugin is built against (all three servers share one version, 3.1.0 for
 * npm, NuGet and PyPI alike). Raised after a server release: the plugin then states it as its minimum.
 */
export const SERVER_NPM_VERSION = '3.1.0';
export const SERVER_PYTHON_VERSION = '3.1.0';
export const SERVER_NUGET_VERSION = '3.1.0';

/** The first version of a new plugin, in every platform. */
export const PLUGIN_VERSION = '0.1.0';

/** Test tooling, the ranges the servers' own repositories use. */
export const TYPESCRIPT_RANGE = '^5.6.0';
export const VITEST_RANGE = '^4.1.12';
export const NODE_TYPES_RANGE = '^22.0.0';
export const XUNIT_VERSION = '2.5.3';
export const TEST_SDK_VERSION = '17.8.0';

export const DOCS_URL = 'https://cli.qodalis.com/docs/server-plugin-commands';

/** The page that explains the cache stores and how to write one. */
export const CACHE_STORES_DOCS_URL = 'https://console.qodalis.com/docs/cache/stores';
