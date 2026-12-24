import * as crypto from 'crypto';
import * as http from 'http';
import * as os from 'os';
import { CommandSpec } from '../command';
import type { Context } from '../context';
import { QdError } from '../errors';
import { MeAnswer, StoreClient } from '../store/client';

export const LOGIN_TIMEOUT_MS = 5 * 60_000;

/** `[A-Za-z0-9._ -]`, others become `-`, at most 50 characters (the store's rule for token names). */
export function sanitizeDevice(name: string): string {
    return (name.replace(/[^A-Za-z0-9._ -]/g, '-').trim() || 'computer').slice(0, 50);
}

function safeEqual(a: string, b: string): boolean {
    const left = Buffer.from(a);
    const right = Buffer.from(b);
    return left.length === right.length && crypto.timingSafeEqual(left, right);
}

const page = (title: string, text: string) =>
    `<!doctype html><meta charset="utf-8"><title>${title}</title><body style="font-family:system-ui;max-width:32rem;margin:4rem auto;padding:0 1rem"><h1>${title}</h1><p>${text}</p>`;

export interface BrowserLoginOptions {
    noBrowser: boolean;
    timeoutMs?: number;
}

/** Pulls the token out of what was pasted: the redirected callback URL (state is checked) or the bare token. */
export function tokenFromPaste(input: string, state: string): { token?: string; problem?: string } {
    const text = input.trim();
    if (/^https?:\/\//i.test(text)) {
        let url: URL;
        try {
            url = new URL(text);
        } catch {
            return { problem: 'that is not a valid URL' };
        }
        if (url.pathname !== '/callback') return { problem: 'that URL is not the sign-in callback (/callback?state=...&token=...)' };
        if (!safeEqual(url.searchParams.get('state') ?? '', state)) return { problem: 'the state in that URL does not match this sign-in; start again with the URL printed here' };
        const token = url.searchParams.get('token');
        return token ? { token } : { problem: 'the URL has no token' };
    }
    if (/^qcli_pat_\S+$/.test(text)) return { token: text };
    return { problem: 'paste the whole address of the page that failed to load (http://127.0.0.1:...), or the token (qcli_pat_...)' };
}

/**
 * Browser sign-in: a listener on 127.0.0.1 (random port) receives the redirect of the store's `/cli-login` page. Resolves with the
 * token it carried. When the browser cannot be opened (or with --no-browser) a pasted callback URL or token is accepted too; the
 * first of the two wins. Always closes the listener and clears its timers.
 */
export async function browserLogin(ctx: Context, options: BrowserLoginOptions): Promise<string> {
    const timeoutMs = options.timeoutMs ?? LOGIN_TIMEOUT_MS;
    const state = crypto.randomBytes(32).toString('base64url');
    let stateRefused = false;

    let resolveToken!: (token: string) => void;
    const received = new Promise<string>((resolve) => (resolveToken = resolve));

    let port = 0;
    const server = http.createServer((req, res) => {
        const url = new URL(req.url ?? '/', 'http://127.0.0.1');
        const reply = (status: number, title: string, text: string, done?: () => void) => {
            res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', Connection: 'close' });
            res.end(page(title, text), done);
        };
        const host = (req.headers.host ?? '').toLowerCase();
        if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) return reply(400, 'Wrong host', 'This address is not the sign-in listener. Start again with the command in your terminal.');
        if (req.method !== 'GET' || url.pathname !== '/callback') return reply(404, 'Not found', 'Nothing here.');
        if (!safeEqual(url.searchParams.get('state') ?? '', state)) {
            stateRefused = true;
            return reply(400, 'State mismatch', 'State mismatch, sign-in refused. Start again with the command in your terminal.');
        }
        const token = url.searchParams.get('token');
        if (!token) return reply(400, 'No token', 'The sign-in answer carried no token. Start again.');
        reply(200, 'You are signed in', 'You can close this tab and return to the terminal.', () => resolveToken(token));
    });
    await new Promise<void>((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', resolve);
    });
    port = (server.address() as { port: number }).port;

    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
        const device = sanitizeDevice(os.hostname());
        const url = `${ctx.registry}/cli-login?${new URLSearchParams({ port: String(port), state, device }).toString()}`;
        // The sign-in instructions go to stderr in every mode (--quiet and --json included), so stdout stays free for the result.
        const say = (text: string) => ctx.deps.stderr(text + '\n');
        let pasteEnabled = options.noBrowser;
        if (options.noBrowser) {
            say('Open this address in a browser, signed in with GitHub, and press Allow:');
            say(`  ${url}`);
        } else {
            try {
                await ctx.deps.openBrowser(url);
                say(`Opened ${ctx.registry} in your browser. If nothing opened, visit:`);
                say(`  ${url}`);
            } catch {
                pasteEnabled = true;
                say('Could not open a browser. Open this address in one, signed in with GitHub, and press Allow:');
                say(`  ${url}`);
            }
        }
        say(`Waiting for the browser sign-in on 127.0.0.1:${port} (Ctrl+C to cancel)...`);

        const racers: Promise<string>[] = [received];
        if (pasteEnabled) {
            racers.push(pasteLoop(ctx, state, abort.signal));
            say('On another machine the page cannot reach this one: paste the address of the page that failed to load, or the token.');
        }
        racers.push(
            new Promise<string>((_, reject) => {
                timer = setTimeout(() => {
                    const waited = timeoutMs >= 60_000 ? `${Math.round(timeoutMs / 60_000)} minutes` : `${Math.round(timeoutMs / 1000)} seconds`;
                    reject(
                        new QdError('ETIMEOUT', `the sign-in was not completed in ${waited}${stateRefused ? ' (a callback with the wrong state was refused)' : ''}`, {
                            hint: `Run: ${ctx.prog} login again, or ${ctx.prog} login --token <token>`,
                        }),
                    );
                }, timeoutMs);
            }),
        );
        return await Promise.race(racers);
    } finally {
        if (timer) clearTimeout(timer);
        abort.abort();
        server.close();
        server.closeAllConnections?.();
    }
}

/** Asks for a paste until a usable one comes; ends quietly when aborted (the other way won). */
async function pasteLoop(ctx: Context, state: string, signal: AbortSignal): Promise<string> {
    for (;;) {
        let answer: string;
        try {
            answer = await ctx.deps.prompt.input({ message: 'Paste the callback address or the token:', signal });
        } catch (error) {
            if (signal.aborted) return new Promise<string>(() => undefined); // the listener won: stay pending, the race is over
            throw error;
        }
        const { token, problem } = tokenFromPaste(answer, state);
        if (token) return token;
        ctx.warn(problem ?? 'could not read that');
    }
}

/** Checks the token with the store, saves it for the registry and prints the result. */
export async function saveVerifiedToken(ctx: Context, token: string): Promise<MeAnswer> {
    const me = await new StoreClient(ctx).me(token);
    ctx.config.saveToken(ctx.registry, token, me.user.name);
    ctx.emit({ user: me.user, registry: ctx.registry }, `Logged in as ${me.user.name} on ${ctx.registry}.`);
    return me;
}

export const loginCommand: CommandSpec = {
    name: 'login',
    group: 'Account',
    summary: 'Sign in to the plugin store',
    usage: 'login [--no-browser] [--token <t>]',
    description:
        'Opens the browser to sign in with GitHub and saves an API token for the registry in ~/.qodalisrc (mode 0600).\n' +
        'With --no-browser (or when no browser can be opened, as over SSH) it prints the URL; paste the address of the page that\n' +
        'fails to load, or the token, back into the terminal. --token <t> saves a token you already have (CI, scripts).',
    flags: [
        { name: 'no-browser', type: 'boolean', description: 'Print the sign-in URL instead of opening the browser' },
        { name: 'token', type: 'string', valueName: 't', description: 'Save this API token instead of signing in through the browser' },
    ],
    examples: ['{prog} login', '{prog} login --no-browser', '{prog} login --token qcli_pat_...'],
    npmEquivalent: 'npm login',
    docs: 'qd/quick-start',
    async run(ctx, { flags }) {
        const given = typeof flags.token === 'string' && flags.token ? flags.token : undefined;
        if (ctx.env.QODALIS_TOKEN) ctx.warn('QODALIS_TOKEN is set and wins over the saved token');
        if (given) {
            await saveVerifiedToken(ctx, given);
            return;
        }
        if (!ctx.interactive) {
            throw new QdError('EUSAGE', 'cannot sign in through a browser here (no terminal, or CI is set)', {
                hint: ctx.env.QODALIS_TOKEN
                    ? `QODALIS_TOKEN already authenticates this run; to save a token: ${ctx.prog} login --token <token>`
                    : `Create a token at ${ctx.registry}/account/tokens and run: ${ctx.prog} login --token <token> (in CI set QODALIS_TOKEN instead)`,
            });
        }
        const token = await browserLogin(ctx, { noBrowser: flags['no-browser'] === true });
        await saveVerifiedToken(ctx, token);
    },
};
