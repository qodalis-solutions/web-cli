import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';
import { SpawnOptions, SpawnResult } from '../src/deps';
import { ManifestReport, checkManifest, filesPatternCovers } from '../src/publish/manifest';
import { oneJson, StoreEnv, withStore } from './helpers/with-store';

const web = (extra: Record<string, unknown> = {}) => ({
    name: '@ada/cli-kanban',
    version: '1.0.0',
    description: 'Kanban board',
    keywords: ['qodalis-cli-plugin'],
    unpkg: 'umd/index.global.js',
    files: ['umd'],
    peerDependencies: { '@qodalis/cli-core': '^3.0.0' },
    ...extra,
});

const report = (manifest: Record<string, unknown>, existing: string[] = ['umd/index.global.js']): ManifestReport => checkManifest(manifest, (p) => existing.includes(p));
const fields = (r: ManifestReport, level: 'error' | 'warn') => r.problems.filter((p) => p.level === level).map((p) => p.field);

test('manifest checks: the matrix', () => {
    assert.deepEqual(report(web()).problems, []);
    assert.deepEqual(fields(report(web({ name: 'Not Valid' })), 'error'), ['name']);
    assert.deepEqual(fields(report(web({ version: '1.0' })), 'error'), ['version']);
    assert.deepEqual(fields(report(web({ private: true })), 'error'), ['private']);
    assert.deepEqual(fields(report(web({ keywords: ['x'] })), 'error'), ['keywords']);
    assert.match(report(web({ keywords: [] })).problems[0].message, /qodalis-cli-plugin/);
    assert.deepEqual(fields(report(web({ description: '' })), 'warn'), ['description']);
    assert.deepEqual(fields(report(web({ unpkg: undefined, umd: undefined, main: undefined })), 'error'), ['main']);
    assert.deepEqual(fields(report(web({ unpkg: '../evil.js' })), 'error'), ['main']);
    const missing = report(web(), []);
    assert.deepEqual(fields(missing, 'error'), ['unpkg']);
    assert.match(missing.problems[0].message, /run your build first/);
    assert.deepEqual(fields(report(web({ files: ['dist'] })), 'warn'), ['files']);
    assert.deepEqual(fields(report(web({ files: ['umd/**'] })), 'warn'), []);
    assert.deepEqual(fields(report(web({ peerDependencies: {} })), 'warn'), ['peerDependencies']);
    assert.deepEqual(fields(report(web({ peerDependencies: undefined, dependencies: { '@qodalis/cli-core': '^3' } })), 'warn'), []);
});

test('manifest checks: a web plugin built for CLI 2 is an error that says what to do; 3 and no apiVersion pass', () => {
    const old = report(web({ qodalis: { apiVersion: 2 } }));
    assert.deepEqual(fields(old, 'error'), ['qodalis.apiVersion']);
    assert.match(old.problems[0].message, /built for CLI 2.*rebuild it against @qodalis\/cli-core 3/);
    assert.deepEqual(report(web({ qodalis: { apiVersion: 3 } })).problems, []);
    assert.deepEqual(report(web({ qodalis: { apiVersion: 4 } })).problems, []);
    assert.deepEqual(report(web({ qodalis: { category: 'tools' } })).problems, []);
    // no declared API: a core range that points at CLI 2 gets the same advice (a warning)
    const undeclared = report(web({ peerDependencies: { '@qodalis/cli-core': '^2.5.0' } }));
    assert.deepEqual(fields(undeclared, 'warn'), ['qodalis.apiVersion']);
    assert.match(undeclared.problems[0].message, /rebuild it against @qodalis\/cli-core 3/);
    assert.deepEqual(report(web({ peerDependencies: { '@qodalis/cli-core': '>=2 <4' } })).problems, []);
});

test('manifest: bundle precedence unpkg > umd > main; main is always packed, so "files" need not list it', () => {
    assert.equal(report(web({ unpkg: undefined, umd: 'a/umd.js', main: 'b/main.js' }), ['a/umd.js']).entry, 'a/umd.js');
    assert.equal(report(web({ unpkg: undefined, main: 'dist/index.js', files: ['other'] }), ['dist/index.js']).problems.filter((p) => p.field === 'files').length, 0);
    assert.equal(report(web({ unpkg: 'x.mjs', main: 'index.js' }), ['index.js']).entry, 'index.js');
});

test('manifest: Console and server kinds', () => {
    const consoleManifest = { name: '@ada/page', version: '1.0.0', description: 'd', keywords: ['qodalis-console-plugin'] };
    assert.equal(report(consoleManifest, ['dist/extension.js']).kind, 'console');
    assert.deepEqual(report(consoleManifest, ['dist/extension.js']).problems, []);
    assert.match(report(consoleManifest, []).problems[0].message, /dist\/extension\.js.*build first/);
    assert.deepEqual(report({ ...consoleManifest, qodalis: { extension: { js: 'out/e.js', css: 'out/e.css' } } }, ['out/e.js']).problems.map((p) => `${p.level}:${p.field}`), ['error:qodalis.extension'], 'a declared stylesheet missing after the build is an error');
    assert.deepEqual(fields(report({ ...consoleManifest, qodalis: { extension: '../x.js' } }, []), 'error'), ['qodalis.extension']);
    const server = report({ name: 'x-server', version: '1.0.0', description: 'd', keywords: ['qodalis-server-plugin'] }, []);
    assert.equal(server.kind, 'server');
    assert.deepEqual(server.problems, []);
    assert.equal(report({ ...web(), qodalis: { publisher: ' QODALIS-CLAIM-ABC ' } }).claimCode, 'qodalis-claim-abc');
    assert.equal(report({ ...web(), qodalis: 'nope' }).claimCode, undefined);
});

test('files patterns', () => {
    assert.ok(filesPatternCovers('umd', 'umd/index.js'));
    assert.ok(filesPatternCovers('./umd/', 'umd/index.js'));
    assert.ok(filesPatternCovers('umd/*.js', 'umd/index.js'));
    assert.ok(filesPatternCovers('**/*.js', 'a/b/index.js'));
    assert.ok(!filesPatternCovers('umd/*.js', 'umd/sub/index.js'));
    assert.ok(!filesPatternCovers('!umd', 'umd/index.js'));
});

// ------------------------------------------------------------------ the command

interface NpmCall {
    command: string;
    args: string[];
    options?: SpawnOptions;
}

function plugin(env: StoreEnv, manifest: Record<string, unknown> = web(), build = true): string {
    fs.writeFileSync(path.join(env.h.cwd, 'package.json'), JSON.stringify(manifest, null, 2));
    if (build) {
        fs.mkdirSync(path.join(env.h.cwd, 'umd'), { recursive: true });
        fs.writeFileSync(path.join(env.h.cwd, 'umd/index.global.js'), '//bundle');
    }
    return env.h.cwd;
}

function fakeNpm(result: Partial<SpawnResult> = {}, packOutput?: unknown) {
    const calls: NpmCall[] = [];
    const spawn = async (command: string, args: string[], options?: SpawnOptions): Promise<SpawnResult> => {
        calls.push({ command, args, options });
        if (args[0] === 'pack') return { code: 0, stdout: packOutput ? JSON.stringify(packOutput) : '', stderr: '' };
        return { code: 0, stdout: '', stderr: '', ...result };
    };
    return { calls, spawn, publishes: () => calls.filter((c) => c.args[0] === 'publish') };
}

const claim = (ownerKey: string, pkg = `${ownerKey}/cli-kanban`) => ({ ownerKey, package: pkg, version: '0.9.0', claimedAt: '2026-12-01T00:00:00Z' });

test('dry run: checks, pack file list, what would run; never publishes or submits, even when signed in', async () => {
    await withStore({}, async (env) => {
        env.signIn({ claims: [claim('@ada')] });
        plugin(env);
        const npm = fakeNpm({}, [{ files: [{ path: 'package.json' }, { path: 'umd/index.global.js' }] }]);
        const { code, out } = await env.run(['publish', '--dry-run'], { spawn: npm.spawn });
        assert.equal(code, 0);
        assert.match(out, /Checking @ada\/cli-kanban@1\.0\.0 \(web plugin\)/);
        assert.match(out, /ok: no problems found/);
        assert.match(out, /npm would publish 2 files:\n {2}package\.json\n {2}umd\/index\.global\.js/);
        assert.match(out, /Would run: npm publish --access public/);
        assert.match(out, /Would submit @ada\/cli-kanban to 127\.0\.0\.1:\d+/);
        assert.match(out, /\+ @ada\/cli-kanban@1\.0\.0 \(dry run\)/);
        assert.deepEqual(npm.calls.map((c) => c.args), [['pack', '--dry-run', '--json']]);
        assert.equal(env.store.requestsTo('POST', '/submissions').length, 0);
    });
});

test('dry run: a missing build is EMANIFEST with the hint; after the build it passes', async () => {
    await withStore({}, async (env) => {
        plugin(env, web(), false);
        const npm = fakeNpm();
        const failed = await env.run(['publish', '--dry-run'], { spawn: npm.spawn });
        assert.equal(failed.code, 1);
        assert.match(failed.err, /error EMANIFEST: package\.json has 1 problem:\n {2}- unpkg: the bundle "umd\/index\.global\.js" does not exist: run your build first/);
        assert.equal(npm.calls.length, 0);
        fs.mkdirSync(path.join(env.h.cwd, 'umd'));
        fs.writeFileSync(path.join(env.h.cwd, 'umd/index.global.js'), '//x');
        assert.equal((await env.run(['publish', '--dry-run'], { spawn: npm.spawn })).code, 0);
    });
});

test('dry run --json: one document with the problems; errors exit 1 but stay in the document', async () => {
    await withStore({}, async (env) => {
        plugin(env, web({ description: '', keywords: [] }));
        const result = await env.run(['publish', '--dry-run', '--json'], { spawn: fakeNpm({}, [{ files: [] }]).spawn });
        assert.equal(result.code, 1);
        assert.equal(result.err, '');
        const doc = oneJson(result.out) as { name: string; version: string; kind: string; dryRun: boolean; ok: boolean; problems: { level: string; field: string }[] };
        assert.deepEqual([doc.name, doc.version, doc.kind, doc.dryRun, doc.ok], ['@ada/cli-kanban', '1.0.0', 'web', true, false]);
        assert.deepEqual(doc.problems.map((p) => `${p.level}:${p.field}`).sort(), ['error:keywords', 'warn:description']);

        plugin(env);
        const ok = oneJson((await env.run(['publish', '--dry-run', '--json'], { spawn: fakeNpm({}, [{ files: [{ path: 'package.json' }] }]).spawn })).out) as { ok: boolean; files: string[]; claim: { state: string } };
        assert.equal(ok.ok, true);
        assert.deepEqual(ok.files, ['package.json']);
        assert.equal(ok.claim.state, 'unknown');
    });
});

test('dry run never fails because of the network or a missing sign-in; unclaimed says what it would add and claim, writing nothing', async () => {
    await withStore({}, async (env) => {
        plugin(env);
        const before = fs.readFileSync(path.join(env.h.cwd, 'package.json'), 'utf8');
        const anonymous = await env.run(['publish', '--dry-run'], { spawn: fakeNpm().spawn });
        assert.equal(anonymous.code, 0);
        assert.equal(env.store.requests.length, 0, 'no token, no request');
        assert.doesNotMatch(anonymous.out, /Would claim|Would add/);
        const { account } = env.signIn();
        const unclaimed = await env.run(['publish', '--dry-run'], { spawn: fakeNpm().spawn });
        assert.equal(unclaimed.code, 0);
        assert.ok(unclaimed.out.includes(`Would add qodalis.publisher ${account.claimCode} to package.json`));
        assert.match(unclaimed.out, /Would run: npm publish --access public\nWould claim @ada \(proven by the published @ada\/cli-kanban\)\nWould submit @ada\/cli-kanban to /);
        const json = oneJson((await env.run(['publish', '--dry-run', '--json'], { spawn: fakeNpm().spawn })).out) as Record<string, unknown>;
        assert.deepEqual([json.claimed, json.claimWritten, json.wouldAddPublisher, json.wouldClaim], [false, false, true, true]);
        assert.equal(fs.readFileSync(path.join(env.h.cwd, 'package.json'), 'utf8'), before, 'package.json untouched');
        assert.equal(env.store.requestsTo('POST', '/me/claims').length + env.store.requestsTo('POST', '/submissions').length, 0);
        // the code already in package.json: nothing to add, still a claim
        plugin(env, web({ qodalis: { publisher: account.claimCode } }));
        const withCode = await env.run(['publish', '--dry-run'], { spawn: fakeNpm().spawn });
        assert.doesNotMatch(withCode.out, /Would add/);
        assert.match(withCode.out, /Would claim @ada/);
        // already claimed: neither
        account.claims.push(claim('@ada'));
        const claimed = await env.run(['publish', '--dry-run'], { spawn: fakeNpm().spawn });
        assert.doesNotMatch(claimed.out, /Would claim|Would add/);
        assert.equal((oneJson((await env.run(['publish', '--dry-run', '--json'], { spawn: fakeNpm().spawn })).out) as { claimed: string }).claimed, 'already');
        env.store.overrides.set('GET /me', { status: 500 });
        assert.equal((await env.run(['publish', '--dry-run'], { spawn: fakeNpm().spawn })).code, 0);
    });
});

test('dry run --skip-npm with the code missing warns that it would fail', async () => {
    await withStore({}, async (env) => {
        env.signIn();
        plugin(env);
        const result = await env.run(['publish', '--dry-run', '--skip-npm'], { spawn: fakeNpm().spawn });
        assert.equal(result.code, 0);
        assert.match(result.out, /warn\s+qodalis\.publisher: @ada is not claimed and package\.json has no qodalis\.publisher claim code: --skip-npm would fail/);
        assert.doesNotMatch(result.out, /Would add/);
    });
});

test('publish: npm first (right args, inherited output), then the submission; pending review, page and ls hint', async () => {
    await withStore({}, async (env) => {
        env.signIn({ claims: [claim('@ada')] });
        const dir = plugin(env);
        const npm = fakeNpm();
        const { code, out } = await env.run(['publish', '--tag', 'next', '--otp', '123456', '--access', 'restricted'], { spawn: npm.spawn });
        assert.equal(code, 0);
        assert.deepEqual(npm.publishes()[0].args, ['publish', '--access', 'restricted', '--tag', 'next', '--otp', '123456']);
        assert.equal(npm.publishes()[0].options?.cwd, dir);
        assert.equal(npm.publishes()[0].options?.inherit, true);
        assert.deepEqual(env.store.requestsTo('POST', '/submissions')[0].body, { name: '@ada/cli-kanban' });
        const host = new URL(env.store.url).host;
        assert.match(out, new RegExp(`^\\+ @ada/cli-kanban@1\\.0\\.0\\nsubmitted to ${host}: pending review\\n${env.store.url}/plugins/@ada/cli-kanban\\nCheck the review with: qd ls\\n$`));
        assert.deepEqual(npm.calls.map((c) => c.args[0]), ['publish']);
    });
});

test('publish: verified publishers are listed at once; a known entry says a new version is being indexed', async () => {
    await withStore({}, async (env) => {
        env.signIn({ claims: [claim('@ada')], verified: true });
        plugin(env);
        const listed = await env.run(['publish'], { spawn: fakeNpm().spawn });
        assert.match(listed.out, /submitted to [^\n]+: listed\n/);
        assert.doesNotMatch(listed.out, /qd ls/);
        env.store.known.add('@ada/cli-kanban');
        assert.match((await env.run(['publish'], { spawn: fakeNpm().spawn })).out, /listed \(already known, a new version is being indexed\)/);
        env.store.accounts.get('qcli_pat_testtoken1')!.verified = false;
        assert.match((await env.run(['publish'], { spawn: fakeNpm().spawn })).out, /pending review \(already known/);
    });
});

test('publish --json: one document, npm output captured (not inherited), nothing else on stdout', async () => {
    await withStore({}, async (env) => {
        env.signIn({ claims: [claim('@ada')] });
        plugin(env);
        const npm = fakeNpm();
        const result = await env.run(['publish', '--json'], { spawn: npm.spawn });
        assert.equal(result.code, 0);
        assert.equal(npm.publishes()[0].options?.inherit, false);
        assert.deepEqual(oneJson(result.out), {
            name: '@ada/cli-kanban',
            version: '1.0.0',
            kind: 'web',
            npmPublished: true,
            claimed: 'already',
            claimWritten: false,
            status: 'queued',
            review: 'pending',
            page: `${env.store.url}/plugins/@ada/cli-kanban`,
        });
    });
});

test('publish: not signed in is ENEEDAUTH and npm is never touched; a rejected token too', async () => {
    await withStore({}, async (env) => {
        plugin(env);
        const npm = fakeNpm();
        const anon = await env.run(['publish'], { spawn: npm.spawn });
        assert.equal(anon.code, 1);
        assert.match(anon.err, /ENEEDAUTH: not signed in\n {2}Run: qd login/);
        assert.equal(npm.calls.length, 0);
        const bad = await env.run(['publish', '--token', 'qcli_pat_unknown'], { spawn: npm.spawn });
        assert.match(bad.err, /ENEEDAUTH: the saved token was rejected/);
        assert.equal(npm.calls.length, 0);
    });
});

test('publish: manifest errors stop before the network and npm', async () => {
    await withStore({}, async (env) => {
        env.signIn();
        plugin(env, web({ keywords: [] }));
        const npm = fakeNpm();
        const result = await env.run(['publish'], { spawn: npm.spawn });
        assert.equal(result.code, 1);
        assert.match(result.err, /EMANIFEST: package\.json has 1 problem/);
        assert.equal(npm.calls.length, 0);
        assert.equal(env.store.requests.length, 0);
    });
});

// ---- the one-step flow for a scope the account has not claimed yet

/** An npm that, on publish, records the package.json on disk in the store's fake registry (as npm does) and logs the order of events. */
function realisticNpm(env: StoreEnv, events: string[] = []) {
    const npm = fakeNpm();
    const spawn = async (command: string, args: string[], options?: SpawnOptions): Promise<SpawnResult> => {
        if (args[0] === 'publish') {
            const manifest = JSON.parse(fs.readFileSync(path.join(env.h.cwd, 'package.json'), 'utf8'));
            events.push('npm publish');
            env.store.npm.set(manifest.name, { version: manifest.version, publisher: manifest.qodalis?.publisher });
        }
        return npm.spawn(command, args, options);
    };
    return { ...npm, spawn, events };
}

const read = (env: StoreEnv) => fs.readFileSync(path.join(env.h.cwd, 'package.json'), 'utf8');
const instantSleep = (waits: number[] = []) => ({ waits, sleep: async (ms: number) => void waits.push(ms) });

test('publish --yes on an unclaimed scope: adds the code, publishes, claims, submits (in that order), one document', async () => {
    await withStore({}, async (env) => {
        const { account } = env.signIn();
        plugin(env);
        const npm = realisticNpm(env);
        const result = await env.run(['publish', '--yes'], { spawn: npm.spawn });
        assert.equal(result.code, 0, result.err);
        assert.equal((JSON.parse(read(env)) as { qodalis: { publisher: string } }).qodalis.publisher, account.claimCode);
        assert.deepEqual(env.store.requests.map((r) => `${r.method} ${r.path}`), ['GET /me', 'POST /me/claims', 'POST /submissions']);
        assert.deepEqual(env.store.requestsTo('POST', '/me/claims')[0].body, { package: '@ada/cli-kanban' });
        assert.equal(npm.publishes().length, 1);
        const host = new URL(env.store.url).host;
        assert.equal(
            result.out,
            `added qodalis.publisher to package.json\n+ @ada/cli-kanban@1.0.0\nclaimed @ada (proven by @ada/cli-kanban@1.0.0)\nsubmitted to ${host}: pending review\n${env.store.url}/plugins/@ada/cli-kanban\nCheck the review with: qd ls\n`,
        );
        assert.equal(account.claims[0].ownerKey, '@ada');

        // --json: one document, claimed true, claimWritten true
        env.store.accounts.get('qcli_pat_testtoken1')!.claims = [];
        plugin(env);
        const json = oneJson((await env.run(['publish', '--yes', '--json'], { spawn: realisticNpm(env).spawn })).out) as Record<string, unknown>;
        assert.deepEqual([json.npmPublished, json.claimed, json.claimWritten, json.status], [true, true, true, 'queued']);
    });
});

test('publish: the claim code is written keeping the indent (2, 4, tabs), the trailing newline and the other qodalis fields', async () => {
    await withStore({}, async (env) => {
        const { account } = env.signIn();
        const file = path.join(env.h.cwd, 'package.json');
        const cases: [string, string, string][] = [
            ['4 spaces + newline', '    ', '\n'],
            ['tabs, no trailing newline', '\t', ''],
            ['2 spaces + newline', '  ', '\n'],
        ];
        for (const [label, indent, tail] of cases) {
            env.store.accounts.get('qcli_pat_testtoken1')!.claims = [];
            plugin(env, web({ qodalis: { kind: 'web', publisher: 'qodalis-claim-old' } }));
            fs.writeFileSync(file, JSON.stringify(web({ qodalis: { kind: 'web', publisher: 'qodalis-claim-old' } }), null, indent) + tail);
            assert.equal((await env.run(['publish', '--yes'], { spawn: realisticNpm(env).spawn })).code, 0, label);
            const expected = JSON.stringify(web({ qodalis: { kind: 'web', publisher: account.claimCode } }), null, indent) + tail;
            assert.equal(read(env), expected, label);
        }
        // a manifest without a qodalis block gets one at the end; CRLF files keep CRLF
        env.store.accounts.get('qcli_pat_testtoken1')!.claims = [];
        fs.writeFileSync(file, JSON.stringify(web(), null, 2).replace(/\n/g, '\r\n') + '\r\n');
        assert.equal((await env.run(['publish', '--yes'], { spawn: realisticNpm(env).spawn })).code, 0);
        const text = read(env);
        assert.ok(text.endsWith('}\r\n') && !/[^\r]\n/.test(text), 'CRLF kept');
        assert.ok(text.includes(`  "qodalis": {\r\n    "publisher": "${account.claimCode}"\r\n  }\r\n}`));
    });
});

test('publish: interactive asks "Add qodalis.publisher <code> to package.json?"; yes writes and goes on, no stops before npm', async () => {
    const asked: string[] = [];
    let answer = true;
    await withStore({ isTTY: true, stdinTTY: true, env: { NO_COLOR: '1' }, prompt: { confirm: async (o) => (asked.push(`${o.message}|${o.default}`), answer) } }, async (env) => {
        const { account } = env.signIn();
        plugin(env);
        const before = read(env);
        answer = false;
        const npm = realisticNpm(env);
        const no = await env.run(['publish'], { spawn: npm.spawn });
        assert.equal(no.code, 1);
        assert.match(no.err, /error ECLAIM: @ada is not claimed and package\.json was left without your claim code/);
        assert.ok(no.err.includes(`"qodalis": { "publisher": "${account.claimCode}" }`));
        assert.equal(npm.publishes().length, 0);
        assert.equal(read(env), before);
        assert.equal(env.store.requestsTo('POST', '/me/claims').length, 0);

        answer = true;
        const yes = await env.run(['publish'], { spawn: npm.spawn });
        assert.equal(yes.code, 0, yes.err);
        assert.ok(read(env).includes(account.claimCode));
        assert.deepEqual(env.store.submissions, ['@ada/cli-kanban']);
        assert.deepEqual(asked, [`Add qodalis.publisher ${account.claimCode} to package.json?|false`, `Add qodalis.publisher ${account.claimCode} to package.json?|false`]);

        // --yes does not ask
        env.store.accounts.get('qcli_pat_testtoken1')!.claims = [];
        plugin(env);
        asked.length = 0;
        assert.equal((await env.run(['publish', '--yes'], { spawn: realisticNpm(env).spawn })).code, 0);
        assert.deepEqual(asked, []);
    });
});

test('publish: without a terminal (or in CI) and without --yes it fails with ECLAIM before npm, telling what to add; the file is untouched', async () => {
    for (const options of [{}, { isTTY: true, stdinTTY: true, env: { CI: 'true', NO_COLOR: '1' } }]) {
        await withStore(options, async (env) => {
            const { account } = env.signIn();
            plugin(env);
            const before = read(env);
            const npm = realisticNpm(env);
            const result = await env.run(['publish'], { spawn: npm.spawn });
            assert.equal(result.code, 1);
            assert.match(result.err, /error ECLAIM: @ada is not claimed and package\.json has no qodalis\.publisher claim code/);
            assert.ok(result.err.includes(`Add "qodalis": { "publisher": "${account.claimCode}" } in package.json, or run: qd publish --yes to add it`), result.err);
            assert.equal(npm.calls.length, 0);
            assert.equal(read(env), before);
            assert.equal(env.store.requestsTo('POST', '/me/claims').length, 0);
            // another account's code counts as wrong, not missing
            plugin(env, web({ qodalis: { publisher: 'qodalis-claim-someoneelse' } }));
            assert.match((await env.run(['publish'], { spawn: npm.spawn })).err, /ECLAIM: @ada is not claimed and package\.json has a qodalis\.publisher that is not your account's claim code/);
            assert.equal(npm.calls.length, 0);
        });
    }
});

test('publish: the right code already in package.json (any case, padded) is not rewritten and needs no question', async () => {
    await withStore({}, async (env) => {
        const { account } = env.signIn();
        plugin(env, web({ qodalis: { publisher: ` ${account.claimCode.toUpperCase()} ` } }));
        const before = read(env);
        const npm = realisticNpm(env);
        const result = await env.run(['publish'], { spawn: npm.spawn });
        assert.equal(result.code, 0, result.err);
        assert.equal(read(env), before);
        assert.doesNotMatch(result.out, /added qodalis\.publisher/);
        assert.match(result.out, /claimed @ada \(proven by @ada\/cli-kanban@1\.0\.0\)/);
        const json = oneJson((await env.run(['publish', '--json'], { spawn: realisticNpm(env).spawn })).out) as Record<string, unknown>;
        assert.deepEqual([json.claimed, json.claimWritten], ['already', false], 'the second run: already claimed, no claim call');
        assert.equal(env.store.requestsTo('POST', '/me/claims').length, 1);
    });
});

test('publish: a claim that lags is retried (5 s apart, with a waiting line on stderr); success after a retry submits', async () => {
    await withStore({}, async (env) => {
        env.signIn();
        plugin(env);
        env.store.claimLag = 2;
        const { waits, sleep } = instantSleep();
        const result = await env.run(['publish', '--yes'], { spawn: realisticNpm(env).spawn, sleep });
        assert.equal(result.code, 0, result.err);
        assert.deepEqual(waits, [5000, 5000]);
        assert.equal(result.err.match(/waiting for npm to show the new version/g)?.length, 1);
        assert.ok(!result.out.includes('waiting for npm'), 'not on stdout');
        assert.equal(env.store.requestsTo('POST', '/me/claims').length, 3);
        assert.deepEqual(env.store.submissions, ['@ada/cli-kanban']);
    });
});

test('publish: a claim still refused after 6 tries is ECLAIM "npm may still be updating" (no bump advice) and nothing is submitted', async () => {
    await withStore({}, async (env) => {
        const { account } = env.signIn();
        plugin(env);
        env.store.claimLag = 99;
        const { waits, sleep } = instantSleep();
        const result = await env.run(['publish', '--yes'], { spawn: realisticNpm(env).spawn, sleep });
        assert.equal(result.code, 1);
        assert.match(result.err, /error ECLAIM: the version just published is on npm, but the store still sees a latest version of @ada\/cli-kanban that lacks the claim code/);
        assert.match(result.err, /npm may still be updating: run `qd publish --skip-npm` in a minute; if it keeps failing, check that package\.json in the published version has/);
        assert.ok(!/bump the version/.test(result.err));
        assert.ok(result.err.includes(account.claimCode));
        assert.deepEqual(waits, [5000, 5000, 5000, 5000, 5000]);
        assert.equal(env.store.requestsTo('POST', '/me/claims').length, 6);
        assert.equal(env.store.requestsTo('POST', '/submissions').length, 0, 'not submitted');
        assert.match(result.out, /^added qodalis\.publisher[^\n]*\n\+ @ada\/cli-kanban@1\.0\.0\n$/, 'npm did run');
        const json = oneJson((await env.run(['publish', '--yes', '--json'], { spawn: realisticNpm(env).spawn, sleep })).out) as { error: { code: string } };
        assert.equal(json.error.code, 'ECLAIM');
    });
});

test('publish: claimed by another account (no retry) and a rate limit after npm stop before the submit; the rate limit says how to go on', async () => {
    await withStore({}, async (env) => {
        env.signIn();
        env.store.addAccount('qcli_pat_bob', { name: 'bob', claims: [claim('@ada', '@ada/old')] });
        plugin(env);
        const { waits, sleep } = instantSleep();
        const other = await env.run(['publish', '--yes'], { spawn: realisticNpm(env).spawn, sleep });
        assert.match(other.err, /error ECLAIM: @ada is already claimed by another account/);
        assert.deepEqual(waits, []);
        assert.equal(env.store.submissions.length, 0);

        env.store.accounts.get('qcli_pat_bob')!.claims = [];
        env.store.overrides.set('POST /me/claims', { status: 429, code: 'rate_limited', retryAfter: 60 });
        const rate = await env.run(['publish', '--yes'], { spawn: realisticNpm(env).spawn, sleep });
        assert.match(rate.err, /error ERATE: too many requests\. Try again in 60 s\./);
        assert.match(rate.err, /The version is already on npm; run: qd publish --skip-npm/);
        assert.equal(env.store.submissions.length, 0);
    });
});

test('publish --skip-npm on an unclaimed scope: claims (the code must already be published) and submits; no npm, no write', async () => {
    await withStore({}, async (env) => {
        const { account } = env.signIn();
        plugin(env, web({ qodalis: { publisher: account.claimCode } }));
        env.store.npm.set('@ada/cli-kanban', { version: '0.9.0', publisher: account.claimCode });
        const npm = fakeNpm();
        const result = await env.run(['publish', '--skip-npm'], { spawn: npm.spawn });
        assert.equal(result.code, 0, result.err);
        assert.equal(npm.calls.length, 0);
        assert.match(result.out, /^claimed @ada \(proven by @ada\/cli-kanban@0\.9\.0\)\nsubmitted to /);
        assert.deepEqual(env.store.requests.map((r) => `${r.method} ${r.path}`), ['GET /me', 'POST /me/claims', 'POST /submissions']);
    });
});

test('publish --skip-npm: the code missing from package.json on disk is ECLAIM with the snippet, even with --yes (nothing is written); code on disk but not published says so', async () => {
    await withStore({}, async (env) => {
        const { account } = env.signIn();
        plugin(env);
        const before = read(env);
        const npm = fakeNpm();
        const missing = await env.run(['publish', '--skip-npm', '--yes'], { spawn: npm.spawn });
        assert.equal(missing.code, 1);
        assert.match(missing.err, /error ECLAIM: @ada is not claimed and package\.json has no qodalis\.publisher claim code/);
        assert.ok(missing.err.includes(`"qodalis": { "publisher": "${account.claimCode}" }`));
        assert.match(missing.err, /--skip-npm does not touch package\.json/);
        assert.equal(read(env), before);
        assert.equal(npm.calls.length, 0);
        assert.equal(env.store.requestsTo('POST', '/me/claims').length, 0);

        plugin(env, web({ qodalis: { publisher: account.claimCode } }));
        env.store.npm.set('@ada/cli-kanban', { version: '0.9.0' });
        const unpublished = await env.run(['publish', '--skip-npm'], { spawn: npm.spawn });
        assert.match(unpublished.err, /error ECLAIM: the latest version of @ada\/cli-kanban has no qodalis\.publisher/);
        assert.match(unpublished.err, /publish a new version, then run this again/);
        assert.equal(env.store.submissions.length, 0);
    });
});

test('publish --skip-npm submits without npm', async () => {
    await withStore({}, async (env) => {
        env.signIn({ claims: [claim('@ada')] });
        plugin(env);
        const npm = fakeNpm();
        const result = await env.run(['publish', '--skip-npm'], { spawn: npm.spawn });
        assert.equal(result.code, 0);
        assert.equal(npm.calls.length, 0);
        assert.doesNotMatch(result.out, /^\+ /m);
        assert.deepEqual(env.store.submissions, ['@ada/cli-kanban']);
    });
});

test('publish: npm failure is ENPM and nothing is submitted; npm missing says so; json captures the tail', async () => {
    await withStore({}, async (env) => {
        env.signIn({ claims: [claim('@ada')] });
        plugin(env);
        const failed = await env.run(['publish'], { spawn: fakeNpm({ code: 1 }).spawn });
        assert.equal(failed.code, 1);
        assert.match(failed.err, /error ENPM: npm publish failed \(exit 1\)\n {2}See npm's output above\. If this version is already on npm, run: qd publish --skip-npm/);
        assert.equal(env.store.submissions.length, 0);
        assert.match((await env.run(['publish'], { spawn: fakeNpm({ code: 127 }).spawn })).err, /ENPM: npm was not found/);
        const json = await env.run(['publish', '--json'], { spawn: fakeNpm({ code: 1, stderr: 'npm ERR! 403 forbidden\nnpm ERR! you cannot publish over' }).spawn });
        assert.match((oneJson(json.out) as { error: { message: string } }).error.message, /npm ERR! you cannot publish over/);
    });
});

test('publish: store errors map to codes (reserved, rate limit with Retry-After, server error, network)', async () => {
    await withStore({}, async (env) => {
        env.signIn({ claims: [claim('@ada'), claim('@qodalis')] });
        plugin(env);
        env.store.overrides.set('POST /submissions', { status: 429, code: 'rate_limited', retryAfter: 120 });
        const rate = await env.run(['publish', '--skip-npm']);
        assert.equal(rate.code, 1);
        assert.match(rate.err, /error ERATE: too many requests\. Try again in 120 s\./);
        env.store.overrides.set('POST /submissions', { status: 500, code: 'internal_error', error: 'internal server error' });
        assert.match((await env.run(['publish', '--skip-npm'])).err, /EREMOTE: the store answered 500/);
        env.store.overrides.delete('POST /submissions');

        plugin(env, web({ name: '@qodalis/cli-kanban' }));
        env.store.accounts.get('qcli_pat_testtoken1')!.claims.push(claim('@qodalis'));
        const reserved = await env.run(['publish', '--skip-npm']);
        assert.match(reserved.err, /EOWNER: this name is reserved/);
    });
});

test('publish [dir] works on another folder', async () => {
    await withStore({}, async (env) => {
        env.signIn({ claims: [claim('@ada')] });
        const sub = path.join(env.h.cwd, 'plugin');
        fs.mkdirSync(path.join(sub, 'umd'), { recursive: true });
        fs.writeFileSync(path.join(sub, 'package.json'), JSON.stringify(web()));
        fs.writeFileSync(path.join(sub, 'umd/index.global.js'), '//x');
        const npm = fakeNpm();
        assert.equal((await env.run(['publish', 'plugin'], { spawn: npm.spawn })).code, 0);
        assert.equal(npm.publishes()[0].options?.cwd, sub);
        const missing = await env.run(['publish', 'nowhere'], { spawn: npm.spawn });
        assert.match(missing.err, /EMANIFEST: no package\.json in /);
    });
});

test('manifest: reserved names warn (the store lists them only for the Qodalis team)', () => {
    for (const name of ['@qodalis/cli-x', 'qodalis', 'qodalis-cli-x']) assert.deepEqual(fields(report(web({ name })), 'warn'), ['name'], name);
    assert.deepEqual(fields(report(web({ name: '@ada/cli-qodalis' })), 'warn'), []);
});
