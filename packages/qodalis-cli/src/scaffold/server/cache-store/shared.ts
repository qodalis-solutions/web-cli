import type { ServerVars } from '../vars';

/** The connection string setting and the key prefix setting every platform's cache-store template declares (the same keys, labels and texts). */
export const CONNECTION_KEY = 'connectionString';
export const PREFIX_KEY = 'keyPrefix';
export const PREFIX_DEFAULT = 'qcli:cache:';
export const STORE_ORDER = 40;

export const CONNECTION_LABEL = 'Connection string';
export const CONNECTION_TEXT = 'How to reach your backend (kept as a secret, never returned). Empty: the store keeps its entries in memory';
export const PREFIX_LABEL = 'Key prefix';
export const PREFIX_TEXT = 'Prepended to every key: <prefix><key>. Default qcli:cache:<id>: (the deployment id, QCLI_DEPLOYMENT_ID, is `default` when not set). Every deployment that shares this backend needs its own';

/** `my-cache` -> `QCLI_CACHE_MY_CACHE_CONNECTION_STRING`: the environment variable that fills the connection string when the setting is empty. */
export const connectionEnv = (v: ServerVars): string => `QCLI_CACHE_${v.name.toUpperCase().replace(/[^A-Z0-9]+/g, '_')}_CONNECTION_STRING`;

/** `my-cache` -> `myCache`: the prefix of the entry the Node package exports (`myCachePluginEntry`). */
export const camelName = (name: string): string => name.replace(/-+([a-z0-9])/g, (_m, c: string) => c.toUpperCase());
