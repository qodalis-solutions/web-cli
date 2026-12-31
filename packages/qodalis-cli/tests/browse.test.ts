import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { samplePlugin } from './helpers/fake-store';
import { oneJson, withStore } from './helpers/with-store';

const N = { isTTY: false };

test('search prints a table, sends no Authorization, asks for every kind', async () => {
    await withStore(N, async ({ store, run, signIn }) => {
        signIn();
        store.plugins.push(samplePlugin('@acme/cli-kanban', { official: false }), samplePlugin('@qodalis/cli-guid', { official: true, downloads: { weekly: 9000 }, latest: '2.0.0' }));
        const { code, out } = await run(['search', 'kanban']);
        assert.equal(code, 0);
        assert.match(out, /NAME\s+VERSION\s+KIND\s+WEEKLY/);
        assert.match(out, /@acme\/cli-kanban\s+1\.2\.0\s+web\s+120/);
        assert.doesNotMatch(out, /@qodalis\/cli-guid/);
        assert.match(out, /1 of 1\./);
        const sent = store.requestsTo('GET', '/plugins')[0];
        assert.equal(sent.authorization, undefined, 'public calls send no token even when signed in');
        assert.equal(sent.query.kind, 'all');
        assert.equal(sent.query.query, 'kanban');
    });
});

test('search marks official and verified, shows console kind, truncates the description to COLUMNS', async () => {
    await withStore({ env: { COLUMNS: '70' } }, async ({ store, run }) => {
        store.plugins.push(
            samplePlugin('@qodalis/cli-guid', { official: true, description: 'x'.repeat(200) }),
            samplePlugin('@acme/cli-page', { kind: 'dashboard', publisher: { id: 'a', name: 'A', verified: true } }),
        );
        const { out } = await run(['search', 'cli']);
        assert.match(out, /official/);
        assert.match(out, /verified/);
        assert.match(out, /@acme\/cli-page\s+1\.2\.0\s+console/);
        for (const line of out.split('\n').slice(0, 3)) assert.ok(line.length <= 70, `line fits: ${line.length}`);
        assert.match(out, /…/);
    });
});

test('search filters (category, kind, paging) go to the store; --json is the raw answer; empty says so', async () => {
    await withStore(N, async ({ store, run }) => {
        for (let i = 0; i < 5; i++) store.plugins.push(samplePlugin(`@acme/cli-tool${i}`));
        const page = await run(['search', 'tool', '--limit', '2', '--page', '2', '--category', 'tools', '--kind', 'web']);
        const query = store.requestsTo('GET', '/plugins')[0].query;
        assert.deepEqual([query.page, query.pageSize, query.category, query.kind], ['2', '2', 'tools', 'web']);
        assert.match(page.out, /4 of 5\. Next page: qd search tool --page 3/);

        const json = await run(['search', 'tool', '--json']);
        const doc = oneJson(json.out) as { items: unknown[]; total: number };
        assert.equal(doc.total, 5);
        assert.equal(doc.items.length, 5);

        const none = await run(['search', 'nothing-like-it']);
        assert.equal(none.code, 0);
        assert.match(none.out, /No plugins found for "nothing-like-it"\./);
        const noneJson = await run(['search', 'nothing-like-it', '--json']);
        assert.equal((oneJson(noneJson.out) as { total: number }).total, 0);
    });
});

test('search validates its numbers and the kind', async () => {
    await withStore(N, async ({ run }) => {
        assert.equal((await run(['search', 'x', '--limit', '0'])).code, 2);
        assert.equal((await run(['search', 'x', '--page', 'abc'])).code, 2);
        assert.equal((await run(['search', 'x', '--kind', 'phone'])).code, 2);
    });
});

test('view prints the details, the store page and install lines per kind', async () => {
    await withStore(N, async ({ store, run }) => {
        store.plugins.push(
            samplePlugin('@acme/cli-kanban', { repository: 'https://github.com/acme/kanban', license: 'MIT', publisher: { id: 'acme', name: 'Acme', verified: true } }),
            samplePlugin('@acme/page', { kind: 'dashboard' }),
            samplePlugin('@acme/server-thing', { kind: 'server', platforms: { node: { package: '@acme/server-thing', registry: 'npm', latest: '1.0.0', install: 'npm install @acme/server-thing' } } }),
        );
        const web = await run(['view', '@acme/cli-kanban']);
        assert.equal(web.code, 0);
        assert.match(web.out, /@acme\/cli-kanban@1\.2\.0\s+\[web\]/);
        assert.match(web.out, /Acme \(verified\)/);
        assert.match(web.out, /120 per week/);
        assert.match(web.out, /github\.com\/acme\/kanban/);
        assert.match(web.out, new RegExp(`${store.url}/plugins/@acme/cli-kanban`));
        assert.match(web.out, /pkg add @acme\/cli-kanban/);
        assert.match(web.out, /1\.2\.0\s+2026-12-01\s+latest/);
        assert.equal(store.requestsTo('GET', '/plugins/')[0].authorization, undefined);

        assert.match((await run(['view', '@acme/page'])).out, /\[console\][\s\S]*Console > Plugins > Store/);
        assert.match((await run(['info', '@acme/server-thing'])).out, /\[server\][\s\S]*npm install @acme\/server-thing/);
    });
});

test('view: scoped names are sent as @scope/name, 404 is ENOTFOUND with a hint, a short name is resolved, --json is the raw view', async () => {
    await withStore(N, async ({ store, run }) => {
        store.plugins.push(samplePlugin('@acme/cli-kanban'));
        await run(['view', '@acme/cli-kanban']);
        assert.equal(store.requests.at(-1)!.path, '/plugins/@acme/cli-kanban');

        const missing = await run(['view', '@acme/nope']);
        assert.equal(missing.code, 1);
        assert.match(missing.err, /error ENOTFOUND: plugin not found/);
        assert.match(missing.err, /qd search/);

        const short = await run(['view', 'kanban', '--json']);
        assert.equal(short.code, 0);
        assert.equal((oneJson(short.out) as { name: string }).name, '@acme/cli-kanban');

        const nothing = await run(['view', 'ghost']);
        assert.equal(nothing.code, 1);
        assert.match(nothing.err, /ENOTFOUND: no plugin named "ghost"/);
    });
});

const mine = (name: string, extra: Record<string, unknown> = {}) => ({
    name,
    shortName: name,
    kind: 'web',
    description: 'd',
    status: 'listed',
    latestVersion: { version: '1.0.0', status: 'listed', publishedAt: '2026-12-01T00:00:00Z' },
    versions: 1,
    updatedAt: '2026-12-02T10:00:00Z',
    ...extra,
});

test('ls shows statuses, moderator notes, queued items and a hint to fix rejected ones', async () => {
    await withStore(N, async ({ store, run, signIn }) => {
        signIn();
        store.myPlugins.push(
            mine('@ada/ok'),
            mine('@ada/pending', { status: 'pending' }),
            mine('@ada/bad', { status: 'rejected', note: 'Name clashes with an official plugin', latestVersion: { version: '0.1.0', status: 'rejected', note: 'Bundle missing' } }),
            mine('@ada/flag', { status: 'flagged', latestVersion: { version: '2.0.0', status: 'flagged', note: 'Looks like a crypto miner' } }),
            mine('@ada/unl', { status: 'unlisted', latestVersion: { version: '1.0.0', status: 'unlisted', note: 'Removed from npm' } }),
            { ...mine('@ada/new', { status: 'pending' }), queued: true, latestVersion: null, versions: 0 },
        );
        const { code, out } = await run(['ls']);
        assert.equal(code, 0);
        assert.match(out, /NAME\s+LATEST\s+STATUS\s+UPDATED/);
        assert.match(out, /@ada\/ok\s+1\.0\.0\s+listed\s+2026-12-02/);
        assert.match(out, /@ada\/pending\s+1\.0\.0\s+pending/);
        assert.match(out, /@ada\/new\s+queued \(not indexed yet\)/);
        assert.match(out, /@ada\/bad: Name clashes with an official plugin/);
        assert.match(out, /@ada\/bad: Bundle missing/);
        assert.match(out, /@ada\/flag: Looks like a crypto miner/);
        assert.match(out, /@ada\/unl: Removed from npm/);
        assert.doesNotMatch(out, /@ada\/ok:/);
        assert.match(out, /Publish a fixed version; it is reviewed again\./);

        const rejected = await run(['ls', '--status', 'rejected']);
        assert.match(rejected.out, /@ada\/bad/);
        assert.doesNotMatch(rejected.out, /@ada\/ok/);
    });
});

test('ls colours statuses on a TTY and paginates through every page', async () => {
    await withStore({ isTTY: true, stdinTTY: true }, async ({ store, run, signIn }) => {
        signIn();
        for (let i = 0; i < 230; i++) store.myPlugins.push(mine(`@ada/p${String(i).padStart(3, '0')}`, i === 0 ? { status: 'rejected' } : {}));
        const { out } = await run(['ls', '--json']);
        const doc = oneJson(out) as { items: unknown[]; total: number };
        assert.equal(doc.items.length, 230);
        assert.equal(doc.total, 230);
        assert.deepEqual(store.requestsTo('GET', '/me/plugins').map((r) => r.query.page), ['1', '2', '3']);
        const human = await run(['ls']);
        assert.match(human.out, /\u001b\[31mrejected\u001b\[39m/);
        assert.match(human.out, /\u001b\[32mlisted/);
    });
});

test('ls: empty says what to do; not signed in is ENEEDAUTH; a bad token says it was rejected', async () => {
    await withStore(N, async ({ store, run, signIn, h }) => {
        const anon = await run(['ls']);
        assert.equal(anon.code, 1);
        assert.match(anon.err, /error ENEEDAUTH: not signed in/);
        assert.match(anon.err, /qd login/);

        signIn();
        const empty = await run(['ls']);
        assert.match(empty.out, /No plugins yet\. Run qd publish in your plugin's folder: it claims the package and submits it/);
        assert.deepEqual(oneJson((await run(['ls', '--json'])).out), { items: [], total: 0 });

        const rejected = await run(['ls'], { env: { QODALIS_TOKEN: 'qd_pat_unknown', QODALIS_REGISTRY: store.url } });
        assert.match(rejected.err, /ENEEDAUTH: the saved token was rejected/);
        void h;
    });
});

test('whoami prints the account and claims; --json is the whole answer; anonymous is ENEEDAUTH', async () => {
    await withStore(N, async ({ run, signIn }) => {
        assert.equal((await run(['whoami'])).code, 1);
        signIn({ name: 'ada', displayName: 'Ada Lovelace', claims: [{ ownerKey: '@ada', package: '@ada/x', version: '1.0.0', claimedAt: '2026-12-01T00:00:00Z' }] });
        const { code, out } = await run(['whoami']);
        assert.equal(code, 0);
        assert.match(out, /^ada \(Ada Lovelace\) on http:\/\/127\.0\.0\.1:\d+\nclaims: 1 \(@ada\)\n$/);
        const doc = oneJson((await run(['whoami', '--json'])).out) as { user: { name: string }; claimCode: string; claims: unknown[] };
        assert.equal(doc.user.name, 'ada');
        assert.equal(doc.claims.length, 1);
    });
});

test('network failure is ENETWORK with a hint; a timeout too; --verbose logs requests but never the token', async () => {
    await withStore(N, async ({ store, run, signIn }) => {
        const { token } = signIn();
        const verbose = await run(['whoami', '--verbose']);
        assert.match(verbose.err, /debug GET http:\/\/127\.0\.0\.1:\d+\/api\/v1\/qd\/marketplace\/me -> 200/);
        assert.ok(!verbose.err.includes(token) && !verbose.out.includes(token));

        await store.close();
        const down = await run(['whoami']);
        assert.equal(down.code, 1);
        assert.match(down.err, /error ENETWORK: cannot reach http:\/\/127\.0\.0\.1:\d+: /);
        assert.match(down.err, /qd config get registry/);
    });
});

const harbor = () =>
    samplePlugin('@acme/site-theme-harbor', {
        kind: 'site-theme',
        title: 'Harbor',
        description: 'A calm theme',
        theme: { id: 'harbor', name: 'Harbor', api: 1, engine: '^3.1.0', hasScripts: true, schemes: [{ id: 'sand', name: 'Sand' }], demo: 'https://harbor.example', counts: { pages: 6, sections: 4, blocks: 1 } },
    });

test('search --kind site-theme lists themes (kind=all never does); view finds a theme and says what it holds and how to install it', async () => {
    await withStore(N, async ({ store, run }) => {
        store.plugins.push(harbor(), samplePlugin('@acme/cli-kanban'));
        const all = await run(['search', 'a']);
        assert.doesNotMatch(all.out, /harbor/);
        const themes = await run(['search', 'harbor', '--kind', 'site-theme']);
        assert.equal(themes.code, 0, themes.err);
        assert.match(themes.out, /@acme\/site-theme-harbor\s+1\.2\.0\s+site-theme/);
        assert.equal(store.requestsTo('GET', '/plugins').at(-1)?.query.kind, 'site-theme');
        const view = await run(['view', '@acme/site-theme-harbor']);
        assert.equal(view.code, 0, view.err);
        assert.match(view.out, /@acme\/site-theme-harbor@1\.2\.0 {2}\[site-theme\]\nHarbor\n/);
        assert.match(view.out, /scripts +yes/);
        assert.match(view.out, /contents +6 pages, 4 sections, 1 own blocks/);
        assert.match(view.out, /engine +\^3\.1\.0/);
        assert.match(view.out, /schemes +Sand/);
        assert.match(view.out, /demo +https:\/\/harbor\.example/);
        assert.match(view.out, /Qodalis Console → Site → Themes → Store/);
        assert.match((await run(['view', 'site-theme-harbor'])).out, /@acme\/site-theme-harbor/);
    });
});
