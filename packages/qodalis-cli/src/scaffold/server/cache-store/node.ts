import { pnpmWorkspaceTemplate } from '../../templates/pnpm-workspace';
import { tsString } from '../escape';
import { NODE_TYPES_RANGE, PLUGIN_VERSION, SERVER_NPM_VERSION, TYPESCRIPT_RANGE, VITEST_RANGE } from '../versions';
import { tsconfig } from '../node';
import type { ServerVars } from '../vars';
import { CONNECTION_KEY, CONNECTION_LABEL, CONNECTION_TEXT, PREFIX_DEFAULT, PREFIX_KEY, PREFIX_LABEL, PREFIX_TEXT, STORE_ORDER, camelName, connectionEnv } from './shared';
import { cacheStoreAgentsMd, cacheStoreRootReadme } from './docs';

/** The node package of the `cache-store` template, at the project root. */
export function cacheStoreNodeFiles(v: ServerVars, prog: string): Record<string, string> {
    return {
        'package.json': packageJson(v),
        'tsconfig.json': tsconfig(),
        'pnpm-workspace.yaml': pnpmWorkspaceTemplate(),
        '.gitignore': 'node_modules/\ndist/\n*.tsbuildinfo\n',
        [`src/${v.name}-store.ts`]: store(v),
        'src/plugin.ts': pluginEntry(v),
        'src/index.ts': index(v),
        [`tests/${v.name}-store.test.ts`]: test(v),
        'README.md': cacheStoreRootReadme(v, prog),
        'AGENTS.md': cacheStoreAgentsMd(v, prog),
    };
}

function packageJson(v: ServerVars): string {
    const platforms: Record<string, string> = {};
    if (v.hasPython) platforms.python = v.pythonPackage;
    if (v.hasDotnet) platforms.dotnet = v.dotnetPackage;
    // The block cache-redis declares: kind, plugin, entry, order, title, icon and the settings the Console edits
    const qodalis: Record<string, unknown> = {
        kind: 'server',
        plugin: v.name,
        title: v.title,
        icon: v.icon,
        ...(Object.keys(platforms).length ? { platforms } : {}),
        entry: './dist/plugin.js',
        order: STORE_ORDER,
        config: {
            entries: [
                { key: CONNECTION_KEY, label: CONNECTION_LABEL, description: CONNECTION_TEXT, type: 'secret', default: null, requiresRestart: true, sensitive: true },
                { key: PREFIX_KEY, label: PREFIX_LABEL, description: PREFIX_TEXT, type: 'string', default: PREFIX_DEFAULT, validation: { max: 200 }, requiresRestart: true },
            ],
        },
    };
    const pkg = {
        name: v.packageName,
        version: PLUGIN_VERSION,
        description: v.description,
        main: 'dist/index.js',
        types: 'dist/index.d.ts',
        // Only the built package and its README: the python/ and dotnet/ folders of the project are never published to npm
        files: ['dist', 'README.md'],
        scripts: {
            build: 'tsc -p tsconfig.json',
            test: 'vitest run',
            prepublishOnly: 'npm run build',
        },
        keywords: ['qodalis', 'qodalis-server-plugin', 'cli-server', 'plugin', 'cache', 'cache-store'],
        peerDependencies: { '@qodalis/cli-server-abstractions': `^${SERVER_NPM_VERSION}` },
        devDependencies: {
            '@qodalis/cli-server-abstractions': `^${SERVER_NPM_VERSION}`,
            '@types/node': NODE_TYPES_RANGE,
            typescript: TYPESCRIPT_RANGE,
            vitest: VITEST_RANGE,
        },
        qodalis,
    };
    return JSON.stringify(pkg, null, 4) + '\n';
}

function store(v: ServerVars): string {
    const cls = `${v.pascal}Store`;
    return `import {
    cacheNamespaceOf,
    type CliCacheKeyInfo,
    type CliCacheStored,
    type CliCacheStoreHost,
    type CliCacheStoreStats,
    type ICliCacheStore,
} from '@qodalis/cli-server-abstractions';

export interface ${cls}Options {
    /** How to reach your backend (the setting \`${CONNECTION_KEY}\`). Empty: the entries stay in this process. */
    connectionString?: string;
    /** Prepended to every key in the backend (the setting \`${PREFIX_KEY}\`), so deployments sharing one backend never see each other's entries. */
    keyPrefix?: string;
    /** The in-memory sample only: at most this many entries (the oldest write goes first). Your backend has its own limits: remove it. */
    maxEntries?: number;
    /** The clock, in epoch milliseconds (tests move it). */
    now?(): number;
}

interface Item {
    stored: CliCacheStored;
    bytes: number;
}

/**
 * The server's cache store (the contract \`ICliCacheStore\`): the core's cache does JSON, namespaces, single flight, stale-while-revalidate and
 * counters; a store only keeps entries. This one keeps them in a Map so that the plugin builds, runs and passes its tests as generated. Every place
 * where you talk to your backend is marked \`BACKEND:\`; the rest is the contract, which a real backend must keep too.
 */
export class ${cls} implements ICliCacheStore {
    /**
     * What the Cache page and \`GET /cache/stats\` call the store. The server words it itself only for \`memory\`, \`redis\`, \`hybrid\` and \`distributed\`;
     * any other name is shown as it is. (\`QCLI_CACHE_BACKEND=redis|hybrid\` makes the server fail the start unless the store has that name, so leave
     * the variable unset for a store of your own; \`memory\` makes the server ignore the plugin.)
     */
    readonly name = ${tsString(v.name)};

    /**
     * SHARED: do other copies of the server see the same entries? Keep \`false\` while the entries live in this process. Set \`true\` only when the
     * backend is shared by every copy (Redis, a database): then the server announces nothing between copies (no \`cache:invalidated\` event is needed,
     * your backend is the one truth) and uses \`lock\` (below) for the single flight of \`getOrCreate\` across copies. While it is \`false\` and the event
     * transport is shared (database, RabbitMQ), the server announces every delete with the event \`cache:invalidated\` so the other copies drop theirs.
     */
    readonly shared = false;

    /** \`keys()\` and the sizes work. Set \`false\` for a backend that cannot list its keys (the Console then says so). */
    readonly lists = true;

    /** The bounds of a memory store, shown by the stats. Remove with \`maxEntries\` when the backend bounds itself. */
    readonly limits: { maxEntries: number; maxBytes: number };

    /** Set by the cache: call it with the key of every entry the store removed to make room (not for a delete or an expiry). */
    evictionListener?: (key: string) => void;

    private readonly prefix: string;
    private readonly now: () => number;
    private started = false;
    // BACKEND: replace this Map with your client (a connection, a pool, a collection...); the methods below say what each call needs.
    private readonly items = new Map<string, Item>();

    constructor(private readonly options: ${cls}Options = {}) {
        this.prefix = options.keyPrefix ?? '';
        this.now = options.now ?? Date.now;
        this.limits = { maxEntries: options.maxEntries ?? 10_000, maxBytes: 67_108_864 };
    }

    /** What the health entry \`cache\` shows as the store in use. Never the connection string. */
    describe(): string {
        return ${tsString(`${v.name} (in memory)`)};
    }

    /** Called once when the server starts. Connect here (or lazily on the first command); \`ping\` is what proves the backend answers. */
    async start(_host: CliCacheStoreHost): Promise<void> {
        // BACKEND: open the connection with this.options.connectionString.
        this.started = true;
    }

    /** Called when the server stops: close what \`start\` opened. */
    async stop(): Promise<void> {
        // BACKEND: close the connection.
        this.started = false;
    }

    /**
     * The server calls it once after \`start\`: the health entry \`cache\` is \`ok\` only when it resolves and \`failing\` (with the message) when it rejects,
     * and the cache then behaves as empty. Throw whatever your client throws when the backend does not answer.
     */
    async ping(): Promise<void> {
        if (!this.started) throw new Error('the store has not started');
        // BACKEND: await client.ping(), or any cheap command.
    }

    // BACKEND: the entry is what you store, as JSON text if you like (\`value\` is already JSON text). The entry lives until \`staleUntil\`; \`expiresAt\` is
    // when it stops being fresh, and between the two only \`getOrCreate\` may answer it, so the store keeps it (a TTL of \`staleUntil - now\` in your backend).
    async get(key: string): Promise<CliCacheStored | undefined> {
        const full = this.prefix + key;
        const item = this.items.get(full);
        if (!item) return undefined;
        if (this.now() >= item.stored.staleUntil) {
            this.items.delete(full);
            return undefined;
        }
        return { ...item.stored, tags: [...item.stored.tags] };
    }

    async set(key: string, entry: CliCacheStored): Promise<void> {
        const full = this.prefix + key;
        const bytes = Buffer.byteLength(entry.value);
        if (bytes > this.limits.maxBytes) return;
        // BACKEND: write the entry with its tags (a set of keys per tag is the usual index), replacing the old entry and the old tags of the key.
        this.items.delete(full);
        this.items.set(full, { stored: { ...entry, tags: [...entry.tags] }, bytes });
        while (this.items.size > this.limits.maxEntries) {
            const oldest = this.items.keys().next().value as string;
            if (oldest === full) break;
            this.items.delete(oldest);
            this.evictionListener?.(oldest.slice(this.prefix.length));
        }
    }

    /** True when the key was there. */
    async delete(key: string): Promise<boolean> {
        // BACKEND: delete the key (and remove it from its tags).
        return this.items.delete(this.prefix + key);
    }

    /**
     * Deletes every entry carrying the tag; answers how many. \`quiet\`: the delete answers an event every copy already received, so a store that
     * announces its own deletes (a hybrid) must not announce this one.
     */
    async deleteByTag(tag: string, _quiet?: boolean): Promise<number> {
        // BACKEND: a backend keeps an index (a set of keys per tag) instead of reading every entry, which is what this loop does.
        let n = 0;
        for (const [full, item] of [...this.items]) {
            if (item.stored.tags.includes(tag) && this.items.delete(full)) n++;
        }
        return n;
    }

    /** Deletes every entry whose key starts with the prefix; the empty prefix deletes everything of this store. Answers how many. */
    async deleteByPrefix(prefix: string, _quiet?: boolean): Promise<number> {
        // BACKEND: scan with the key pattern \`<keyPrefix><prefix>*\` (escape the glob characters of the prefix) and delete in batches.
        let n = 0;
        for (const full of [...this.items.keys()]) {
            if (full.startsWith(this.prefix + prefix) && this.items.delete(full)) n++;
        }
        return n;
    }

    /** The keys that start with \`prefix\` and contain \`q\` (any case), sorted, one page (\`page\` counts from 1) and the total. For people: the Cache page. */
    async keys(prefix: string, q: string, page: number, size: number): Promise<{ items: CliCacheKeyInfo[]; total: number }> {
        const now = this.now();
        const needle = q.toLowerCase();
        // BACKEND: scan the keys of this store; answer only the page asked for.
        const matching = [...this.items.entries()]
            .map(([full, item]) => ({ key: full.slice(this.prefix.length), item }))
            .filter(({ key, item }) => key.startsWith(prefix) && now < item.stored.staleUntil && (!needle || key.toLowerCase().includes(needle)))
            .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
        const from = Math.max(0, (page - 1) * size);
        return {
            total: matching.length,
            items: matching.slice(from, from + size).map(({ key, item }) => ({ key, bytes: item.bytes, expiresAt: new Date(item.stored.expiresAt).toISOString(), tags: [...item.stored.tags] })),
        };
    }

    /** Entries and bytes of the store, and per namespace (the text of a key before its first \`:\`, \`default\` without one). */
    async stats(): Promise<CliCacheStoreStats> {
        const now = this.now();
        const byNamespace = new Map<string, { entries: number; bytes: number }>();
        let entries = 0;
        let bytes = 0;
        // BACKEND: a backend that cannot count cheaply may sample or keep counters; \`lists = false\` answers zeros.
        for (const [full, item] of this.items) {
            if (now >= item.stored.staleUntil) continue;
            const ns = cacheNamespaceOf(full.slice(this.prefix.length));
            const row = byNamespace.get(ns) ?? { entries: 0, bytes: 0 };
            row.entries++;
            row.bytes += item.bytes;
            byNamespace.set(ns, row);
            entries++;
            bytes += item.bytes;
        }
        return { entries, bytes, namespaces: [...byNamespace].map(([name, row]) => ({ name, ...row })).sort((a, b) => (a.name < b.name ? -1 : 1)) };
    }

    // A shared store also implements \`lock\`, the cross-copy lock of \`getOrCreate\` (resolve to the release function, or undefined when someone else
    // holds it). In Redis it is \`SET <key> <token> NX PX <ms>\`, released by a compare-and-delete so a late release never frees another holder:
    //
    // async lock(key: string, ms: number): Promise<(() => Promise<void>) | undefined> { ... }
}
`;
}

function pluginEntry(v: ServerVars): string {
    const cls = `${v.pascal}Store`;
    return `/**
 * The entry point a server loads (\`qodalis.entry\` of package.json, \`builder.addPlugin(entry, options)\`): it hands the server a cache store. The
 * server takes the store from the result's \`cacheStore\`; two plugins providing one fail the mount, naming both. \`QCLI_CACHE_BACKEND=memory\` makes
 * the server ignore the store. The health entry \`cache\` is registered by the server and is \`ok\` once \`ping\` of the store answered.
 * More about what an entry can do (settings, an API, a Console page): https://cli.qodalis.com/docs/server-plugin-commands
 */
import type { CliConfigSettingDefinition, CliPluginContext, CliPluginEntryInfo, CliPluginEntryResult } from '@qodalis/cli-server-abstractions';
import { ${cls} } from './${v.name}-store';

/** Who the plugin is, for \`builder.addPlugin(entry, options)\`. */
export const plugin: CliPluginEntryInfo = { id: ${tsString(v.name)}, package: ${tsString(v.packageName)}, title: ${tsString(v.title)}, icon: ${tsString(v.icon)} };

/** Where the plugin loads among the others: the cache before the plugins that use it (cache-redis is 40 too; the default is 50). */
export const order = ${STORE_ORDER};

export const DEFAULT_KEY_PREFIX = ${tsString(PREFIX_DEFAULT)};

/** The settings the Console edits (\`config set ${v.name}.settings.<key>\`); keep \`qodalis.config\` of package.json in step. */
export const settings: CliConfigSettingDefinition[] = [
    { key: ${tsString(CONNECTION_KEY)}, label: ${tsString(CONNECTION_LABEL)}, description: ${tsString(`${CONNECTION_TEXT}. Default: the environment variable ${connectionEnv(v)}`)}, type: 'secret', requiresRestart: true },
    { key: ${tsString(PREFIX_KEY)}, label: ${tsString(PREFIX_LABEL)}, description: ${tsString(PREFIX_TEXT)}, type: 'string', default: DEFAULT_KEY_PREFIX, requiresRestart: true, validation: { max: 200 } },
];

/** The key prefix: the setting when given, else \`qcli:cache:<id>:\` (the deployment id is \`default\` when the host sets none). */
export function cacheKeyPrefix(setting: string, deploymentId?: string): string {
    if (setting && setting !== DEFAULT_KEY_PREFIX) return setting;
    return \`\${DEFAULT_KEY_PREFIX}\${deploymentId || 'default'}:\`;
}

/** A result without routes: the router passes every request on. The server mounts it and takes \`cacheStore\` from the result. */
const noRoutes = (_request: unknown, _response: unknown, next: () => void): void => next();

export async function createPlugin(context: CliPluginContext): Promise<CliPluginEntryResult> {
    const provider = await context.settings({ title: ${tsString(v.title)}, description: ${tsString(`The ${v.title} cache store of the server`)}, settings });
    const text = (key: string) => String(provider.value('settings', key) ?? '').trim();
    const connectionString = text(${tsString(CONNECTION_KEY)}) || (process.env.${connectionEnv(v)} ?? '').trim();
    // BACKEND: when the plugin cannot work without a connection string, mark \`required: true\` on that setting (and in package.json) and stop here:
    //   if (!connectionString) return context.needsConfiguration(['${CONNECTION_KEY}']);
    // The server then keeps its memory cache and the plugin waits for the setting.
    const store = new ${cls}({ connectionString, keyPrefix: cacheKeyPrefix(text(${tsString(PREFIX_KEY)}), context.deploymentId) });
    return { prefix: ${tsString(`/${v.name}`)}, router: noRoutes, cacheStore: store } as unknown as CliPluginEntryResult;
}
`;
}

function index(v: ServerVars): string {
    return `export { ${v.pascal}Store, type ${v.pascal}StoreOptions } from './${v.name}-store';
export * as ${camelName(v.name)}PluginEntry from './plugin';
`;
}

function test(v: ServerVars): string {
    const cls = `${v.pascal}Store`;
    return `/**
 * What the server's cache needs from any store, written against the contract (\`ICliCacheStore\`): when you replace the in-memory sample with your
 * backend, these tests must still pass (point \`make()\` at a test instance of it; keep the clock injectable or use short real sleeps).
 */
import { describe, expect, it } from 'vitest';
import type { CliCacheStored, CliPluginContext } from '@qodalis/cli-server-abstractions';
import { ${cls} } from '../src/${v.name}-store';
import { cacheKeyPrefix, createPlugin } from '../src/plugin';

let now = 1_000_000;
const make = (options: ConstructorParameters<typeof ${cls}>[0] = {}) => new ${cls}({ now: () => now, ...options });
const entry = (value: unknown, over: Partial<CliCacheStored> = {}): CliCacheStored => ({
    value: JSON.stringify(value),
    writtenAt: now,
    expiresAt: now + 60_000,
    staleUntil: now + 60_000,
    tags: [],
    ...over,
});

describe('the contract', () => {
    it('names itself, says whether copies share it and whether it lists', () => {
        const store = make();
        expect(store.name).toBe(${tsString(v.name)});
        expect(store.shared).toBe(false);
        expect(store.lists).toBe(true);
        expect(store.describe?.()).toBeTruthy();
    });

    it('describe never carries the connection string', () => {
        expect(make({ connectionString: 'secret://user:hunter2@host' }).describe?.()).not.toMatch(/hunter2|secret:/);
    });

    it('ping resolves once the store started and rejects before', async () => {
        const store = make();
        await expect(store.ping!()).rejects.toThrow();
        await store.start!({ instanceId: 'a', bus: undefined as never });
        await expect(store.ping!()).resolves.toBeUndefined();
        await store.stop!();
        await expect(store.ping!()).rejects.toThrow();
    });
});

describe('get and set', () => {
    it('returns what was stored, and undefined for a key that is not there', async () => {
        const store = make();
        await store.set('a:1', entry({ n: 1 }, { tags: ['t'], slidingMs: 5000, maxExpiresAt: now + 90_000 }));
        expect(await store.get('a:1')).toEqual(entry({ n: 1 }, { tags: ['t'], slidingMs: 5000, maxExpiresAt: now + 90_000 }));
        expect(await store.get('a:2')).toBeUndefined();
    });

    it('a write replaces the entry and its tags', async () => {
        const store = make();
        await store.set('k', entry(1, { tags: ['old'] }));
        await store.set('k', entry(2, { tags: ['new'] }));
        expect(await store.deleteByTag('old')).toBe(0);
        expect(await store.get('k')).toMatchObject({ value: '2' });
        expect(await store.deleteByTag('new')).toBe(1);
    });

    it('keeps an entry until staleUntil (it is stale, not gone, after expiresAt) and drops it after', async () => {
        const store = make();
        await store.set('k', entry('v', { expiresAt: now + 10_000, staleUntil: now + 40_000 }));
        now += 20_000;
        expect(await store.get('k')).toBeDefined();
        now += 25_000;
        expect(await store.get('k')).toBeUndefined();
    });
});

describe('deleting', () => {
    it('delete answers whether the key was there', async () => {
        const store = make();
        await store.set('k', entry(1));
        expect(await store.delete('k')).toBe(true);
        expect(await store.delete('k')).toBe(false);
        expect(await store.get('k')).toBeUndefined();
    });

    it('deleteByTag removes the entries with the tag and counts them', async () => {
        const store = make();
        await store.set('a:1', entry(1, { tags: ['x', 'y'] }));
        await store.set('a:2', entry(2, { tags: ['x'] }));
        await store.set('b:1', entry(3, { tags: ['y'] }));
        expect(await store.deleteByTag('x')).toBe(2);
        expect(await store.get('a:1')).toBeUndefined();
        expect(await store.get('b:1')).toBeDefined();
        expect(await store.deleteByTag('x')).toBe(0);
    });

    it('deleteByPrefix removes the keys under the prefix; the empty prefix removes everything', async () => {
        const store = make();
        await store.set('a:1', entry(1));
        await store.set('a:2', entry(2));
        await store.set('b:1', entry(3));
        expect(await store.deleteByPrefix('a:')).toBe(2);
        expect(await store.get('b:1')).toBeDefined();
        expect(await store.deleteByPrefix('')).toBe(1);
        expect((await store.stats()).entries).toBe(0);
    });
});

describe('listing and numbers', () => {
    it('keys are sorted, filtered by prefix and by q (any case), paged from 1, with the total; expired entries are not listed', async () => {
        const store = make();
        for (const key of ['a:3', 'a:1', 'a:2', 'b:1', 'a:Zed']) await store.set(key, entry(key, { tags: ['t'] }));
        await store.set('a:old', entry(0, { expiresAt: now + 1, staleUntil: now + 1 }));
        now += 10;
        const all = await store.keys('', '', 1, 100);
        expect(all.total).toBe(5);
        expect(all.items.map((i) => i.key)).toEqual(['a:1', 'a:2', 'a:3', 'a:Zed', 'b:1']);
        expect(all.items[0]).toMatchObject({ bytes: JSON.stringify('a:1').length, tags: ['t'] });
        expect(new Date(all.items[0].expiresAt).toISOString()).toBe(all.items[0].expiresAt);
        const page2 = await store.keys('a:', '', 2, 2);
        expect(page2.total).toBe(4);
        expect(page2.items.map((i) => i.key)).toEqual(['a:3', 'a:Zed']);
        expect((await store.keys('', 'ZED', 1, 10)).items.map((i) => i.key)).toEqual(['a:Zed']);
    });

    it('stats count entries and bytes, per namespace (the text before the first colon, default without one)', async () => {
        const store = make();
        await store.set('a:1', entry('xx'));
        await store.set('a:2', entry('yyy'));
        await store.set('plain', entry('é'));
        const stats = await store.stats();
        expect(stats.entries).toBe(3);
        expect(stats.bytes).toBe(Buffer.byteLength('"xx"') + Buffer.byteLength('"yyy"') + Buffer.byteLength('"é"'));
        expect(stats.namespaces).toEqual([
            { name: 'a', entries: 2, bytes: Buffer.byteLength('"xx"') + Buffer.byteLength('"yyy"') },
            { name: 'default', entries: 1, bytes: Buffer.byteLength('"é"') },
        ]);
    });

    it('the key prefix stays inside the store: keys come back without it', async () => {
        const store = make({ keyPrefix: 'qcli:cache:prod:' });
        await store.set('a:1', entry(1));
        expect((await store.keys('', '', 1, 10)).items.map((i) => i.key)).toEqual(['a:1']);
        expect(await store.delete('a:1')).toBe(true);
    });
});

describe('limits', () => {
    it('removes the oldest write when over maxEntries and tells the eviction listener', async () => {
        const store = make({ maxEntries: 2 });
        const evicted: string[] = [];
        store.evictionListener = (key) => evicted.push(key);
        await store.set('a', entry(1));
        await store.set('b', entry(2));
        await store.set('c', entry(3));
        expect(evicted).toEqual(['a']);
        expect(await store.get('a')).toBeUndefined();
        expect(await store.get('c')).toBeDefined();
    });
});

describe('the plugin', () => {
    const context = (over: Record<string, unknown> = {}) =>
        ({
            deploymentId: undefined,
            options: {},
            settings: async () => ({ value: () => undefined, missingRequired: () => [] }),
            needsConfiguration: () => undefined,
            ...over,
        }) as unknown as CliPluginContext;

    it('hands the server the store through cacheStore', async () => {
        const result = (await createPlugin(context())) as unknown as { prefix: string; cacheStore: unknown };
        expect(result.cacheStore).toBeInstanceOf(${cls});
        expect(result.prefix).toBe(${tsString(`/${v.name}`)});
    });

    it('the key prefix defaults to qcli:cache:<deployment id>:', () => {
        expect(cacheKeyPrefix('', undefined)).toBe('qcli:cache:default:');
        expect(cacheKeyPrefix('', 'staging')).toBe('qcli:cache:staging:');
        expect(cacheKeyPrefix('mine:', 'staging')).toBe('mine:');
    });
});
`;
}
