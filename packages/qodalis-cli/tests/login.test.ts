import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'fs';
import { browserLogin, sanitizeDevice, tokenFromPaste } from '../src/commands/login';
import { ConfigStore } from '../src/config';
import { commandTable } from '../src/command-table';
import { createContext } from '../src/context';
import { defaultDeps } from '../src/deps';
import { oneJson, withStore } from './helpers/with-store';

const TTY = { isTTY: true, stdinTTY: true };
const TOKEN = 'qcli_pat_browsertoken';

interface Opened {
    url: URL;
    port: string;
    state: string;
    device: string;
}
const parseOpened = (raw: string): Opened => {
    const url = new URL(raw);
    return { url, port: url.searchParams.get('port')!, state: url.searchParams.get('state')!, device: url.searchParams.get('device')! };
};
const callback = (opened: Opened, params: Record<string, string>, path = '/callback') =>
    fetch(`http://127.0.0.1:${opened.port}${path}?${new URLSearchParams(params)}`);
const isClosed = async (port: string) => {
    try {
        await fetch(`http://127.0.0.1:${port}/callback`);
        return false;
    } catch {
        return true;
    }
};

test('browser sign-in: opens the store page, takes the callback, saves the token (0600, per registry), closes the listener', async () => {
    await withStore(TTY, async ({ h, store, run }) => {
        store.addAccount(TOKEN, { name: 'ada' });
        let opened!: Opened;
        const result = await run(['login'], {
            openBrowser: async (raw) => {
                opened = parseOpened(raw);
                const answer = await callback(opened, { state: opened.state, token: TOKEN });
                assert.equal(answer.status, 200);
                assert.match(await answer.text(), /You can close this tab/);
            },
        });
        assert.equal(result.code, 0, result.err);
        assert.equal(result.out.includes(`Logged in as ada on ${store.url}.`), true);
        assert.equal(opened.url.origin + opened.url.pathname, `${store.url}/cli-login`);
        assert.match(opened.state, /^[A-Za-z0-9._~-]{8,256}$/);
        assert.match(opened.device, /^[A-Za-z0-9._ -]{1,50}$/);
        assert.ok(Number(opened.port) >= 1024 && Number(opened.port) <= 65535);
        assert.equal(await isClosed(opened.port), true, 'the listener is closed afterwards');

        const config = new ConfigStore(h.home);
        assert.deepEqual(config.loadToken(store.url), { token: TOKEN, user: 'ada' });
        assert.equal(fs.statSync(config.file).mode & 0o777, 0o600);
        assert.equal(config.loadToken('https://other.example'), undefined);
        assert.ok(!result.out.includes(TOKEN) && !result.err.includes(TOKEN));
        assert.equal(store.requestsTo('GET', '/me')[0].authorization, `Bearer ${TOKEN}`);
    });
});

test('a callback with the wrong state is refused with 400 and the login keeps waiting; other paths are 404', async () => {
    await withStore(TTY, async ({ store, run }) => {
        store.addAccount(TOKEN, { name: 'ada' });
        const statuses: number[] = [];
        const result = await run(['login'], {
            openBrowser: async (raw) => {
                const opened = parseOpened(raw);
                const wrong = await callback(opened, { state: 'x'.repeat(opened.state.length), token: 'qcli_pat_evil' });
                statuses.push(wrong.status);
                assert.match(await wrong.text(), /State mismatch, sign-in refused/);
                statuses.push((await callback(opened, { state: opened.state })).status); // no token
                statuses.push((await callback(opened, { state: opened.state, token: TOKEN }, '/other')).status);
                statuses.push((await callback(opened, { state: opened.state, token: TOKEN })).status);
            },
        });
        assert.deepEqual(statuses, [400, 400, 404, 200]);
        assert.equal(result.code, 0);
        assert.match(result.out, /Logged in as ada/);
        assert.equal(store.requests.some((r) => r.authorization === 'Bearer qcli_pat_evil'), false);
    });
});

test('a token the store rejects is ENEEDAUTH and nothing is saved', async () => {
    await withStore(TTY, async ({ h, store, run }) => {
        const result = await run(['login'], { openBrowser: async (raw) => void (await callback(parseOpened(raw), { state: parseOpened(raw).state, token: 'qcli_pat_bad' })) });
        assert.equal(result.code, 1);
        assert.match(result.err, /ENEEDAUTH/);
        assert.equal(new ConfigStore(h.home).loadToken(store.url), undefined);
    });
});

test('--no-browser prints the URL and accepts a pasted callback URL; a wrong paste is explained and asked again', async () => {
    await withStore(TTY, async ({ h, store, run }) => {
        store.addAccount(TOKEN, { name: 'ada' });
        let calls = 0;
        let openedByBrowser = false;
        const result = await run(['login', '--no-browser'], {
            openBrowser: async () => void (openedByBrowser = true),
            prompt: {
                input: async () => {
                    const printed = /(http:\/\/\S+\/cli-login\?\S+)/.exec(h.stderr.join(''))![1];
                    const opened = parseOpened(printed);
                    calls++;
                    if (calls === 1) return 'hello';
                    if (calls === 2) return `http://127.0.0.1:${opened.port}/callback?state=wrong&token=${TOKEN}`;
                    return `http://127.0.0.1:${opened.port}/callback?state=${encodeURIComponent(opened.state)}&token=${TOKEN}`;
                },
            } as never,
        });
        assert.equal(result.code, 0, result.err);
        assert.equal(openedByBrowser, false);
        assert.equal(calls, 3);
        assert.match(result.err, /paste the whole address/);
        assert.match(result.err, /state in that URL does not match/);
        assert.match(result.err, /Open this address in a browser/);
        assert.equal(new ConfigStore(h.home).loadToken(store.url)?.token, TOKEN);
    });
});

test('--no-browser also accepts the bare token; when the listener wins the paste prompt is aborted', async () => {
    await withStore(TTY, async ({ store, run }) => {
        store.addAccount(TOKEN, { name: 'ada' });
        const bare = await run(['login', '--no-browser'], { prompt: { input: async () => `  ${TOKEN}  ` } as never });
        assert.match(bare.out, /Logged in as ada/);
    });
    await withStore(TTY, async ({ h, store, run }) => {
        store.addAccount(TOKEN, { name: 'ada' });
        let aborted = false;
        const result = await run(['login', '--no-browser'], {
            prompt: {
                input: ({ signal }: { signal: AbortSignal }) =>
                    new Promise<string>((_resolve, reject) => {
                        const opened = parseOpened(/(http:\/\/\S+\/cli-login\?\S+)/.exec(h.stderr.join(''))![1]);
                        void callback(opened, { state: opened.state, token: TOKEN });
                        signal.addEventListener('abort', () => {
                            aborted = true;
                            reject(new Error('aborted'));
                        });
                    }),
            } as never,
        });
        assert.equal(result.code, 0, result.err);
        assert.equal(aborted, true);
    });
});

test('when the browser cannot be opened the URL is printed and pasting is offered', async () => {
    await withStore(TTY, async ({ store, run }) => {
        store.addAccount(TOKEN, { name: 'ada' });
        const result = await run(['login'], {
            openBrowser: async () => {
                throw new Error('no display');
            },
            prompt: { input: async () => TOKEN } as never,
        });
        assert.match(result.err, /Could not open a browser/);
        assert.match(result.out, /Logged in as ada/);
    });
});

test('timeout: ETIMEOUT after the wait, the listener is closed and no timer is left', async () => {
    await withStore(TTY, async ({ h, store }) => {
        const deps = { ...defaultDeps(), homedir: h.home, env: { QODALIS_REGISTRY: store.url }, stdout: () => undefined, stderr: () => undefined, openBrowser: async () => undefined, fetch: globalThis.fetch };
        let printed = '';
        deps.stderr = (text: string) => void (printed += text);
        const ctx = createContext({ deps: { ...deps, stdin: { isTTY: true }, isTTY: true }, prog: 'qd', commands: commandTable, flags: {} });
        const started = Date.now();
        await assert.rejects(browserLogin(ctx, { noBrowser: false, timeoutMs: 80 }), (error: { code: string; hint: string }) => error.code === 'ETIMEOUT' && /login --token/.test(error.hint));
        assert.ok(Date.now() - started < 2000);
        const port = /Waiting for the browser sign-in on 127\.0\.0\.1:(\d+)/.exec(printed)![1];
        assert.equal(await isClosed(port), true);
    });
});

test('--token verifies with the store, saves it and prints the user; a bad token saves nothing', async () => {
    await withStore({}, async ({ h, store, run }) => {
        store.addAccount('qcli_pat_flag', { name: 'grace' });
        const ok = await run(['login', '--token', 'qcli_pat_flag']);
        assert.equal(ok.code, 0);
        assert.equal(ok.out, `Logged in as grace on ${store.url}.\n`);
        assert.deepEqual(new ConfigStore(h.home).loadToken(store.url), { token: 'qcli_pat_flag', user: 'grace' });

        const bad = await run(['login', '--token', 'qcli_pat_nope', '--registry', store.url]);
        assert.equal(bad.code, 1);
        assert.match(bad.err, /ENEEDAUTH/);
        assert.equal(new ConfigStore(h.home).loadToken(store.url)?.token, 'qcli_pat_flag');

        const json = oneJson((await run(['login', '--token', 'qcli_pat_flag', '--json'])).out) as { user: { name: string }; registry: string };
        assert.deepEqual([json.user.name, json.registry], ['grace', store.url]);
    });
});

test('without a terminal login explains --token (exit 2); with QODALIS_TOKEN set the hint says it already applies', async () => {
    await withStore({}, async ({ run }) => {
        const none = await run(['login']);
        assert.equal(none.code, 2);
        assert.match(none.err, /EUSAGE/);
        assert.match(none.err, /qd login --token <token>/);
    });
    await withStore({ env: { QODALIS_TOKEN: 'qcli_pat_env' } }, async ({ run }) => {
        const result = await run(['login']);
        assert.equal(result.code, 2);
        assert.match(result.err, /warn QODALIS_TOKEN is set and wins over the saved token/);
        assert.match(result.err, /already authenticates this run/);
    });
});

test('QODALIS_TOKEN wins over the saved token; --token flag wins over both', async () => {
    await withStore({ env: { QODALIS_TOKEN: 'qcli_pat_env' } }, async ({ store, run, signIn }) => {
        signIn({ name: 'saved' }, 'qcli_pat_saved');
        store.addAccount('qcli_pat_env', { name: 'envuser' });
        store.addAccount('qcli_pat_flag', { name: 'flaguser' });
        assert.match((await run(['whoami'])).out, /^envuser /);
        assert.match((await run(['whoami', '--token', 'qcli_pat_flag'])).out, /^flaguser /);
    });
});

test('logout removes the saved token for the registry only; it says so when nobody was signed in and when the env token still applies', async () => {
    await withStore({}, async ({ h, store, run, signIn }) => {
        signIn();
        new ConfigStore(h.home).saveToken('https://other.example', 'qcli_pat_other');
        const out = await run(['logout']);
        assert.match(out.out, new RegExp(`Logged out of ${store.url}\\.`));
        assert.match(out.out, /stays valid until it expires or you revoke it at .*\/account\/tokens/);
        assert.equal(new ConfigStore(h.home).loadToken(store.url), undefined);
        assert.equal(new ConfigStore(h.home).loadToken('https://other.example')?.token, 'qcli_pat_other');
        const again = await run(['logout']);
        assert.equal(again.code, 0);
        assert.equal(again.out, 'Not signed in.\n');
        assert.deepEqual(oneJson((await run(['logout', '--json'])).out), { registry: store.url, loggedOut: false });
    });
    await withStore({ env: { QODALIS_TOKEN: 'x' } }, async ({ run }) => {
        assert.match((await run(['logout'])).err, /QODALIS_TOKEN is set in the environment and still applies/);
    });
});

test('helpers: device names are sanitized, pasted text is parsed', () => {
    assert.equal(sanitizeDevice("Ada's MacBook (2)"), 'Ada-s MacBook -2-');
    assert.equal(sanitizeDevice('x'.repeat(80)).length, 50);
    assert.equal(sanitizeDevice(''), 'computer');
    assert.deepEqual(tokenFromPaste('qcli_pat_abc', 'S'), { token: 'qcli_pat_abc' });
    assert.deepEqual(tokenFromPaste('http://127.0.0.1:5000/callback?state=S&token=qcli_pat_abc', 'S'), { token: 'qcli_pat_abc' });
    assert.ok(tokenFromPaste('http://127.0.0.1:5000/callback?state=T&token=qcli_pat_abc', 'S').problem);
    assert.ok(tokenFromPaste('http://127.0.0.1:5000/other?state=S&token=x', 'S').problem);
    assert.ok(tokenFromPaste('http://127.0.0.1:5000/callback?state=S', 'S').problem);
    assert.ok(tokenFromPaste('nonsense', 'S').problem);
});
