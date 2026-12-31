import type { Context } from '../context';
import { QdError } from '../errors';
import { LIBRARY_VERSION } from '../lib/version';

/** The store's API below the registry URL. */
export const API_PATH = '/api/v1/qd/marketplace';

// ---------------------------------------------------------------- shapes (store contract, sections 3 and 9)

export type PluginStatus = 'listed' | 'pending' | 'rejected' | 'unlisted' | 'flagged';
export type StoreKind = 'web' | 'dashboard' | 'server' | 'site-theme';

/** What the store records of a site theme (plugins-store `SiteThemeInfo`). */
export interface SiteThemeInfo {
    id: string;
    name: string;
    description?: string;
    api: number;
    engine: string;
    hasScripts: boolean;
    schemes?: { id: string; name: string }[];
    cover?: string;
    screenshots?: string[];
    demo?: string;
    counts: { pages: number; sections: number; blocks: number };
    license?: string;
}

export interface Page<T> {
    items: T[];
    total: number;
    page: number;
    pageSize: number;
}

export interface Claim {
    ownerKey: string;
    package: string;
    version: string;
    claimedAt: string;
}

export interface MeAnswer {
    user: { id: string; name: string; displayName?: string; avatarUrl?: string; email?: string };
    claimCode: string;
    claims: Claim[];
    verified: boolean;
    signInMethods?: string[];
}

export interface PublicSummary {
    name: string;
    shortName: string;
    kind: StoreKind;
    title?: string;
    description: string;
    category?: string;
    tags?: string[];
    publisher: { id: string; name: string; verified: boolean };
    official: boolean;
    downloads: { weekly: number };
    latest: string | null;
    updatedAt?: string;
}

export interface VersionView {
    version: string;
    status?: string;
    note?: string;
    publishedAt?: string;
    deprecated?: string;
    [key: string]: unknown;
}

export interface PluginView extends PublicSummary {
    status?: PluginStatus;
    author?: string;
    homepage?: string;
    repository?: string;
    license?: string;
    serverPackages?: { ecosystem: string; name: string; install: string }[];
    platforms?: Record<string, { package: string; registry: string; latest: string | null; install: string }>;
    versions: VersionView[];
    createdAt?: string;
    /** Site themes only. */
    theme?: SiteThemeInfo;
    siteThemeApi?: number;
}

export interface MyPlugin {
    name: string;
    shortName?: string;
    kind: StoreKind;
    title?: string;
    description?: string;
    status: PluginStatus;
    note?: string;
    latestVersion: { version: string; status: PluginStatus; note?: string; publishedAt?: string } | null;
    versions: number;
    createdAt?: string;
    updatedAt?: string;
    queued?: boolean;
}

export interface SubmitAnswer {
    name: string;
    status: 'queued' | 'known';
    queued?: boolean;
    review: 'listed' | 'pending';
}

// ---------------------------------------------------------------- error mapping

export interface StoreFailure {
    status: number;
    /** The store's `code`, when it sent one. */
    code?: string;
    /** The store's `error` text. */
    message?: string;
    /** `Retry-After` seconds. */
    retryAfter?: number;
    /** A bearer token was sent with the request. */
    tokenSent: boolean;
    registry: string;
    prog: string;
}

/** The server's texts name the tool `qd`; show the name the person typed. */
const withProg = (text: string, prog: string) => text.replace(/\bqd (?=[a-z]+ ?[a-z]*)/g, `${prog} `);

/**
 * Turns a failed answer of the store into a QdError. Pure: the table is tested in tests/store-errors.test.ts.
 * The message is the store's text when it is written for people, the hint says what to run.
 */
export function mapStoreFailure(f: StoreFailure): QdError {
    const { status, code, prog } = f;
    const text = f.message?.trim() || undefined;
    const readable = text && text !== code ? withProg(text, prog) : undefined;

    if (status === 401) {
        return f.tokenSent
            ? new QdError('ENEEDAUTH', 'the saved token was rejected (expired, revoked or account disabled)', { hint: `Run: ${prog} login` })
            : new QdError('ENEEDAUTH', 'not signed in', { hint: `Run: ${prog} login` });
    }
    if (status === 403) {
        if (code === 'not_owner') {
            return new QdError('EOWNER', readable ?? 'the package is not claimed by this account', {
                hint: `Claiming is a one-time step. Run: ${prog} owner claim <package> (or just ${prog} publish)`,
                storeCode: code,
            });
        }
        if (code === 'reserved') {
            return new QdError('EOWNER', readable ?? 'this name is reserved', { hint: 'Reserved names belong to the Qodalis team; pick another name', storeCode: code });
        }
        if (code === 'session_required') {
            return new QdError('EFORBIDDEN', 'this needs your browser sign-in; an API token cannot do it', { hint: `Open ${f.registry}/account and sign in with GitHub` });
        }
        return new QdError('EFORBIDDEN', readable ?? 'the token is not allowed to do this', { hint: `Run: ${prog} login to get a token with the publish permission` });
    }
    if (status === 404) {
        return new QdError('ENOTFOUND', readable ?? 'not found', {
            hint: code === 'package_not_found' ? 'The store reads the package from npm: check the name, and publish it first' : `Check the name, or run: ${prog} search <text>`,
            storeCode: code,
        });
    }
    if (status === 409 && (code === 'claim_code_missing' || code === 'claim_code_mismatch')) {
        return new QdError('ECLAIM', readable ?? 'the published package does not carry your claim code', {
            hint: `Add your claim code to package.json (run: ${prog} owner code), publish a new version, then run this again`,
            storeCode: code,
        });
    }
    if (status === 409 && code === 'claimed_by_another') {
        return new QdError('ECLAIM', readable ?? 'another account already claimed this scope or package', {
            hint: 'Each scope or package belongs to one account; use a scope you own, or ask the store\'s maintainers if this one is yours',
            storeCode: code,
        });
    }
    if (status === 429) {
        const wait = f.retryAfter !== undefined ? ` Try again in ${f.retryAfter} s.` : ' Try again later.';
        return new QdError('ERATE', `too many requests.${wait}`, { hint: 'Wait a little and retry', storeCode: code });
    }
    if (status === 502 && code === 'registry_unavailable') {
        return new QdError('ENETWORK', 'the store could not reach npm; try again in a few minutes', { hint: 'The store reads your package from npm; this is usually short-lived' });
    }
    if (status === 400) {
        return new QdError('EUSAGE', readable ?? 'the store refused the request', { hint: `Run: ${prog} help <command>` });
    }
    if (status >= 500) {
        return new QdError('EREMOTE', `the store answered ${status}${readable ? `: ${readable}` : ''}`, { hint: 'Retry later; if it persists, tell the store\'s maintainers' });
    }
    return new QdError('EREMOTE', `the store answered ${status}${readable ? `: ${readable}` : ''}`);
}

// ---------------------------------------------------------------- client

const TIMEOUT_MS = 30_000;

interface RequestOptions {
    query?: Record<string, string | number | undefined>;
    body?: unknown;
    /** `none`: never send a token (public calls). `required`: the resolved token, ENEEDAUTH without one. */
    auth: 'none' | 'required';
    /** Use this token instead of the resolved one (login verifies the token it is about to save). */
    token?: string;
}

/** `@acme/cli-kanban` -> `@acme/cli-kanban` with each segment encoded (the server also accepts `%40acme%2Fcli-kanban`). */
export function pluginPath(name: string): string {
    return name
        .split('/')
        .map((segment, i) => (i === 0 && segment.startsWith('@') ? `@${encodeURIComponent(segment.slice(1))}` : encodeURIComponent(segment)))
        .join('/');
}

/** The Plugin store's HTTP client. Uses `ctx.fetch`, so tests point it at a fake server. */
export class StoreClient {
    private readonly base: string;

    constructor(
        private readonly ctx: Context,
        private readonly options: { timeoutMs?: number } = {},
    ) {
        this.base = ctx.registry + API_PATH;
    }

    // ---- public (no account)

    search(query: string, options: { category?: string; kind?: string; page?: number; pageSize?: number } = {}): Promise<Page<PublicSummary>> {
        return this.request<Page<PublicSummary>>('GET', '/plugins', {
            auth: 'none',
            query: { query, category: options.category, kind: options.kind ?? 'all', page: options.page, pageSize: options.pageSize },
        });
    }

    /** `kind` `all` is the plugins of the first three kinds: a site theme is asked for by its kind. */
    view(name: string, kind = 'all'): Promise<PluginView> {
        return this.request<PluginView>('GET', `/plugins/${pluginPath(name)}`, { auth: 'none', query: { kind } });
    }

    stats(): Promise<{ plugins: number; publishers?: number; [key: string]: unknown }> {
        return this.request('GET', '/stats', { auth: 'none' });
    }

    // ---- the account (a token of the account works)

    me(token?: string): Promise<MeAnswer> {
        return this.request<MeAnswer>('GET', '/me', { auth: 'required', token });
    }

    myPlugins(page = 1, pageSize = 100): Promise<Page<MyPlugin>> {
        return this.request<Page<MyPlugin>>('GET', '/me/plugins', { auth: 'required', query: { page, pageSize } });
    }

    myPlugin(name: string): Promise<Record<string, unknown>> {
        return this.request('GET', `/me/plugins/${pluginPath(name)}`, { auth: 'required' });
    }

    submit(name: string): Promise<SubmitAnswer> {
        return this.request<SubmitAnswer>('POST', '/submissions', { auth: 'required', body: { name } });
    }

    /** The claim code and the claims. A token of the account works. */
    claims(): Promise<{ claimCode: string; claims: Claim[] }> {
        return this.request('GET', '/me/claims', { auth: 'required' });
    }

    /** Claims the package's owner key; the store checks the package's latest version on npm for the account's claim code. A token works. */
    claim(pkg: string): Promise<{ claim: Claim }> {
        return this.request('POST', '/me/claims', { auth: 'required', body: { package: pkg } });
    }

    // ---- browser-session routes: a token is refused (403 session_required). Releasing a claim
    // (DELETE /me/claims/{ownerKey}) and the tokens are managed on the site; no command calls these.

    tokens(): Promise<{ items: unknown[] }> {
        return this.request('GET', '/me/tokens', { auth: 'required' });
    }

    createToken(name: string, expiresInDays?: number): Promise<{ token: string }> {
        return this.request('POST', '/me/tokens', { auth: 'required', body: { name, expiresInDays } });
    }

    revokeToken(id: string): Promise<void> {
        return this.request('DELETE', `/me/tokens/${encodeURIComponent(id)}`, { auth: 'required' });
    }

    // ---- plumbing

    private async request<T>(method: string, path: string, options: RequestOptions): Promise<T> {
        const { ctx } = this;
        const resolved = options.auth === 'required' ? (options.token ? { token: options.token } : ctx.requireToken()) : undefined;
        const url = new URL(this.base + path);
        for (const [key, value] of Object.entries(options.query ?? {})) {
            if (value !== undefined && value !== '') url.searchParams.set(key, String(value));
        }
        const headers: Record<string, string> = {
            Accept: 'application/json',
            'User-Agent': `qodalis-cli/${LIBRARY_VERSION}`,
        };
        if (resolved) headers.Authorization = `Bearer ${resolved.token}`;
        let body: string | undefined;
        if (options.body !== undefined) {
            headers['Content-Type'] = 'application/json';
            body = JSON.stringify(options.body);
        }

        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), this.options.timeoutMs ?? TIMEOUT_MS);
        let response: Response;
        try {
            response = await ctx.fetch(url, { method, headers, body, signal: controller.signal, redirect: 'error' });
        } catch (error) {
            const reason = controller.signal.aborted ? 'the request timed out' : describeNetworkError(error);
            ctx.debug(`${method} ${url} -> ${reason}`);
            if (!controller.signal.aborted && isRedirectError(error)) {
                throw new QdError('ENETWORK', `the registry redirected the request (${ctx.registry}); set the registry to the final URL`, {
                    hint: `The token is never sent to a redirect target. Find the final address, then run: ${ctx.prog} config set registry <url>`,
                });
            }
            throw new QdError('ENETWORK', `cannot reach ${ctx.registry}: ${reason}`, {
                hint: `Check your connection and the registry (${ctx.prog} config get registry), or run: ${ctx.prog} doctor`,
            });
        } finally {
            clearTimeout(timer);
        }
        ctx.debug(`${method} ${url} -> ${response.status}`);

        const text = await response.text().catch(() => '');
        let data: unknown;
        try {
            data = text ? JSON.parse(text) : undefined;
        } catch {
            data = undefined;
        }
        if (!response.ok) {
            const record = data && typeof data === 'object' ? (data as Record<string, unknown>) : {};
            const retry = Number(response.headers.get('retry-after'));
            throw mapStoreFailure({
                status: response.status,
                code: typeof record.code === 'string' ? record.code : undefined,
                message: typeof record.error === 'string' ? record.error : undefined,
                retryAfter: Number.isFinite(retry) && retry > 0 ? retry : undefined,
                tokenSent: resolved !== undefined,
                registry: ctx.registry,
                prog: ctx.prog,
            });
        }
        return data as T;
    }
}

/** fetch with `redirect: 'error'` fails with a TypeError whose message (or cause) names the redirect. */
function isRedirectError(error: unknown): boolean {
    const err = error as { message?: string; cause?: { message?: string } };
    return /redirect/i.test(`${err?.message ?? ''} ${err?.cause?.message ?? ''}`);
}

function describeNetworkError(error: unknown): string {
    const err = error as { message?: string; cause?: { code?: string; message?: string } };
    const cause = err?.cause?.code ?? err?.cause?.message;
    const message = err?.message ?? String(error);
    return cause && !message.includes(cause) ? `${message} (${cause})` : message;
}
