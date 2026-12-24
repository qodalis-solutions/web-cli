import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { oneJson, withStore } from './helpers/with-store';

const claim = { ownerKey: '@ada', package: '@ada/cli-kanban', version: '1.2.0', claimedAt: '2026-12-01T09:00:00Z' };

const bearer = (store: { requests: { authorization?: string }[] }) => store.requests.every((r) => r.authorization === 'Bearer qcli_pat_testtoken1');

test('owner claim <package>: POST /me/claims with the token, prints who proved what; --json is {claim}', async () => {
    await withStore({}, async ({ store, run, signIn }) => {
        const { account } = signIn();
        store.npm.set('@ada/cli-kanban', { version: '1.2.0', publisher: account.claimCode });
        const { code, out } = await run(['owner', 'claim', '@ada/cli-kanban']);
        assert.equal(code, 0);
        assert.equal(out, 'Claimed. @ada is yours, proven by @ada/cli-kanban@1.2.0\n');
        assert.deepEqual(store.requests.map((r) => `${r.method} ${r.path}`), ['POST /me/claims']);
        assert.deepEqual(store.requests[0].body, { package: '@ada/cli-kanban' });
        assert.ok(bearer(store));
        // claiming again refreshes (the same line), --json is the claim
        const again = oneJson((await run(['owner', 'claim', '@ada/cli-kanban', '--json'])).out) as { claim: { ownerKey: string; package: string; version: string } };
        assert.deepEqual([again.claim.ownerKey, again.claim.package, again.claim.version], ['@ada', '@ada/cli-kanban', '1.2.0']);
        assert.equal(account.claims.length, 1);
        // an unscoped package claims itself; a code with other case and spaces still matches
        store.npm.set('cli-solo', { version: '0.1.0', publisher: ` ${account.claimCode.toUpperCase()} ` });
        assert.match((await run(['owner', 'claim', 'cli-solo'])).out, /^Claimed\. cli-solo is yours, proven by cli-solo@0\.1\.0/);
    });
});

test('owner claim: a code missing or wrong is ECLAIM with the exact snippet and the next steps', async () => {
    await withStore({}, async ({ store, run, signIn }) => {
        const { account } = signIn();
        const snippet = `"qodalis": { "publisher": "${account.claimCode}" }`;
        store.npm.set('@ada/none', { version: '1.0.0' });
        const missing = await run(['owner', 'claim', '@ada/none']);
        assert.equal(missing.code, 1);
        assert.match(missing.err, /error ECLAIM: the latest version of @ada\/none has no qodalis\.publisher/);
        assert.ok(missing.err.includes(`Add ${snippet} to package.json, publish a new version, then run this again`), missing.err);
        store.npm.set('@ada/wrong', { version: '1.0.0', publisher: 'qodalis-claim-someoneelse' });
        const wrong = await run(['owner', 'claim', '@ada/wrong']);
        assert.match(wrong.err, /ECLAIM: the qodalis\.publisher of @ada\/wrong@1\.0\.0 is not your claim code/);
        assert.ok(wrong.err.includes(snippet));
        const json = oneJson((await run(['owner', 'claim', '@ada/none', '--json'])).out) as { error: { code: string; hint: string } };
        assert.equal(json.error.code, 'ECLAIM');
        assert.ok(json.error.hint.includes(snippet));
    });
});

test('owner claim: claimed by another, reserved, not on npm, rate limit, registry down and a bad name map to clear errors', async () => {
    await withStore({}, async ({ store, run, signIn }) => {
        const { account } = signIn();
        store.addAccount('qcli_pat_bob', { name: 'bob', claims: [{ ownerKey: '@bob', package: '@bob/x', version: '1.0.0', claimedAt: '2026-12-01T00:00:00Z' }] });
        store.npm.set('@bob/y', { version: '1.0.0', publisher: account.claimCode });
        const other = await run(['owner', 'claim', '@bob/y']);
        assert.match(other.err, /error ECLAIM: @bob is already claimed by another account/);
        assert.match(other.err, /one account/);
        store.npm.set('@qodalis/x', { version: '1.0.0', publisher: account.claimCode });
        assert.match((await run(['owner', 'claim', '@qodalis/x'])).err, /error EOWNER: this name is reserved/);
        const notFound = await run(['owner', 'claim', '@ada/ghost']);
        assert.match(notFound.err, /error ENOTFOUND: package not found on npm/);
        assert.match(notFound.err, /publish it first/);
        store.overrides.set('POST /me/claims', { status: 429, code: 'rate_limited', retryAfter: 30 });
        assert.match((await run(['owner', 'claim', '@ada/x'])).err, /error ERATE: too many requests\. Try again in 30 s\./);
        store.overrides.set('POST /me/claims', { status: 502, code: 'registry_unavailable' });
        assert.match((await run(['owner', 'claim', '@ada/x'])).err, /error ENETWORK: the store could not reach npm/);
        const bad = await run(['owner', 'claim', 'Not Valid']);
        assert.equal(bad.code, 2);
        assert.match(bad.err, /EUSAGE: "Not Valid" is not a valid npm package name/);
        assert.equal(store.requestsTo('POST', '/me/claims').length, 5, 'the bad name never reaches the store');
    });
});

test('owner claim without a package and owner code print the claim code and the snippet; --json is {claimCode, snippet}', async () => {
    await withStore({}, async ({ store, run, signIn }) => {
        const { account } = signIn();
        const snippet = `"qodalis": { "publisher": "${account.claimCode}" }`;
        for (const argv of [['owner', 'claim'], ['owner', 'code']]) {
            const { code, out } = await run(argv);
            assert.equal(code, 0, argv.join(' '));
            assert.ok(out.includes(`Your claim code: ${account.claimCode}`));
            assert.ok(out.includes(snippet));
            assert.match(out, /qd publish adds it for you/);
            assert.deepEqual(oneJson((await run([...argv, '--json'])).out), { claimCode: account.claimCode, snippet: { qodalis: { publisher: account.claimCode } } });
        }
        assert.ok(store.requests.every((r) => r.method === 'GET' && r.path === '/me/claims'));
        const opened: string[] = [];
        await run(['owner', 'code', '--open'], { openBrowser: async (url) => void opened.push(url) });
        assert.deepEqual(opened, [`${store.url}/account`]);
        assert.equal((await run(['owner', 'claim', '--open'])).code, 2, '--open belongs to owner code');
    });
});

test('owner commands need an account; owner ls (GET /me/claims) lists claims as a table and as JSON, empty says what to do', async () => {
    await withStore({}, async ({ run, signIn }) => {
        assert.match((await run(['owner', 'claim', '@ada/x'])).err, /ENEEDAUTH/);
        signIn();
        assert.match((await run(['owner', 'ls'])).out, /^No claims yet\. Claim a package: qd owner claim <package>, or just qd publish/);
        assert.deepEqual(oneJson((await run(['owner', 'ls', '--json'])).out), []);
    });
    await withStore({}, async ({ run, signIn }) => {
        signIn({ claims: [claim, { ...claim, ownerKey: 'cli-solo', package: 'cli-solo' }] });
        const { out } = await run(['owner', 'ls']);
        assert.match(out, /OWNER KEY\s+PACKAGE\s+VERSION\s+SINCE/);
        assert.match(out, /@ada\s+@ada\/cli-kanban\s+1\.2\.0\s+2026-12-01/);
        assert.equal((oneJson((await run(['owner', 'ls', '--json'])).out) as unknown[]).length, 2);
    });
});

test('the token may not release a claim or manage tokens: those routes stay session_required in the store', async () => {
    await withStore({}, async ({ store, run, signIn }) => {
        const { token } = signIn({ claims: [claim] });
        for (const [method, path] of [['DELETE', '/me/claims/@ada'], ['GET', '/me/tokens'], ['POST', '/me/tokens']]) {
            const res = await fetch(`${store.url}/api/v1/qcli/marketplace${path}`, { method, headers: { Authorization: `Bearer ${token}` } });
            assert.equal(res.status, 403, `${method} ${path}`);
            assert.equal(((await res.json()) as { code: string }).code, 'session_required');
        }
        assert.equal((await run(['owner', 'ls'])).code, 0);
    });
});

test('token create/ls/revoke: point to the site, never call the store, --open opens it, --json has the action shape', async () => {
    await withStore({}, async ({ store, run, signIn }) => {
        signIn();
        const create = await run(['token', 'create', '--name', 'github-actions', '--expires', '90']);
        assert.equal(create.code, 0);
        const url = `${store.url}/account/tokens`;
        assert.ok(create.out.includes(`Open ${url} (signed in with GitHub) to create a token.`));
        assert.match(create.out, /On the page, enter name: github-actions, expires: 90 days\./);
        assert.match(create.out, /QODALIS_TOKEN=<token> qd publish/);
        assert.match(create.out, /repository secret QODALIS_TOKEN; "qd ci github"/);
        assert.match(create.out, /cannot manage tokens/);

        const json = oneJson((await run(['token', 'create', '--name', 'ci', '--json'])).out);
        assert.deepEqual(json, { action: 'open-in-browser', url, reason: 'The store creates, lists and revokes API tokens only for a browser sign-in with GitHub; a token cannot manage tokens.', name: 'ci' });

        const opened: string[] = [];
        const openBrowser = async (u: string) => void opened.push(u);
        await run(['token', 'ls', '--open'], { openBrowser });
        await run(['token', 'revoke', '42', '--open'], { openBrowser });
        assert.deepEqual(opened, [url, url]);
        assert.match((await run(['token', 'revoke', '42'])).out, /to revoke 42\./);
        assert.equal((oneJson((await run(['token', 'revoke', '42', '--json'])).out) as { id: string }).id, '42');
        assert.match((await run(['token', 'list'])).out, /to see your tokens/);

        assert.equal(store.requests.length, 0, 'no request at all');
    });
});

test('token create works without an account and validates --name and --expires', async () => {
    await withStore({}, async ({ run }) => {
        assert.equal((await run(['token', 'create'])).code, 0);
        assert.equal((await run(['token', 'create', '--name', 'bad/name'])).code, 2);
        assert.equal((await run(['token', 'create', '--expires', '400'])).code, 2);
        assert.equal((await run(['token'])).code, 2);
    });
});
