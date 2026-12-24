import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { commandTable } from '../src/command-table';
import { createContext } from '../src/context';
import { defaultDeps } from '../src/deps';
import { LIBRARY_VERSION } from '../src/lib/version';
import { StoreClient, pluginPath } from '../src/store/client';
import { withHarness } from './helpers';

function contextFor(home: string, fetchImpl: typeof fetch, env: Record<string, string> = {}) {
    const deps = { ...defaultDeps(), homedir: home, env: { QODALIS_REGISTRY: 'https://store.test', ...env }, fetch: fetchImpl, stderr: () => undefined };
    return createContext({ deps, prog: 'qd', commands: commandTable, flags: {} });
}

test('requests carry Accept, User-Agent and the bearer only on authenticated calls', async () => {
    await withHarness({}, async (h) => {
        const seen: { url: string; headers: Record<string, string> }[] = [];
        const fake = (async (url: URL, init: RequestInit) => {
            seen.push({ url: String(url), headers: init.headers as Record<string, string> });
            return new Response(JSON.stringify({ items: [], total: 0, page: 1, pageSize: 24, user: { name: 'ada' }, claims: [] }), { status: 200 });
        }) as unknown as typeof fetch;
        const client = new StoreClient(contextFor(h.home, fake, { QODALIS_TOKEN: 'qcli_pat_secret' }));
        await client.search('kanban');
        await client.me();
        assert.equal(seen[0].headers.Authorization, undefined);
        assert.equal(seen[1].headers.Authorization, 'Bearer qcli_pat_secret');
        for (const call of seen) {
            assert.equal(call.headers.Accept, 'application/json');
            assert.equal(call.headers['User-Agent'], `qodalis-cli/${LIBRARY_VERSION}`);
        }
        assert.match(seen[0].url, /^https:\/\/store\.test\/api\/v1\/qcli\/marketplace\/plugins\?query=kanban&kind=all$/);
    });
});

test('a request that does not answer in time ends as ENETWORK "timed out"', async () => {
    await withHarness({}, async (h) => {
        const hang = ((_url: unknown, init: RequestInit) =>
            new Promise((_resolve, reject) => init.signal?.addEventListener('abort', () => reject(new Error('aborted'))))) as unknown as typeof fetch;
        const client = new StoreClient(contextFor(h.home, hang), { timeoutMs: 30 });
        await assert.rejects(client.search('x'), (error: { code: string; message: string }) => error.code === 'ENETWORK' && /timed out/.test(error.message));
    });
});

test('a non-JSON error body still maps by status', async () => {
    await withHarness({}, async (h) => {
        const fake = (async () => new Response('<html>bad gateway</html>', { status: 503 })) as unknown as typeof fetch;
        await assert.rejects(new StoreClient(contextFor(h.home, fake)).stats(), (error: { code: string }) => error.code === 'EREMOTE');
    });
});

test('pluginPath keeps the scope slash and encodes the rest', () => {
    assert.equal(pluginPath('@acme/cli-kanban'), '@acme/cli-kanban');
    assert.equal(pluginPath('plain'), 'plain');
    assert.equal(pluginPath('a b'), 'a%20b');
});
