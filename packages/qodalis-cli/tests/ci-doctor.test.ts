import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';
import { detectPackageManager, renderWorkflow } from '../src/commands/ci';
import { SpawnResult } from '../src/deps';
import { checkManifest } from '../src/publish/manifest';
import { LIBRARY_VERSION } from '../src/lib/version';
import { oneJson, withStore } from './helpers/with-store';

// the workflow pins the tool's own major, as commands/ci.ts derives it
const MAJOR = LIBRARY_VERSION.split('.')[0];
const workflowOf = (cwd: string) => fs.readFileSync(path.join(cwd, '.github/workflows/publish.yml'), 'utf-8');

test('ci github writes the workflow (npm): tag trigger, build, npm publish with NPM_TOKEN, then qodalis publish --skip-npm', async () => {
    await withStore({}, async ({ h, store, run }) => {
        fs.writeFileSync(path.join(h.cwd, 'package.json'), JSON.stringify({ name: 'x', version: '2.3.4' }));
        const { code, out } = await run(['ci', 'github']);
        assert.equal(code, 0);
        const yml = workflowOf(h.cwd);
        assert.match(yml, /on:\n {2}push:\n {4}tags:\n {6}- 'v\*'/);
        assert.match(yml, /uses: actions\/checkout@v7/);
        assert.match(yml, /uses: actions\/setup-node@v7\n {8}with:\n {10}node-version: 22\n {10}registry-url: https:\/\/registry\.npmjs\.org\n {10}cache: npm/);
        assert.match(yml, /run: npm ci\n/);
        assert.match(yml, /run: npm run build --if-present/);
        assert.match(yml, /run: npm publish --access public\n {8}env:\n {10}NODE_AUTH_TOKEN: \$\{\{ secrets\.NPM_TOKEN \}\}/);
        assert.match(yml, /run: npx qodalis@\d+ publish --skip-npm\n {8}env:\n {10}QODALIS_TOKEN: \$\{\{ secrets\.QODALIS_TOKEN \}\}/);
        assert.ok(yml.includes(`npx qodalis@${MAJOR} publish --skip-npm`), 'pins the tool major');
        assert.doesNotMatch(yml, /id-token|provenance|pnpm/);
        assert.match(out, /Wrote \.github\/workflows\/publish\.yml \(npm\)\./);
        assert.ok(out.includes(`${store.url}/account/tokens`));
        assert.match(out, /secret QODALIS_TOKEN/);
        assert.match(out, /NPM_TOKEN/);
        assert.match(out, /git tag v2\.3\.4 && git push --tags/);
    });
});

test('ci github: no overwrite without --force (EEXIST); --force overwrites; --json shape', async () => {
    await withStore({}, async ({ h, run }) => {
        await run(['ci', 'github']);
        const before = workflowOf(h.cwd);
        const again = await run(['ci', 'github', '--trusted-publishing']);
        assert.equal(again.code, 1);
        assert.match(again.err, /error EEXIST: \.github\/workflows\/publish\.yml already exists\n {2}Pass --force/);
        assert.equal(workflowOf(h.cwd), before);
        const forced = oneJson((await run(['ci', 'github', '--trusted-publishing', '--force', '--json'])).out) as { file: string; created: boolean; trustedPublishing: boolean };
        assert.deepEqual([forced.file, forced.created, forced.trustedPublishing], ['.github/workflows/publish.yml', true, true]);
        assert.match(workflowOf(h.cwd), /id-token: write/);
    });
});

test('ci github --trusted-publishing: OIDC permission, provenance, no NPM_TOKEN; pnpm and yarn lockfiles are detected; --dir', async () => {
    const trusted = renderWorkflow('npm', true);
    assert.match(trusted, /permissions:\n {6}contents: read\n {6}id-token: write/);
    assert.match(trusted, /npm install -g npm@latest/);
    assert.ok(trusted.includes(`npx qodalis@${MAJOR} publish --skip-npm`));
    assert.match(trusted, /run: npm publish --access public --provenance\n {6}- run: npx qodalis@\d+ publish --skip-npm/);
    assert.doesNotMatch(trusted, /NPM_TOKEN|NODE_AUTH_TOKEN/);
    assert.match(trusted, /QODALIS_TOKEN: \$\{\{ secrets\.QODALIS_TOKEN \}\}/);

    const pnpm = renderWorkflow('pnpm', false);
    assert.match(pnpm, /uses: pnpm\/action-setup@v6\n {8}with:\n {10}version: latest\n {6}- uses: actions\/setup-node@v7/);
    assert.match(pnpm, /cache: pnpm/);
    assert.match(pnpm, /run: pnpm install --frozen-lockfile/);
    assert.match(pnpm, /run: pnpm publish --access public --no-git-checks\n {8}env:/);
    const yarn = renderWorkflow('yarn', false);
    assert.match(yarn, /run: yarn install --frozen-lockfile/);
    assert.match(yarn, /run: npm publish --access public/);

    await withStore({}, async ({ h, run }) => {
        fs.writeFileSync(path.join(h.cwd, 'pnpm-lock.yaml'), '');
        assert.equal(detectPackageManager(h.cwd), 'pnpm');
        fs.mkdirSync(path.join(h.cwd, 'sub'));
        fs.writeFileSync(path.join(h.cwd, 'sub/yarn.lock'), '');
        await run(['ci', 'github', '--dir', 'sub', '--trusted-publishing']);
        const yml = fs.readFileSync(path.join(h.cwd, 'sub/.github/workflows/publish.yml'), 'utf-8');
        assert.match(yml, /yarn install --frozen-lockfile/);
        const next = (await run(['ci', 'github', '--dir', 'sub', '--force', '--trusted-publishing'])).out;
        assert.match(next, /trusted publishing for the package on npmjs\.com/);
        assert.doesNotMatch(next, /NPM_TOKEN/);
    });
});

// ------------------------------------------------------------------ doctor

const spawnWith = (whoami: Partial<SpawnResult> | 'missing') => async (_command: string, args: string[]): Promise<SpawnResult> => {
    if (whoami === 'missing') return { code: 127, stdout: '', stderr: '' };
    if (args[0] === '--version') return { code: 0, stdout: '10.9.0\n', stderr: '' };
    return { code: 0, stdout: '', stderr: '', ...whoami };
};

test('doctor: all ok (signed in, package fine, claimed)', async () => {
    await withStore({}, async ({ h, store, run, signIn }) => {
        signIn({ claims: [{ ownerKey: '@ada', package: '@ada/x', version: '1.0.0', claimedAt: '2026-12-01T00:00:00Z' }] });
        fs.mkdirSync(path.join(h.cwd, 'umd'));
        fs.writeFileSync(path.join(h.cwd, 'umd/i.js'), '');
        fs.writeFileSync(path.join(h.cwd, 'package.json'), JSON.stringify({ name: '@ada/x', version: '1.0.0', description: 'd', keywords: ['qodalis-cli-plugin'], unpkg: 'umd/i.js', files: ['umd'], peerDependencies: { '@qodalis/cli-core': '^3' } }));
        const { code, out } = await run(['doctor'], { spawn: spawnWith({ stdout: 'ada-npm\n' }), nodeVersion: '22.1.0' });
        assert.equal(code, 0, out);
        assert.match(out, /ok\s+Node\s+22\.1\.0/);
        assert.match(out, /ok\s+npm\s+10\.9\.0/);
        assert.match(out, /ok\s+npm sign-in\s+ada-npm/);
        assert.ok(out.includes(`${store.url}`));
        assert.match(out, /ok\s+Store sign-in\s+ada, 1 claimed/);
        assert.match(out, /ok\s+Token source\s+saved in .*\.qodalisrc/);
        assert.match(out, /ok\s+Package\s+@ada\/x@1\.0\.0 \(web\)/);
        assert.match(out, /ok\s+Claim\s+@ada is claimed by ada/);
        const json = oneJson((await run(['doctor', '--json'], { spawn: spawnWith({ stdout: 'x' }) })).out) as { ok: boolean; checks: { name: string; status: string; detail: string }[] };
        assert.equal(json.ok, true);
        assert.ok(json.checks.every((c) => c.status === 'ok'));
    });
});

test('doctor: a package built for CLI 2 fails the Package check and says to rebuild for 3', async () => {
    await withStore({}, async ({ h, run }) => {
        fs.mkdirSync(path.join(h.cwd, 'umd'));
        fs.writeFileSync(path.join(h.cwd, 'umd/i.js'), '');
        fs.writeFileSync(path.join(h.cwd, 'package.json'), JSON.stringify({ name: '@ada/x', version: '1.0.0', description: 'd', keywords: ['qodalis-cli-plugin'], unpkg: 'umd/i.js', files: ['umd'], peerDependencies: { '@qodalis/cli-core': '^2' }, qodalis: { apiVersion: 2 } }));
        const { code, out } = await run(['doctor'], { spawn: spawnWith({ stdout: 'x' }) });
        assert.equal(code, 1, out);
        assert.match(out, /fail\s+Package\s+.*qodalis\.apiVersion: the plugin is built for CLI 2.*rebuild it against @qodalis\/cli-core 3/);
    });
});

test('doctor: store unreachable fails (exit 1) with the reason; sign-in is skipped with a warning', async () => {
    await withStore({}, async ({ store, run, signIn }) => {
        signIn();
        await store.close();
        const { code, out } = await run(['doctor'], { spawn: spawnWith({ stdout: 'x' }) });
        assert.equal(code, 1);
        assert.match(out, /fail\s+Store\s+http:\/\/127\.0\.0\.1:\d+: cannot reach/);
        assert.match(out, /warn\s+Store sign-in\s+skipped: the store is not reachable/);
    });
});

test('doctor: not signed in and npm not signed in are warnings, not failures; missing npm and old Node fail; a bad token fails', async () => {
    await withStore({}, async ({ run, signIn }) => {
        const warn = await run(['doctor'], { spawn: spawnWith({ code: 1 }) });
        assert.equal(warn.code, 0);
        assert.match(warn.out, /warn\s+npm sign-in\s+not signed in to npm/);
        assert.match(warn.out, /warn\s+Store sign-in\s+not signed in \(run: qd login\)/);

        const nonpm = await run(['doctor'], { spawn: spawnWith('missing'), nodeVersion: '16.20.0' });
        assert.equal(nonpm.code, 1);
        assert.match(nonpm.out, /fail\s+Node\s+16\.20\.0 \(qd needs >= 20\.17\)/);
        assert.match(nonpm.out, /fail\s+npm\s+npm was not found/);

        const bad = await run(['doctor', '--token', 'qcli_pat_nope'], { spawn: spawnWith({ stdout: 'x' }) });
        assert.equal(bad.code, 1);
        assert.match(bad.out, /fail\s+Store sign-in\s+the saved token was rejected/);
        signIn();
    });
});

test('doctor: env token wins over the saved token (warn); manifest errors fail; an unclaimed scope warns', async () => {
    await withStore({ env: { QODALIS_TOKEN: 'qcli_pat_env' } }, async ({ h, store, run, signIn }) => {
        signIn();
        store.addAccount('qcli_pat_env', { name: 'envuser' });
        fs.writeFileSync(path.join(h.cwd, 'package.json'), JSON.stringify({ name: '@ada/x', version: '1.0.0', keywords: [] }));
        const { code, out } = await run(['doctor'], { spawn: spawnWith({ stdout: 'x' }) });
        assert.equal(code, 1);
        assert.match(out, /warn\s+Token source\s+QODALIS_TOKEN is set and wins over the saved token/);
        assert.match(out, /ok\s+Store sign-in\s+envuser/);
        assert.match(out, /fail\s+Package\s+@ada\/x@1\.0\.0 \(web\): keywords:/);
        assert.match(out, /warn\s+Claim\s+@ada is not claimed yet: qd publish claims it \(or run qd owner claim @ada\/x\)/);
    });
});

test('manifest check: a core range that admits 3.x is not flagged as built for an older CLI', () => {
    const warnsOlder = (range: string) =>
        checkManifest(
            { name: '@ada/x', version: '1.0.0', description: 'd', keywords: ['qodalis-cli-plugin'], unpkg: 'umd/i.js', peerDependencies: { '@qodalis/cli-core': range } },
            () => true,
        ).problems.some((p) => p.field === 'qodalis.apiVersion');
    assert.equal(warnsOlder('^2'), true);
    assert.equal(warnsOlder('~2.5.0'), true);
    assert.equal(warnsOlder('^2.0.0 || ^2.4'), true);
    assert.equal(warnsOlder('^2.0.0 || ^3'), false);
    assert.equal(warnsOlder('^3'), false);
    assert.equal(warnsOlder('>=2 <4'), false);
});
