import * as http from 'http';

/** A token of the account: the secret and what `GET /me` answers for it. */
export interface FakeAccount {
    name: string;
    displayName?: string;
    claimCode: string;
    claims: { ownerKey: string; package: string; version: string; claimedAt: string }[];
    verified?: boolean;
    /** Permissions of the token; `marketplace:publish` by default. */
    publish?: boolean;
}

export interface FakeRequest {
    method: string;
    path: string;
    query: Record<string, string>;
    authorization?: string;
    body?: unknown;
}

export interface FakeError {
    status: number;
    code?: string;
    error?: string;
    retryAfter?: number;
}

/**
 * An in-process fake of the Plugin store's API (the shapes of docs/superpowers/specs/2026-12-23-plugin-store-publishers-design.md,
 * sections 3 and 9) on 127.0.0.1, so the real global fetch can talk to it. Tests set the public fields before calling the CLI.
 */
export class FakeStore {
    url = '';
    requests: FakeRequest[] = [];
    /** token -> account */
    accounts = new Map<string, FakeAccount>();
    /** Listed plugins as `GET /plugins` and `GET /plugins/<name>` answer (loose JSON). */
    plugins: Record<string, unknown>[] = [];
    /** `GET /me/plugins` items. */
    myPlugins: Record<string, unknown>[] = [];
    /** Names that are already entries (a submission answers `known`). */
    known = new Set<string>();
    /** Names whose owner key is reserved (403 reserved). */
    reservedKeys = new Set<string>(['@qodalis']);
    /** Replace the answer of a route (`GET /me`, `POST /submissions`, `GET /stats`, ...); keyed `METHOD /path`. */
    overrides = new Map<string, FakeError>();
    submissions: string[] = [];
    /** What npm's registry holds: package name -> latest version and the `qodalis.publisher` code it carries (`POST /me/claims` reads this). */
    npm = new Map<string, { version: string; publisher?: string }>();
    /** The next N claim checks answer claim_code_missing even when the code is there (npm metadata lag). */
    claimLag = 0;
    private server!: http.Server;

    static async start(): Promise<FakeStore> {
        const store = new FakeStore();
        store.server = http.createServer((req, res) => void store.handle(req, res));
        await new Promise<void>((resolve) => store.server.listen(0, '127.0.0.1', resolve));
        store.url = `http://127.0.0.1:${(store.server.address() as { port: number }).port}`;
        return store;
    }

    async close(): Promise<void> {
        this.server.closeAllConnections();
        await new Promise<void>((resolve) => this.server.close(() => resolve()));
    }

    addAccount(token: string, account: Partial<FakeAccount> & { name: string }): FakeAccount {
        const full: FakeAccount = { claimCode: `qodalis-claim-${account.name.padEnd(20, 'a').slice(0, 20)}`, claims: [], ...account };
        this.accounts.set(token, full);
        return full;
    }

    requestsTo(method: string, pathStartsWith: string): FakeRequest[] {
        return this.requests.filter((r) => r.method === method && r.path.startsWith(pathStartsWith));
    }

    private send(res: http.ServerResponse, status: number, body?: unknown, headers: Record<string, string> = {}): void {
        res.writeHead(status, { 'Content-Type': 'application/json', Connection: 'close', ...headers });
        res.end(body === undefined ? undefined : JSON.stringify(body));
    }

    private fail(res: http.ServerResponse, e: FakeError): void {
        this.send(res, e.status, { error: e.error ?? e.code ?? 'error', ...(e.code ? { code: e.code } : {}) }, e.retryAfter ? { 'Retry-After': String(e.retryAfter) } : {});
    }

    private async handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
        const url = new URL(req.url ?? '/', 'http://x');
        const base = '/api/v1/qd/marketplace';
        let raw = '';
        for await (const chunk of req) raw += chunk;
        const method = req.method ?? 'GET';
        const route = url.pathname.startsWith(base) ? url.pathname.slice(base.length) : url.pathname;
        const record: FakeRequest = {
            method,
            path: route,
            query: Object.fromEntries(url.searchParams),
            authorization: req.headers.authorization,
            body: raw ? JSON.parse(raw) : undefined,
        };
        this.requests.push(record);
        if (!url.pathname.startsWith(base)) return this.send(res, 404, { error: 'not found' });

        const override = this.overrides.get(`${method} ${route}`);
        if (override) return this.fail(res, override);

        // ---- public
        if (method === 'GET' && route === '/stats') return this.send(res, 200, { plugins: this.plugins.length, publishers: 1 });
        if (method === 'GET' && route === '/plugins') return this.send(res, 200, this.list(record.query));
        if (method === 'GET' && route.startsWith('/plugins/')) {
            const name = this.decodeName(route.slice('/plugins/'.length));
            const plugin = this.plugins.find((p) => p.name === name);
            if (!plugin || !this.kindOk(plugin, record.query.kind)) return this.send(res, 404, { error: 'plugin not found' });
            return this.send(res, 200, plugin);
        }

        // ---- authenticated
        const account = this.authenticate(record.authorization);
        if (method === 'POST' && route === '/submissions' && record.authorization === undefined) return this.send(res, 202, { status: 'queued' });
        if (!account) return this.send(res, 401, { error: 'unauthorized', code: 'unauthorized' });
        // The token works on GET and POST /me/claims; releasing a claim and the tokens need a browser session.
        const claimsRoute = route === '/me/claims' && (method === 'GET' || method === 'POST');
        if (!claimsRoute && (route.startsWith('/me/claims') || route.startsWith('/me/tokens') || route === '/me/cli-login')) {
            return this.send(res, 403, { error: 'sign in on the site to do this', code: 'session_required' });
        }
        if (method === 'GET' && route === '/me/claims') return this.send(res, 200, { claimCode: account.claimCode, claims: account.claims });
        if (method === 'POST' && route === '/me/claims') return this.claim(res, account, record.body);
        if (method === 'GET' && route === '/me') {
            return this.send(res, 200, {
                user: { id: `id-${account.name}`, name: account.name, ...(account.displayName ? { displayName: account.displayName } : {}), email: `${account.name}@github.users.invalid` },
                claimCode: account.claimCode,
                claims: account.claims,
                verified: Boolean(account.verified),
                signInMethods: ['github'],
            });
        }
        if (account.publish === false) return this.send(res, 403, { error: 'forbidden: missing permission marketplace:publish', code: 'forbidden' });
        if (method === 'GET' && route === '/me/plugins') {
            const page = Number(record.query.page ?? '1');
            const pageSize = Math.min(100, Number(record.query.pageSize ?? '50'));
            return this.send(res, 200, { items: this.myPlugins.slice((page - 1) * pageSize, page * pageSize), total: this.myPlugins.length, page, pageSize });
        }
        if (method === 'GET' && route.startsWith('/me/plugins/')) {
            const name = this.decodeName(route.slice('/me/plugins/'.length));
            const item = this.myPlugins.find((p) => p.name === name);
            return item ? this.send(res, 200, item) : this.send(res, 404, { error: 'plugin not found', code: 'plugin_not_found' });
        }
        if (method === 'POST' && route === '/submissions') {
            const name = String((record.body as { name?: unknown })?.name ?? '');
            const ownerKey = name.startsWith('@') ? name.slice(0, name.indexOf('/')) : name;
            if (this.reservedKeys.has(ownerKey)) return this.send(res, 403, { error: 'this name is reserved', code: 'reserved' });
            if (!account.claims.some((c) => c.ownerKey === ownerKey)) {
                return this.send(res, 403, { error: `claim ${ownerKey} first: qd owner claim ${name}`, code: 'not_owner' });
            }
            this.submissions.push(name);
            const known = this.known.has(name);
            return this.send(res, 202, { name, status: known ? 'known' : 'queued', queued: true, review: account.verified ? 'listed' : 'pending' });
        }
        return this.send(res, 404, { error: 'not found', code: 'not_found' });
    }

    private claim(res: http.ServerResponse, account: FakeAccount, body: unknown): void {
        const pkg = String((body as { package?: unknown })?.package ?? '');
        if (!/^(?:@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*$/.test(pkg)) return this.send(res, 400, { error: 'invalid npm package name', code: 'invalid_package' });
        const ownerKey = pkg.startsWith('@') ? pkg.slice(0, pkg.indexOf('/')) : pkg;
        if (this.reservedKeys.has(ownerKey)) return this.send(res, 403, { error: 'this name is reserved', code: 'reserved' });
        const published = this.npm.get(pkg);
        if (!published) return this.send(res, 404, { error: 'package not found on npm', code: 'package_not_found' });
        const other = [...this.accounts.values()].find((a) => a !== account && a.claims.some((c) => c.ownerKey === ownerKey));
        if (other) return this.send(res, 409, { error: `${ownerKey} is already claimed by another account`, code: 'claimed_by_another' });
        if (this.claimLag > 0 && published.publisher?.toLowerCase() === account.claimCode.toLowerCase()) {
            this.claimLag--;
            return this.send(res, 409, { error: `the latest version of ${pkg} has no qodalis.publisher`, code: 'claim_code_missing' });
        }
        if (!published.publisher) return this.send(res, 409, { error: `the latest version of ${pkg} has no qodalis.publisher`, code: 'claim_code_missing' });
        if (published.publisher.trim().toLowerCase() !== account.claimCode.toLowerCase()) {
            return this.send(res, 409, { error: `the qodalis.publisher of ${pkg}@${published.version} is not your claim code`, code: 'claim_code_mismatch' });
        }
        const claim = { ownerKey, package: pkg, version: published.version, claimedAt: '2026-12-24T00:00:00Z' };
        account.claims = [...account.claims.filter((c) => c.ownerKey !== ownerKey), claim];
        return this.send(res, 201, { claim });
    }

    private authenticate(header?: string): FakeAccount | undefined {
        const token = header?.startsWith('Bearer ') ? header.slice(7) : undefined;
        return token ? this.accounts.get(token) : undefined;
    }

    private decodeName(rest: string): string {
        const segments = rest.split('/').map((s) => decodeURIComponent(s));
        return (segments[0].startsWith('@') && !segments[0].includes('/') ? `${segments[0]}/${segments[1]}` : segments[0]).toLowerCase();
    }

    private kindOk(plugin: Record<string, unknown>, kind?: string): boolean {
        if (kind === 'all') return plugin.kind !== 'site-theme'; // like the store: a theme is asked for by its kind
        const wanted = kind === 'console' ? 'dashboard' : kind || 'web';
        return plugin.kind === wanted;
    }

    private list(query: Record<string, string>): unknown {
        const words = (query.query ?? '').toLowerCase().split(/\s+/).filter(Boolean);
        const matches = this.plugins.filter(
            (p) =>
                this.kindOk(p, query.kind) &&
                (!query.category || p.category === query.category) &&
                words.every((w) => `${p.name} ${p.shortName} ${p.description}`.toLowerCase().includes(w)),
        );
        const page = Number(query.page ?? '1');
        const pageSize = Math.min(100, Number(query.pageSize ?? '24'));
        return { items: matches.slice((page - 1) * pageSize, page * pageSize), total: matches.length, page, pageSize };
    }
}

export function samplePlugin(name: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
    const short = name.replace(/^@[^/]+\//, '').replace(/^cli-/, '');
    return {
        name,
        shortName: short,
        kind: 'web',
        description: `The ${short} plugin`,
        category: 'tools',
        tags: [],
        publisher: { id: 'acme', name: 'Acme', verified: false },
        official: false,
        featured: false,
        downloads: { weekly: 120 },
        latest: '1.2.0',
        compatible: true,
        version: '1.2.0',
        updatedAt: '2026-12-01T10:00:00Z',
        status: 'listed',
        screenshots: [],
        serverPackages: [],
        readme: '',
        versions: [
            { version: '1.2.0', status: 'listed', publishedAt: '2026-12-01T10:00:00Z' },
            { version: '1.1.0', status: 'listed', publishedAt: '2026-11-01T10:00:00Z' },
        ],
        ...extra,
    };
}
